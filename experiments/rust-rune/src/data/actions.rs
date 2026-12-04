//! What the Chat column asks a host to do, and the undo points it lists. Each [`ChatAction`] is one daemon method,
//! named on its variant; [`super::DataSource::write`] sends it as [`super::Write::Chat`]. Sources:
//! `respondPermission`, `answerQuestion`, `interruptAgent`, `stopSubagent`, `stopAdvisor`, `archiveSubagent`, `createSubchat`, `createAdvisor`,
//! `restoreCheckpoint` in `apps/desktop/app/src/electron.d.ts`; `Checkpoint` in `packages/shared/src/model.ts`.

use std::sync::Arc;

use super::chat::Millis;
use super::message::MessageId;
use super::provider::Provider;
use super::runs::SentAnswer;

/// One question's answer: the question id and the labels picked or typed.
pub type QuestionAnswer = (Arc<str>, Vec<Arc<str>>);

/// A request from the Chat column. `chat` is always the Chat key (`<scope>#<id>`).
#[derive(Clone, Debug, PartialEq)]
pub enum ChatAction {
    /// `agent:respond-permission [chatKey, requestId, decision]`: Allow once, Always allow in this Chat, or Deny.
    RespondPermission { chat: String, request_id: Arc<str>, answer: SentAnswer },
    /// `agent:answer-question [chatKey, requestId, answers]`; `None` answers dismiss the questions.
    AnswerQuestion { chat: String, request_id: Arc<str>, answers: Option<Vec<QuestionAnswer>> },
    /// `agent:interrupt [chatKey]`: stops the Chat's turn (a Subchat's, from its parent's Agents pill).
    Interrupt { chat: String },
    /// `subagent:stop [chatKey, id, session]`; with `session` the parent's whole turn stops.
    StopSubagent { chat: String, id: Arc<str>, session: bool },
    /// `advisor:stop [chatKey, id]`.
    StopAdvisor { chat: String, id: Arc<str> },
    /// `chat:archive-subagent [chatKey, id]`: takes a finished subagent off the Agents pill.
    ArchiveSubagent { chat: String, id: Arc<str> },
    /// `subchat:create [parentKey, { body, provider }]`: a Subchat in the parent's Worktree.
    CreateSubchat { parent: String, body: Arc<str>, provider: Option<Provider> },
    /// `advisor:create [chatKey, { prompt, provider }]`: an advisor reading the Chat.
    CreateAdvisor { chat: String, prompt: Arc<str>, provider: Option<Provider> },
    /// `checkpoint:restore [chatKey, checkpointId]`: puts the files back as they were before that turn.
    RestoreCheckpoint { chat: String, checkpoint: Arc<str> },
    /// `chat:fork [projectPath, sessionId, { messageId }]`: a new Chat with the history up to that message.
    ForkChat { chat: String, message: MessageId },
}

impl ChatAction {
    /// The daemon method the action calls.
    pub fn method(&self) -> &'static str {
        match self {
            ChatAction::RespondPermission { .. } => "agent:respond-permission",
            ChatAction::AnswerQuestion { .. } => "agent:answer-question",
            ChatAction::Interrupt { .. } => "agent:interrupt",
            ChatAction::StopSubagent { .. } => "subagent:stop",
            ChatAction::StopAdvisor { .. } => "advisor:stop",
            ChatAction::ArchiveSubagent { .. } => "chat:archive-subagent",
            ChatAction::CreateSubchat { .. } => "subchat:create",
            ChatAction::CreateAdvisor { .. } => "advisor:create",
            ChatAction::RestoreCheckpoint { .. } => "checkpoint:restore",
            ChatAction::ForkChat { .. } => "chat:fork",
        }
    }
}

/// What a write answers: a new Subchat's key, that a subagent can only stop with its parent's turn
/// (`{ requiresSessionStop }`), or a commit dialog step's result.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ActionReply {
    pub chat_key: Option<String>,
    pub requires_session_stop: bool,
    pub repo: Option<super::RepoReply>,
}

/// `Checkpoint`: the files one turn changed, which the Undo panel can put back (`checkpoint:list`).
#[derive(Clone, Debug, PartialEq)]
pub struct Checkpoint {
    pub id: Arc<str>,
    /// The user's message that started the turn.
    pub message_id: MessageId,
    pub prompt: Arc<str>,
    pub at: Millis,
    pub files: Vec<Arc<str>>,
    pub added: u32,
    pub removed: u32,
    /// `changed`: how many files the turn changed (the host's list names none of them).
    pub changed: u32,
}

/// One message the host's search found (`ChatSearchMatch`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct MessageHit {
    /// The Chat's key, `scope#id`.
    pub chat: String,
    pub project: String,
    pub title: String,
    pub archived: bool,
    pub last_at: Option<Millis>,
    pub message: MessageId,
    pub snippet: String,
    /// The matched text in `snippet`, in characters.
    pub highlight: (usize, usize),
    /// The text that matched, as the message writes it, for Find in Chat.
    pub term: String,
}

/// `chats:search`'s answer: the hits, and one line per Project it couldn't read.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct MessageSearch {
    pub hits: Vec<MessageHit>,
    pub failed: Vec<String>,
}
