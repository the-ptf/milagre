//! What the composer reads and writes besides a scope's state: the Project's files and skills it names, the draft it
//! keeps per Chat, and the messages, stops and queue moves it sends. The types follow `ChatSendRequest`,
//! `SkillOption` and `QueuedMessage` in `packages/shared/src/model.ts`; [`Recorder`] keeps every write a source was
//! asked for, so a fixture (or a window that must not reach a daemon) shows what would have gone out.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use super::chat::{ChatId, PermissionMode};
use super::project::{ComputerId, ScopeKey};

/// `SkillOption.scope`: Milagre's own, the Project's or the user's.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SkillScope {
    Bundled,
    Workspace,
    User,
}

/// `SkillOption`: a skill `/` offers, with the CLI folder it was found in (`"claude"`, `"codex"`, `"agents"`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Skill {
    pub name: Arc<str>,
    pub description: Arc<str>,
    pub scope: SkillScope,
    pub provider: Arc<str>,
}

/// `MessageDelivery`: a message sent while a turn runs steers it (`Now`) or waits for it (`Queue`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Delivery {
    #[default]
    Now,
    Queue,
}

/// An image the prompt names as `[Image #index]`, 1-based.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OutgoingImage {
    pub index: u64,
    pub name: Arc<str>,
    /// The file on the computer; `None` for a pasted picture that was never saved.
    pub path: Option<Arc<str>>,
    pub bytes: usize,
    /// A pasted picture's PNG, which the host gets as an upload (`attachment:upload`) before the message.
    pub data: Option<Arc<[u8]>>,
}

/// `ChatSendRequest`: one message as `chat:send` carries it.
#[derive(Clone, Debug, PartialEq)]
pub struct OutgoingMessage {
    /// What reaches the agent: the quotes as blockquotes, then the typed prompt.
    pub body: Arc<str>,
    /// Files that are not images, by path.
    pub files: Vec<Arc<str>>,
    pub images: Vec<OutgoingImage>,
    /// The provider id (`"claude"`, `"grok"`, ...), which may be one this build's [`super::Provider`] does not list.
    pub provider: Arc<str>,
    pub model: Arc<str>,
    pub effort: Option<Arc<str>>,
    pub fast_mode: bool,
    pub ultracode: bool,
    pub permission: PermissionMode,
    pub delivery: Delivery,
}

/// Where a new Chat works: the checkout the Project has open, or a new Worktree.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Isolation {
    #[default]
    Local,
    Worktree,
}

/// The GitHub issue a new Chat starts from (`githubIssue`): the host reads it with its own `gh`, names the Worktree's
/// branch after it and writes the first message's card; `note` is what was typed with it.
#[derive(Clone, Debug, PartialEq)]
pub struct GithubIssueStart {
    pub repo: Arc<str>,
    pub number: u64,
    pub note: Option<Arc<str>>,
}

/// A new Chat and its first message (`chat:send` without a Chat id, on the computer that holds the Project).
#[derive(Clone, Debug, PartialEq)]
pub struct NewChatRequest {
    pub computer: ComputerId,
    pub project: Arc<str>,
    pub isolation: Isolation,
    pub message: OutgoingMessage,
    /// Starts it from a GitHub issue, always in a new Worktree.
    pub github_issue: Option<GithubIssueStart>,
    /// The checkout a This-checkout Chat works in; the Project's own folder's when none.
    pub checkout: Option<super::WorktreeId>,
}

/// A write a source was asked for.
#[derive(Clone, Debug, PartialEq)]
pub enum Action {
    Send {
        scope: ScopeKey,
        chat: ChatId,
        message: OutgoingMessage,
    },
    StartChat(NewChatRequest),
    Interrupt {
        scope: ScopeKey,
        chat: ChatId,
    },
    SendQueuedNow {
        scope: ScopeKey,
        chat: ChatId,
        id: Arc<str>,
    },
    RemoveQueued {
        scope: ScopeKey,
        chat: ChatId,
        id: Arc<str>,
    },
    /// `/compact` (`compact: true`), sent now or after the running turn.
    Compact {
        scope: ScopeKey,
        chat: ChatId,
        message: OutgoingMessage,
    },
    /// A PR blocker's pill: `message.body` is the short line the Chat keeps, `pr` what the agent is asked.
    PrAction {
        scope: ScopeKey,
        chat: ChatId,
        message: OutgoingMessage,
        pr: PrActionSend,
    },
    /// Restore Chat under an archived Chat's composer.
    Restore {
        scope: ScopeKey,
        chat: ChatId,
    },
}

impl Action {
    /// The daemon method the write goes out as.
    pub fn method(&self) -> &'static str {
        match self {
            Action::Send { .. } | Action::StartChat(_) | Action::Compact { .. } | Action::PrAction { .. } => "chat:send",
            Action::Interrupt { .. } => "agent:interrupt",
            Action::SendQueuedNow { .. } => "chat:queue-send",
            Action::RemoveQueued { .. } => "chat:queue-remove",
            Action::Restore { .. } => "chat:update",
        }
    }
}

/// `ReportedModel`: one model an agent's CLI reports (`agent:models`), with its capabilities.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ReportedModel {
    pub id: Arc<str>,
    pub name: Arc<str>,
    pub description: Arc<str>,
    pub recommended: bool,
    pub efforts: Vec<Arc<str>>,
    pub default_effort: Option<Arc<str>>,
    pub ultracode: bool,
    pub fast_mode: bool,
    pub credits: Option<f64>,
    pub context_window: Option<f64>,
    pub group: Option<Arc<str>>,
    pub local: bool,
}

/// `AgentModels`: each provider id's reported models; a provider that is absent or empty couldn't be asked.
pub type AgentModels = Vec<(Arc<str>, Vec<ReportedModel>)>;

/// A PR blocker's request as `executeSend` carries it (`PrActionContext`), with the prompt the agent gets.
#[derive(Clone, Debug, PartialEq)]
pub struct PrActionSend {
    pub action: Arc<str>,
    pub pr: u64,
    pub url: Arc<str>,
    pub prompt: Arc<str>,
}

/// The writes and drafts of a source that keeps them in memory. Clones share them.
#[derive(Clone, Debug, Default)]
pub struct Recorder {
    actions: Arc<Mutex<Vec<Action>>>,
    drafts: Arc<Mutex<HashMap<String, Arc<str>>>>,
    refusal: Arc<Mutex<Option<String>>>,
    started: Arc<Mutex<Option<String>>>,
    away: Arc<Mutex<Option<String>>>,
    searches: Arc<Mutex<Option<super::MessageSearch>>>,
    pushes: Arc<Mutex<HashMap<String, (u64, serde_json::Value)>>>,
    asks: Arc<Mutex<super::panel::PanelAsks>>,
}

impl Recorder {
    pub fn record(&self, action: Action) {
        self.actions.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).push(action);
    }

    /// Every write so far, oldest first.
    pub fn actions(&self) -> Vec<Action> {
        self.actions.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).clone()
    }

    pub fn draft(&self, chat_key: &str) -> Option<Arc<str>> {
        self.drafts.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).get(chat_key).cloned()
    }

    /// The sends refuse with `why` from now on; `None` takes them again.
    pub fn refuse_sends(&self, why: Option<String>) {
        *self.refusal.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = why;
    }

    /// Why a send is refused now, if it is.
    pub fn refusal(&self) -> Option<String> {
        self.refusal.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).clone()
    }

    /// The Chat key a new Chat's first message answers from now on.
    pub fn answer_new_chats(&self, key: Option<String>) {
        *self.started.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = key;
    }

    /// The Chat key a new Chat's first message answers.
    pub fn new_chat_key(&self) -> Option<String> {
        self.started.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).clone()
    }

    /// The host is away with `why` from now on; `None` brings it back.
    pub fn lose_host(&self, why: Option<String>) {
        *self.away.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = why;
    }

    /// Why the host is away now, if it is.
    pub fn host_away(&self) -> Option<String> {
        self.away.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).clone()
    }

    /// The source searches messages as a host does from now on, answering `found`; `None` searches its own again.
    pub fn answer_searches(&self, found: Option<super::MessageSearch>) {
        *self.searches.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = found;
    }

    /// What a host search answers, when the source searches as a host does.
    pub fn searches(&self) -> Option<super::MessageSearch> {
        self.searches.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).clone()
    }

    /// The host pushes on `channel`, as the live source counts its pushes.
    pub fn push(&self, channel: &str) {
        self.push_with(channel, serde_json::Value::Null);
    }

    /// The host pushes `payload` on `channel`.
    pub fn push_with(&self, channel: &str, payload: serde_json::Value) {
        self.asks.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).saw(channel, &payload);
        let mut pushes = self.pushes.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(keyed) = super::keyed_channel(channel, &payload) {
            let entry = pushes.entry(keyed).or_default();
            *entry = (entry.0 + 1, payload.clone());
        }
        let entry = pushes.entry(channel.to_owned()).or_default();
        *entry = (entry.0 + 1, payload);
    }

    /// What the host asked of the Browser panel after number `after`.
    pub fn panel_asks(&self, after: u64) -> Vec<(u64, super::panel::PanelAsk)> {
        self.asks.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).after(after)
    }

    /// How many times the host pushed on `channel`.
    pub fn pushes(&self, channel: &str) -> u64 {
        self.pushes.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).get(channel).map_or(0, |(count, _)| *count)
    }

    /// What the host last pushed on `channel`.
    pub fn last_push(&self, channel: &str) -> Option<serde_json::Value> {
        self.pushes.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).get(channel).map(|(_, payload)| payload.clone())
    }

    /// Keeps `text` as the Chat's draft; an empty one forgets it.
    pub fn save_draft(&self, chat_key: &str, text: Arc<str>) {
        let mut drafts = self.drafts.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if text.is_empty() {
            drafts.remove(chat_key);
        } else {
            drafts.insert(chat_key.to_owned(), text);
        }
    }
}
