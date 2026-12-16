//! The Agents pill's entries and actions: the Chat's Subchats, subagents and advisors, what the pill says
//! ("1 needs you · 2 working"), stopping one or all, and starting a Subchat or asking an advisor. Sources:
//! `agentEntries`, `agentsSummary`, `agentsPillLabel`, `agentRowAction`, `stopAgents` and `AGENT_START` in
//! `packages/shared/src/agents-pill.ts`.

use std::sync::Arc;

use crate::app::State;
use crate::data::{ChatAction, Provider, SubagentStatus};
use crate::workspace::chat::transcript::SubchatTone;
use crate::workspace::chat::transcript::state::{Then, act};

/// What an entry is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AgentKind {
    Subchat,
    Subagent,
    Advisor,
}

impl AgentKind {
    pub fn label(self) -> &'static str {
        match self {
            AgentKind::Subchat => "Subchat",
            AgentKind::Subagent => "Subagent",
            AgentKind::Advisor => "Advisor",
        }
    }
}

/// One row of the Agents panel.
#[derive(Clone, Debug, PartialEq)]
pub struct AgentEntry {
    /// A Subchat's Chat key, or a subagent's or advisor's id.
    pub id: String,
    pub kind: AgentKind,
    pub title: String,
    pub tone: SubchatTone,
    pub activity: Option<String>,
    /// Who runs it; a Subchat's provider isn't read, so it shows the Chat's.
    pub provider: Option<Provider>,
    /// `agentByline`: "Explore · Claude · Haiku 4.5", "Advisor · Codex", "Subchat".
    pub byline: String,
}

impl AgentEntry {
    pub fn live(&self) -> bool {
        matches!(self.tone, SubchatTone::Working | SubchatTone::NeedsYou)
    }
}

fn byline(agent: &crate::data::Subagent) -> String {
    let advisor = agent.source.as_deref() == Some("milagre-advisor");
    let word = if advisor { "Advisor" } else { agent.agent_type.as_deref().unwrap_or("Subagent") };
    let provider = agent.provider.map(Provider::name);
    [Some(word), provider, agent.model.as_deref()].into_iter().flatten().collect::<Vec<_>>().join(" · ")
}

fn tone_of(status: SubagentStatus) -> SubchatTone {
    match status {
        SubagentStatus::Waiting => SubchatTone::NeedsYou,
        SubagentStatus::Running | SubagentStatus::Initializing | SubagentStatus::Unknown => SubchatTone::Working,
        SubagentStatus::Failed => SubchatTone::Failed,
        SubagentStatus::Completed | SubagentStatus::Cancelled => SubchatTone::Done,
    }
}

/// `agentEntries` sorted by `sortAgents`: what needs you, then failures, then work, then what's done.
pub fn agents(s: &State) -> Vec<AgentEntry> {
    let thread = &s.model.chat.thread;
    let mut entries: Vec<AgentEntry> = thread
        .subchats
        .iter()
        .map(|sub| AgentEntry {
            id: sub.key.clone(),
            kind: AgentKind::Subchat,
            title: sub.title.clone(),
            tone: sub.tone,
            activity: None,
            provider: None,
            byline: AgentKind::Subchat.label().into(),
        })
        .collect();
    if let Some(chat) = &s.model.info.record {
        entries.extend(chat.subagents.iter().filter(|agent| !agent.archived).map(|agent| AgentEntry {
            id: agent.id.to_string(),
            kind: if agent.source.as_deref() == Some("milagre-advisor") { AgentKind::Advisor } else { AgentKind::Subagent },
            title: agent.title.to_string(),
            tone: tone_of(agent.status),
            activity: agent.latest_activity.as_deref().map(str::to_owned),
            provider: agent.provider,
            byline: byline(agent),
        }));
    }
    let rank = |tone: SubchatTone| match tone {
        SubchatTone::NeedsYou => 0,
        SubchatTone::Failed => 1,
        SubchatTone::Working => 2,
        SubchatTone::Done => 3,
    };
    entries.sort_by_key(|entry| rank(entry.tone));
    entries
}

/// `agentsSummary`'s parts: "1 needs you", "2 working", "1 done"...
pub fn agents_summary(entries: &[AgentEntry]) -> Vec<String> {
    let count = |tone: SubchatTone| entries.iter().filter(|entry| entry.tone == tone).count();
    [
        (count(SubchatTone::NeedsYou), "need you", "needs you"),
        (count(SubchatTone::Failed), "failed", "failed"),
        (count(SubchatTone::Working), "working", "working"),
        (count(SubchatTone::Done), "done", "done"),
    ]
    .into_iter()
    .filter(|(n, _, _)| *n > 0)
    .map(|(n, many, one)| format!("{n} {}", if n == 1 { one } else { many }))
    .collect()
}

/// `agentsSpoken`: "Agents, 2 need you, 3 working".
pub fn agents_spoken(entries: &[AgentEntry]) -> String {
    format!("Agents, {}", agents_summary(entries).join(", "))
}

/// `agentsPillLabel`: the summary's first two parts.
pub fn agents_label(entries: &[AgentEntry]) -> String {
    agents_summary(entries).into_iter().take(2).collect::<Vec<_>>().join(" · ")
}

/// Stops one entry: a Subchat's turn, an advisor, or a subagent (which may ask to stop the whole turn).
pub fn stop(s: &mut State, entry: &AgentEntry) {
    let chat = s.model.chat.key.clone();
    let id: Arc<str> = entry.id.as_str().into();
    match entry.kind {
        AgentKind::Subchat => act(s, ChatAction::Interrupt { chat: entry.id.clone() }, Then::Nothing),
        AgentKind::Advisor => act(s, ChatAction::StopAdvisor { chat, id }, Then::Nothing),
        AgentKind::Subagent => act(s, ChatAction::StopSubagent { chat, id, session: false }, Then::ConfirmSessionStop(entry.title.clone())),
    }
}

/// Stop all: every live entry.
pub fn stop_all(s: &mut State) {
    for entry in agents(s).into_iter().filter(AgentEntry::live) {
        stop(s, &entry);
    }
}

/// The confirm's Stop all work: the Chat's whole turn.
pub fn stop_session(s: &mut State) {
    s.chat_column.pills.confirm_stop = None;
    let chat = s.model.chat.key.clone();
    act(s, ChatAction::Interrupt { chat }, Then::Nothing);
}

/// Takes a finished subagent off the pill.
pub fn archive(s: &mut State, entry: &AgentEntry) {
    let chat = s.model.chat.key.clone();
    act(s, ChatAction::ArchiveSubagent { chat, id: entry.id.as_str().into() }, Then::Nothing);
}

/// `AGENT_START`: the form's copy for each mode (title, subtitle, placeholder, submit).
pub fn start_copy(mode: super::StartMode) -> (&'static str, &'static str, &'static str, &'static str) {
    match mode {
        super::StartMode::Subchat => ("New Subchat", "Its own Chat in this Worktree", "What should the Subchat do?", "Start Subchat"),
        super::StartMode::Advisor => ("Ask an advisor", "Another provider reviews this Chat", "What should the advisor look at?", "Ask"),
    }
}

/// Submits the start form.
pub fn start(s: &mut State) {
    let Some(mode) = s.chat_column.pills.start else { return };
    let body = s.chat_column.pills.draft.text.trim().to_owned();
    if body.is_empty() {
        return;
    }
    let chat = s.model.chat.key.clone();
    let action = match mode {
        super::StartMode::Subchat => ChatAction::CreateSubchat { parent: chat, body: body.into(), provider: None },
        super::StartMode::Advisor => ChatAction::CreateAdvisor { chat, prompt: body.into(), provider: None },
    };
    let pills = &mut s.chat_column.pills;
    pills.start = None;
    pills.draft = rune::TextEdit::new("");
    act(s, action, if mode == super::StartMode::Subchat { Then::OpenChat } else { Then::Nothing });
}
