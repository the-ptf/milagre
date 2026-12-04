//! Saved messages to transcript rows: each message gives its dividers and cards, a reply its activity fold, its
//! images and artifacts, and its answer. Sources: `buildTranscriptItems` in `apps/desktop/app/src/chat/items.ts`;
//! ported from `rust-gpui/src/workspace/chat/transcript/cards/build.rs`.

use crate::data::{
    AgentRun, AnsweredQuestion, Chat, ChatContext, ChatId, ChatMessage, ChatRuns, Outcome, Provider, PullRequest, Role, ScopeKey,
    ScopeState, StepKind, StepStatus,
};
use crate::logic::prs::action::pr_action;
use crate::logic::prs::blockers::Blocker;
use crate::logic::usage::limit::{account_switch_text, limit_reset_text};
use crate::logic::usage::tokens::format_tokens;
use crate::workspace::model::TranscriptItem;

use super::summary::activity_summary;

/// A reply's tool calls and thinking, folded under one summary line.
#[derive(Clone, Debug, PartialEq)]
pub struct Fold {
    pub steps: Vec<crate::data::ChatStep>,
    pub summary: String,
    pub failed: usize,
}

impl Fold {
    pub fn new(steps: Vec<crate::data::ChatStep>, credits: Option<f64>) -> Fold {
        let (summary, failed) = activity_summary(&steps, credits);
        Fold { steps, summary, failed }
    }

    pub fn running(&self) -> bool {
        self.steps.iter().any(|step| step.status == StepStatus::Running)
    }
}

/// What a divider marks.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DividerKind {
    Handoff,
    Compaction,
    Reload,
    AccountSwitch,
    LimitReset,
    Routine,
    Linked,
    Restore,
    Babysit,
}

/// A transcript row that isn't the user's text or a reply's answer.
#[derive(Clone, Debug, PartialEq)]
pub enum Card {
    Divider {
        kind: DividerKind,
        text: String,
    },
    /// A PR-blocker pill the user pressed: "Resolve conflicts · #1019".
    PrAction {
        label: String,
        number: u32,
        url: String,
    },
    /// The Linear issue a Chat started from.
    Linear {
        key: String,
        title: String,
        state: String,
        note: Option<String>,
        url: String,
    },
    /// A Delegation's report, or a Delegation from another Chat.
    Report {
        from: String,
        status: String,
        body: String,
    },
    /// The user's answers to the agent's questions.
    Answered(Vec<AnsweredQuestion>),
    /// Images and files sent with the user's message.
    Attachments {
        images: Vec<String>,
        files: Vec<String>,
    },
    /// Images the agent looked at: a strip of thumbnails.
    Viewed(Vec<String>),
    /// An image the agent made: a large card.
    Generated(String),
    /// A design or HTML page the agent showed.
    Artifact {
        id: String,
        title: String,
        format: String,
        version: u64,
        group: Option<String>,
    },
    /// A reply the plan's usage limit stopped.
    Limit {
        provider: Provider,
    },
}

/// The kind of a Subchat's state on the Agents pill.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SubchatTone {
    NeedsYou,
    Working,
    Failed,
    Done,
}

/// One Subchat of the open Chat.
#[derive(Clone, Debug, PartialEq)]
pub struct SubchatEntry {
    pub key: String,
    pub title: String,
    pub tone: SubchatTone,
    pub unread: bool,
}

/// Everything the Chat column draws besides the rows: the page read, the live turn, the Chat's plan and agents.
#[derive(Clone, Debug, Default)]
pub struct Thread {
    pub scope: Option<ScopeKey>,
    pub chat_id: ChatId,
    pub messages: Vec<ChatMessage>,
    pub has_more: bool,
    pub total: usize,
    /// A stable key per row of `items`, so a page prepended keeps the rows under the reader where they were.
    pub keys: Vec<String>,
    pub run: Option<AgentRun>,
    pub chat: Option<Chat>,
    pub subchats: Vec<SubchatEntry>,
    pub pull_requests: Vec<PullRequest>,
    /// The model's clock when it was read.
    pub at: crate::data::Millis,
}

fn divider(kind: DividerKind, text: impl Into<String>) -> Card {
    Card::Divider { kind, text: text.into() }
}

fn context_card(context: &ChatContext, body: &str) -> Option<(Card, bool)> {
    let card = match context {
        ChatContext::Handoff { from, to, to_model, .. } => {
            let model = to_model.as_deref().map(|m| format!(" · {m}")).unwrap_or_default();
            (divider(DividerKind::Handoff, format!("Handed off from {} to {}{model}", from.name(), to.name())), true)
        }
        ChatContext::Compaction { automatic, before, after, .. } => {
            let how = if *automatic { "Compacted automatically" } else { "Compacted" };
            let tokens = match (before, after) {
                (Some(b), Some(a)) => format!(" · {} → {} tokens", format_tokens(*b as f64), format_tokens(*a as f64)),
                _ => String::new(),
            };
            (divider(DividerKind::Compaction, format!("{how}{tokens}")), false)
        }
        ChatContext::Reload => (divider(DividerKind::Reload, "Reloaded the agent"), false),
        ChatContext::AccountSwitch { label, .. } => (divider(DividerKind::AccountSwitch, account_switch_text(label)), true),
        ChatContext::LimitReset => (divider(DividerKind::LimitReset, limit_reset_text()), false),
        ChatContext::RoutineRun { name, label, .. } => {
            (divider(DividerKind::Routine, label.as_deref().map_or_else(|| format!("Routine · {name}"), str::to_owned)), true)
        }
        ChatContext::PullRequestAction { action, pr, url } => {
            let label = Blocker::from_key(action).map_or("Pull request", |blocker| pr_action(blocker).label);
            (Card::PrAction { label: label.into(), number: *pr, url: url.to_string() }, false)
        }
        ChatContext::LinearIssue { key, title, url, state, note } => (
            Card::Linear {
                key: key.to_string(),
                title: title.to_string(),
                state: state.to_string(),
                note: note.as_deref().map(str::to_owned),
                url: url.to_string(),
            },
            true,
        ),
        ChatContext::DelegationReport { from_label, status, .. } => {
            (Card::Report { from: from_label.to_string(), status: status.to_string(), body: body.to_owned() }, false)
        }
        ChatContext::Delegation { from_label, .. } => {
            (Card::Report { from: from_label.to_string(), status: "delegated".into(), body: body.to_owned() }, false)
        }
        ChatContext::Other { kind, raw } => {
            let field = |name: &str| raw.get(name).and_then(|v| v.as_str()).unwrap_or_default().to_owned();
            match kind.as_ref() {
                "worktree-linked" => (divider(DividerKind::Linked, format!("Linked to {}", field("label"))), false),
                "checkpoint-restore" => (divider(DividerKind::Restore, format!("Restored files to before “{}”", field("prompt"))), false),
                "babysit-stopped" => (divider(DividerKind::Babysit, "Stopped babysitting the pull request"), false),
                _ => return None,
            }
        }
        ChatContext::Limit { .. } | ChatContext::GitAction | ChatContext::Handover => return None,
    };
    Some(card)
}

fn base_name(path: &str) -> String {
    path.rsplit('/').next().unwrap_or(path).to_owned()
}

struct Rows {
    items: Vec<TranscriptItem>,
    keys: Vec<String>,
}

impl Rows {
    fn push(&mut self, key: String, item: TranscriptItem) {
        self.keys.push(key);
        self.items.push(item);
    }

    fn card(&mut self, key: String, card: Card) {
        self.push(key, TranscriptItem::Card(Box::new(card)));
    }

    fn fold(&mut self, key: String, fold: Fold) {
        self.push(key, TranscriptItem::Activity { summary: fold.summary.clone(), running: fold.running(), fold: Some(Box::new(fold)) });
    }
}

fn user(rows: &mut Rows, message: &ChatMessage) {
    let id = message.id;
    let mut bubble = true;
    if let Some(context) = &message.context
        && let Some((card, keep)) = context_card(context, &message.body)
    {
        rows.card(format!("m{id}.c"), card);
        bubble = keep;
    }
    if !message.answered.is_empty() {
        rows.card(format!("m{id}.a"), Card::Answered(message.answered.clone()));
        bubble = false;
    }
    if !message.images.is_empty() || !message.files.is_empty() {
        let images = message.images.iter().map(|image| image.name.to_string()).collect();
        let files = message.files.iter().map(|file| base_name(file)).collect();
        rows.card(format!("m{id}.i"), Card::Attachments { images, files });
    }
    if bubble && !message.body.trim().is_empty() {
        rows.push(format!("m{id}"), TranscriptItem::User(message.body.to_string()));
    }
}

fn reply(rows: &mut Rows, message: &ChatMessage) {
    let id = message.id;
    if let Some(ChatContext::Limit { provider, .. }) = &message.context {
        rows.card(format!("m{id}.l"), Card::Limit { provider: *provider });
        if message.body.trim().is_empty() {
            return;
        }
    }
    let mut tools = Vec::new();
    let mut viewed = Vec::new();
    let mut media = Vec::new();
    for step in &message.steps {
        match step.kind {
            Some(StepKind::Image) if step.image_origin.as_deref() == Some("viewed") => {
                viewed.push(step.source_file.as_deref().map_or_else(|| base_name(step.file.as_deref().unwrap_or("image")), str::to_owned));
            }
            Some(StepKind::Image) => media.push(Card::Generated(base_name(step.file.as_deref().unwrap_or("image.png")))),
            Some(StepKind::Artifact) => {
                if let Some(artifact) = &step.artifact {
                    media.push(Card::Artifact {
                        id: artifact.id.to_string(),
                        title: artifact.title.to_string(),
                        format: artifact.format.as_deref().unwrap_or("design").to_owned(),
                        version: artifact.version,
                        group: artifact.group.as_deref().map(str::to_owned),
                    });
                }
            }
            _ => tools.push(step.clone()),
        }
    }
    if !tools.is_empty() || message.credits.is_some() {
        rows.fold(format!("m{id}.f"), Fold::new(tools, message.credits));
    }
    if !viewed.is_empty() {
        rows.card(format!("m{id}.v"), Card::Viewed(viewed));
    }
    for (n, card) in media.into_iter().enumerate() {
        rows.card(format!("m{id}.m{n}"), card);
    }
    if !message.body.trim().is_empty() {
        rows.push(format!("m{id}"), TranscriptItem::Assistant(message.body.to_string()));
    } else if message.outcome == Some(Outcome::Failed) && message.context.is_none() {
        rows.push(format!("m{id}"), TranscriptItem::Assistant("_The turn failed._".into()));
    }
}

/// The rows of `messages`, oldest first, with a stable key for each.
pub fn rows(messages: &[ChatMessage]) -> (Vec<TranscriptItem>, Vec<String>) {
    let mut rows = Rows { items: Vec::new(), keys: Vec::new() };
    for message in messages {
        match message.role {
            Role::User => user(&mut rows, message),
            Role::Assistant => reply(&mut rows, message),
        }
    }
    (rows.items, rows.keys)
}

/// The open Chat's Subchats, with what each waits on.
pub fn subchats(scope: &ScopeKey, state: &ScopeState, parent: ChatId, runs: &ChatRuns) -> Vec<SubchatEntry> {
    let mut found: Vec<&Chat> = state.sessions.values().filter(|chat| chat.parent == Some(parent) && !chat.archived).collect();
    found.sort_by_key(|chat| chat.id);
    found
        .into_iter()
        .map(|chat| {
            let key = scope.chat_key(chat.id);
            let run = runs.get(&key);
            let tone = match run {
                Some(run) if !run.approvals.is_empty() || !run.questions.is_empty() => SubchatTone::NeedsYou,
                Some(_) => SubchatTone::Working,
                None if chat.last_outcome() == Some(Outcome::Failed) => SubchatTone::Failed,
                None => SubchatTone::Done,
            };
            SubchatEntry { key, title: chat.display_title(&[]), tone, unread: chat.unread }
        })
        .collect()
}
