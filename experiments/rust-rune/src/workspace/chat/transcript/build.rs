//! Saved messages to transcript rows: each message gives its dividers and cards, a reply its activity fold, its
//! images and artifacts, and its answer. Sources: `buildTranscriptItems` in `apps/desktop/app/src/chat/items.ts`;
//! ported from `rust-gpui/src/workspace/chat/transcript/cards/build.rs`.

use std::collections::BTreeSet;

use crate::data::{
    AgentRun, AnsweredQuestion, Chat, ChatContext, ChatId, ChatMessage, ChatRuns, ChatStep, Outcome, Provider, Role, ScopeKey, ScopeState,
    StepKind, StepStatus,
};
use crate::logic::prs::action::pr_action;
use crate::logic::prs::blockers::Blocker;
use crate::workspace::model::TranscriptItem;

use super::signoff::{keep_range, shown_answer, signed_off_answer};
use super::summary::activity_summary;

/// One entry of a fold, in order: the next step, or text the agent wrote between steps.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FoldEntry {
    Step,
    Text(String),
}

/// A reply's tool calls and thinking, and the text between them, folded under one summary line.
#[derive(Clone, Debug, PartialEq)]
pub struct Fold {
    pub steps: Vec<crate::data::ChatStep>,
    pub entries: Vec<FoldEntry>,
    pub summary: String,
    pub failed: usize,
    /// Whether the fold is the running turn's live group: it names the current call and its time counts on.
    pub streaming: bool,
}

impl Fold {
    pub fn new(steps: Vec<crate::data::ChatStep>, credits: Option<f64>) -> Fold {
        let entries = vec![FoldEntry::Step; steps.len()];
        Fold::with_entries(steps, entries, credits)
    }

    pub fn with_entries(steps: Vec<crate::data::ChatStep>, entries: Vec<FoldEntry>, credits: Option<f64>) -> Fold {
        let (summary, failed) = activity_summary(&steps, credits);
        Fold { steps, entries, summary, failed, streaming: false }
    }

    pub fn streaming(self, streaming: bool) -> Fold {
        Fold { streaming, ..self }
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
    Fork,
    Edit,
    Document,
}

/// One piece of a divider's line, in the order it reads.
#[derive(Clone, Debug, PartialEq)]
pub enum DividerPart {
    Plain(String),
    /// A name in medium `ink-2`.
    Strong(String),
    /// Token counts or a branch in mono at 11.
    Mono(String),
    /// A failure in `orange-ink`.
    Warn(String),
    Logo(Provider),
    /// The spinner of a handoff or compaction still preparing, in place of the icon.
    Spinner,
}

/// A transcript row that isn't the user's text or a reply's answer.
#[derive(Clone, Debug, PartialEq)]
pub enum Card {
    /// `TranscriptDivider`: hairlines either side of the line; `text` is what it says, `parts` how it draws.
    Divider { kind: DividerKind, text: String, parts: Vec<DividerPart> },
    /// A PR-blocker pill the user pressed: "Resolve conflicts · #1019".
    PrAction { label: String, number: u32, url: String },
    /// The Linear issue a Chat started from.
    Linear { key: String, title: String, state: String, note: Option<String>, url: String },
    /// A Delegation's report, or a Delegation from another Chat.
    Report { from: String, status: String, body: String },
    /// The user's answers to the agent's questions.
    Answered(Vec<AnsweredQuestion>),
    /// Images and files sent with the user's message.
    Attachments { images: Vec<String>, files: Vec<String> },
    /// Images the agent looked at: a strip of thumbnails.
    Viewed(Vec<String>),
    /// An image the agent made: a large card.
    Generated(String),
    /// A design or HTML page the agent showed.
    Artifact { id: String, title: String, format: String, version: u64, group: Option<String> },
    /// A reply the plan's usage limit stopped.
    Limit { provider: Provider, resets_at: Option<String>, notice: String },
    /// The last thinking of a finished reply, when no text came after it (`unspokenThought`).
    Thought(String),
    /// "Turn stopped" under a reply the user stopped.
    Stopped,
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

/// Where the open Chat's messages are (`ChatWindow`'s `loading` and `error`).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum Load {
    #[default]
    Ready,
    Loading,
    Failed(String),
}

/// Everything the transcript draws besides the rows: the page read, the live turn and the Subchats.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Thread {
    /// Whether the messages are here.
    pub load: Load,
    pub scope: Option<ScopeKey>,
    pub chat_id: ChatId,
    pub messages: Vec<ChatMessage>,
    pub has_more: bool,
    pub total: usize,
    /// A stable key per row of `items`, so a page prepended keeps the rows under the reader where they were.
    pub keys: Vec<String>,
    pub run: Option<AgentRun>,
    pub subchats: Vec<SubchatEntry>,
    /// The model's clock when it was read.
    pub at: crate::data::Millis,
}

fn context_card(context: &ChatContext, body: &str) -> Option<(Card, bool)> {
    if let Some(card) = super::dividers::divider(context) {
        return Some((card, false));
    }
    let card = match context {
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
            false,
        ),
        ChatContext::DelegationReport { from_label, status, .. } => {
            (Card::Report { from: from_label.to_string(), status: status.to_string(), body: body.to_owned() }, false)
        }
        ChatContext::Delegation { from_label, .. } => {
            (Card::Report { from: from_label.to_string(), status: "delegated".into(), body: body.to_owned() }, false)
        }
        _ => return None,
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
    let bubble = bubble && !message.body.trim().is_empty();
    if !bubble && (!message.images.is_empty() || !message.files.is_empty()) {
        rows.card(format!("m{id}.i"), attachments(message));
    }
    if bubble {
        rows.push(format!("m{id}"), TranscriptItem::User(message.body.to_string()));
    }
}

/// A user message's images and files: inside its bubble, or alone when it has none.
pub fn attachments(message: &ChatMessage) -> Card {
    let images = message.images.iter().map(|image| image.name.to_string()).collect();
    let files = message.files.iter().map(|file| base_name(file)).collect();
    Card::Attachments { images, files }
}

/// A reply's text and steps in order: a step sits at its `offset` (UTF-16 units into the text), steps side by side
/// form one group, whitespace-only text is left out (`replyParts`).
#[derive(Clone, Debug, PartialEq)]
pub enum Part {
    Text(String),
    Steps(Vec<ChatStep>),
}

fn byte_at(body: &str, utf16: usize) -> usize {
    let mut units = 0;
    for (i, c) in body.char_indices() {
        if units >= utf16 {
            return i;
        }
        units += c.len_utf16();
    }
    body.len()
}

/// `replyParts`.
pub fn reply_parts(body: &str, steps: &[ChatStep]) -> Vec<Part> {
    let mut parts: Vec<Part> = Vec::new();
    let mut cursor = 0;
    for step in steps {
        let at = step.offset.map_or(body.len(), |offset| byte_at(body, offset)).clamp(cursor, body.len());
        let text = &body[cursor..at];
        cursor = at;
        if !text.trim().is_empty() {
            parts.push(Part::Text(text.to_owned()));
        }
        match parts.last_mut() {
            Some(Part::Steps(group)) => group.push(step.clone()),
            _ => parts.push(Part::Steps(vec![step.clone()])),
        }
    }
    let rest = &body[cursor..];
    if !rest.trim().is_empty() {
        parts.push(Part::Text(rest.to_owned()));
    }
    parts
}

fn artifact_card(step: &ChatStep) -> bool {
    step.kind == Some(StepKind::Artifact) && step.status == StepStatus::Done && step.artifact.is_some()
}

/// `replyActivity`: the answer is the reply's last text, the activity everything else, split where the answer sits.
pub struct ReplyActivity {
    pub setup: Vec<ChatStep>,
    pub before: (Vec<ChatStep>, Vec<FoldEntry>),
    pub after: (Vec<ChatStep>, Vec<FoldEntry>),
    pub answer: String,
    /// A finished reply's substantial answer that a short sign-off followed, shown above the answer instead of folded.
    pub kept: String,
}

fn entries_of(parts: &[Part]) -> (Vec<ChatStep>, Vec<FoldEntry>) {
    let (mut steps, mut entries) = (Vec::new(), Vec::new());
    for part in parts {
        match part {
            Part::Text(text) => entries.push(FoldEntry::Text(text.clone())),
            Part::Steps(group) => {
                entries.extend(group.iter().map(|_| FoldEntry::Step));
                steps.extend(group.iter().cloned());
            }
        }
    }
    (steps, entries)
}

/// `replyActivity`: `settled` is a finished reply, which keeps the answer a short sign-off followed.
pub fn reply_activity(body: &str, all: &[ChatStep], settled: bool) -> ReplyActivity {
    let setup = all.iter().filter(|step| step.kind == Some(StepKind::Setup)).cloned().collect();
    let tools: Vec<ChatStep> =
        all.iter().filter(|step| !matches!(step.kind, Some(StepKind::Setup | StepKind::Image)) && !artifact_card(step)).cloned().collect();
    let mut parts = reply_parts(body, &tools);
    let kept_at = if settled {
        let with_cards: Vec<ChatStep> = all.iter().filter(|step| step.kind != Some(StepKind::Setup)).cloned().collect();
        let sign_off = parts.iter().rposition(|part| matches!(part, Part::Text(_)));
        let range = signed_off_answer(body, &reply_parts(body, &with_cards), sign_off.map(|ix| &parts[ix]));
        range.and_then(|range| keep_range(body, &mut parts, range))
    } else {
        None
    };
    let answer_ix = parts.iter().rposition(|part| matches!(part, Part::Text(_)));
    let text_at = |ix: usize| match &parts[ix] {
        Part::Text(text) => text.clone(),
        Part::Steps(_) => String::new(),
    };
    let answer = answer_ix.map(text_at).unwrap_or_default();
    if answer.trim().is_empty() {
        return ReplyActivity {
            setup,
            before: entries_of(&parts),
            after: (Vec::new(), Vec::new()),
            answer: String::new(),
            kept: String::new(),
        };
    }
    let ix = answer_ix.unwrap_or_default();
    let kept = kept_at.map(text_at).unwrap_or_default();
    let without_kept: Vec<Part> =
        parts[..ix].iter().enumerate().filter(|(at, _)| Some(*at) != kept_at).map(|(_, part)| part.clone()).collect();
    ReplyActivity { setup, before: entries_of(&without_kept), after: entries_of(&parts[ix + 1..]), answer, kept }
}

/// `unspokenThought`: the last thinking, when no text came after it.
pub fn unspoken_thought(body: &str, steps: &[ChatStep]) -> String {
    let kept: Vec<ChatStep> = steps.iter().filter(|step| !matches!(step.kind, Some(StepKind::Setup | StepKind::Image))).cloned().collect();
    for part in reply_parts(body, &kept).iter().rev() {
        match part {
            Part::Text(_) => return String::new(),
            Part::Steps(group) => {
                let thought = group.iter().rev().find(|step| {
                    step.kind == Some(StepKind::Thinking)
                        && step.status != StepStatus::Running
                        && step.detail.as_deref().is_some_and(|d| !d.trim().is_empty())
                });
                if let Some(thought) = thought {
                    return thought.detail.as_deref().unwrap_or_default().trim().to_owned();
                }
            }
        }
    }
    String::new()
}

/// How the running turn draws its reply: whether the agent is asking, and whether the loader under the transcript
/// holds its live calls instead of the fold.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Live {
    pub asking: bool,
    pub holds: bool,
}

/// One reply's body, steps and cost, keyed under `id` (`m12`, or `live` for the running turn).
pub struct ReplySource<'a> {
    pub id: &'a str,
    pub body: &'a str,
    pub steps: &'a [ChatStep],
    pub credits: Option<f64>,
    pub failed: bool,
    pub settled: bool,
}

/// What a reply the usage limit stopped shows besides its card (`limitReply`).
pub fn limit_of(message: &ChatMessage) -> Option<crate::logic::usage::limit::LimitReply> {
    let ChatContext::Limit { notice, .. } = message.context.as_ref()? else { return None };
    Some(crate::logic::usage::limit::limit_reply(&message.body, notice.as_deref(), !message.steps.is_empty()))
}

fn reply(rows: &mut Rows, message: &ChatMessage) {
    let id = format!("m{}", message.id);
    if let Some(card) = message.context.as_ref().and_then(super::dividers::divider) {
        rows.card(format!("{id}.c"), card);
        return;
    }
    let failed = message.outcome == Some(Outcome::Failed) && message.context.is_none() && message.steps.is_empty();
    let limit = limit_of(message);
    let body = limit.as_ref().map_or(&*message.body, |limit| limit.reply.as_str());
    reply_rows(rows, &ReplySource { id: &id, body, steps: &message.steps, credits: message.credits, failed, settled: true }, None);
    if message.outcome == Some(Outcome::Cancelled) {
        rows.card(format!("{id}.x"), Card::Stopped);
    }
    if let Some(ChatContext::Limit { provider, resets_at, .. }) = &message.context {
        let notice = limit.map(|limit| limit.notice).unwrap_or_default();
        rows.card(format!("{id}.l"), Card::Limit { provider: *provider, resets_at: resets_at.as_deref().map(str::to_owned), notice });
    }
}

/// `ReplyContent`: setup rows, the activity before the answer, viewed and generated images, artifacts, the answer, the
/// activity after it and an unspoken thought. While the turn runs, the loader can hold the live calls and the thought
/// waits for the turn to end or ask.
fn reply_rows(rows: &mut Rows, source: &ReplySource<'_>, live: Option<Live>) {
    let ReplySource { id, body, steps, credits, failed, settled } = *source;
    let activity = reply_activity(body, steps, settled);
    for step in &activity.setup {
        rows.fold(format!("{id}.s{}", step.id), Fold::new(vec![step.clone()], None));
    }
    let holds = live.is_some_and(|live| live.holds);
    let answered = !activity.answer.trim().is_empty();
    let after_credits = !activity.after.0.is_empty();
    if !activity.before.1.is_empty() && !(holds && !answered) {
        let (steps, entries) = activity.before;
        let streaming = live.is_some() && !after_credits && (!answered || steps.iter().any(|step| step.status == StepStatus::Running));
        rows.fold(format!("{id}.f"), Fold::with_entries(steps, entries, if after_credits { None } else { credits }).streaming(streaming));
    }
    let viewed: Vec<String> = steps
        .iter()
        .filter(|step| step.kind == Some(StepKind::Image) && step.image_origin.as_deref() == Some("viewed"))
        .map(|step| step.source_file.as_deref().map_or_else(|| base_name(step.file.as_deref().unwrap_or("Viewed image")), base_name))
        .collect();
    if !viewed.is_empty() {
        rows.card(format!("{id}.v"), Card::Viewed(viewed));
    }
    for (n, card) in media_cards(steps).into_iter().enumerate() {
        rows.card(format!("{id}.m{n}"), card);
    }
    if answered {
        rows.push(id.to_owned(), TranscriptItem::Assistant(shown_answer(&activity.kept, &activity.answer)));
    } else if failed {
        rows.push(id.to_owned(), TranscriptItem::Assistant("_The turn failed._".into()));
    }
    if after_credits && !holds {
        let (steps, entries) = activity.after;
        rows.fold(format!("{id}.g"), Fold::with_entries(steps, entries, credits).streaming(live.is_some()));
    }
    let thought = if live.is_none_or(|live| live.asking) { unspoken_thought(body, steps) } else { String::new() };
    if !thought.is_empty() {
        rows.card(format!("{id}.t"), Card::Thought(thought));
    }
}

/// `liveActivity`: the calls the reply is running now, the steps after its last text while no text followed them.
pub fn live_activity(body: &str, steps: &[ChatStep]) -> Vec<ChatStep> {
    let activity = reply_activity(body, steps, false);
    if activity.answer.trim().is_empty() { activity.before.0 } else { activity.after.0 }
}

/// `loaderActivity`: the live calls the loader shows in place of their fold, unless one of them waits or waited for
/// approval, which keeps the group in the transcript beside its card.
pub fn loader_activity(body: &str, steps: &[ChatStep], waited: &BTreeSet<String>) -> Vec<ChatStep> {
    let live = live_activity(body, steps);
    if live.iter().any(|step| waited.contains(step.id.as_ref())) { Vec::new() } else { live }
}

/// The running turn's rows, keyed `live…`, and the calls the loader holds.
pub fn live_rows(run: &AgentRun, waited: &BTreeSet<String>, asking: bool) -> (Vec<TranscriptItem>, Vec<String>, Vec<ChatStep>) {
    let loader = if asking { Vec::new() } else { loader_activity(&run.text, &run.steps, waited) };
    let mut rows = Rows { items: Vec::new(), keys: Vec::new() };
    let source = ReplySource { id: "live", body: &run.text, steps: &run.steps, credits: None, failed: false, settled: false };
    reply_rows(&mut rows, &source, Some(Live { asking, holds: !loader.is_empty() }));
    (rows.items, rows.keys, loader)
}

fn media_cards(steps: &[ChatStep]) -> Vec<Card> {
    let mut media = Vec::new();
    for step in steps {
        if step.kind == Some(StepKind::Image) && step.image_origin.as_deref() != Some("viewed") {
            media.push(Card::Generated(base_name(step.file.as_deref().unwrap_or("image.png"))));
        }
    }
    let mut artifacts: Vec<&crate::data::ArtifactRef> = Vec::new();
    for artifact in steps.iter().filter(|step| artifact_card(step)).filter_map(|step| step.artifact.as_ref()) {
        match artifacts.iter().position(|seen| seen.id == artifact.id) {
            Some(at) if artifacts[at].version < artifact.version => artifacts[at] = artifact,
            Some(_) => {}
            None => artifacts.push(artifact),
        }
    }
    media.extend(artifacts.into_iter().map(|artifact| Card::Artifact {
        id: artifact.id.to_string(),
        title: artifact.title.to_string(),
        format: artifact.format.as_deref().unwrap_or("design").to_owned(),
        version: artifact.version,
        group: artifact.group.as_deref().map(str::to_owned),
    }));
    media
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
                Some(run) if run.waiting() => SubchatTone::NeedsYou,
                Some(_) => SubchatTone::Working,
                None if chat.last_outcome() == Some(Outcome::Failed) => SubchatTone::Failed,
                None => SubchatTone::Done,
            };
            SubchatEntry { key, title: chat.display_title(&[]), tone, unread: chat.unread }
        })
        .collect()
}
