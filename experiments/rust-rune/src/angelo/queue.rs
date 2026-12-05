//! Above Angelo's box, everything that needs the owner, one at a time (`answer-queue.tsx` and `QuestionCard` in
//! `OrchestratorComposer.tsx`): the task's kind and title, `‹ 1 of 3 ›` paging and Hide, then its body (Angelo's own
//! question or Project pick as numbered options, a failed start with Re-route and Dismiss, or its Chat's approval or
//! question answered in place), More context and Open Chat. An answer sent moves to the next one; Hide keeps the card
//! away until the set of waiting tasks changes. While Angelo's own question shows, the box's Enter sends what was
//! typed as its answer, or as the Project's name.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use rune::{El, TextEdit, Tx, col, el, row, text};
use serde_json::{Value, json};

use super::tasks::{Card, Column, Kind};
use crate::app::State;
use crate::data::{
    AgentQuestion, AgentRun, ChatAction, LOCAL, PermissionKind, PermissionRequest, QuestionAnswer, QuestionRequest, SentAnswer,
};
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CHIP, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_11, TEXT_12, TEXT_13, TEXT_15, weight};
use crate::ui::button::{Button, IconButton, IconSide, Size, Variant};
use crate::ui::field::entry;
use crate::ui::motion::Press;
use crate::ui::scroll::scroll_area;
use crate::workspace::chat::transcript::approval::{always_allow_label, approval_kind, approval_note, parameter_list};
use crate::workspace::chat::transcript::state::{Then, act};

pub const KEY: &str = "angelo/queue";
const OPTIONS_MAX: f32 = 280.0;

/// What a waiting task Chat asks the owner, answerable outside its transcript (`TaskAsk`).
#[derive(Clone, Debug, PartialEq)]
pub enum Ask {
    Approval(PermissionRequest),
    Question(QuestionRequest),
}

impl Ask {
    fn request_id(&self) -> &str {
        match self {
            Ask::Approval(request) => &request.request_id,
            Ask::Question(request) => &request.request_id,
        }
    }
}

/// `pendingAsk`: the run's first approval it still waits on, else its first question.
pub fn pending_ask(run: &AgentRun) -> Option<Ask> {
    let open = |id: &Arc<str>| !run.answered.contains_key(id);
    if let Some(approval) = run.approvals.iter().find(|request| open(&request.request_id)) {
        return Some(Ask::Approval(approval.clone()));
    }
    run.questions.iter().find(|request| open(&request.request_id)).map(|request| Ask::Question(request.clone()))
}

/// `asksInComposer`: a plain question, not a secret or a bug report.
pub fn asks_in_composer(request: &QuestionRequest) -> bool {
    request.secret_request.is_none() && request.bug_report.is_none() && !request.questions.iter().any(|question| question.secret)
}

/// `isDirectRun`: "run on Codex: …" and "run … on Claude" go to the router as a new task, even while a question shows.
pub fn is_direct_run(text: &str) -> bool {
    let lower = text.trim().to_lowercase();
    let rest = lower.strip_prefix("please ").unwrap_or(&lower);
    rest.starts_with("run ") && [" on ", " with ", " using "].iter().any(|word| rest.contains(word))
}

fn kind_id(kind: Kind) -> &'static str {
    match kind {
        Kind::Deciding => "deciding",
        Kind::PickProject => "pick-project",
        Kind::Answer => "answer",
        Kind::Failed => "failed",
        Kind::Chat => "chat",
    }
}

/// `sentId`: a task and what it asked, so its next request shows once this one is answered.
pub fn sent_id(card: &Card) -> String {
    format!("{}:{}", card.id, card.ask.as_ref().map_or(kind_id(card.kind), Ask::request_id))
}

/// `kindIcon`.
pub fn kind_icon(card: &Card) -> &'static rune::Icon {
    match (&card.kind, &card.ask) {
        (Kind::PickProject, _) => &icons::FOLDER_01,
        (_, Some(Ask::Approval(_))) => &icons::SHIELD_ALERT,
        (Kind::Answer, _) | (_, Some(Ask::Question(_))) => &icons::BUBBLE_CHAT_QUESTION,
        _ => &icons::ALERT_02,
    }
}

/// The queue's state (`useAnswerQueue`, with the card's context toggle and its Chat question's drafts).
#[derive(Default)]
pub struct Queue {
    /// Answers sent, by [`sent_id`], so a card leaves before the host says so.
    pub sent: BTreeSet<String>,
    /// The task shown; the first waiting one when it is gone.
    pub focus: Option<String>,
    pub busy: bool,
    pub error: String,
    /// The last move: 1 forward, -1 back.
    pub step: i8,
    /// The waiting tasks Hide was pressed for; a new or answered one brings the card back.
    pub hidden_for: Option<String>,
    pub context: bool,
    /// A Chat question's picks, by request and question id.
    pub picks: BTreeMap<String, BTreeSet<String>>,
    /// A Chat question's typed answers, by request and question id, the active one in `field`.
    pub typed: BTreeMap<String, String>,
    pub field: TextEdit,
    /// The Chat question shown, of several.
    pub tab: usize,
}

impl Queue {
    fn reset_drafts(&mut self) {
        self.picks.clear();
        self.typed.clear();
        self.field = TextEdit::default();
        self.tab = 0;
        self.context = false;
    }
}

fn draft_key(request: &str, question: &str) -> String {
    format!("{request}/{question}")
}

/// The waiting tasks shown and the one on screen, unless hidden.
pub struct Shown {
    pub cards: Vec<Card>,
    pub at: usize,
}

impl Shown {
    pub fn card(&self) -> Option<&Card> {
        self.cards.get(self.at)
    }
}

fn waiting_ids(cards: &[Card]) -> String {
    cards.iter().map(|card| card.id.as_str()).collect::<Vec<_>>().join(",")
}

impl State {
    /// Every task that needs the owner and has no answer on its way (`shown`).
    pub fn angelo_queue(&self) -> Shown {
        let queue = &self.angelo.queue;
        let cards: Vec<Card> =
            self.angelo_cards().into_iter().filter(|card| card.column == Column::Needs && !queue.sent.contains(&sent_id(card))).collect();
        let at = queue.focus.as_ref().and_then(|focus| cards.iter().position(|card| &card.id == focus)).unwrap_or(0);
        Shown { cards, at }
    }

    /// The queue as the box shows it: nothing while hidden for the tasks waiting now.
    pub fn angelo_queue_shown(&self) -> Option<Shown> {
        let shown = self.angelo_queue();
        let hidden = self.angelo.queue.hidden_for.as_deref() == Some(waiting_ids(&shown.cards).as_str());
        (!hidden && !shown.cards.is_empty()).then_some(shown)
    }

    /// Paging (`move`).
    pub fn angelo_queue_move(&mut self, by: isize) {
        let shown = self.angelo_queue();
        let count = shown.cards.len() as isize;
        if count < 2 {
            return;
        }
        let next = (shown.at as isize + by).rem_euclid(count) as usize;
        self.angelo.queue.focus = Some(shown.cards[next].id.clone());
        self.angelo.queue.step = by.signum() as i8;
        self.angelo.queue.error.clear();
        self.angelo.queue.reset_drafts();
    }

    pub fn angelo_queue_hide(&mut self) {
        self.angelo.queue.hidden_for = Some(waiting_ids(&self.angelo_queue().cards));
    }

    /// The side panel's row of a task without a Chat to open: the card shows it (`onPick`).
    pub fn angelo_queue_focus(&mut self, id: &str) {
        if self.angelo.queue.focus.as_deref() != Some(id) {
            self.angelo.queue.reset_drafts();
        }
        self.angelo.queue.focus = Some(id.to_string());
        self.angelo.queue.hidden_for = None;
        self.angelo.queue.error.clear();
    }

    /// The shown card's id once sent, and the one to show next.
    fn queue_leaving(&self) -> Option<(String, Option<String>)> {
        let shown = self.angelo_queue();
        let card = shown.card()?;
        let id = sent_id(card);
        let rest: Vec<&Card> = shown.cards.iter().filter(|entry| sent_id(entry) != id).collect();
        let next = rest.get(shown.at.min(rest.len().saturating_sub(1))).map(|entry| entry.id.clone());
        Some((id, next))
    }

    fn queue_sent(&mut self, id: String, next: Option<String>) {
        let queue = &mut self.angelo.queue;
        queue.sent.insert(id);
        queue.focus = next;
        queue.step = 1;
        queue.reset_drafts();
    }

    /// Sends one of the queue's `orchestrator:task:*` answers (`send`): the card leaves once the host takes it; a
    /// `false` answer means it no longer waits.
    pub fn angelo_queue_call(&mut self, method: &str, args: Value) {
        if self.angelo.queue.busy {
            return;
        }
        let Some((id, next)) = self.queue_leaving() else { return };
        self.angelo.queue.busy = true;
        self.angelo.queue.error.clear();
        self.settings_request(format!("{KEY}/{method}"), LOCAL, method, args, move |s, answer| {
            s.angelo.queue.busy = false;
            match answer {
                Ok(Value::Bool(false)) => s.angelo.queue.error = "This is no longer waiting.".into(),
                Ok(_) => s.queue_sent(id, next),
                Err(error) => s.angelo.queue.error = error.to_string(),
            }
            s.angelo_read();
        });
    }

    /// An answer to the shown card's Chat, as its transcript would send it.
    fn queue_chat(&mut self, key: String, request: Arc<str>, sent: SentAnswer, action: ChatAction) {
        let Some((id, next)) = self.queue_leaving() else { return };
        self.queue_sent(id, next);
        if self.model.chat.key == key {
            self.record_answer(&request, sent);
        } else {
            self.sidebar.data.runs.answer(&key, &request, sent);
            self.sidebar.refresh();
        }
        act(self, action, Then::Nothing);
    }

    fn queue_respond(&mut self, key: String, request: Arc<str>, answer: SentAnswer) {
        let action = ChatAction::RespondPermission { chat: key.clone(), request_id: request.clone(), answer };
        self.queue_chat(key, request, answer, action);
    }

    fn queue_answer(&mut self, key: String, request: Arc<str>, answers: Option<Vec<QuestionAnswer>>) {
        let sent = if answers.is_some() { SentAnswer::Answered } else { SentAnswer::Dismissed };
        let action = ChatAction::AnswerQuestion { chat: key.clone(), request_id: request.clone(), answers };
        self.queue_chat(key, request, sent, action);
    }

    /// The box's Enter while Angelo's own question shows: the typed answer, or the Project named (`submit`).
    pub fn angelo_typed_answer(&mut self) -> bool {
        let Some(card) = self.angelo_queue_shown().and_then(|shown| shown.card().cloned()) else { return false };
        let text = self.angelo.draft.text.trim().to_string();
        if text.is_empty() || is_direct_run(&text) || !matches!(card.kind, Kind::Answer | Kind::PickProject) {
            return false;
        }
        if card.kind == Kind::Answer {
            self.angelo_queue_call("orchestrator:task:answer", json!([card.id, text]));
        } else {
            let Some((path, _)) = self.angelo.projects.iter().find(|(_, name)| name.to_lowercase() == text.to_lowercase()).cloned() else {
                self.angelo.queue.error = "Pick one of the Projects above, or type its exact name.".into();
                return true;
            };
            self.angelo_queue_call("orchestrator:task:project", json!([card.id, path]));
        }
        self.angelo.draft = TextEdit::default();
        self.angelo.draft.focused = true;
        true
    }

    /// The box's placeholder: the typed answer's while Angelo's own question shows.
    pub fn angelo_placeholder(&self) -> String {
        let card = self.angelo_queue_shown().and_then(|shown| shown.card().map(|card| card.kind));
        match card {
            Some(Kind::Answer) => "Or type your own answer\u{2026}".into(),
            Some(Kind::PickProject) => "Or type the Project's name\u{2026}".into(),
            _ => format!("Ask {} to do something\u{2026}", self.angelo.snapshot.name),
        }
    }

    fn queue_question(&self) -> Option<(String, QuestionRequest)> {
        let card = self.angelo_queue_shown()?.card()?.clone();
        match (card.key, card.ask) {
            (Some(key), Some(Ask::Question(request))) if asks_in_composer(&request) => Some((key, request)),
            _ => None,
        }
    }

    fn queue_tab(&self, request: &QuestionRequest) -> usize {
        self.angelo.queue.tab.min(request.questions.len().saturating_sub(1))
    }

    fn queue_store_typed(&mut self, request: &QuestionRequest) {
        let Some(question) = request.questions.get(self.queue_tab(request)) else { return };
        let text = self.angelo.queue.field.text.clone();
        self.angelo.queue.typed.insert(draft_key(&request.request_id, &question.id), text);
    }

    fn queue_select_tab(&mut self, request: &QuestionRequest, tab: usize) {
        self.queue_store_typed(request);
        let tab = tab.min(request.questions.len().saturating_sub(1));
        self.angelo.queue.tab = tab;
        let typed = request.questions.get(tab).and_then(|q| self.angelo.queue.typed.get(&draft_key(&request.request_id, &q.id))).cloned();
        self.angelo.queue.field = TextEdit::new(typed.unwrap_or_default());
    }

    /// `draftAnswers`: each question's picks in the options' order and its typed answer, or nothing while one is
    /// unanswered.
    fn queue_drafts(&self, request: &QuestionRequest) -> Option<Vec<QuestionAnswer>> {
        let tab = self.queue_tab(request);
        request
            .questions
            .iter()
            .enumerate()
            .map(|(i, question)| {
                let key = draft_key(&request.request_id, &question.id);
                let picks = self.angelo.queue.picks.get(&key);
                let mut values: Vec<Arc<str>> = question
                    .options
                    .iter()
                    .filter(|option| picks.is_some_and(|set| set.contains(&option.label)))
                    .map(|option| Arc::from(option.label.as_str()))
                    .collect();
                let typed = if i == tab {
                    self.angelo.queue.field.text.clone()
                } else {
                    self.angelo.queue.typed.get(&key).cloned().unwrap_or_default()
                };
                if question.allow_other && !typed.trim().is_empty() {
                    values.push(typed.trim().into());
                }
                (!values.is_empty()).then(|| (Arc::from(question.id.as_str()), values))
            })
            .collect()
    }

    fn queue_answered(&self, request: &QuestionRequest, index: usize) -> bool {
        let Some(question) = request.questions.get(index) else { return false };
        let key = draft_key(&request.request_id, &question.id);
        let typed = if index == self.queue_tab(request) { Some(&self.angelo.queue.field.text) } else { self.angelo.queue.typed.get(&key) };
        self.angelo.queue.picks.get(&key).is_some_and(|set| !set.is_empty())
            || (question.allow_other && typed.is_some_and(|typed| !typed.trim().is_empty()))
    }

    /// Picks `label` on the shown Chat question: a lone single choice sends, one of several moves on.
    pub fn angelo_queue_pick(&mut self, label: &str) {
        let Some((key, request)) = self.queue_question() else { return };
        let tab = self.queue_tab(&request);
        let Some(question) = request.questions.get(tab).cloned() else { return };
        let picks = self.angelo.queue.picks.entry(draft_key(&request.request_id, &question.id)).or_default();
        if question.multi_select {
            if !picks.remove(label) {
                picks.insert(label.to_string());
            }
            return;
        }
        *picks = BTreeSet::from([label.to_string()]);
        self.angelo.queue.field = TextEdit::default();
        if request.questions.len() == 1 {
            let answers = self.queue_drafts(&request);
            self.queue_answer(key, request.request_id.clone(), answers);
        } else if tab + 1 < request.questions.len() {
            self.queue_select_tab(&request, tab + 1);
        }
    }

    /// The compact field's send: on to the next question, or every answer once each has one (`advance`).
    pub fn angelo_queue_advance(&mut self) {
        let Some((key, request)) = self.queue_question() else { return };
        let tab = self.queue_tab(&request);
        if !self.queue_answered(&request, tab) {
            return;
        }
        if let Some(next) = (0..request.questions.len()).find(|&i| i != tab && !self.queue_answered(&request, i)) {
            self.queue_select_tab(&request, next);
            return;
        }
        if let Some(answers) = self.queue_drafts(&request) {
            self.queue_answer(key, request.request_id.clone(), Some(answers));
        }
    }

    pub fn angelo_queue_skip(&mut self) {
        let Some((key, request)) = self.queue_question() else { return };
        self.queue_answer(key, request.request_id.clone(), None);
    }
}

/// `QuestionOptionRow`.
/// An option row's state: picked, one of several that can be picked, and greyed while an answer is on its way.
#[derive(Clone, Copy)]
struct Pick {
    on: bool,
    multi: bool,
    disabled: bool,
}

fn option_row(look: Look, at: &str, index: usize, label: &str, description: Option<&str>, pick: Pick) -> El {
    let Pick { on, multi, disabled } = pick;
    let t = look.t;
    let mark: El = if multi && on {
        icons::glyph(&icons::TICK_02, IconSize::S12, t.on_ink)
    } else {
        text(if index < 9 { (index + 1).to_string() } else { String::new() }).font(look.ui(weight(TEXT_11, SEMIBOLD))).color(if on {
            t.on_ink
        } else {
            t.ink2
        })
    };
    row()
        .key(format!("{at}/option/{index}"))
        .w_full()
        .gap(10.0)
        .items_start()
        .px(6.0)
        .py(6.0)
        .radius(RADIUS_CONTROL)
        .fill(if on { t.hover2 } else { rune::Color::TRANSPARENT })
        .hover(t.hover)
        .press_now(t.hover2)
        .role(if multi { "checkbox" } else { "radio" })
        .label(label.to_string())
        .opacity(if disabled { 0.5 } else { 1.0 })
        .child(el().mt(1.0).size(20.0, 20.0).radius(RADIUS_CHIP).fill(if on { t.ink } else { t.field }).center().child(mark))
        .child(
            col().grow(1.0).min_w(0.0).child(text(label.to_string()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).wrap()).children(
                description
                    .filter(|d| !d.is_empty())
                    .map(|d| text(d.to_string()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).wrap()),
            ),
        )
}

/// A row's height: 6 above and below a 20px key, or a 13px label over a 12px description.
fn row_height(described: bool) -> f32 {
    if described { 46.0 } else { 33.0 }
}

/// The options, scrolling past `OPTIONS_MAX` (`max-h-[min(40vh,280px)]`); `heights` sizes the viewport.
fn options(look: Look, key: &str, label: &str, multi: bool, rows: Vec<El>, heights: f32) -> El {
    let list = col()
        .key(format!("{key}/options"))
        .role(if multi { "group" } else { "radiogroup" })
        .label(label.to_string())
        .w_full()
        .gap(2.0)
        .children(rows);
    scroll_area(look, &format!("{key}/scroll"), list, 0.0).grow(0.0).h(heights.min(OPTIONS_MAX)).min_h(heights.min(OPTIONS_MAX))
}

fn list_height(described: impl Iterator<Item = bool>) -> f32 {
    let (count, sum) = described.fold((0, 0.0), |(n, h), d| (n + 1, h + row_height(d)));
    sum + 2.0 * (count as f32 - 1.0).max(0.0)
}

fn heading(look: Look, words: &str) -> El {
    text(words.to_string()).font(look.ui(weight(TEXT_15, SEMIBOLD))).color(look.t.ink).wrap().px(4.0).role("heading").level(2)
}

/// `OwnQuestion`: what Angelo asked before starting, or which Project it is for.
fn own_question(s: &State, look: Look, card: &Card, at: &str) -> El {
    let busy = s.angelo.queue.busy;
    let rows: Vec<El> = if card.kind == Kind::Answer {
        card.task
            .question
            .iter()
            .flat_map(|question| question.options.iter())
            .enumerate()
            .map(|(i, option)| {
                let (id, label) = (card.id.clone(), option.label.clone());
                option_row(look, at, i, &option.label, Some(&option.description), Pick { on: false, multi: false, disabled: busy })
                    .on_press(move |s: &mut State| s.angelo_queue_call("orchestrator:task:answer", json!([id, label])))
            })
            .collect()
    } else {
        s.angelo
            .projects
            .iter()
            .enumerate()
            .map(|(i, (path, name))| {
                let (id, path) = (card.id.clone(), path.clone());
                option_row(look, at, i, name, None, Pick { on: false, multi: false, disabled: busy })
                    .on_press(move |s: &mut State| s.angelo_queue_call("orchestrator:task:project", json!([id, path])))
            })
            .collect()
    };
    let heights = if card.kind == Kind::Answer {
        list_height(card.task.question.iter().flat_map(|question| question.options.iter()).map(|option| !option.description.is_empty()))
    } else {
        list_height(s.angelo.projects.iter().map(|_| false))
    };
    let mut body = col().w_full().gap(6.0).child(heading(look, &card.detail));
    if !rows.is_empty() {
        body = body.child(options(look, at, &card.detail, false, rows, heights));
    }
    body
}

fn failed(s: &State, look: Look, card: &Card, at: &str) -> El {
    let busy = s.angelo.queue.busy;
    let (reroute, dismiss) = (card.id.clone(), card.id.clone());
    col()
        .w_full()
        .gap(6.0)
        .child(text(card.detail.clone()).font(look.ui(weight(TEXT_12, REGULAR))).color(look.t.red_ink).wrap().role("alert"))
        .child(
            row()
                .w_full()
                .gap(6.0)
                .center_y()
                .child(
                    Button::new(format!("{at}/reroute"), "Re-route")
                        .variant(Variant::Secondary)
                        .size(Size::Xs)
                        .disabled(busy)
                        .on_press(move |s: &mut State, _| s.angelo_queue_call("orchestrator:task:reroute", json!([reroute, {}])))
                        .build(look),
                )
                .child(el().grow(1.0))
                .child(
                    Button::new(format!("{at}/dismiss"), "Dismiss")
                        .variant(Variant::Quiet)
                        .size(Size::Xs)
                        .disabled(busy)
                        .on_press(move |s: &mut State, _| s.angelo_queue_call("orchestrator:task:dismiss", json!([dismiss])))
                        .build(look),
                ),
        )
}

/// `PermissionCard variant="inline"`: the kind, the title, the note and parameters, and Deny, Always allow, Allow once.
fn approval(look: Look, at: &str, chat: &str, request: &PermissionRequest) -> El {
    let t = look.t;
    let setup = request.kind == PermissionKind::Setup;
    let answer = |key: &str, label: String, variant: Variant, sent: SentAnswer| {
        let (chat, id) = (chat.to_string(), request.request_id.clone());
        Button::new(format!("{at}/{key}"), label)
            .variant(variant)
            .on_press(move |s: &mut State, _| s.queue_respond(chat.clone(), id.clone(), sent))
            .build(look)
    };
    let note = approval_note(request, 0);
    col()
        .key(format!("{at}/approval"))
        .role("group")
        .label("Tool approval")
        .w_full()
        .px(4.0)
        .gap(16.0)
        .child(
            col()
                .w_full()
                .child(text(approval_kind(request)).font(look.ui(weight(TEXT_11, MEDIUM))).color(t.ink3).truncate().min_w(0.0))
                .child(text(request.title.replace('`', "")).font(look.ui(weight(TEXT_13, SEMIBOLD))).color(t.ink).wrap().mt(2.0))
                .children((!note.is_empty()).then(|| text(note).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).wrap().mt(8.0))),
        )
        .children(parameter_list(look, request))
        .child(
            row()
                .w_full()
                .flex_wrap()
                .gap(8.0)
                .justify_end()
                .child(answer("deny", if setup { "Skip setup" } else { "Deny" }.into(), Variant::DangerGhost, SentAnswer::Deny))
                .children(
                    request
                        .allow_for_chat
                        .then(|| answer("always", always_allow_label(request), Variant::Secondary, SentAnswer::AllowForChat)),
                )
                .child(answer("once", if setup { "Run once" } else { "Allow once" }.into(), Variant::Primary, SentAnswer::Allow)),
        )
}

/// `CompactQuestionComposer`: the Chat's question, its options and a field for a typed answer.
fn chat_question(s: &State, look: Look, request: &QuestionRequest, at: &str) -> El {
    let t = look.t;
    let tab = s.queue_tab(request);
    let question: &AgentQuestion = &request.questions[tab];
    let several = request.questions.len() > 1;
    let picks = s.angelo.queue.picks.get(&draft_key(&request.request_id, &question.id));
    let mut top = row().w_full().min_h(28.0).gap(4.0).center_y();
    if several {
        let (back, on) = (request.clone(), request.clone());
        top = top
            .child(
                text(if question.header.trim().is_empty() { format!("Question {}", tab + 1) } else { question.header.trim().to_string() })
                    .font(look.ui(weight(TEXT_12, MEDIUM)))
                    .color(t.ink)
                    .truncate()
                    .min_w(0.0)
                    .shrink()
                    .grow(1.0)
                    .px(4.0),
            )
            .child(
                IconButton::new(format!("{at}/question/previous"), &icons::ARROW_LEFT_01, "Previous question")
                    .size(IconSide::S24)
                    .disabled(tab == 0)
                    .on_press(move |s: &mut State, _| s.queue_select_tab(&back, tab.saturating_sub(1)))
                    .build(look),
            )
            .child(text(format!("{} of {}", tab + 1, request.questions.len())).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3))
            .child(
                IconButton::new(format!("{at}/question/next"), &icons::ARROW_RIGHT_01, "Next question")
                    .size(IconSide::S24)
                    .disabled(tab + 1 >= request.questions.len())
                    .on_press(move |s: &mut State, _| s.queue_select_tab(&on, tab + 1))
                    .build(look),
            );
    } else {
        top = top.child(el().grow(1.0).min_w(0.0).child(heading(look, &question.question)));
    }
    top = top.child(
        Button::new(format!("{at}/skip"), "Skip")
            .variant(Variant::Quiet)
            .size(Size::Xs)
            .on_press(|s: &mut State, _| s.angelo_queue_skip())
            .build(look),
    );
    let rows: Vec<El> = question
        .options
        .iter()
        .enumerate()
        .map(|(i, option)| {
            let label = option.label.clone();
            option_row(
                look,
                at,
                i,
                &option.label,
                option.description.as_deref(),
                Pick { on: picks.is_some_and(|set| set.contains(&option.label)), multi: question.multi_select, disabled: false },
            )
            .on_press(move |s: &mut State| s.angelo_queue_pick(&label))
        })
        .collect();
    let heights = list_height(question.options.iter().map(|option| option.description.as_deref().is_some_and(|d| !d.is_empty())));
    let placeholder = match (question.allow_other, question.options.is_empty()) {
        (false, _) => "Choose an option above",
        (true, false) => "Or type your own answer\u{2026}",
        (true, true) => "Type your answer\u{2026}",
    };
    let ready = s.queue_answered(request, tab);
    let mut input = entry(look, &s.angelo.queue.field, look.ui(weight(TEXT_13, REGULAR)), placeholder)
        .key(format!("{at}/answer"))
        .label(placeholder)
        .grow(1.0)
        .min_w(0.0)
        .single_line();
    if question.allow_other {
        input = input.on_edit(|s: &mut State| &mut s.angelo.queue.field).on_key_preview(|s: &mut State, ev, _: &mut Tx| {
            if ev.key == rune::Key::Enter && !(ev.mods.shift || ev.mods.alt || ev.mods.cmd || ev.mods.ctrl) {
                s.angelo_queue_advance();
                return true;
            }
            false
        });
    }
    let send = el()
        .key(format!("{at}/send"))
        .role("button")
        .label("Send answer")
        .size(28.0, 28.0)
        .radius(14.0)
        .fill(t.ink)
        .center()
        .opacity(if ready { 1.0 } else { 0.4 })
        .child(icons::glyph(&icons::ARROW_UP_02, IconSize::S16, t.on_ink));
    let send = if ready { send.on_press(|s: &mut State| s.angelo_queue_advance()) } else { send };
    col()
        .w_full()
        .gap(8.0)
        .child(
            col()
                .w_full()
                .role("group")
                .label("Agent question")
                .child(top)
                .children(several.then(|| heading(look, &question.question).mt(4.0)))
                .children(
                    question
                        .multi_select
                        .then(|| text("Pick any that apply.").font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).mt(2.0).px(4.0)),
                )
                .children(
                    (!rows.is_empty()).then(|| {
                        options(look, &format!("{at}/question"), &question.question, question.multi_select, rows, heights).mt(10.0)
                    }),
                ),
        )
        .child(
            row().w_full().min_h(36.0).gap(4.0).center_y().radius(RADIUS_CONTROL).fill(t.field).pl(10.0).pr(4.0).child(input).child(send),
        )
}

/// The card's question, approval or failure; `at` keys its controls.
pub fn body(s: &State, look: Look, card: &Card, at: &str) -> El {
    match (card.kind, &card.key, &card.ask) {
        (Kind::Answer | Kind::PickProject, _, _) => own_question(s, look, card, at),
        (Kind::Failed, _, _) => failed(s, look, card, at),
        (_, Some(_), Some(Ask::Question(request))) if asks_in_composer(request) => chat_question(s, look, request, at),
        (_, Some(key), Some(Ask::Approval(request))) => approval(look, at, key, request),
        _ => text(card.detail.clone()).font(look.ui(weight(TEXT_13, REGULAR))).color(look.t.ink2).wrap().px(4.0),
    }
}

/// `contextOf`.
pub fn context_of(s: &State, card: &Card) -> String {
    let task = &card.task;
    let asked = task.request.as_deref().unwrap_or(&task.prompt);
    let place = match task.project.as_deref() {
        Some(path) => format!("In {}.", s.angelo_project_name(Some(path))),
        None => task.reason.project.clone().unwrap_or_else(|| "No Project yet.".into()),
    };
    format!("You asked: {asked}\n{place}")
}

/// `QuestionCard`: the card above the box, or nothing while no task waits or the owner hid it.
pub fn view(s: &State, look: Look) -> Option<El> {
    let t = look.t;
    let shown = s.angelo_queue_shown()?;
    let card = shown.card()?;
    let queue = &s.angelo.queue;
    let failed = card.failed();
    let mut header = row()
        .key(format!("{KEY}/header"))
        .w_full()
        .h(24.0)
        .pl(4.0)
        .gap(4.0)
        .center_y()
        .child(icons::glyph(kind_icon(card), IconSize::S14, if failed { t.red } else { t.orange }))
        .child(text(card.title.clone()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).truncate().min_w(0.0).shrink().grow(1.0));
    if shown.cards.len() > 1 {
        header = header
            .child(
                IconButton::new(format!("{KEY}/previous"), &icons::ARROW_LEFT_01, "Previous")
                    .size(IconSide::S24)
                    .on_press(|s: &mut State, _| s.angelo_queue_move(-1))
                    .build(look),
            )
            .child(
                text(format!("{} of {}", shown.at + 1, shown.cards.len()))
                    .key(format!("{KEY}/position"))
                    .font(look.ui(weight(TEXT_12, REGULAR)))
                    .color(t.ink3),
            )
            .child(
                IconButton::new(format!("{KEY}/next"), &icons::ARROW_RIGHT_01, "Next")
                    .size(IconSide::S24)
                    .on_press(|s: &mut State, _| s.angelo_queue_move(1))
                    .build(look),
            );
    }
    header = header.child(
        Button::new(format!("{KEY}/hide"), "Hide")
            .variant(Variant::Quiet)
            .size(Size::Xs)
            .on_press(|s: &mut State, _| s.angelo_queue_hide())
            .build(look),
    );
    let open = card.key.clone().filter(|_| card.kind == Kind::Chat);
    let actions = row()
        .gap(4.0)
        .child(
            Button::new(format!("{KEY}/context"), if queue.context { "Less context" } else { "More context" })
                .variant(Variant::Quiet)
                .size(Size::Xs)
                .icon(&icons::INFORMATION_CIRCLE)
                .on_press(|s: &mut State, _| s.angelo.queue.context = !s.angelo.queue.context)
                .build(look),
        )
        .children(open.map(|key| {
            Button::new(format!("{KEY}/open"), "Open Chat")
                .variant(Variant::Quiet)
                .size(Size::Xs)
                .icon(&icons::BUBBLE_CHAT)
                .on_press(move |s: &mut State, _| s.angelo_open_task(&key))
                .build(look)
        }));
    Some(
        col()
            .key(KEY)
            .role("group")
            .label("Needs you")
            .w_full()
            .gap(6.0)
            .pb(8.0)
            .mb(8.0)
            .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
            .child(header)
            .child(body(s, look, card, KEY))
            .children((!queue.error.is_empty()).then(|| {
                text(queue.error.clone())
                    .key(format!("{KEY}/error"))
                    .font(look.ui(weight(TEXT_12, REGULAR)))
                    .color(t.red_ink)
                    .wrap()
                    .px(4.0)
                    .role("alert")
            }))
            .children(queue.context.then(|| {
                text(context_of(s, card)).key(format!("{KEY}/why")).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).wrap().px(4.0)
            }))
            .child(actions),
    )
}
