//! The shell's view model: what the sidebar, the Chat card and the Details panel draw, read once through a
//! [`DataSource`]. Views draw from these types only, so a later package swaps the loading (the full sidebar rules
//! of `logic::lists`, live runs, the daemon adapter) without touching a view.
//!
//! This first cut lists every visible scope's top-level Chats, pinned first, then most recent, with the mark
//! `logic::marks` gives them, and reads the open Chat's last page of messages.

use std::collections::HashSet;

use rune::Color;

use crate::data::fixture::NOW;
use crate::data::{ChatRuns, ComputerId, DataSource, Millis, Outcome, PageRequest, Project, Provider, ScopeState, now};
use crate::logic::identity::chats_home::CHATS_GROUP_LABEL;
use crate::logic::identity::project_list::project_initial;
use crate::logic::lists::chat_row::activity_ago;
use crate::logic::marks::{ChatMark, MarkInput, chat_mark};

/// One row of the sidebar's Chat list.
#[derive(Clone, Debug, PartialEq)]
pub struct ChatRow {
    /// `<scope>#<id>`, unique across computers.
    pub key: String,
    pub title: String,
    pub project: String,
    pub initial: String,
    /// The Project's tile colour; `None` draws the neutral tile.
    pub tile: Option<Color>,
    pub chats_home: bool,
    pub computer: String,
    pub offline: bool,
    pub mark: ChatMark,
    /// How long ago its last message was, for idle rows ("3w").
    pub age: String,
    pub pinned: bool,
    sort_at: Millis,
}

/// One provider's usage in the sidebar's bottom: each window's short label and the share used.
#[derive(Clone, Debug, PartialEq)]
pub struct UsageRow {
    pub provider: Provider,
    pub windows: Vec<(String, f32)>,
}

/// One item of the open Chat's transcript.
#[derive(Clone, Debug, PartialEq)]
pub enum TranscriptItem {
    User(String),
    Assistant(String),
    /// A turn's steps, summed up: "read 8 files · ran 2 commands"; `fold` holds the steps the fold opens on.
    Activity {
        summary: String,
        running: bool,
        fold: Option<Box<crate::workspace::chat::transcript::Fold>>,
    },
    /// A divider or a card: a handoff, a PR action, a Linear issue, images, an artifact, a usage limit.
    Card(Box<crate::workspace::chat::transcript::Card>),
}

/// One row of a Details panel section: what it is and its value.
#[derive(Clone, Debug)]
pub struct DetailRow {
    pub icon: &'static rune::Icon,
    pub label: String,
    pub value: String,
}

#[derive(Clone, Debug)]
pub struct DetailSection {
    pub title: &'static str,
    pub rows: Vec<DetailRow>,
}

/// The open Chat.
#[derive(Clone, Debug, Default)]
pub struct OpenChat {
    pub key: String,
    pub title: String,
    pub project: String,
    pub items: Vec<TranscriptItem>,
    pub running: bool,
    pub details: Vec<DetailSection>,
    /// The page read, the live turn, the plan, agents and PRs the Chat column draws from.
    pub thread: crate::workspace::chat::transcript::Thread,
}

#[derive(Clone, Debug, Default)]
pub struct ShellModel {
    pub rows: Vec<ChatRow>,
    pub done: usize,
    pub usage: Vec<UsageRow>,
    pub chat: OpenChat,
}

struct Scope {
    computer: ComputerId,
    project: Project,
    state: ScopeState,
}

impl ShellModel {
    /// Reads the shell's data from a source that answers at once (the fixture). `open` names the Chat the
    /// window shows by key; the first row when `None` or unknown.
    pub fn load(source: &dyn DataSource, open: Option<&str>) -> anyhow::Result<ShellModel> {
        ShellModel::load_at(source, open, NOW)
    }

    /// [`ShellModel::load`] with ages counted from `at` (epoch milliseconds): the live source's clock.
    pub fn load_at(source: &dyn DataSource, open: Option<&str>, at: Millis) -> anyhow::Result<ShellModel> {
        let computers = now(source.computers())?;
        let mut scopes = Vec::new();
        let mut runs = Vec::new();
        for computer in computers.ids() {
            for project in now(source.recent_projects(computer.clone())).unwrap_or_default() {
                if project.hidden {
                    continue;
                }
                if let Ok(read) = now(source.read_state(project.scope())) {
                    scopes.push(Scope { computer: computer.clone(), project, state: read.state });
                }
            }
            if let Ok(computer_runs) = now(source.chat_runs(computer)) {
                runs.push(computer_runs);
            }
        }
        let runs = ChatRuns::merge(runs);
        let mut rows = Vec::new();
        let mut done = 0;
        for scope in &scopes {
            for chat in scope.state.sessions.values().filter(|chat| !chat.archived && chat.parent.is_none()) {
                if chat.is_done() {
                    done += 1;
                    continue;
                }
                let key = scope.project.scope().chat_key(chat.id);
                let run = runs.get(&key);
                let waiting = run.is_some_and(|run| !run.approvals.is_empty());
                let asking = run.is_some_and(|run| run.approvals.is_empty() && !run.questions.is_empty());
                if !chat.is_listed(waiting || asking) {
                    continue;
                }
                let mut mark = chat_mark(MarkInput {
                    asking,
                    waiting,
                    running: run.is_some(),
                    background: run.is_none() && !chat.background_tasks.is_empty(),
                    unread: chat.unread,
                    ..MarkInput::default()
                });
                if mark == ChatMark::Idle && chat.last_outcome() == Some(Outcome::Failed) {
                    mark = ChatMark::Failed;
                }
                let sort_at = chat.summary.as_ref().and_then(|summary| summary.last_at).unwrap_or(0);
                let chats_home = scope.project.is_chats_home();
                rows.push(ChatRow {
                    key,
                    title: chat.display_title(&[]),
                    project: if chats_home { CHATS_GROUP_LABEL.to_owned() } else { scope.project.name.to_string() },
                    initial: project_initial(&scope.project.name),
                    tile: scope.project.tile.and_then(|tile| rune::color::hex(&tile.to_hex())),
                    chats_home,
                    computer: computers.name_of(&scope.computer).to_string(),
                    offline: computers.is_offline(&scope.computer),
                    mark,
                    age: activity_ago(sort_at as f64, at as f64),
                    pinned: chat.pinned,
                    sort_at,
                });
            }
        }
        rows.sort_by(|a, b| b.pinned.cmp(&a.pinned).then(b.sort_at.cmp(&a.sort_at)));
        let mut seen = HashSet::new();
        rows.retain(|row| seen.insert(row.key.clone()));
        let usage = now(source.cached_usage(ComputerId::from(crate::data::LOCAL)))
            .map(|snapshot| {
                snapshot
                    .providers
                    .iter()
                    .map(|p| UsageRow {
                        provider: p.provider,
                        windows: p.windows.iter().map(|w| (w.short_label.clone(), w.used_percent as f32)).collect(),
                    })
                    .collect()
            })
            .unwrap_or_default();
        let open_key = open.filter(|key| rows.iter().any(|row| row.key == *key)).map(str::to_owned);
        let open_key = open_key.or_else(|| rows.first().map(|row| row.key.clone()));
        let chat = match open_key {
            Some(key) => open_chat(source, &scopes, &rows, &key, &runs, at),
            None => OpenChat::default(),
        };
        Ok(ShellModel { rows, done, usage, chat })
    }

    pub fn row(&self, key: &str) -> Option<&ChatRow> {
        self.rows.iter().find(|row| row.key == key)
    }
}

fn open_chat(source: &dyn DataSource, scopes: &[Scope], rows: &[ChatRow], key: &str, runs: &ChatRuns, at: Millis) -> OpenChat {
    let row = rows.iter().find(|row| row.key == key);
    let found = scopes.iter().find_map(|scope| {
        let chat = scope.state.sessions.values().find(|chat| scope.project.scope().chat_key(chat.id) == key)?;
        Some((scope, chat))
    });
    let Some((scope, chat)) = found else { return OpenChat::default() };
    let page = now(source.chat_messages(scope.project.scope(), chat.id, PageRequest::OPEN)).unwrap_or_default();
    let (items, keys) = crate::workspace::chat::transcript::build::rows(&page.messages);
    let worktree = scope.state.worktree_of(chat);
    let mut environment = vec![DetailRow {
        icon: &crate::icons::COMPUTER,
        label: row.map(|row| row.computer.clone()).unwrap_or_default(),
        value: if row.is_some_and(|row| row.offline) { "Offline".into() } else { "Online".into() },
    }];
    if let Some(origin) = &scope.project.origin {
        environment.push(DetailRow { icon: &crate::icons::FOLDER_GIT, label: origin.to_string(), value: String::new() });
    }
    if let Some(worktree) = worktree {
        let branch = worktree.generated_branch.clone().unwrap_or_else(|| worktree.name.clone());
        environment.push(DetailRow { icon: &crate::icons::GIT_BRANCH, label: branch.to_string(), value: String::new() });
        environment.push(DetailRow { icon: &crate::icons::FOLDER_01, label: worktree.path.to_string(), value: String::new() });
    }
    let mut details = vec![DetailSection { title: "Environment", rows: environment }];
    if let Some(usage) = chat.context_usage.as_ref().filter(|usage| usage.size > 0.0) {
        let share = (usage.used / usage.size * 100.0).round();
        details.push(DetailSection {
            title: "Context",
            rows: vec![DetailRow { icon: &crate::icons::RAM_MEMORY, label: "Context".into(), value: format!("{share}%") }],
        });
    }
    if !chat.background_tasks.is_empty() {
        let rows = chat
            .background_tasks
            .iter()
            .map(|task| DetailRow {
                icon: &crate::icons::BOT,
                label: task.title.to_string(),
                value: activity_ago(task.started_at as f64, at as f64),
            })
            .collect();
        details.push(DetailSection { title: "Background tasks", rows });
    }
    OpenChat {
        key: key.to_owned(),
        title: row.map(|row| row.title.clone()).unwrap_or_else(|| chat.display_title(&page.messages)),
        project: row.map(|row| row.project.clone()).unwrap_or_default(),
        items,
        running: runs.get(key).is_some(),
        details,
        thread: thread(source, scope, chat, page, keys, runs, at),
    }
}

fn thread(
    source: &dyn DataSource,
    scope: &Scope,
    chat: &crate::data::Chat,
    page: crate::data::MessagePage,
    keys: Vec<String>,
    runs: &ChatRuns,
    at: Millis,
) -> crate::workspace::chat::transcript::Thread {
    let key = scope.project.scope().chat_key(chat.id);
    let pull_requests = match (scope.state.worktree_of(chat), chat.summary.as_ref()) {
        (Some(worktree), Some(summary)) => now(source.pull_requests(scope.project.scope()))
            .map(|snapshot| snapshot.chat_pull_requests(&worktree.path, &summary.pull_requests))
            .unwrap_or_default(),
        _ => Vec::new(),
    };
    crate::workspace::chat::transcript::Thread {
        scope: Some(scope.project.scope()),
        chat_id: chat.id,
        has_more: page.has_more,
        total: page.total,
        messages: page.messages,
        keys,
        run: runs.get(&key).cloned(),
        chat: Some(chat.clone()),
        subchats: crate::workspace::chat::transcript::build::subchats(&scope.project.scope(), &scope.state, chat.id, runs),
        pull_requests,
        at,
    }
}
