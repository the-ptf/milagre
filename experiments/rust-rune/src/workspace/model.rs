//! The shell's view model: what the sidebar, the Chat card and the Details panel draw, read once through a
//! [`DataSource`]. Views draw from these types only, so a later package swaps the loading (the full sidebar rules
//! of `logic::lists`, live runs, the daemon adapter) without touching a view.
//!
//! This first cut lists every visible scope's top-level Chats, pinned first, then most recent, with the mark
//! `logic::marks` gives them, and reads the open Chat's last page of messages.

use std::collections::{BTreeMap, HashSet};
use std::sync::Arc;

use rune::{Color, Tracked};

use crate::data::fixture::NOW;
use crate::data::{
    AgentRun, Chat, ChatRuns, ComputerId, ContextUsage, DataSource, Millis, Outcome, PageRequest, PermissionMode, PermissionRequest,
    Project, Provider, PullRequest, QuestionRequest, ScopeState, SentAnswer, now,
};
use crate::logic::identity::chats_home::CHATS_GROUP_LABEL;
use crate::logic::identity::project_list::project_initial;
use crate::logic::lists::chat_row::activity_ago;
use crate::logic::marks::{ChatMark, MarkInput, chat_mark};
use crate::workspace::chat::transcript::{Load, Thread};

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

/// One row of a Details section: its glyph, its text (cut in the middle when long) and its value.
#[derive(Clone, Debug)]
pub struct DetailRow {
    pub icon: &'static rune::Icon,
    pub label: String,
    pub value: String,
    /// The whole text, which the row copies and shows as its tooltip when `label` is cut; empty for a row that
    /// doesn't copy.
    pub full: String,
    /// The value in `orange-ink` (an offline computer).
    pub warn: bool,
}

impl PartialEq for DetailRow {
    fn eq(&self, other: &DetailRow) -> bool {
        std::ptr::eq(self.icon, other.icon)
            && (&self.label, &self.value, &self.full, self.warn) == (&other.label, &other.value, &other.full, other.warn)
    }
}

impl DetailRow {
    fn plain(icon: &'static rune::Icon, label: impl Into<String>, value: impl Into<String>) -> DetailRow {
        DetailRow { icon, label: label.into(), value: value.into(), full: String::new(), warn: false }
    }

    fn copy(icon: &'static rune::Icon, text: &str, max: usize) -> DetailRow {
        DetailRow { icon, label: middle(text, max), value: String::new(), full: text.to_owned(), warn: false }
    }
}

/// A path or branch cut in its middle so both ends show (`middle` in `DetailsPanel`).
pub fn middle(text: &str, max: usize) -> String {
    let chars: Vec<char> = text.chars().collect();
    if chars.len() <= max {
        return text.to_owned();
    }
    let half = (max - 1) / 2;
    let tail = max - 1 - half;
    format!("{}…{}", chars[..half].iter().collect::<String>(), chars[chars.len() - tail..].iter().collect::<String>())
}

/// How long since `since`, as the Details rows say it: `42s`, `5m`, `1h 20m`.
pub fn elapsed(since: Millis, at: Millis) -> String {
    let seconds = ((at - since) as f64 / 1000.0).round().max(0.0) as i64;
    if seconds < 60 {
        return format!("{seconds}s");
    }
    let minutes = seconds / 60;
    if minutes < 60 { format!("{minutes}m") } else { format!("{}h {}m", minutes / 60, minutes % 60) }
}

#[derive(Clone, Debug, PartialEq)]
pub struct DetailSection {
    pub title: &'static str,
    pub rows: Vec<DetailRow>,
    /// Its heading folds it (Lineage, Background tasks, Links); Environment doesn't.
    pub foldable: bool,
    /// What it says with no rows.
    pub empty: Option<&'static str>,
}

/// The open Chat's transcript.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct OpenChat {
    pub key: String,
    pub items: Vec<TranscriptItem>,
    pub running: bool,
    /// The page read, the live turn and the Subchats the transcript draws from.
    pub thread: crate::workspace::chat::transcript::Thread,
}

/// What the top bar, Details and the pills show of the open Chat.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ChatInfo {
    pub title: String,
    pub project: String,
    pub details: Vec<DetailSection>,
    /// The Chat as its scope's state holds it: its plan, agents and provider.
    pub record: Option<Chat>,
}

/// What the composer reads of the open Chat: its model, permission and context window, the approvals and questions
/// its turn waits on, and its PRs.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ComposerInputs {
    pub model: Option<Arc<str>>,
    pub permission: Option<PermissionMode>,
    pub context: Option<ContextUsage>,
    pub approvals: Vec<PermissionRequest>,
    pub questions: Vec<QuestionRequest>,
    /// What was sent for each question, by request id, until the agent takes it.
    pub answered: BTreeMap<Arc<str>, SentAnswer>,
    pub pull_requests: Vec<PullRequest>,
}

impl ComposerInputs {
    pub fn of(info: &ChatInfo, chat: &OpenChat, pull_requests: Vec<PullRequest>) -> ComposerInputs {
        let record = info.record.as_ref();
        let run = chat.thread.run.as_ref();
        let questions = run.map(|run| run.questions.clone()).unwrap_or_default();
        let answered = run
            .map(|run| {
                let asked = |id: &Arc<str>| questions.iter().any(|question| question.request_id == *id);
                run.answered.iter().filter(|(id, _)| asked(id)).map(|(id, answer)| (id.clone(), *answer)).collect()
            })
            .unwrap_or_default();
        ComposerInputs {
            model: record.and_then(|chat| chat.summary.as_ref()?.last_model.clone()),
            permission: record.and_then(|chat| chat.permission_mode),
            context: record.and_then(|chat| chat.context_usage),
            approvals: run.map(|run| run.approvals.clone()).unwrap_or_default(),
            questions,
            answered,
            pull_requests,
        }
    }
}

/// The shell's data as one read gives it.
#[derive(Clone, Debug, Default)]
pub struct ShellModel {
    pub rows: Vec<ChatRow>,
    pub done: usize,
    pub usage: Vec<UsageRow>,
    pub chat: OpenChat,
    pub info: ChatInfo,
    pub composer: ComposerInputs,
}

/// One part of the [`Model`]: read like its value, written only through the model, which writes it only when a read
/// changed it.
pub struct Part<T>(Tracked<T>);

impl<T> std::ops::Deref for Part<T> {
    type Target = T;
    fn deref(&self) -> &T {
        &self.0
    }
}

impl<T: PartialEq> Part<T> {
    fn write(&mut self, value: T) -> bool {
        if *Tracked::untracked(&self.0) == value {
            return false;
        }
        *self.0 = value;
        true
    }
}

/// The shell's data as the window holds it, each part in a cell of its own: the sidebar's rows and usage, the open
/// Chat's transcript, what the composer reads and the rest. A zone reads only the parts it shows, and a new read
/// writes only the parts it changed, so a streamed token leaves the sidebar and the composer as they were.
pub struct Model {
    pub rows: Part<Vec<ChatRow>>,
    pub done: Part<usize>,
    pub usage: Part<Vec<UsageRow>>,
    pub chat: Part<OpenChat>,
    pub info: Part<ChatInfo>,
    pub composer: Part<ComposerInputs>,
}

impl Model {
    pub fn new(model: ShellModel) -> Model {
        Model {
            rows: Part(Tracked::new(model.rows)),
            done: Part(Tracked::new(model.done)),
            usage: Part(Tracked::new(model.usage)),
            chat: Part(Tracked::new(model.chat)),
            info: Part(Tracked::new(model.info)),
            composer: Part(Tracked::new(model.composer)),
        }
    }

    /// Takes a new read, writing each part it changed; true when it changed any. The transcript keeps the clock it
    /// was read at while nothing else in it changed.
    pub fn set(&mut self, model: ShellModel) -> bool {
        let ShellModel { rows, done, usage, mut chat, info, composer } = model;
        let shown = Tracked::untracked(&self.chat.0);
        let at = chat.thread.at;
        chat.thread.at = shown.thread.at;
        if *shown != chat {
            chat.thread.at = at;
        }
        let mut changed = self.rows.write(rows);
        changed |= self.done.write(done);
        changed |= self.usage.write(usage);
        changed |= self.chat.write(chat);
        changed |= self.info.write(info);
        changed | self.composer.write(composer)
    }

    /// Changes the open Chat's transcript in place, and what the composer reads of it.
    pub fn edit_chat<R>(&mut self, edit: impl FnOnce(&mut OpenChat) -> R) -> R {
        let out = edit(&mut self.chat.0);
        self.follow_chat();
        out
    }

    /// Changes what the top bar, Details and the pills show of the open Chat, and what the composer reads of it.
    pub fn edit_info<R>(&mut self, edit: impl FnOnce(&mut ChatInfo) -> R) -> R {
        let out = edit(&mut self.info.0);
        self.follow_chat();
        out
    }

    fn follow_chat(&mut self) {
        let (info, chat) = (Tracked::untracked(&self.info.0), Tracked::untracked(&self.chat.0));
        let composer = ComposerInputs::of(info, chat, Tracked::untracked(&self.composer.0).pull_requests.clone());
        self.composer.write(composer);
    }

    /// The model as one read, for a change made to a copy and taken back with [`Model::set`].
    pub fn snapshot(&self) -> ShellModel {
        ShellModel {
            rows: Tracked::untracked(&self.rows.0).clone(),
            done: *Tracked::untracked(&self.done.0),
            usage: Tracked::untracked(&self.usage.0).clone(),
            chat: Tracked::untracked(&self.chat.0).clone(),
            info: Tracked::untracked(&self.info.0).clone(),
            composer: Tracked::untracked(&self.composer.0).clone(),
        }
    }

    pub fn row(&self, key: &str) -> Option<&ChatRow> {
        self.rows.iter().find(|row| row.key == key)
    }
}

struct Scope {
    computer: ComputerId,
    project: Project,
    state: std::sync::Arc<ScopeState>,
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
                let row = chat_row(scope, chat, &computers, &runs, at);
                if chat.is_listed(matches!(row.mark, ChatMark::Waiting | ChatMark::Question)) {
                    rows.push(row);
                }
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
        let unlisted = open.filter(|key| rows.iter().all(|row| row.key != *key)).and_then(|key| {
            scopes.iter().find_map(|scope| {
                let chat = scope.state.sessions.values().find(|chat| scope.project.scope().chat_key(chat.id) == key)?;
                (!chat.archived).then(|| chat_row(scope, chat, &computers, &runs, at))
            })
        });
        let open_key = match (&unlisted, open) {
            (Some(row), _) => Some(row.key.clone()),
            (None, Some(key)) if rows.iter().any(|row| row.key == key) => Some(key.to_owned()),
            _ => rows.first().map(|row| row.key.clone()),
        };
        let (chat, info, pull_requests) = match open_key {
            Some(key) => {
                let found: Vec<ChatRow> = rows.iter().chain(unlisted.as_ref()).filter(|row| row.key == key).cloned().collect();
                open_chat(source, &scopes, &found, &key, &runs, at)
            }
            None => Default::default(),
        };
        let composer = ComposerInputs::of(&info, &chat, pull_requests);
        Ok(ShellModel { rows, done, usage, chat, info, composer })
    }

    /// [`ShellModel::load`] showing a Link's Chat `chat`, or a new one when `None`: the Link's name stands where a
    /// Project's would.
    pub fn load_link(
        source: &dyn DataSource,
        opened: &crate::data::OpenLink,
        chat: Option<crate::data::ChatId>,
    ) -> anyhow::Result<ShellModel> {
        let mut model = ShellModel::load(source, None)?;
        let project = Project::new(crate::data::link_scope(&opened.link.id), opened.link.name.as_str());
        let scope = Scope { computer: ComputerId::from(crate::data::LOCAL), project, state: opened.state.clone().into() };
        let id = chat.filter(|id| opened.state.chat(*id).is_some());
        let runs = now(source.chat_runs(ComputerId::from(crate::data::LOCAL))).unwrap_or_default();
        let (chat, mut info, pull_requests) = match id {
            Some(id) => {
                let key = scope.project.scope().chat_key(id);
                open_chat(source, std::slice::from_ref(&scope), &[], &key, &runs, NOW)
            }
            None => Default::default(),
        };
        if id.is_some() {
            info.project = opened.link.name.clone();
        }
        model.composer = ComposerInputs::of(&info, &chat, pull_requests);
        (model.chat, model.info) = (chat, info);
        Ok(model)
    }

    pub fn row(&self, key: &str) -> Option<&ChatRow> {
        self.rows.iter().find(|row| row.key == key)
    }
}

fn chat_row(scope: &Scope, chat: &crate::data::Chat, computers: &crate::data::ComputersSnapshot, runs: &ChatRuns, at: Millis) -> ChatRow {
    let key = scope.project.scope().chat_key(chat.id);
    let run = runs.get(&key);
    let waiting = run.is_some_and(|run| run.open_approval().is_some());
    let asking = run.is_some_and(AgentRun::asking);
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
    ChatRow {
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
    }
}

fn open_chat(
    source: &dyn DataSource,
    scopes: &[Scope],
    rows: &[ChatRow],
    key: &str,
    runs: &ChatRuns,
    at: Millis,
) -> (OpenChat, ChatInfo, Vec<PullRequest>) {
    let row = rows.iter().find(|row| row.key == key);
    let found = scopes.iter().find_map(|scope| {
        let chat = scope.state.sessions.values().find(|chat| scope.project.scope().chat_key(chat.id) == key)?;
        Some((scope, chat))
    });
    let Some((scope, chat)) = found else { return Default::default() };
    let (page, load) = match now(source.chat_messages(scope.project.scope(), chat.id, PageRequest::OPEN)) {
        Ok(page) => (page, Load::Ready),
        Err(error) if error.is::<crate::data::StillLoading>() => (Default::default(), Load::Loading),
        Err(error) => (Default::default(), Load::Failed(format!("{error:#}"))),
    };
    let (items, keys) = crate::workspace::chat::transcript::build::rows(&page.messages);
    let worktree = scope.state.worktree_of(chat);
    let (state, offline) = match row {
        _ if scope.computer.as_ref() == crate::data::LOCAL => ("This computer", false),
        Some(row) if row.offline => ("Offline", true),
        _ => ("Paired", false),
    };
    let computer = row.map(|row| row.computer.clone()).unwrap_or_default();
    let mut environment = vec![DetailRow { warn: offline, ..DetailRow::plain(&crate::icons::COMPUTER, computer, state) }];
    if !scope.project.name.is_empty() {
        environment.push(DetailRow::copy(&crate::icons::FOLDER_GIT, &scope.project.name, usize::MAX));
    }
    if let Some(worktree) = worktree {
        let branch = worktree.generated_branch.clone().unwrap_or_else(|| worktree.name.clone());
        environment.push(DetailRow::copy(&crate::icons::GIT_BRANCH, &branch, 34));
        environment.push(DetailRow::copy(&crate::icons::FOLDER_01, &worktree.path, 26));
    }
    let tasks = chat
        .background_tasks
        .iter()
        .map(|task| DetailRow::plain(&crate::icons::COMMAND_LINE, task.title.to_string(), elapsed(task.started_at, at)))
        .collect();
    let details = vec![
        DetailSection { title: "Environment", rows: environment, foldable: false, empty: None },
        DetailSection { title: "Background tasks", rows: tasks, foldable: true, empty: Some("Nothing running") },
    ];
    let info = ChatInfo {
        title: row.map(|row| row.title.clone()).unwrap_or_else(|| chat.display_title(&page.messages)),
        project: row.map(|row| row.project.clone()).unwrap_or_default(),
        details,
        record: Some(chat.clone()),
    };
    let pull_requests = match (worktree, chat.summary.as_ref()) {
        (Some(worktree), Some(summary)) => now(source.pull_requests(scope.project.scope()))
            .map(|snapshot| snapshot.chat_pull_requests(&worktree.path, &summary.pull_requests))
            .unwrap_or_default(),
        _ => Vec::new(),
    };
    let open = OpenChat {
        key: key.to_owned(),
        items,
        running: runs.get(key).is_some(),
        thread: Thread { load, ..thread(scope, chat, page, keys, runs, at) },
    };
    (open, info, pull_requests)
}

fn thread(
    scope: &Scope,
    chat: &crate::data::Chat,
    page: crate::data::MessagePage,
    keys: Vec<String>,
    runs: &ChatRuns,
    at: Millis,
) -> Thread {
    let key = scope.project.scope().chat_key(chat.id);
    Thread {
        load: Load::Ready,
        scope: Some(scope.project.scope()),
        chat_id: chat.id,
        has_more: page.has_more,
        total: page.total,
        messages: page.messages,
        keys,
        run: runs.get(&key).cloned(),
        subchats: crate::workspace::chat::transcript::build::subchats(&scope.project.scope(), &scope.state, chat.id, runs),
        at,
    }
}
