//! The agent's question, asked in the composer as the desktop's `QuestionPromptComposer`: the banner (the question,
//! tabs and `‹ 1 of 3 ›` for several, Skip, the numbered options) is the composer's header, the typed answer takes
//! the prompt's place, and Send moves to the next question or sends the answers. A single choice on a lone question
//! sends at once; with several, a pick moves to the next. Sources: `agents/ComposerQuestion.tsx`
//! (`QuestionPromptComposer`, `QuestionBanner`, `QuestionOptionRow`) and `lib/question-answers.ts`.

use std::collections::BTreeSet;
use std::sync::Arc;

use rune::{El, Key, KeyEvent, TextEdit, TextStyle, Tx, col, el, row, text};

use super::state::{Then, act};
use crate::app::State;
use crate::data::{AgentQuestion, ChatAction, QuestionAnswer, QuestionRequest, SentAnswer};
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CHIP, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_11, TEXT_12, TEXT_13, TEXT_15, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::field::entry;
use crate::ui::motion::Press;

const OPTIONS_MAX: f32 = 320.0;

pub(super) fn draft_key(request: &str, question: &str) -> String {
    format!("{request}/{question}")
}

/// The question the agent waits on, and how many more wait after it. Read from what the composer reads of the open
/// Chat, so a streamed token leaves the composer as it was.
pub fn asking(s: &State) -> Option<(&QuestionRequest, usize)> {
    let inputs = &s.model.composer;
    let sent = |id: &str| s.chat_column.sent.contains_key(id) || inputs.answered.contains_key(id);
    let open: Vec<&QuestionRequest> = inputs.questions.iter().filter(|q| !sent(&q.request_id)).collect();
    open.first().map(|first| (*first, open.len() - 1))
}

fn typed<'a>(s: &'a State, request: &str, question: &str) -> &'a str {
    s.chat_column.typed.get(&draft_key(request, question)).map_or("", |edit| edit.text.as_str())
}

fn picked<'a>(s: &'a State, request: &str, question: &str) -> Option<&'a BTreeSet<String>> {
    s.chat_column.picks.get(&draft_key(request, question))
}

/// `draftAnswers`: each question's picks in the options' order and the typed answer, or nothing while one is
/// unanswered.
pub fn draft_answers(s: &State, request: &QuestionRequest) -> Option<Vec<QuestionAnswer>> {
    request
        .questions
        .iter()
        .map(|question| {
            let picks = picked(s, &request.request_id, &question.id);
            let mut values: Vec<Arc<str>> = question
                .options
                .iter()
                .filter(|o| picks.is_some_and(|set| set.contains(&o.label)))
                .map(|o| Arc::from(o.label.as_str()))
                .collect();
            let typed = typed(s, &request.request_id, &question.id).trim();
            if question.allow_other && !typed.is_empty() {
                values.push(typed.into());
            }
            (!values.is_empty()).then(|| (Arc::from(question.id.as_str()), values))
        })
        .collect()
}

fn answered(s: &State, request: &QuestionRequest, question: &AgentQuestion) -> bool {
    let single = QuestionRequest { questions: vec![question.clone()], ..request.clone() };
    draft_answers(s, &single).is_some()
}

fn active(s: &State, request: &QuestionRequest) -> usize {
    s.chat_column.question_tab.min(request.questions.len().saturating_sub(1))
}

fn send(s: &mut State, request_id: &Arc<str>, answers: Option<Vec<QuestionAnswer>>) {
    s.record_answer(request_id, if answers.is_some() { SentAnswer::Answered } else { SentAnswer::Dismissed });
    s.chat_column.question_tab = 0;
    let chat = s.model.chat.key.clone();
    s.chat_column.remembered.save(&chat, request_id, None);
    act(s, ChatAction::AnswerQuestion { chat, request_id: request_id.clone(), answers }, Then::Nothing);
}

fn current(s: &State) -> Option<QuestionRequest> {
    asking(s).map(|(request, _)| request.clone())
}

/// Picks `label` on the active question: a single choice on a lone question sends, one of several moves on.
pub fn pick(s: &mut State, label: &str) {
    let Some(request) = current(s) else { return };
    let ix = active(s, &request);
    let question = &request.questions[ix];
    let key = draft_key(&request.request_id, &question.id);
    let set = s.chat_column.picks.entry(key.clone()).or_default();
    if question.multi_select {
        if !set.remove(label) {
            set.insert(label.to_owned());
        }
        super::question_memory::remember(s);
        return;
    }
    set.clear();
    set.insert(label.to_owned());
    s.chat_column.typed.remove(&key);
    if request.questions.len() == 1 {
        let answers = draft_answers(s, &request);
        send(s, &request.request_id, answers);
    } else if ix + 1 < request.questions.len() {
        set_tab(s, ix + 1);
    } else {
        super::question_memory::remember(s);
    }
}

fn set_tab(s: &mut State, tab: usize) {
    s.chat_column.question_tab = tab;
    super::question_memory::remember(s);
}

/// Send: the next question, or the answers once every one has one.
pub fn advance(s: &mut State) {
    let Some(request) = current(s) else { return };
    let ix = active(s, &request);
    if ix + 1 < request.questions.len() {
        if answered(s, &request, &request.questions[ix]) {
            set_tab(s, ix + 1);
        }
        return;
    }
    if let Some(answers) = draft_answers(s, &request) {
        send(s, &request.request_id, Some(answers));
    }
}

fn ready(s: &State, request: &QuestionRequest) -> bool {
    let ix = active(s, request);
    if ix + 1 < request.questions.len() { answered(s, request, &request.questions[ix]) } else { draft_answers(s, request).is_some() }
}

fn number_key(s: &mut State, key: &KeyEvent, _tx: &mut Tx) -> bool {
    let Key::Text(typed) = &key.key else { return false };
    let Some(n) = typed.parse::<usize>().ok().filter(|n| (1..=9).contains(n)) else { return false };
    let Some(request) = current(s) else { return false };
    let label = request.questions[active(s, &request)].options.get(n - 1).map(|o| o.label.clone());
    label.is_some_and(|label| {
        pick(s, &label);
        true
    })
}

/// `QuestionOptionRow`: the number key, label and description; a picked row fills and its key turns ink.
fn option_row(look: Look, key: String, index: usize, option: &crate::data::QuestionOption, on: bool, multi: bool) -> El {
    let t = look.t;
    let label = option.label.clone();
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
        .key(key)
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
        .label(option.label.clone())
        .on_press(move |s: &mut State| pick(s, &label))
        .child(el().mt(1.0).size(20.0, 20.0).radius(RADIUS_CHIP).fill(if on { t.ink } else { t.field }).center().child(mark))
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .child(text(option.label.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).wrap())
                .children(
                    option.description.as_ref().map(|d| text(d.clone()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).wrap()),
                ),
        )
}

fn tabs(s: &State, look: Look, key: &str, request: &QuestionRequest, ix: usize) -> El {
    let t = look.t;
    row().grow(1.0).min_w(0.0).gap(2.0).items_center().scroll_x().children(request.questions.iter().enumerate().map(|(i, question)| {
        let label = if question.header.trim().is_empty() { format!("Question {}", i + 1) } else { question.header.trim().to_owned() };
        let on = i == ix;
        row()
            .key(format!("{key}/tab/{i}"))
            .h(28.0)
            .px(8.0)
            .gap(4.0)
            .items_center()
            .radius(RADIUS_CONTROL)
            .fill(if on { t.hover2 } else { rune::Color::TRANSPARENT })
            .hover(t.hover)
            .role("tab")
            .label(label.clone())
            .on_press(move |s: &mut State| set_tab(s, i))
            .children(answered(s, request, question).then(|| icons::glyph(&icons::TICK_02, IconSize::S12, t.ink2)))
            .child(text(label).font(look.ui(weight(TEXT_12, MEDIUM))).color(if on { t.ink } else { t.ink2 }).nowrap())
    }))
}

/// The banner's `-mx-1 -mt-1`: it reaches past the composer's padding.
const BLEED: f32 = 4.0;
/// The banner's `border-b`, which Rune draws inside the box: its `pb-2` grows by it.
const RULE: f32 = 1.0;

fn banner(s: &State, look: Look, key: &str, request: &QuestionRequest, waiting: usize) -> El {
    let t = look.t;
    let ix = active(s, request);
    let question = &request.questions[ix];
    let several = request.questions.len() > 1;
    let heading = |q: &AgentQuestion| text(q.question.clone()).font(look.ui(weight(TEXT_15, SEMIBOLD))).color(t.ink).wrap().px(4.0);
    let icon = |k: &str, glyph: &'static rune::Icon, label: &str, disabled: bool, to: usize| {
        crate::ui::button::IconButton::new(format!("{key}/{k}"), glyph, label)
            .size(crate::ui::button::IconSide::S24)
            .disabled(disabled)
            .on_press(move |s: &mut State, _| set_tab(s, to))
            .build(look)
    };
    let mut top = row().w_full().min_h(28.0).gap(4.0).items_center();
    top = if several { top.child(tabs(s, look, key, request, ix)) } else { top.child(heading(question).grow(1.0).min_w(0.0)) };
    if several {
        top = top.child(
            row()
                .items_center()
                .child(icon("prev", &icons::ARROW_LEFT_01, "Previous question", ix == 0, ix.saturating_sub(1)))
                .child(text(format!("{} of {}", ix + 1, request.questions.len())).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3))
                .child(icon(
                    "next",
                    &icons::ARROW_RIGHT_01,
                    "Next question",
                    ix + 1 == request.questions.len(),
                    (ix + 1).min(request.questions.len() - 1),
                )),
        );
    }
    let skip_id = request.request_id.clone();
    top = top.child(
        Button::new(format!("{key}/skip"), "Skip")
            .variant(Variant::Quiet)
            .size(Size::Xs)
            .on_press(move |s: &mut State, _| send(s, &skip_id, None))
            .build(look),
    );
    let picks = picked(s, &request.request_id, &question.id);
    let more = match waiting {
        0 => String::new(),
        1 => " 1 more question is waiting after this one.".into(),
        n => format!(" {n} more questions are waiting after this one."),
    };
    col()
        .key(format!("{key}/banner"))
        .self_stretch()
        .mx(-BLEED)
        .mt(-BLEED)
        .pb(8.0 + RULE)
        .border_sides([0.0, 0.0, RULE, 0.0], t.line)
        .role("group")
        .label(format!("Agent question.{more}"))
        .on_key(number_key)
        .child(top)
        .children(several.then(|| heading(question).mt(4.0)))
        .children(
            question
                .multi_select
                .then(|| text("Pick any that apply.").font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).mt(2.0).px(4.0)),
        )
        .children((!question.options.is_empty()).then(|| {
            col().key(format!("{key}/options")).w_full().mt(10.0).max_h(OPTIONS_MAX).scroll(rune::ScrollSpec::default()).gap(2.0).children(
                question.options.iter().enumerate().map(|(i, option)| {
                    let on = picks.is_some_and(|set| set.contains(&option.label));
                    option_row(look, format!("{key}/{}/{}", question.id, option.label), i, option, on, question.multi_select)
                }),
            )
        }))
}

fn placeholder(question: &AgentQuestion) -> &'static str {
    match (question.allow_other, question.options.is_empty()) {
        (false, _) => "Choose an option above",
        (true, false) => "Or type your own answer…",
        (true, true) => "Type your answer…",
    }
}

fn root(request: &QuestionRequest) -> String {
    format!("chat/question/{}", request.request_id)
}

fn field_key(request: &QuestionRequest) -> String {
    format!("{}/field", root(request))
}

/// The key of the typed answer that takes the prompt's place while the agent waits on a question.
pub fn answer_field(s: &State) -> Option<String> {
    asking(s).map(|(request, _)| field_key(request))
}

/// The composer's header while the agent waits on a question (`QuestionPromptComposer`'s `QuestionBanner`).
pub fn header(s: &State, look: Look) -> Option<El> {
    let (request, waiting) = asking(s)?;
    let key = root(request);
    Some(col().key(key.clone()).w_full().child(banner(s, look, &key, request, waiting)))
}

/// The composer's prompt while a question waits: the active question's typed answer in `font`, read-only unless
/// it takes one; Enter is Send.
pub fn answer_input(s: &State, look: Look, font: TextStyle) -> Option<El> {
    let (request, _) = asking(s)?;
    let _t = look.t;
    let question = &request.questions[active(s, request)];
    let draft = draft_key(&request.request_id, &question.id);
    let edit = s.chat_column.typed.get(&draft).cloned().unwrap_or_else(|| TextEdit::new(""));
    let (on_edit, on_change, multi) = (draft.clone(), draft, question.multi_select);
    Some(
        entry(look, &edit, font, placeholder(question))
            .key(field_key(request))
            .label(placeholder(question))
            .read_only(!question.allow_other)
            .on_edit(move |s: &mut State| s.chat_column.typed.entry(on_edit.clone()).or_insert_with(|| TextEdit::new("")))
            .on_input_change(move |s: &mut State, _| {
                let wrote = s.chat_column.typed.get(&on_change).is_some_and(|edit| !edit.text.trim().is_empty());
                if wrote && !multi {
                    s.chat_column.picks.remove(&on_change);
                    super::question_memory::remember(s);
                }
            })
            .on_input_key(answer_key),
    )
}

fn answer_key(s: &mut State, key: &KeyEvent, _tx: &mut Tx) -> bool {
    if key.key != Key::Enter || key.mods.shift || key.mods.alt || key.mods.cmd || key.mods.ctrl {
        return false;
    }
    advance(s);
    true
}

/// The composer's Send while a question waits: the next question, or the answers; dimmed until the active
/// question is answered. It never stops the turn.
pub fn send_button(s: &State, look: Look, size: f32) -> Option<El> {
    let (request, _) = asking(s)?;
    let t = look.t;
    let enabled = ready(s, request);
    let button = el()
        .key(format!("{}/send", root(request)))
        .size(size, size)
        .radius(size / 2.0)
        .fill(t.ink)
        .center()
        .role("button")
        .label("Send answer")
        .no_window_drag()
        .child(icons::glyph(&icons::ARROW_UP_02, IconSize::S16, t.on_ink));
    Some(if enabled {
        button.hover_fill(t.ink.alpha(t.ink.a * 0.9)).on_press(advance)
    } else {
        button.opacity(crate::ui::button::DISABLED_OPACITY).disabled(true)
    })
}
