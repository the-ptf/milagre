//! The turn still running: its fold and text, the approval it waits on (Deny / Always allow / Allow once), the
//! questions it asks, and the Working line with its timer. Sources: `ApprovalCard`, `QuestionCard`,
//! `RunningIndicator` in `apps/desktop/app/src/chat/`.

use std::sync::Arc;

use rune::{El, LoopSpec, col, el, row, text};

use super::build::Fold;
use super::state::{Then, act};
use super::summary::format_duration;
use crate::app::State;
use crate::data::{AgentRun, ChatAction, PermissionKind, PermissionRequest, QuestionRequest, SentAnswer};
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{CODE_TEXT, MEDIUM, REGULAR, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::field::{FieldLook, FieldSize, field};

fn card(look: Look, key: String, label: &str) -> El {
    let t = look.t;
    col()
        .key(key)
        .w_full()
        .gap(10.0)
        .padding(14.0)
        .radius(RADIUS_CARD)
        .fill(t.surface)
        .border(1.0, t.line_strong)
        .role("group")
        .label(label.to_owned())
}

fn respond(s: &mut State, request: &Arc<str>, answer: SentAnswer) {
    s.chat_column.sent.insert(request.to_string(), answer);
    let chat = s.model.chat.key.clone();
    act(s, ChatAction::RespondPermission { chat, request_id: request.clone(), answer }, Then::Nothing);
}

/// An approval: what the agent wants to run or change, and the three answers.
pub fn approval(_s: &State, look: Look, request: &PermissionRequest) -> El {
    let t = look.t;
    let key = format!("chat/approval/{}", request.request_id);
    let heading = match request.kind {
        PermissionKind::Command => "Run this command?",
        PermissionKind::Edit => "Make this edit?",
        _ => "Allow this?",
    };
    let shown = request.command.clone().or_else(|| request.diff.clone()).or_else(|| request.detail.clone());
    let id = request.request_id.clone();
    let (deny, always, once) = (id.clone(), id.clone(), id);
    let mut buttons = row().w_full().gap(8.0).justify_end().child(
        Button::new(format!("{key}/deny"), "Deny")
            .variant(Variant::DangerGhost)
            .size(Size::Sm)
            .on_press(move |s: &mut State, _| {
                respond(s, &deny, SentAnswer::Deny);
            })
            .build(look),
    );
    if request.allow_for_chat {
        buttons = buttons.child(
            Button::new(format!("{key}/always"), "Always allow")
                .variant(Variant::Secondary)
                .size(Size::Sm)
                .on_press(move |s: &mut State, _| {
                    respond(s, &always, SentAnswer::AllowForChat);
                })
                .build(look),
        );
    }
    buttons = buttons.child(
        Button::new(format!("{key}/once"), "Allow once")
            .variant(Variant::Primary)
            .size(Size::Sm)
            .on_press(move |s: &mut State, _| {
                respond(s, &once, SentAnswer::Allow);
            })
            .build(look),
    );
    card(look, key, heading)
        .child(
            row()
                .gap(8.0)
                .items_center()
                .child(icons::glyph(&icons::SHIELD_QUESTION_MARK, IconSize::S16, t.orange_ink))
                .child(text(heading).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
                .child(el().grow(1.0))
                .child(text(request.tool.to_string()).font(look.ui(TEXT_12)).color(t.ink4)),
        )
        .children(shown.map(|code| {
            el().w_full()
                .px(10.0)
                .py(8.0)
                .radius(RADIUS_CONTROL)
                .fill(t.field)
                .child(text(code.to_string()).font(look.ui(CODE_TEXT)).color(t.ink).wrap().selectable(true))
        }))
        .children(request.description.as_ref().map(|d| text(d.to_string()).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2).wrap()))
        .children(request.cwd.as_ref().map(|cwd| text(format!("in {cwd}")).font(look.ui(TEXT_12)).color(t.ink4)))
        .child(buttons)
}

fn pick_key(request: &str, question: &str) -> String {
    format!("{request}/{question}")
}

/// A question card: each question with its options (one or several), an Other field, Dismiss and Submit.
pub fn question(s: &State, look: Look, request: &QuestionRequest) -> El {
    let t = look.t;
    let key = format!("chat/question/{}", request.request_id);
    let mut body = card(look, key.clone(), "Question");
    for q in &request.questions {
        let picked = s.chat_column.picks.get(&pick_key(&request.request_id, &q.id));
        body = body
            .child(text(q.header.to_uppercase()).font(look.ui(TEXT_12)).color(t.ink4))
            .child(text(q.question.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).wrap());
        for option in &q.options {
            let on = picked.is_some_and(|set| set.contains(&option.label));
            let (rid, qid, label, multi) = (request.request_id.to_string(), q.id.clone(), option.label.clone(), q.multi_select);
            let mark = if on { &icons::CHECKMARK_CIRCLE_02 } else { &icons::CIRCLE };
            body = body.child(
                row()
                    .key(format!("{key}/{}/{}", q.id, option.label))
                    .w_full()
                    .gap(8.0)
                    .px(10.0)
                    .py(6.0)
                    .radius(RADIUS_CONTROL)
                    .border(1.0, if on { t.ink3 } else { t.line })
                    .hover(t.hover)
                    .role(if multi { "checkbox" } else { "radio" })
                    .label(option.label.clone())
                    .on_press(move |s: &mut State| {
                        let set = s.chat_column.picks.entry(pick_key(&rid, &qid)).or_default();
                        if !multi {
                            let had = set.contains(&label);
                            set.clear();
                            if !had {
                                set.insert(label.clone());
                            }
                        } else if !set.remove(&label) {
                            set.insert(label.clone());
                        }
                    })
                    .child(icons::glyph(mark, IconSize::S14, if on { t.ink } else { t.ink4 }))
                    .child(
                        col()
                            .shrink()
                            .child(text(option.label.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
                            .children(option.description.as_ref().map(|d| text(d.clone()).font(look.ui(TEXT_12)).color(t.ink3).wrap())),
                    ),
            );
        }
        if q.allow_other {
            let spec = FieldLook { placeholder: "Other…", ..FieldLook::default() };
            body = body.child(field(look, &format!("{key}/other"), &s.chat_column.other, FieldSize::Sm, spec, |s: &mut State| {
                &mut s.chat_column.other
            }));
        }
    }
    let (dismiss, submit) = (request.request_id.clone(), request.request_id.clone());
    let ready =
        request.questions.iter().all(|q| s.chat_column.picks.get(&pick_key(&request.request_id, &q.id)).is_some_and(|set| !set.is_empty()))
            || !s.chat_column.other.text.trim().is_empty();
    body.child(
        row()
            .w_full()
            .gap(8.0)
            .justify_end()
            .child(
                Button::new(format!("{key}/dismiss"), "Dismiss")
                    .variant(Variant::Ghost)
                    .size(Size::Sm)
                    .on_press(move |s: &mut State, _| {
                        s.chat_column.sent.insert(dismiss.to_string(), SentAnswer::Dismissed);
                        let chat = s.model.chat.key.clone();
                        act(s, ChatAction::AnswerQuestion { chat, request_id: dismiss.clone(), answers: None }, Then::Nothing);
                    })
                    .build(look),
            )
            .child(
                Button::new(format!("{key}/submit"), "Submit")
                    .size(Size::Sm)
                    .disabled(!ready)
                    .on_press(move |s: &mut State, _| {
                        submit_answers(s, &submit);
                    })
                    .build(look),
            ),
    )
}

fn submit_answers(s: &mut State, request_id: &Arc<str>) {
    let Some(request) = s.model.chat.thread.run.as_ref().and_then(|run| run.questions.iter().find(|q| q.request_id == *request_id)) else {
        return;
    };
    let other = s.chat_column.other.text.trim().to_owned();
    let answers = request
        .questions
        .iter()
        .map(|q| {
            let mut picked: Vec<Arc<str>> = s
                .chat_column
                .picks
                .get(&pick_key(request_id, &q.id))
                .map(|set| set.iter().map(|label| Arc::from(label.as_str())).collect())
                .unwrap_or_default();
            if !other.is_empty() {
                picked.push(other.as_str().into());
            }
            (Arc::from(q.id.as_str()), picked)
        })
        .collect();
    s.chat_column.sent.insert(request_id.to_string(), SentAnswer::Answered);
    let chat = s.model.chat.key.clone();
    act(s, ChatAction::AnswerQuestion { chat, request_id: request_id.clone(), answers: Some(answers) }, Then::Nothing);
}

/// The Working line: a turning ring, the shimmering word and how long the turn has run.
pub fn working(s: &State, look: Look, run: &AgentRun) -> El {
    let t = look.t;
    let elapsed = run.started_at.map(|start| {
        let at = s.model.chat.thread.at + s.chat_column.elapsed_ms();
        format_duration((at - start).max(0) as f64)
    });
    let waiting = run.approvals.iter().any(|r| !s.chat_column.sent.contains_key(r.request_id.as_ref()))
        || run.questions.iter().any(|q| !s.chat_column.sent.contains_key(q.request_id.as_ref()));
    let word = if waiting { "Waiting for you" } else { "Working" };
    row()
        .key("chat/working")
        .h(28.0)
        .gap(8.0)
        .items_center()
        .role("status")
        .label(format!("{word}{}", elapsed.as_ref().map(|e| format!(", {e}")).unwrap_or_default()))
        .child(crate::ui::spinner(t, 14.0).looping(LoopSpec::rotation(0.9)))
        .child(super::fold::shimmer(look, "chat/working/word", word, look.ui(weight(TEXT_13, MEDIUM))))
        .children(elapsed.map(|e| text(e).key("chat/working/timer").font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink4)))
}

/// The live rows after the saved ones, in order.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LiveRow {
    Fold,
    Text,
    /// An approval no step of the fold shows.
    Approval(usize),
    Question(usize),
    Working,
}

/// Which live rows the running turn draws.
pub fn live_rows(s: &State) -> Vec<LiveRow> {
    let Some(run) = s.model.chat.thread.run.as_ref() else { return Vec::new() };
    let mut rows = Vec::new();
    if !run.steps.is_empty() {
        rows.push(LiveRow::Fold);
    }
    if !run.text.trim().is_empty() {
        rows.push(LiveRow::Text);
    }
    for (ix, request) in run.approvals.iter().enumerate() {
        let inline = request.step_id.as_ref().is_some_and(|id| run.steps.iter().any(|step| step.id == *id));
        if !inline && !s.chat_column.sent.contains_key(request.request_id.as_ref()) {
            rows.push(LiveRow::Approval(ix));
        }
    }
    for (ix, request) in run.questions.iter().enumerate() {
        if !s.chat_column.sent.contains_key(request.request_id.as_ref()) {
            rows.push(LiveRow::Question(ix));
        }
    }
    rows.push(LiveRow::Working);
    rows
}

/// A live row's element.
pub fn live_row(s: &State, look: Look, row: LiveRow, text_ix: usize) -> El {
    let Some(run) = s.model.chat.thread.run.as_ref() else { return el() };
    match row {
        LiveRow::Fold => super::fold::fold(s, look, "chat/live/fold", &Fold::new(run.steps.clone(), None), true),
        LiveRow::Text => crate::markdown::reply(s, look, text_ix, &run.text),
        LiveRow::Approval(ix) => approval(s, look, &run.approvals[ix]),
        LiveRow::Question(ix) => question(s, look, &run.questions[ix]),
        LiveRow::Working => working(s, look, run),
    }
}
