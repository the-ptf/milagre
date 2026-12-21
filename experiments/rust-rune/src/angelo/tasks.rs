//! Angelo's tasks as the board, the side panel and the sidebar row read them (`lib/orchestrator-board.ts`): each
//! task's card from its own state before it has a Chat, else from its Chat in the sidebar's data, its run, its PRs
//! and how the owner placed it (`boardColumn`), with the line under its title, its status mark and, on Done, the time
//! left before its Chat is archived. A task the router is still reading is left out (`listed`).

use super::Task;
use crate::app::State;
use crate::data::{AgentRun, Chat, LOCAL, Millis, PrState};
use crate::logic::activity::subchat_states::{SubchatInput, SubchatKind, subchat_state};
use crate::logic::lists::done::{DoneChat, done_countdown};
use crate::logic::marks::activity::Activity;
use crate::logic::prs::blockers::{Checks, row_pull_requests};
use crate::workspace::sidebar::list::ScopeData;

/// Done starts folded and shows this many rows until the owner asks for all of them (`DONE_PREVIEW`).
pub const DONE_PREVIEW: usize = 8;

/// A board column (`BoardColumn`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Column {
    Running,
    Needs,
    Review,
    Done,
}

impl Column {
    /// Left to right, as the board and the side panel's sections show them (`COLUMNS`).
    pub const ALL: [Column; 4] = [Column::Running, Column::Needs, Column::Review, Column::Done];

    pub fn id(self) -> &'static str {
        match self {
            Column::Running => "running",
            Column::Needs => "needs",
            Column::Review => "review",
            Column::Done => "done",
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Column::Running => "Running",
            Column::Needs => "Needs you",
            Column::Review => "In review",
            Column::Done => "Done",
        }
    }

    pub fn from_id(id: &str) -> Option<Column> {
        Column::ALL.into_iter().find(|column| column.id() == id)
    }
}

/// What a card is, and so which actions it carries (`TaskCardKind`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    /// The router is still placing it, or it counts down to its start.
    Deciding,
    PickProject,
    Answer,
    Failed,
    Chat,
}

/// The state of a task Chat's PRs as one (`BoardPullRequest`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PullRequest {
    Open,
    Merged,
    Closed,
}

/// How a PR mark reads (`BoardPullRequestMark`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PrIcon {
    Merged,
    Closed,
    Draft,
    Failed,
    Checking,
    Passed,
    Open,
}

/// `PR_TONES[tone]`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tone {
    Ink3,
    Green,
    Orange,
    Red,
    Purple,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PrMark {
    pub icon: PrIcon,
    pub tone: Tone,
    pub label: String,
}

/// How a card's status mark reads (`StatusMark`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Mark {
    Spinner,
    Waiting,
    Failed,
    Pr(PrMark),
    /// In review with its PR open, before the PR was read.
    Open,
    Merged,
    Done,
}

/// One task's card.
#[derive(Clone, Debug, PartialEq)]
pub struct Card {
    pub task: Task,
    pub id: String,
    pub title: String,
    pub column: Column,
    pub kind: Kind,
    pub mark: Mark,
    /// Its Chat, when it has one.
    pub key: Option<String>,
    pub project: Option<String>,
    pub detail: String,
    pub computer: Option<String>,
    pub created_at: Millis,
    /// Its Chat's live turn.
    pub run: bool,
    pub state: Option<SubchatKind>,
    pub pull_request: Option<PullRequest>,
    pub merge: Option<super::thread_tasks::MergeTarget>,
    /// What its Chat waits on the owner for, unless autopilot answers it (`ask`).
    pub ask: Option<super::queue::Ask>,
    pub in_sidebar: bool,
    /// On Done, the time left before its Chat is archived ("21:14").
    pub countdown: Option<String>,
}

impl Card {
    /// Its Chat waits on the owner, or it failed (`failed`).
    pub fn failed(&self) -> bool {
        self.kind == Kind::Failed || self.state == Some(SubchatKind::Failed)
    }
}

/// `sinceLabel`.
pub fn since_label(at: Millis, now: Millis) -> String {
    let minutes = (now - at).max(0) / 60_000;
    match minutes {
        0 => "now".into(),
        1..60 => format!("{minutes}m"),
        _ if minutes / 60 < 24 => format!("{}h", minutes / 60),
        _ => format!("{}d", minutes / 60 / 24),
    }
}

/// `startLabel(task, now, verb)`: "Starts in 8 s", or "Waiting for you" without a start time.
pub fn start_label(task: &Task, now: Millis, verb: &str) -> String {
    task.start_at.map_or_else(|| "Waiting for you".into(), |at| format!("{verb} {} s", ((at - now) as f64 / 1000.0).ceil().max(1.0)))
}

fn before_chat(task: &Task, now: Millis) -> Option<(Kind, Column, String)> {
    Some(match task.state.as_str() {
        "routing" => (Kind::Deciding, Column::Running, "Picking the Project, model and account\u{2026}".into()),
        "waiting" => (Kind::Deciding, Column::Running, start_label(task, now, "Starts in")),
        "needs-answer" => (
            Kind::Answer,
            Column::Needs,
            task.question.as_ref().map_or_else(|| "It has a question for you".into(), |question| question.text.clone()),
        ),
        "needs-project" => (Kind::PickProject, Column::Needs, "Which Project is this for?".into()),
        "failed" => (Kind::Failed, Column::Needs, task.error.clone().unwrap_or_else(|| "Couldn't start this task".into())),
        _ => return None,
    })
}

/// `pullRequestState`: an open PR wins, then a merged one; recorded PRs not read yet count as open.
pub fn pull_request_state(states: &[PrState], recorded: usize) -> Option<PullRequest> {
    if states.contains(&PrState::Open) {
        Some(PullRequest::Open)
    } else if states.contains(&PrState::Merged) {
        Some(PullRequest::Merged)
    } else if states.contains(&PrState::Closed) {
        Some(PullRequest::Closed)
    } else {
        (states.is_empty() && recorded > 0).then_some(PullRequest::Open)
    }
}

/// `boardPullRequestMark`: the PR the sidebar row lists first, by state and CI.
pub fn pull_request_mark(prs: &[crate::data::PullRequest]) -> Option<PrMark> {
    let pr = row_pull_requests(prs).into_iter().next()?;
    let number = pr.number.map_or_else(String::new, |n| n.to_string());
    let name = format!("Pull request #{number}");
    let (icon, tone, label) = match pr.state {
        PrState::Merged => (PrIcon::Merged, Tone::Purple, format!("{name} merged")),
        PrState::Closed => (PrIcon::Closed, Tone::Ink3, format!("{name} closed without merging")),
        _ if pr.is_draft => (PrIcon::Draft, Tone::Ink3, format!("Draft pull request #{number}")),
        _ if pr.checks == Some(Checks::Failed) => (PrIcon::Failed, Tone::Red, format!("{name} open, CI failed")),
        _ if pr.checks == Some(Checks::Running) => (PrIcon::Checking, Tone::Orange, format!("{name} open, checks running")),
        _ if pr.checks == Some(Checks::Passed) => (PrIcon::Passed, Tone::Green, format!("{name} open, checks passed")),

        _ => (PrIcon::Open, Tone::Green, format!("{name} open")),
    };
    Some(PrMark { icon, tone, label })
}

/// `taskOutcomeDetail`.
pub fn outcome_detail(outcome: &str, pull_request: Option<PullRequest>) -> Option<&'static str> {
    match (outcome, pull_request) {
        ("reply", _) => None,
        (_, Some(PullRequest::Closed)) => Some("The PR was closed without merging. Reopen it or create a replacement."),
        (_, None) => Some("Required outcome missing: no PR verified. Open the Chat to finish it."),
        ("merged", Some(PullRequest::Open)) => Some("Waiting for the PR to merge."),
        _ => None,
    }
}

/// What `boardColumn` reads.
#[derive(Clone, Copy, Debug, Default)]
pub struct ColumnInput<'a> {
    pub done: bool,
    pub needs_you: bool,
    pub pull_request: Option<PullRequest>,
    pub finished: bool,
    pub active: bool,
    pub outcome: &'a str,
    pub placed: Option<Column>,
}

/// `boardColumn`: where the owner placed it by hand, then whether it needs them, runs, is Done, or waits on its
/// required outcome.
pub fn board_column(input: ColumnInput<'_>) -> Column {
    if let Some(placed) = input.placed {
        return placed;
    }
    if input.needs_you {
        return Column::Needs;
    }
    if input.active {
        return Column::Running;
    }
    if input.done {
        return Column::Done;
    }
    if input.outcome == "reply" {
        return if input.finished { Column::Done } else { Column::Running };
    }
    match input.pull_request {
        Some(PullRequest::Merged) => Column::Done,
        Some(PullRequest::Closed) => Column::Needs,
        Some(PullRequest::Open) => {
            if input.outcome == "merged" {
                Column::Review
            } else {
                Column::Done
            }
        }
        None if input.finished => Column::Needs,
        None => Column::Running,
    }
}

/// `placedColumn`: the column the owner moved its Chat to, until its next turn; Done is the Chat's own Done mark.
fn placed_column(chat: &Chat) -> Option<Column> {
    let column = Column::from_id(chat.orchestrator.as_ref()?.column.as_deref()?)?;
    (column != Column::Done && !chat.archived).then_some(column)
}

/// `taskBlockedText`.
pub(super) fn blocked_text(chat: &Chat, running: bool) -> Option<String> {
    if running || chat.done_at.is_some() || chat.archived {
        return None;
    }
    let reason = chat.orchestrator.as_ref()?.blocked.as_deref()?.split_whitespace().collect::<Vec<_>>().join(" ");
    (!reason.is_empty()).then(|| format!("Blocked: {}", reason.chars().take(300).collect::<String>()))
}

/// `autopilotPending`: the autopilot answer waiting out its veto window for a request the run still has open.
fn autopilot_pending<'a>(task: &'a Task, run: Option<&AgentRun>, now: Millis) -> Option<&'a super::snapshot::Answered> {
    let run = run?;
    let waiting: Vec<&str> = run
        .approvals
        .iter()
        .map(|request| &*request.request_id)
        .chain(run.questions.iter().map(|request| &*request.request_id))
        .filter(|id| !run.answered.contains_key(*id))
        .collect();
    let entry = task.answered.iter().rev().find(|entry| waiting.contains(&entry.request_id.as_str()))?;
    (entry.decision == "vetoed" && entry.until.is_some_and(|until| until > now)).then_some(entry)
}

/// `taskLimitText`.
fn limit_text(task: &Task, now: Millis) -> Option<String> {
    let limit = task.limit.as_ref()?;
    let provider = crate::data::Provider::from_id(&limit.provider)?;
    let usage = crate::logic::usage::limit::UsageLimit { provider, account_id: None, resets_at: limit.resets_at.clone() };
    let headline = crate::logic::usage::limit::limit_headline(&usage, now, &crate::logic::usage::time::SystemZone, "");
    Some(format!("{}. {}", headline.title, headline.detail))
}

impl State {
    /// The task's Project, as the sidebar's data has it.
    pub fn task_scope(&self, task: &Task) -> Option<&ScopeData> {
        let computer = task.remote.as_deref().unwrap_or(LOCAL);
        let path = task.project.as_deref()?;
        self.sidebar.data.scopes.iter().find(|scope| &*scope.project.computer == computer && &*scope.project.path == path)
    }

    /// The task's Chat key, once it has a Chat (`taskChatKey`).
    pub fn task_chat_key(&self, task: &Task) -> Option<String> {
        let scope = self.task_scope(task)?;
        Some(scope.project.scope().chat_key(task.session?))
    }

    /// The Project's name, from Angelo's Projects, then the sidebar's, then the folder's (`projectName`).
    pub fn angelo_project_name(&self, path: Option<&str>) -> String {
        let Some(path) = path else { return String::new() };
        if let Some((_, name)) = self.angelo.projects.iter().find(|(p, _)| p == path) {
            return name.clone();
        }
        self.sidebar
            .data
            .scopes
            .iter()
            .find(|scope| &*scope.project.path == path)
            .map_or_else(|| path.rsplit('/').next().unwrap_or(path).to_string(), |scope| scope.project.name.to_string())
    }

    fn task_card(&self, task: &Task, now: Millis, retention: u32) -> Card {
        let project = task.project.as_deref().map(|path| self.angelo_project_name(Some(path)));
        let card = |kind, column, detail: String| Card {
            task: task.clone(),
            id: task.id.clone(),
            title: task.title.clone(),
            column,
            kind,
            mark: Mark::Done,
            key: None,
            project: project.clone(),
            detail,
            computer: task.computer.clone(),
            created_at: task.created_at,
            run: false,
            state: None,
            pull_request: None,
            merge: None,
            ask: None,
            in_sidebar: false,
            countdown: None,
        };
        if let Some((kind, column, detail)) = before_chat(task, now) {
            let mut early = card(kind, column, detail);
            early.mark = status_mark(&early, None);
            return early;
        }
        let scope = self.task_scope(task);
        let key = self.task_chat_key(task);
        let chat = scope.zip(task.session).and_then(|(scope, id)| scope.state.chat(id));
        let run = key.as_deref().and_then(|key| self.sidebar.data.runs.get(key));
        let input = SubchatInput {
            key: key.clone().unwrap_or_else(|| task.id.clone()),
            title: task.title.clone(),
            last_outcome: chat.and_then(Chat::last_outcome),
            run: run.map(AgentRun::subchat_run),
            ..SubchatInput::default()
        };
        let state = subchat_state(&input, now);
        let autopilot = (state.kind == SubchatKind::NeedsYou).then(|| autopilot_pending(task, run, now)).flatten();
        let limit = if run.is_some() { None } else { limit_text(task, now) };
        let blocked = chat.and_then(|chat| blocked_text(chat, run.is_some()));
        let needs_you = (state.kind == SubchatKind::NeedsYou && autopilot.is_none())
            || matches!(state.kind, SubchatKind::Failed | SubchatKind::Stopped)
            || limit.is_some()
            || blocked.is_some();
        let active = run.is_some() || chat.is_some_and(|chat| chat.activity(None).activity == Activity::Background);
        let refs = chat.and_then(|chat| chat.summary.as_ref()).map(|summary| summary.pull_requests.as_slice()).unwrap_or_default();
        let folder = scope.zip(chat).and_then(|(scope, chat)| scope.state.worktree_of(chat)).map(|worktree| worktree.path.to_string());
        let prs = match (scope, &folder) {
            (Some(scope), Some(folder)) => scope.pull_requests.chat_pull_requests(folder, refs),
            _ => Vec::new(),
        };
        let pull_request = pull_request_state(&prs.iter().map(|pr| pr.state).collect::<Vec<_>>(), refs.len());
        let summary = chat.and_then(|chat| chat.summary.as_ref());
        let finished = run.is_none()
            && (state.kind == SubchatKind::Stopped
                || (state.kind == SubchatKind::Done && summary.is_some_and(|summary| summary.last_outcome.is_some() || summary.count > 1)));
        let column = board_column(ColumnInput {
            done: chat.is_some_and(|chat| chat.done_at.is_some() || chat.archived),
            needs_you,
            pull_request,
            finished,
            active,
            outcome: &task.outcome,
            placed: chat.and_then(placed_column),
        });
        let detail = if let Some(entry) = autopilot {
            let left = ((entry.until.unwrap_or(now) - now) as f64 / 1000.0).ceil().max(1.0);
            format!("Answering for you in {left} s unless you answer first: {}", entry.summary)
        } else {
            blocked
                .clone()
                .or(limit)
                .or_else(|| {
                    (!needs_you && matches!(column, Column::Needs | Column::Review))
                        .then(|| outcome_detail(&task.outcome, pull_request).map(str::to_string))
                        .flatten()
                })
                .unwrap_or_else(|| state.detail.clone())
        };
        let countdown = (column == Column::Done)
            .then(|| chat.and_then(|chat| done_countdown(&DoneChat { done_at: chat.done_at, archived: chat.archived }, retention, now)))
            .flatten();
        let mut full = Card {
            key,
            run: run.is_some(),
            state: Some(if autopilot.is_some() {
                SubchatKind::Working
            } else if blocked.is_some() {
                SubchatKind::NeedsYou
            } else {
                state.kind
            }),
            pull_request,
            merge: folder.and_then(|cwd| {
                let pr = row_pull_requests(&prs).into_iter().next()?;
                super::thread_tasks::MergeTarget::from_pr(cwd, task.remote.as_deref(), &pr)
            }),
            ask: if autopilot.is_some() { None } else { run.and_then(super::queue::pending_ask) },
            in_sidebar: chat.is_some_and(|chat| !chat.orchestrator.as_ref().is_some_and(|mark| mark.hidden)),
            countdown,
            ..card(Kind::Chat, column, detail)
        };
        full.mark = status_mark(&full, pull_request_mark(&prs));
        full
    }

    /// Every task, the newest first (`boardCards`).
    pub fn angelo_all_cards(&self) -> Vec<Card> {
        let now = self.angelo.now();
        let retention = self.settings.store.done_retention_hours;
        let mut tasks: Vec<&Task> = self.angelo.snapshot.tasks.iter().collect();
        tasks.sort_by_key(|task| std::cmp::Reverse(task.created_at));
        tasks.into_iter().map(|task| self.task_card(task, now, retention)).collect()
    }

    /// Every task but those the router is still reading (`listed`).
    pub fn angelo_cards(&self) -> Vec<Card> {
        self.angelo_all_cards().into_iter().filter(|card| card.task.state != "routing").collect()
    }
}

/// `StatusMark`.
fn status_mark(card: &Card, pr: Option<PrMark>) -> Mark {
    if card.column == Column::Running && (card.kind == Kind::Deciding || card.run) {
        return Mark::Spinner;
    }
    if card.failed() {
        return Mark::Failed;
    }
    if card.column == Column::Needs {
        return Mark::Waiting;
    }
    if let Some(pr) = pr.filter(|_| matches!(card.column, Column::Review | Column::Done)) {
        return Mark::Pr(pr);
    }
    if card.column == Column::Review && card.pull_request == Some(PullRequest::Open) {
        return Mark::Open;
    }
    if card.pull_request == Some(PullRequest::Merged) {
        return Mark::Merged;
    }
    Mark::Done
}

/// `boardCounts`: tasks running (placing, or with a live turn) and tasks waiting on the owner.
pub fn board_counts(cards: &[Card]) -> (usize, usize) {
    let running = cards.iter().filter(|card| card.column == Column::Running && (card.kind == Kind::Deciding || card.run)).count();
    (running, cards.iter().filter(|card| card.column == Column::Needs).count())
}
