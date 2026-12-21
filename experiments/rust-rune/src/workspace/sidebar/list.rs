//! The sidebar's lists from domain data through the shared rules: a port of `scopeChats`, `mergeScopeChats` and
//! `runKeys` (`apps/desktop/app/src/lib/sidebar-scopes.ts`) on `logic::lists` (listing, pins, order, Done, Subchat
//! families) and `logic::marks`.
//!
//! Without grouping the list is every scope's pinned Chats (Chats homes first), then every scope's unpinned Chats
//! merged by the Chat order, each Subchat under its topmost listed ancestor (shown while the family is open). By
//! Project or by computer, each group holds its own pinned Chats first. A Done Chat is only in the Done section.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use rune::Color;

use crate::data::{
    CanvasLink, Chat, ChatRuns, ComputersSnapshot, DataFuture, DataSource, LOCAL, Millis, Outcome, Project, PullRequestSnapshot, ScopeState,
};
use crate::logic::identity::chats_home::CHATS_GROUP_LABEL;
use crate::logic::identity::project_list::project_initial;
use crate::logic::lists::chat_row::activity_ago;
use crate::logic::lists::order::{ChatOrder, FreeOrder, free_rank, order_chats};
use crate::logic::lists::pins::{DevicePins, sessions_with_pins};
use crate::logic::lists::snooze::{by_snoozed_until, is_snoozed, without_sleeping_families};
use crate::logic::lists::subchats::nest_subchats;
use crate::logic::marks::activity::Activity;
use crate::logic::marks::{ChatMark, MarkInput, chat_mark};
use crate::logic::prs::blockers::{PrIcon, PrTone, pull_request_presentation, row_pull_requests};

/// One scope the sidebar lists: its Project (or Chats home), its state and its PRs.
#[derive(Clone, Debug)]
pub struct ScopeData {
    pub project: Project,
    pub state: std::sync::Arc<ScopeState>,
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
        std::sync::Arc::make_mut(&mut self.scopes[scope].state).sessions.get_mut(&id)
    }
}

/// How the list is laid out (Settings › Chat list): List, or By Project.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Grouping {
    #[default]
    None,
    Project,
}

/// What this device keeps that shapes the lists.
#[derive(Clone, Debug)]
pub struct ListPrefs {
    /// This device's pins (`milagre.chatPins`); a scope it has not pinned in yet shows the shared ones.
    pub pins: DevicePins,
    /// Computers whose Projects the list leaves out (Filters › Computers).
    pub hidden_computers: HashSet<String>,
    pub order: ChatOrder,
    /// This device's ranks for the Chats it moved (`milagre.chatFreeOrder`), read in Free order.
    pub free: FreeOrder,
    pub grouping: Grouping,
    /// The Subchat families this device opened, by the parent's key (`milagre.subchatsOpen`).
    pub open_families: HashSet<String>,
    /// The groups folded, by group id.
    pub folded: HashSet<String>,
}

impl Default for ListPrefs {
    fn default() -> Self {
        Self {
            pins: DevicePins::default(),
            hidden_computers: HashSet::new(),
            order: ChatOrder::Recent,
            free: FreeOrder::new(),
            grouping: Grouping::None,
            open_families: HashSet::new(),
            folded: HashSet::new(),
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
    pub tab_chats: Vec<String>,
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
    pub snoozed_until: Option<Millis>,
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
    pub fn represents(&self, key: &str) -> bool {
        self.key == key || self.tab_chats.iter().any(|chat| chat == key)
    }

    pub fn done(&self) -> bool {
        self.done_at.is_some()
    }
}

/// A Subchat family's disclosure on its parent row.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Family {
    pub count: usize,
    pub open: bool,
    /// A Subchat in it asks a question or waits for an approval (`subchatAsks`).
    pub asking: bool,
}

/// One line of the list.
#[derive(Clone, Debug, PartialEq)]
pub enum Entry {
    /// A Project heading, foldable.
    Group(Box<GroupHead>),
    /// "Pinned" over the pinned rows a grouped list lifts out of its Projects (`PinnedArea`).
    PinnedLabel,
    /// The room under the pinned rows of a grouped list (`mb-2`).
    PinnedGap,
    Chat {
        row: Box<Row>,
        depth: usize,
        family: Option<Family>,
    },
    /// The room a dragged Chat will take in Free order: the rows below it slide down.
    Gap,
}

impl Entry {
    /// The key the list and the tests find it by.
    pub fn key(&self) -> String {
        match self {
            Entry::Group(group) => format!("sidebar/group/{}", group.id),
            Entry::Chat { row, .. } => row.key.clone(),
            Entry::PinnedLabel => PINNED_LABEL.to_owned(),
            Entry::PinnedGap => PINNED_GAP.to_owned(),
            Entry::Gap => GAP.to_owned(),
        }
    }

    pub fn row(&self) -> Option<&Row> {
        match self {
            Entry::Chat { row, .. } => Some(row.as_ref()),
            _ => None,
        }
    }

    pub fn group(&self) -> Option<&GroupHead> {
        match self {
            Entry::Group(group) => Some(group.as_ref()),
            _ => None,
        }
    }
}

/// A Project heading in a grouped list: one per Git origin, over that Project's copies on every computer.
#[derive(Clone, Debug, PartialEq)]
pub struct GroupHead {
    pub id: String,
    pub label: String,
    /// The entries under it.
    pub count: usize,
    pub folded: bool,
    /// Every copy's computer is offline.
    pub offline: bool,
    /// The Chats heading (Chats without a Project).
    pub home: bool,
    pub initial: String,
    /// The copy More and New chat act on, the one on this computer when there is one: its scope key, its folder
    /// and whether it is on another computer.
    pub scope: String,
    pub path: String,
    pub remote: bool,
    /// Each copy's scope key, and whether a Chat in it waits for an answer.
    pub copies: Vec<(String, bool)>,
}

/// The sidebar's lists.
#[derive(Clone, Debug, Default)]
pub struct Lists {
    pub entries: Vec<Entry>,
    /// The Done section, most recently marked first.
    pub done: Vec<Row>,
    /// The Snoozed section, waking soonest first.
    pub snoozed: Vec<Row>,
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
        self.0.get(key).is_some_and(crate::data::AgentRun::asking)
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

pub(crate) fn mark_of(chat: &Chat, key: &str, runs: &ChatRuns) -> ChatMark {
    let marks = RunMarks(runs);
    let running = marks.running(key);
    chat_mark(MarkInput {
        asking: marks.asking(key),
        waiting: marks.waiting(key),
        running,
        background: !running && chat.activity(None).activity == Activity::Background,
        unread: chat.unread,
        ..MarkInput::default()
    })
}

fn row_of(data: &SidebarData, scope: usize, chat: &Chat, marks: &RunMarks, now: Millis) -> Row {
    let scope_data = &data.scopes[scope];
    let project = &scope_data.project;
    let key = project.scope().chat_key(chat.id);
    let mark = mark_of(chat, &key, marks.0);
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
        tab_chats: Vec::new(),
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
        snoozed_until: chat.snoozed_until,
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

/// The Chat `key`'s row as the list draws it, whether the list shows it now or not (a folded Subchat, a tab).
pub fn chat_row(data: &SidebarData, key: &str, now: Millis) -> Option<Row> {
    let (scope, id) = data.locate(key)?;
    let chat = data.scopes[scope].state.sessions.get(&id)?;
    Some(row_of(data, scope, chat, &RunMarks(&data.runs), now))
}

fn scope_shown(data: &ScopeData, prefs: &ListPrefs) -> bool {
    !data.project.hidden && !prefs.hidden_computers.contains(data.project.computer.as_ref())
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
    let ordered = order_chats(&listed, prefs.order, |chat| chat.sort_key());
    let mut rows: Vec<Row> = ordered.into_iter().map(|chat| row_of(data, scope, chat, marks, now)).collect();
    if prefs.order == ChatOrder::Free {
        rows.sort_by(|a, b| {
            a.pinned
                .cmp(&b.pinned)
                .reverse()
                .then_with(|| if a.pinned { std::cmp::Ordering::Equal } else { rank_of(prefs, b, now).total_cmp(&rank_of(prefs, a, now)) })
        });
    }
    rows
}

fn rank_of(prefs: &ListPrefs, row: &Row, now: Millis) -> f64 {
    free_rank(&prefs.free, &row.key, row.first_at, row.last_at, now)
}

/// `mergeScopeChats`: scopes' rows as one list, each keeping its order, interleaved by the row each has next
/// (pinned by pin order, the rest by the Chat order's time). Ties go to the earlier scope.
fn merge(scopes: &[Vec<Row>], prefs: &ListPrefs, now: Millis, pinned: bool) -> Vec<Row> {
    let time_of = |row: &Row| match prefs.order {
        ChatOrder::Created => row.first_at.or(row.last_at).unwrap_or(0) as f64,
        ChatOrder::Recent => row.last_at.unwrap_or(0) as f64,
        ChatOrder::Free => rank_of(prefs, row, now),
    };
    let before = |a: &Row, b: &Row| {
        if pinned { a.pin_order.unwrap_or(0.0) < b.pin_order.unwrap_or(0.0) } else { time_of(a) > time_of(b) }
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
fn nested(scopes: &[Vec<Row>], prefs: &ListPrefs, now: Millis, parents: &HashMap<String, String>) -> Vec<Entry> {
    let mut out: Vec<Entry> =
        merge(scopes, prefs, now, true).into_iter().map(|row| Entry::Chat { row: Box::new(row), depth: 0, family: None }).collect();
    let rest = merge(scopes, prefs, now, false);
    for group in nest_subchats(&rest, |row| row.key.clone(), |key| parents.get(key).cloned()) {
        let listed = prefs.grouping != Grouping::None;
        let open = listed && prefs.open_families.contains(&group.row.key);
        let asking = group.children.iter().any(|child| matches!(child.mark, ChatMark::Question | ChatMark::Waiting));
        let family = (listed && !group.children.is_empty()).then_some(Family { count: group.children.len(), open, asking });
        out.push(Entry::Chat { row: Box::new(group.row), depth: 0, family });
        if open {
            for (child, depth) in group.children.into_iter().zip(group.depths) {
                out.push(Entry::Chat { row: Box::new(child), depth, family: None });
            }
        }
    }
    out
}

/// The keys of a grouped list's "Pinned" label and the room under its pinned rows.
pub const PINNED_LABEL: &str = "sidebar/pinned-label";
pub const PINNED_GAP: &str = "sidebar/pinned-gap";
pub const GAP: &str = "sidebar/gap";

/// The one Chats heading over every computer's Chats home (`CHATS_GROUP_KEY`).
pub const CHATS_GROUP_ID: &str = "chats";

fn group_head(data: &SidebarData, scope: usize, rows: &[Row]) -> GroupHead {
    let project = &data.scopes[scope].project;
    let home = project.is_chats_home();
    let label = if home { CHATS_GROUP_LABEL.to_owned() } else { project.name.to_string() };
    let id = match project.origin.as_deref() {
        _ if home => CHATS_GROUP_ID.to_owned(),
        Some(origin) => origin.to_owned(),
        None => project.scope().as_str().to_owned(),
    };
    let key = project.scope().as_str().to_owned();
    let asking = rows.iter().any(|row| matches!(row.mark, ChatMark::Question | ChatMark::Waiting));
    GroupHead {
        id: format!("project:{id}"),
        label,
        count: 0,
        folded: false,
        offline: data.computers.is_offline(&project.computer),
        home,
        initial: project_initial(&project.name),
        scope: key.clone(),
        path: project.path.to_string(),
        remote: project.computer.as_ref() != LOCAL,
        copies: vec![(key, asking)],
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
    let asleep = |row: &Row| is_snoozed(row.snoozed_until, row.done(), false, now);
    let flat: Vec<Row> = all.iter().flat_map(|(_, rows)| rows.iter().cloned()).collect();
    let awake_families = without_sleeping_families(&flat, |row| row.key.clone(), |row| row.parent.clone(), asleep);
    let kept: HashSet<&str> = awake_families.iter().map(|row| row.key.as_str()).collect();
    let mut snoozed: Vec<Row> = awake_families.iter().filter(|row| asleep(row)).cloned().collect();
    snoozed.sort_by(|a, b| by_snoozed_until(a.snoozed_until, b.snoozed_until));
    let hidden: HashSet<String> =
        flat.iter().filter(|row| asleep(row) || !kept.contains(row.key.as_str())).map(|row| row.key.clone()).collect();
    let live: Vec<(usize, Vec<Row>)> = all
        .into_iter()
        .map(|(ix, mut rows)| {
            rows.retain(|row| !row.done() && !hidden.contains(&row.key));
            rows = super::fold::worktree_rows(&data.scopes[ix], rows);
            (ix, rows)
        })
        .collect();
    let parents: HashMap<String, String> = data
        .scopes
        .iter()
        .flat_map(|scope| {
            let key = scope.project.scope();
            scope.state.sessions.values().filter_map(move |chat| Some((key.chat_key(chat.id), key.chat_key(chat.parent?))))
        })
        .collect();
    if prefs.grouping == Grouping::None {
        let rows: Vec<Vec<Row>> = live.into_iter().map(|(_, rows)| rows).collect();
        return Lists { entries: nested(&rows, prefs, now, &parents), done, snoozed };
    }
    let all_rows: Vec<Vec<Row>> = live.iter().map(|(_, rows)| rows.clone()).collect();
    let pinned = merge(&all_rows, prefs, now, true);
    let mut entries = Vec::new();
    if !pinned.is_empty() {
        entries.push(Entry::PinnedLabel);
        entries.extend(pinned.into_iter().map(|row| Entry::Chat { row: Box::new(row), depth: 0, family: None }));
        entries.push(Entry::PinnedGap);
    }
    let mut groups: Vec<(GroupHead, Vec<Vec<Row>>)> = Vec::new();
    for (ix, rows) in live {
        let head = group_head(data, ix, &rows);
        push_group(&mut groups, head, rows.into_iter().filter(|row| !row.pinned).collect());
    }
    for (mut head, scopes) in groups {
        let inner = nested(&scopes, prefs, now, &parents);
        head.count = inner.len();
        if head.count == 0 {
            continue;
        }
        head.folded = prefs.folded.contains(&head.id);
        let folded = head.folded;
        entries.push(Entry::Group(Box::new(head)));
        if !folded {
            entries.extend(inner);
        }
    }
    Lists { entries, done, snoozed }
}

fn push_group(groups: &mut Vec<(GroupHead, Vec<Vec<Row>>)>, head: GroupHead, rows: Vec<Row>) {
    let Some((group, scopes)) = groups.iter_mut().find(|(group, _)| group.id == head.id) else {
        groups.push((head, vec![rows]));
        return;
    };
    group.offline &= head.offline;
    if group.remote && !head.remote {
        group.scope.clone_from(&head.scope);
        group.path.clone_from(&head.path);
        group.remote = false;
    }
    group.copies.extend(head.copies);
    scopes.push(rows);
}
