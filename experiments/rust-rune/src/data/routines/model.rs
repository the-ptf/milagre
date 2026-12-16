//! The Routines domain (WP-45): `Routine`, `RoutineRun` and `RoutineTrigger` in `packages/shared/src/model.ts` as
//! `routines:list` sends them, and what `routines:targets` and `routines:linear-options` answer. Plain data.
//!
//! A Routine's times are milliseconds since the epoch, like the rest of `data`. Another computer's Routine carries its
//! computer's id in `computer`; the TypeScript qualifies the Routine's id instead.

use super::flow::{FlowDef, FlowRun, RunEvent};
use crate::data::{Millis, Provider};

pub use crate::data::LOCAL;

/// The Linear event a trigger watches.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LinearEvent {
    LabelAdded,
    Assigned,
    State,
    Comment,
}

impl LinearEvent {
    pub const ALL: [LinearEvent; 4] = [LinearEvent::LabelAdded, LinearEvent::Assigned, LinearEvent::State, LinearEvent::Comment];

    /// The wire id.
    pub fn id(self) -> &'static str {
        match self {
            LinearEvent::LabelAdded => "label-added",
            LinearEvent::Assigned => "assigned",
            LinearEvent::State => "state",
            LinearEvent::Comment => "comment",
        }
    }

    pub fn from_id(id: &str) -> Option<LinearEvent> {
        LinearEvent::ALL.into_iter().find(|event| event.id() == id)
    }

    /// The form's When menu (`LINEAR_WHEN`).
    pub fn label(self) -> &'static str {
        match self {
            LinearEvent::LabelAdded => "Label added",
            LinearEvent::Assigned => "Assigned to me",
            LinearEvent::State => "Moved to a state",
            LinearEvent::Comment => "New comment",
        }
    }
}

/// `RoutineTrigger`: what starts a Routine.
#[derive(Clone, Debug, PartialEq)]
pub enum Trigger {
    Schedule {
        cron: String,
        timezone: String,
    },
    Linear {
        workspace: String,
        event: LinearEvent,
        team: Option<String>,
        label: Option<String>,
        state: Option<String>,
    },
    Webhook {
        hook_id: String,
        signed: bool,
    },
    /// A babysit Heartbeat: it runs on what changed on its PR.
    PullRequest {
        number: u32,
    },
}

/// Where a new Chat's Run works.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Workspace {
    Worktree,
    Project,
}

/// `RoutineTarget`.
#[derive(Clone, Debug, PartialEq)]
pub enum Target {
    /// A Heartbeat: it checks back on one Chat.
    Chat {
        chat_id: String,
    },
    NewChat {
        project_path: String,
        workspace: Workspace,
    },
    /// Each Run becomes a new Angelo task.
    Orchestrator,
}

/// The model a failed Run retries on.
#[derive(Clone, Debug, PartialEq)]
pub struct Fallback {
    pub provider: Provider,
    pub model: String,
    pub effort: Option<String>,
}

/// A flow Routine's mark in the list, and its steps (the Flow page is `flows/`).
#[derive(Clone, Debug, PartialEq)]
pub struct FlowInfo {
    /// 0 before the first publish.
    pub revision: u32,
    /// Runs waiting on someone's approval.
    pub waiting: u32,
    /// The published steps, when they were published, and the draft being edited.
    pub def: FlowDef,
}

impl FlowInfo {
    /// A flow with no steps yet at `revision`.
    pub fn new(revision: u32, waiting: u32) -> Self {
        FlowInfo { revision, waiting, def: FlowDef::default() }
    }
}

/// A Run's outcome (`RoutineRun.status`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RunStatus {
    Acted,
    Quiet,
    Failed,
    Running,
    SkippedBusy,
    Missed,
    Ended,
}

/// An attempt that failed and was retried on the fallback.
#[derive(Clone, Debug, PartialEq)]
pub struct Attempt {
    pub model: Option<String>,
    pub effort: Option<String>,
    pub error: Option<String>,
    pub ended_at: Millis,
    pub chat_id: Option<String>,
}

/// The model a Run ended up on after a retry.
#[derive(Clone, Debug, PartialEq)]
pub struct RunFallback {
    pub model: Option<String>,
    pub effort: Option<String>,
}

/// A Linear issue a Run was started for.
#[derive(Clone, Debug, PartialEq)]
pub struct Issue {
    pub key: String,
    pub title: Option<String>,
}

/// `RoutineRun`.
#[derive(Clone, Debug, PartialEq)]
pub struct Run {
    pub id: String,
    pub started_at: Millis,
    pub ended_at: Option<Millis>,
    pub status: RunStatus,
    /// Refused before it ran (a webhook over its rate limit).
    pub rejected: bool,
    pub summary: Option<String>,
    pub title: Option<String>,
    pub error: Option<String>,
    pub chat_id: Option<String>,
    /// An Angelo Routine's Run: the task it started.
    pub task_id: Option<String>,
    pub issue: Option<Issue>,
    pub attempts: Vec<Attempt>,
    pub fallback: Option<RunFallback>,
    /// What made it run (a flow Run keeps the event its steps read).
    pub event: Option<RunEvent>,
    /// A flow Run's steps and how each went.
    pub flow: Option<FlowRun>,
}

impl Run {
    pub fn new(id: impl Into<String>, started_at: Millis, status: RunStatus) -> Self {
        Run {
            id: id.into(),
            started_at,
            ended_at: None,
            status,
            rejected: false,
            summary: None,
            title: None,
            error: None,
            chat_id: None,
            task_id: None,
            issue: None,
            attempts: Vec::new(),
            fallback: None,
            event: None,
            flow: None,
        }
    }
}

/// `Routine` with its latest Runs (`RoutineWithRuns`), newest first.
#[derive(Clone, Debug, PartialEq)]
pub struct Routine {
    pub id: String,
    /// The computer it runs on.
    pub computer: String,
    pub name: String,
    pub prompt: String,
    pub enabled: bool,
    pub trigger: Trigger,
    pub target: Target,
    pub provider: Option<Provider>,
    pub model: Option<String>,
    pub permission_mode: Option<String>,
    pub fallback: Option<Fallback>,
    pub max_runs: Option<u32>,
    pub expires_at: Option<Millis>,
    pub run_count: u32,
    pub next_run_at: Option<Millis>,
    pub last_run_at: Option<Millis>,
    pub last_error: Option<String>,
    pub paused_reason: Option<String>,
    pub signing_header: Option<String>,
    /// When it last changed, which the Flow page's Settings tab waits on after a save.
    pub updated_at: Millis,
    pub flow: Option<FlowInfo>,
    pub runs: Vec<Run>,
}

impl Routine {
    pub fn new(id: impl Into<String>, name: impl Into<String>, trigger: Trigger, target: Target) -> Self {
        Routine {
            id: id.into(),
            computer: LOCAL.into(),
            name: name.into(),
            prompt: String::new(),
            enabled: true,
            trigger,
            target,
            provider: None,
            model: None,
            permission_mode: None,
            fallback: None,
            max_runs: None,
            expires_at: None,
            run_count: 0,
            next_run_at: None,
            last_run_at: None,
            last_error: None,
            paused_reason: None,
            signing_header: None,
            updated_at: 0,
            flow: None,
            runs: Vec::new(),
        }
    }
}

/// A Project the form can target, with the Chats a Heartbeat can check back on (`routines:targets`).
#[derive(Clone, Debug, PartialEq)]
pub struct TargetProject {
    pub path: String,
    pub name: String,
    pub computer: String,
    pub chats: Vec<(String, String)>,
}

/// A Linear workspace's teams, labels and states (`routines:linear-options`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct LinearOptions {
    /// Each connected workspace's id and name.
    pub workspaces: Vec<(String, String)>,
    pub teams: Vec<(String, String)>,
    pub labels: Vec<String>,
    pub states: Vec<String>,
}

pub const HOUR_MS: i64 = 3_600_000;
pub const DAY_MS: i64 = 86_400_000;
pub const MINUTE_MS: i64 = 60_000;
