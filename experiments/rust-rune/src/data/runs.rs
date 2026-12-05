//! Live turns: what `chat:runs` answers (`{ runs, seq }`), with the approval and question requests a turn waits on.
//! Sources: `AgentRun`, `AgentRuns` in `packages/shared/src/agent-runs.d.mts`; `PermissionRequest`,
//! `QuestionRequest`, `AgentQuestion`, `QuestionOption`, `PermissionDecision` in `packages/shared/src/model.ts`.
//!
//! The streaming reducer that folds `agent:event`s into runs (`agent-runs.mjs`) is WP-06's; these are its results.

use std::collections::BTreeMap;

use std::sync::Arc;

use super::chat::{ContextUsage, Millis, PermissionMode};
use super::message::ChatStep;

pub use crate::logic::activity::subchat_states::{AgentQuestion, QuestionOption};

/// `PermissionRequest.kind`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum PermissionKind {
    Command,
    Edit,
    #[default]
    Other,
    Delegation,
    Setup,
}

/// `PermissionRequest.delegation`: where a Delegation goes and what it says.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DelegationTarget {
    /// "Project / branch / Chat".
    pub target: Arc<str>,
    pub message: Arc<str>,
    pub negotiation: bool,
    pub computer: Option<Arc<str>>,
}

/// `PermissionRequest`: what an agent asks to do, as the approval card shows it.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct PermissionRequest {
    pub request_id: Arc<str>,
    pub kind: PermissionKind,
    /// Short name of the tool: "Bash", "Shell", "Edit files".
    pub tool: Arc<str>,
    pub title: Arc<str>,
    pub description: Option<Arc<str>>,
    pub command: Option<Arc<str>>,
    pub cwd: Option<Arc<str>>,
    /// A unified diff (or the new content), capped at 20,000 characters.
    pub diff: Option<Arc<str>>,
    pub files: Vec<Arc<str>>,
    /// The tool's raw input, for tools that are neither commands nor edits.
    pub detail: Option<Arc<str>>,
    pub reason: Option<Arc<str>>,
    /// Whether "Always allow in this chat" can be offered.
    pub allow_for_chat: bool,
    /// The tool step this request is about.
    pub step_id: Option<Arc<str>>,
    pub delegation: Option<DelegationTarget>,
}

/// `QuestionRequest.secretRequest`: a host-owned request for a secret.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SecretRequest {
    pub description: Arc<str>,
    pub expires_at: Option<Millis>,
}

/// `QuestionRequest.bugReport`: a Milagre bug report waiting for approval of its redacted text.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BugReport {
    pub repo: Arc<str>,
    pub title: Arc<str>,
    pub body: Arc<str>,
    pub expires_at: Option<Millis>,
    pub redactions: Option<u32>,
    pub recheck: bool,
}

/// `QuestionRequest`: questions a turn waits on, asked together (or a secret or bug-report request).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct QuestionRequest {
    pub request_id: Arc<str>,
    pub secret_request: Option<SecretRequest>,
    pub bug_report: Option<BugReport>,
    pub questions: Vec<AgentQuestion>,
}

/// What was sent for a request until the agent takes it (`SentAnswer`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SentAnswer {
    Allow,
    AllowForChat,
    Deny,
    Answered,
    Dismissed,
}

/// `AgentRun`: a turn streaming in a Chat.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct AgentRun {
    /// The provider turn whose completion can supply a follow-up suggestion.
    pub turn_id: Option<Arc<str>>,
    pub text: Arc<str>,
    pub model: Arc<str>,
    pub permission_mode: Option<PermissionMode>,
    /// When the turn began; older hosts omit it.
    pub started_at: Option<Millis>,
    /// Tool steps in the order they started; each one's `offset` is where it sits in `text`.
    pub steps: Vec<ChatStep>,
    /// Approval requests the turn waits on, oldest first.
    pub approvals: Vec<PermissionRequest>,
    /// Questions the turn waits on, oldest first.
    pub questions: Vec<QuestionRequest>,
    /// What was sent for each approval or question, by request id, until the agent takes it.
    pub answered: BTreeMap<Arc<str>, SentAnswer>,
    pub split: bool,
    pub steered: bool,
    /// The agent waits on its subagents, so the indicator says so instead of "Working".
    pub waiting_for_subagents: bool,
    pub context_usage: Option<ContextUsage>,
}

impl AgentRun {
    /// `runStatus`: waiting while an approval or question is open, else working. One already answered waits on the
    /// agent, not on the person.
    pub fn waiting(&self) -> bool {
        self.open_approval().is_some() || self.open_question().is_some()
    }

    /// The first approval nobody answered yet.
    pub fn open_approval(&self) -> Option<&PermissionRequest> {
        self.approvals.iter().find(|request| !self.answered.contains_key(&request.request_id))
    }

    /// The first question nobody answered yet.
    pub fn open_question(&self) -> Option<&QuestionRequest> {
        self.questions.iter().find(|request| !self.answered.contains_key(&request.request_id))
    }

    /// Only a question is open, no approval.
    pub fn asking(&self) -> bool {
        self.open_approval().is_none() && self.open_question().is_some()
    }
}

/// `chat:runs`: every live turn on one computer by Chat key (`<scope>#<id>`, computer-qualified by the caller for
/// another computer's), and the runs sequence. An `agent:event` whose `seq` is at or below `seq` is already in these
/// runs and is skipped (`useAgentRuns`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ChatRuns {
    pub runs: BTreeMap<String, AgentRun>,
    pub seq: u64,
}

impl ChatRuns {
    pub fn get(&self, chat_key: &str) -> Option<&AgentRun> {
        self.runs.get(chat_key)
    }

    /// Records what was sent for a Chat's request, until the agent takes it.
    pub fn answer(&mut self, chat_key: &str, request_id: &Arc<str>, answer: SentAnswer) {
        if let Some(run) = self.runs.get_mut(chat_key) {
            run.answered.insert(request_id.clone(), answer);
        }
    }

    /// The runs of several computers as one map; the highest `seq` is kept only as a hint (each computer numbers
    /// its own events, so a real store keeps one `seq` per computer).
    pub fn merge(all: impl IntoIterator<Item = ChatRuns>) -> ChatRuns {
        let mut merged = ChatRuns::default();
        for runs in all {
            merged.seq = merged.seq.max(runs.seq);
            merged.runs.extend(runs.runs);
        }
        merged
    }
}
