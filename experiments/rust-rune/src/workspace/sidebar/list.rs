//! The sidebar's lists from domain data through the shared rules: a port of `scopeChats`, `mergeScopeChats`,
//! `runKeys` and `searchSidebarChats` (`apps/desktop/app/src/lib/sidebar-scopes.ts`, `lib/sidebar-search.ts`) on
//! `logic::lists` (listing, pins, order, Done, Subchat families) and `logic::marks`.
//!
//! Without grouping the list is every scope's pinned Chats (Chats homes first), then every scope's unpinned Chats
//! merged by the Chat order, each Subchat under its topmost listed ancestor (shown while the family is open). By
//! Project or by computer, each group holds its own pinned Chats first. A Done Chat is only in the Done section.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use rune::Color;

use crate::data::{
    CanvasLink, Chat, ChatRuns, ComputerId, ComputersSnapshot, DataFuture, DataSource, LOCAL, Millis, Outcome, Project,
    PullRequestSnapshot, ScopeState,
};
use crate::logic::identity::chats_home::CHATS_GROUP_LABEL;
use crate::logic::identity::project_list::project_initial;
use crate::logic::lists::chat_row::activity_ago;
use crate::logic::lists::order::{ChatOrder, order_chats};
use crate::logic::lists::pins::{DevicePins, sessions_with_pins};
use crate::logic::lists::subchats::nest_subchats;
use crate::logic::marks::activity::Activity;
use crate::logic::marks::{ChatMark, MarkInput, chat_mark};
use crate::logic::prs::blockers::{PrIcon, PrTone, pull_request_presentation, row_pull_requests};

/// One scope the sidebar lists: its Project (or Chats home), its state and its PRs.
#[derive(Clone, Debug)]
pub struct ScopeData {
    pub project: Project,
    pub state: ScopeState,
    pub pull_requests: PullRequestSnapshot,
}

/// Everything the sidebar reads through the [`DataSource`]. The sidebar applies its own writes to it at once.
#[derive(Clone, Debug, Default)]
pub struct SidebarData {
    pub computers: ComputersSnapshot,
    /// Every scope, hidden Projects included, each computer's in its recent order.
    pub scopes: Vec<ScopeData>,
    /// Every reachable computer's runs, by qualified Chat key.
    pub runs: ChatRuns,
    /// The canvas Links (`canvas:links`).
    pub links: Vec<CanvasLink>,
}

impl SidebarData {
    /// Reads the computers, each one's recent Projects with their state and PRs, and each one's runs. A scope whose
    /// state can't be read is left out; a computer that does not answer has no runs.
    pub fn load(source: Arc<dyn DataSource>) -> DataFuture<SidebarData> {
        Box::pin(async move {
            let computers = source.computers().await?;
            let mut scopes = Vec::new();
            let mut runs = Vec::new();
            for computer in computers.ids() {
                for project in source.recent_projects(computer.clone()).await.unwrap_or_default() {
                    let Ok(read) = source.read_state(project.scope()).await else { continue };
                    let pull_requests = source.pull_requests(project.scope()).await.unwrap_or_default();
                    scopes.push(ScopeData { project, state: read.state, pull_requests });
                }
                if let Ok(computer_runs) = source.chat_runs(computer).await {
                    runs.push(computer_runs);
                }
            }
            Ok(SidebarData { computers, scopes, runs: ChatRuns::merge(runs), links: Vec::new() })
        })
    }

    /// The scope index and Chat id a key names.
    pub fn locate(&self, key: &str) -> Option<(usize, u64)> {
        let (scope, id) = key.rsplit_once('#')?;
        let id = id.parse().ok()?;
        let at = self.scopes.iter().position(|data| data.project.scope().as_str() == scope)?;
        self.scopes[at].state.sessions.contains_key(&id).then_some((at, id))
    }

    pub fn chat(&self, key: &str) -> Option<&Chat> {
        let (scope, id) = self.locate(key)?;
        self.scopes[scope].state.sessions.get(&id)
    }

    pub fn chat_mut(&mut self, key: &str) -> Option<&mut Chat> {
        let (scope, id) = self.locate(key)?;
        self.scopes[scope].state.sessions.get_mut(&id)
    }
}

/// How the list is grouped (Filters › Group by).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Grouping {
    #[default]
    None,
    Project,
    Computer,
}

/// What this device keeps that shapes the lists.
#[derive(Clone, Debug)]
pub struct ListPrefs {
    /// This device's pins (`milagre.chatPins`); a scope it has not pinned in yet shows the shared ones.
    pub pins: DevicePins,
    /// Computers whose Projects the list leaves out (Filters › Computers).
    pub hidden_computers: HashSet<String>,
    /// Hidden Projects show, dimmed (Filters › Show hidden Projects).
    pub show_hidden: bool,
    pub order: ChatOrder,
    pub grouping: Grouping,
    /// The Subchat families this device opened, by the parent's key (`milagre.subchatsOpen`).
    pub open_families: HashSet<String>,
    /// The groups folded, by group id.
    pub folded: HashSet<String>,
    /// The search field's text.
    pub query: String,
}

impl Default for ListPrefs {
    fn default() -> Self {
        Self {
            pins: DevicePins::default(),
            hidden_computers: HashSet::new(),
            show_hidden: false,
            order: ChatOrder::Recent,
            grouping: Grouping::None,
            open_families: HashSet::new(),
            folded: HashSet::new(),
            query: String::new(),
        }
    }
}

/// A PR badge on a row: its number, glyph, tone and spoken description.
#[derive(Clone, Debug, PartialEq)]
pub struct PrBadge {
    pub number: Option<u32>,
    pub icon: PrIcon,
    pub tone: PrTone,
    pub description: String,
}

/// One Chat as a row draws it.
#[derive(Clone, Debug, PartialEq)]
pub struct Row {
    /// `<scope>#<id>`.
    pub key: String,
    pub scope: usize,
    pub id: u64,
    /// The parent's key, for a Subchat.
    pub parent: Option<String>,
    pub title: String,
    pub project: String,
    pub initial: String,
    pub tile: Option<Color>,
    pub chats_home: bool,
    /// No Git: a Chats home or a plain folder (no branch, path, Finder or editor).
    pub gitless: bool,
    pub computer: String,
    pub remote: bool,
    pub offline: bool,
    /// In a hidden Project, shown because Filters asks.
    pub hidden: bool,
    pub mark: ChatMark,
    pub failed: bool,
    pub unread: bool,
    pub pinned: bool,
    pub pin_order: Option<f64>,
    pub done_at: Option<Millis>,
    pub first_at: Option<Millis>,
    pub last_at: Option<Millis>,
    /// How long ago its last message was ("3w").
    pub age: String,
    pub branch: Option<String>,
    pub path: Option<String>,
    pub diff: Option<(u64, u64)>,
    pub linear: Option<String>,
    pub prs: Vec<PrBadge>,
}

impl Row {
    pub fn done(&self) -> bool {
        self.done_at.is_some()
    }
}

/// A Subchat family's disclosure on its parent row.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Family {
    pub count: usize,
    pub open: bool,
}

/// One line of the list.
#[derive(Clone, Debug, PartialEq)]
pub enum Entry {
    /// A Project or computer heading, foldable.
    Group {
        id: String,
        label: String,
        count: usize,
        folded: bool,
        offline: bool,
    },
    Chat {
        row: Box<Row>,
        depth: usize,
        family: Option<Family>,
    },
}

impl Entry {
    /// The key the list and the tests find it by.
    pub fn key(&self) -> String {
        match self {
            Entry::Group { id, .. } => format!("sidebar/group/{id}"),
            Entry::Chat { row, .. } => row.key.clone(),
        }
    }

    pub fn row(&self) -> Option<&Row> {
        match self {
            Entry::Chat { row, .. } => Some(row.as_ref()),
            Entry::Group { .. } => None,
        }
    }
}

/// The sidebar's lists.
#[derive(Clone, Debug, Default)]
pub struct Lists {
    pub entries: Vec<Entry>,
    /// The Done section, most recently marked first.
    pub done: Vec<Row>,
    /// A search is on and matches nothing.
    pub no_match: bool,
}

struct RunMarks<'a>(&'a ChatRuns);

impl RunMarks<'_> {
    fn running(&self, key: &str) -> bool {
        self.0.get(key).is_some()
    }

    fn waiting(&self, key: &str) -> bool {
        self.0.get(key).is_some_and(|run| run.waiting())
    }

    fn asking(&self, key: &str) -> bool {
        self.0.get(key).is_some_and(|run| run.approvals.is_empty() && !run.questions.is_empty())
    }
}

fn badges(data: &ScopeData, chat: &Chat, folder: Option<&str>) -> Vec<PrBadge> {
    let refs = chat.summary.as_ref().map(|summary| summary.pull_requests.as_slice()).unwrap_or_default();
    let prs = data.pull_requests.chat_pull_requests(folder.unwrap_or_default(), refs);
    row_pull_requests(&prs)
        .iter()
        .map(|pr| {
            let look = pull_request_presentation(pr);
            PrBadge { number: pr.number, icon: look.icon, tone: look.tone, description: look.description }
        })
        .collect()
}

fn row_of(data: &SidebarData, scope: usize, chat: &Chat, marks: &RunMarks, now: Millis) -> Row {
    let scope_data = &data.scopes[scope];
    let project = &scope_data.project;
    let key = project.scope().chat_key(chat.id);
    let running = marks.running(&key);
    let activity = chat.activity(None);
    let mark = chat_mark(MarkInput {
        asking: marks.asking(&key),
        waiting: marks.waiting(&key),
        running,
        background: !running && activity.activity == Activity::Background,
        unread: chat.unread,
        ..MarkInput::default()
    });
    let worktree = scope_data.state.worktree_of(chat);
    let gitless = project.is_chats_home() || !project.git;
    let summary = chat.summary.as_ref();
    let last_at = summary.and_then(|summary| summary.last_at);
    let path = worktree.map(|worktree| worktree.path.to_string());
    let computer = project.computer.as_ref();
    Row {
        parent: chat.parent.map(|parent| project.scope().chat_key(parent)),
        scope,
        id: chat.id,
        title: chat.display_title(&[]),
        project: if project.is_chats_home() { CHATS_GROUP_LABEL.to_owned() } else { project.name.to_string() },
        initial: project_initial(&project.name),
        tile: project.tile.and_then(|tile| rune::color::hex(&tile.to_hex())),
        chats_home: project.is_chats_home(),
        gitless,
        computer: data.computers.name_of(computer).to_string(),
        remote: computer != LOCAL,
        offline: data.computers.is_offline(computer),
        hidden: project.hidden,
        mark,
        failed: chat.last_outcome() == Some(Outcome::Failed),
        unread: chat.unread,
        pinned: chat.pinned,
        pin_order: chat.pin_order,
        done_at: chat.done_at,
        first_at: summary.and_then(|summary| summary.first_at),
        last_at,
        age: activity_ago(last_at.unwrap_or(0) as f64, now as f64),
        branch: (!gitless).then(|| worktree.map(|w| w.generated_branch.clone().unwrap_or_else(|| w.name.clone()).to_string())).flatten(),
        path: (!gitless).then_some(path.clone()).flatten(),
        diff: worktree.and_then(|w| w.diff.as_ref()).map(|diff| (diff.added, diff.removed)),
        linear: worktree
            .and_then(|w| w.linear_issue.clone())
            .or_else(|| summary.and_then(|s| s.linear_issue.clone()))
            .map(|k| k.to_string()),
        prs: badges(scope_data, chat, path.as_deref()),
        key,
    }
}

fn scope_shown(data: &ScopeData, prefs: &ListPrefs) -> bool {
    (!data.project.hidden || prefs.show_hidden) && !prefs.hidden_computers.contains(data.project.computer.as_ref())
}

/// `scopeChats`: a scope's listed Chats (this device's pins in place, archived ones and empty starters out) in the
/// Chat order.
fn scope_rows(data: &SidebarData, scope: usize, prefs: &ListPrefs, marks: &RunMarks, now: Millis) -> Vec<Row> {
    let scope_data = &data.scopes[scope];
    let key = scope_data.project.scope();
    let pinned = sessions_with_pins(&scope_data.state.sessions, key.as_str(), &prefs.pins);
    let sessions = pinned.as_ref().unwrap_or(&scope_data.state.sessions);
    let listed: Vec<&Chat> = sessions
        .values()
        .filter(|chat| !chat.archived)
        .filter(|chat| {
            let at = key.chat_key(chat.id);
            chat.is_listed(marks.waiting(&at) || marks.asking(&at))
        })
        .collect();
    order_chats(&listed, prefs.order, |chat| chat.sort_key()).into_iter().map(|chat| row_of(data, scope, chat, marks, now)).collect()
}

/// `mergeScopeChats`: scopes' rows as one list, each keeping its order, interleaved by the row each has next
/// (pinned by pin order, the rest by the Chat order's time). Ties go to the earlier scope.
fn merge(scopes: &[Vec<Row>], order: ChatOrder, pinned: bool) -> Vec<Row> {
    let time_of = |row: &Row| match order {
        ChatOrder::Created => row.first_at.or(row.last_at),
        ChatOrder::Recent => row.last_at,
    };
    let before = |a: &Row, b: &Row| {
        if pinned { a.pin_order.unwrap_or(0.0) < b.pin_order.unwrap_or(0.0) } else { time_of(a).unwrap_or(0) > time_of(b).unwrap_or(0) }
    };
    let queues: Vec<Vec<&Row>> = scopes.iter().map(|rows| rows.iter().filter(|row| row.pinned == pinned).collect()).collect();
    let mut at = vec![0; queues.len()];
    let mut merged = Vec::new();
    loop {
        let mut best: Option<usize> = None;
        for (ix, queue) in queues.iter().enumerate() {
            let Some(row) = queue.get(at[ix]) else { continue };
            if best.is_none_or(|best| before(row, queues[best][at[best]])) {
                best = Some(ix);
            }
        }
        let Some(ix) = best else { break };
        merged.push(queues[ix][at[ix]].clone());
        at[ix] += 1;
    }
    merged
}

/// Pinned rows flat, then the rest with Subchats nested under their topmost listed ancestor.
fn nested(scopes: &[Vec<Row>], prefs: &ListPrefs, parents: &HashMap<String, String>) -> Vec<Entry> {
    let mut out: Vec<Entry> =
        merge(scopes, prefs.order, true).into_iter().map(|row| Entry::Chat { row: Box::new(row), depth: 0, family: None }).collect();
    let rest = merge(scopes, prefs.order, false);
    for group in nest_subchats(&rest, |row| row.key.clone(), |key| parents.get(key).cloned()) {
        let open = prefs.open_families.contains(&group.row.key);
        let family = (!group.children.is_empty()).then_some(Family { count: group.children.len(), open });
        out.push(Entry::Chat { row: Box::new(group.row), depth: 0, family });
        if open {
            for (child, depth) in group.children.into_iter().zip(group.depths) {
                out.push(Entry::Chat { row: Box::new(child), depth, family: None });
            }
        }
    }
    out
}

fn search(scopes: &[Vec<Row>], prefs: &ListPrefs) -> Vec<Entry> {
    let needle = prefs.query.trim().to_lowercase();
    let has = |text: &str| text.to_lowercase().contains(&needle);
    let matched: Vec<Vec<Row>> = scopes
        .iter()
        .map(|rows| {
            rows.iter()
                .filter(|row| has(&row.project) || has(&row.title) || row.branch.as_deref().is_some_and(has))
                .cloned()
                .map(|row| Row { parent: None, ..row })
                .collect()
        })
        .collect();
    [true, false]
        .into_iter()
        .flat_map(|pinned| merge(&matched, prefs.order, pinned))
        .map(|row| Entry::Chat { row: Box::new(row), depth: 0, family: None })
        .collect()
}

fn group_id(data: &SidebarData, scope: usize, grouping: Grouping) -> (String, String, bool) {
    let project = &data.scopes[scope].project;
    match grouping {
        Grouping::Computer => {
            let id = project.computer.to_string();
            (format!("computer:{id}"), data.computers.name_of(&id).to_string(), data.computers.is_offline(&id))
        }
        _ => {
            let label = if project.is_chats_home() { CHATS_GROUP_LABEL.to_owned() } else { project.name.to_string() };
            let id = project.origin.as_deref().map(str::to_owned).unwrap_or_else(|| project.scope().as_str().to_owned());
            (format!("project:{id}"), label, data.computers.is_offline(&project.computer))
        }
    }
}

/// The sidebar's lists: the entries (headings, rows, open Subchats) and the Done section.
pub fn lists(data: &SidebarData, prefs: &ListPrefs, now: Millis) -> Lists {
    let marks = RunMarks(&data.runs);
    let mut order: Vec<usize> = (0..data.scopes.len()).filter(|ix| scope_shown(&data.scopes[*ix], prefs)).collect();
    order.sort_by_key(|ix| !data.scopes[*ix].project.is_chats_home());
    let all: Vec<(usize, Vec<Row>)> = order.iter().map(|ix| (*ix, scope_rows(data, *ix, prefs, &marks, now))).collect();
    let mut done: Vec<Row> = all.iter().flat_map(|(_, rows)| rows.iter().filter(|row| row.done()).cloned()).collect();
    done.sort_by(|a, b| crate::logic::lists::done::by_done_at(a.done_at, b.done_at));
    let live: Vec<(usize, Vec<Row>)> =
        all.into_iter().map(|(ix, rows)| (ix, rows.into_iter().filter(|row| !row.done()).collect())).collect();
    let parents: HashMap<String, String> = data
        .scopes
        .iter()
        .flat_map(|scope| {
            let key = scope.project.scope();
            scope.state.sessions.values().filter_map(move |chat| Some((key.chat_key(chat.id), key.chat_key(chat.parent?))))
        })
        .collect();
    if !prefs.query.trim().is_empty() {
        let rows: Vec<Vec<Row>> = live.into_iter().map(|(_, rows)| rows).collect();
        let entries = search(&rows, prefs);
        return Lists { no_match: entries.is_empty(), entries, done };
    }
    if prefs.grouping == Grouping::None {
        let rows: Vec<Vec<Row>> = live.into_iter().map(|(_, rows)| rows).collect();
        return Lists { entries: nested(&rows, prefs, &parents), done, no_match: false };
    }
    let mut groups: Vec<(String, String, bool, Vec<Vec<Row>>)> = Vec::new();
    if prefs.grouping == Grouping::Computer {
        let rank: HashMap<ComputerId, usize> = data.computers.ids().into_iter().enumerate().map(|(at, id)| (id, at)).collect();
        let mut sorted = live.clone();
        sorted.sort_by_key(|(ix, _)| rank.get(&data.scopes[*ix].project.computer).copied().unwrap_or(usize::MAX));
        for (ix, rows) in sorted {
            push_group(&mut groups, group_id(data, ix, prefs.grouping), rows);
        }
    } else {
        for (ix, rows) in live {
            push_group(&mut groups, group_id(data, ix, prefs.grouping), rows);
        }
    }
    let mut entries = Vec::new();
    for (id, label, offline, scopes) in groups {
        let inner = nested(&scopes, prefs, &parents);
        let count = inner.len();
        if count == 0 {
            continue;
        }
        let folded = prefs.folded.contains(&id);
        entries.push(Entry::Group { id, label, count, folded, offline });
        if !folded {
            entries.extend(inner);
        }
    }
    Lists { entries, done, no_match: false }
}

type Group = (String, String, bool, Vec<Vec<Row>>);

fn push_group(groups: &mut Vec<Group>, (id, label, offline): (String, String, bool), rows: Vec<Row>) {
    match groups.iter_mut().find(|group| group.0 == id) {
        Some(group) => group.3.push(rows),
        None => groups.push((id, label, offline, vec![rows])),
    }
}
