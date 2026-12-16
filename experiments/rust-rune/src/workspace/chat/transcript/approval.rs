//! Tool approvals. Inline, the card wraps the tool's row (or the fold's header) with the note, Details and the
//! three answers; with no row to claim it, the standalone card sits at the end of the transcript. Sources:
//! `agents/step-approval.tsx`, `agents/PermissionCard.tsx`, `agents/tool-approval.tsx` and
//! `packages/shared/src/approval-copy.ts`.

use std::sync::Arc;

use rune::{El, col, el, row, text};

use super::fold::CARD_INSET;
use super::output::code_font;
use super::state::{Then, act};
use crate::app::State;
use crate::data::{ChatAction, PermissionKind, PermissionRequest, SentAnswer};
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::elevation::{shadow_card, with_shadows};
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CHIP, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_10, TEXT_11, TEXT_12, TEXT_15, weight};
use crate::ui::button::{Button, Size, Variant};

/// `NEGOTIATION_ROUNDS`.
const NEGOTIATION_ROUNDS: usize = 10;
const LONG_COMMAND: usize = 80;
const PARAMETER_CODE_MAX: f32 = 176.0;

fn respond(s: &mut State, request: &Arc<str>, answer: SentAnswer) {
    s.record_answer(request, answer);
    let chat = s.model.chat.key.clone();
    act(s, ChatAction::RespondPermission { chat, request_id: request.clone(), answer }, Then::Nothing);
}

/// `approvalKind`: the line above a standalone approval's title.
pub fn approval_kind(request: &PermissionRequest) -> String {
    match request.kind {
        PermissionKind::Command => "Command".into(),
        PermissionKind::Edit => "File change".into(),
        _ => request.tool.to_string(),
    }
}

/// `alwaysAllowLabel`.
pub fn always_allow_label(request: &PermissionRequest) -> String {
    if request.kind == PermissionKind::Setup {
        return "Trust this version".into();
    }
    if let Some(computer) = request.delegation.as_ref().and_then(|d| d.computer.as_ref()) {
        return format!("Always allow for {computer} in this Chat");
    }
    if request.kind == PermissionKind::Delegation {
        return "Always allow for this Link in this Chat".into();
    }
    "Always allow in this Chat".into()
}

/// `approvalNote`: the description, a Negotiation's rounds, and how many more requests wait.
pub fn approval_note(request: &PermissionRequest, waiting: usize) -> String {
    let queued = match waiting {
        0 => String::new(),
        1 => "1 more request is waiting after this one.".into(),
        n => format!("{n} more requests are waiting after this one."),
    };
    let negotiation = if request.delegation.as_ref().is_some_and(|d| d.negotiation) {
        format!("Negotiation, up to {NEGOTIATION_ROUNDS} rounds.")
    } else {
        String::new()
    };
    [request.description.as_deref().unwrap_or_default().to_owned(), negotiation, queued]
        .into_iter()
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

fn command_in_title(request: &PermissionRequest, title: &str) -> bool {
    request
        .command
        .as_deref()
        .map(str::trim)
        .is_some_and(|command| !command.contains('\n') && command.len() <= LONG_COMMAND && title.contains(command))
}

enum Value {
    Text(String),
    Mono(String),
    Code(String),
}

/// `approvalParameters`: what the request names, as labelled rows.
fn parameters(request: &PermissionRequest, title: &str) -> Vec<(&'static str, &'static str, Value)> {
    let mut found = Vec::new();
    if let Some(delegation) = &request.delegation {
        found.push(("target", "To", Value::Text(delegation.target.to_string())));
        found.push(("message", "Message", Value::Text(delegation.message.to_string())));
    }
    if let Some(command) = request.command.as_deref().filter(|_| !command_in_title(request, title)) {
        found.push(("command", "Command", Value::Code(command.to_owned())));
    }
    if let Some(cwd) = &request.cwd {
        found.push(("cwd", "Folder", Value::Mono(cwd.to_string())));
    }
    if !request.files.is_empty() {
        let label = if request.files.len() == 1 { "File" } else { "Files" };
        found.push(("files", label, Value::Mono(request.files.iter().map(|f| f.to_string()).collect::<Vec<_>>().join("\n"))));
    }
    if let Some(diff) = &request.diff {
        found.push(("diff", "Changes", Value::Code(diff.to_string())));
    }
    if let Some(detail) = &request.detail {
        found.push(("detail", "Details", Value::Code(detail.to_string())));
    }
    if let Some(reason) = &request.reason {
        found.push(("reason", "Reason", Value::Text(reason.to_string())));
    }
    found
}

fn value(look: Look, value: &Value) -> El {
    let t = look.t;
    let body = look.ui(weight(TEXT_12, REGULAR));
    match value {
        Value::Text(text_) => text(text_.clone()).font(body).color(t.ink2).wrap().selectable(true),
        Value::Mono(text_) => text(text_.clone())
            .font(rune::TextStyle { size: 12.0, line_height: 16.0, ..code_font(look) })
            .color(t.ink2)
            .wrap()
            .selectable(true),
        Value::Code(code) => col()
            .w_full()
            .max_h(PARAMETER_CODE_MAX)
            .scroll(rune::ScrollSpec::default())
            .radius(RADIUS_CONTROL)
            .border(1.0, t.line)
            .fill(t.inset)
            .clip_rounded(RADIUS_CONTROL)
            .child(
                text(code.clone())
                    .font(rune::TextStyle { size: 12.0, line_height: 20.0, ..code_font(look) })
                    .color(t.ink2)
                    .wrap()
                    .selectable(true)
                    .px(12.0)
                    .py(8.0),
            ),
    }
}

fn details_open(s: &State, request: &PermissionRequest, params: &[(&str, &str, Value)]) -> bool {
    let key = request.request_id.to_string();
    let default = params.iter().any(|(id, _, _)| *id != "cwd" && *id != "files");
    default != s.chat_column.open_steps.contains(&format!("approval/{key}"))
}

fn plain(text_: &str) -> String {
    text_.replace('`', "").trim_end_matches('?').trim().to_owned()
}

fn answers(look: Look, key: &str, request: &PermissionRequest, sent: Option<SentAnswer>, size: Size) -> El {
    let t = look.t;
    if let Some(answer) = sent {
        let denied = answer == SentAnswer::Deny;
        return row()
            .key(format!("{key}/status"))
            .h(28.0)
            .gap(8.0)
            .items_center()
            .role("status")
            .children((!denied).then(|| crate::ui::spinner(t, 12.0)))
            .child(text(if denied { "Denied" } else { "Allowing…" }).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3));
    }
    let setup = request.kind == PermissionKind::Setup;
    let id = request.request_id.clone();
    let (deny, always, once) = (id.clone(), id.clone(), id);
    row()
        .key(format!("{key}/answers"))
        .shrink()
        .flex_wrap()
        .gap(8.0)
        .items_center()
        .justify_end()
        .child(
            Button::new(format!("{key}/deny"), if setup { "Skip setup" } else { "Deny" })
                .variant(Variant::DangerGhost)
                .size(size)
                .on_press(move |s: &mut State, _| respond(s, &deny, SentAnswer::Deny))
                .build(look),
        )
        .children(request.allow_for_chat.then(|| {
            Button::new(format!("{key}/always"), always_allow_label(request))
                .variant(Variant::Secondary)
                .size(size)
                .on_press(move |s: &mut State, _| respond(s, &always, SentAnswer::AllowForChat))
                .build(look)
        }))
        .child(
            Button::new(format!("{key}/once"), if setup { "Run once" } else { "Allow once" })
                .size(size)
                .on_press(move |s: &mut State, _| respond(s, &once, SentAnswer::Allow))
                .build(look),
        )
}

fn waiting_count(s: &State) -> usize {
    s.model.chat.thread.run.as_ref().map_or(0, |run| run.approvals.len().saturating_sub(1))
}

fn details_toggle(look: Look, key: &str, request: &PermissionRequest, open: bool) -> El {
    let t = look.t;
    let toggle = format!("approval/{}", request.request_id);
    row()
        .key(format!("{key}/details"))
        .h(24.0)
        .ml(-4.0)
        .px(4.0)
        .gap(4.0)
        .items_center()
        .self_start()
        .radius(RADIUS_CONTROL)
        .hover(t.hover)
        .role("button")
        .label("Details")
        .on_press(move |s: &mut State| {
            if !s.chat_column.open_steps.remove(&toggle) {
                s.chat_column.open_steps.insert(toggle.clone());
            }
        })
        .child(text("Details").font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink3))
        .child(icons::glyph(if open { &icons::ARROW_UP_01 } else { &icons::ARROW_DOWN_01 }, IconSize::S12, t.ink3))
}

/// `approvalParameters` as a grid, for an approval answered outside its transcript; nothing when it has none.
pub fn parameter_list(look: Look, request: &PermissionRequest) -> Option<El> {
    let params = parameters(request, &request.title);
    (!params.is_empty()).then(|| parameter_grid(look, &params))
}

fn parameter_grid(look: Look, params: &[(&str, &str, Value)]) -> El {
    let t = look.t;
    col().w_full().gap(12.0).children(params.iter().map(|(_, label, v)| {
        col().w_full().gap(4.0).child(text(*label).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink3)).child(value(look, v))
    }))
}

/// `InlineApproval`: `line` (a tool row or the fold's header) inside the approval card.
/// The inline card's `border`, which takes room in CSS and none in Rune, so its padding grows by it.
const BORDER: f32 = 1.0;

pub fn inline(s: &State, look: Look, request: &PermissionRequest, title: &str, line: El) -> El {
    let t = look.t;
    let key = format!("chat/approval/{}", request.request_id);
    let params = parameters(request, title);
    let open = details_open(s, request, &params);
    let own = (request.kind != PermissionKind::Command
        && request.kind != PermissionKind::Edit
        && plain(&request.title) != plain(title)
        && plain(&request.title) != "Allow this tool to run")
        .then(|| request.title.to_string());
    let note = approval_note(request, waiting_count(s));
    let sent = s.sent_answer(&request.request_id);
    let words = col()
        .grow(1.0)
        .min_w(224.0)
        .shrink()
        .children(own.map(|own| text(own.replace('`', "")).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink).wrap()))
        .children((!note.is_empty()).then(|| text(note).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).wrap()))
        .children((!params.is_empty()).then(|| details_toggle(look, &key, request, open)));
    col()
        .key(key.clone())
        .w_full()
        .pt(6.0 + BORDER)
        .pb(12.0 + BORDER)
        .px(BORDER)
        .radius(RADIUS_CARD)
        .border(BORDER, t.line_strong)
        .fill(t.surface)
        .role("group")
        .label("Tool approval")
        .child(line)
        .child(row().w_full().flex_wrap().gaps(8.0, 16.0).items_center().justify_end().px(CARD_INSET).pt(4.0).child(words).child(answers(
            look,
            &key,
            request,
            sent,
            Size::Sm,
        )))
        .children((open && !params.is_empty()).then(|| {
            el().w_full().mt(12.0).pt(12.0).px(CARD_INSET).border_sides([1.0, 0.0, 0.0, 0.0], t.line).child(parameter_grid(look, &params))
        }))
}

/// `PermissionCard`: an approval no tool row claims, on its own at the end of the transcript.
pub fn card(s: &State, look: Look, request: &PermissionRequest) -> El {
    let t = look.t;
    let key = format!("chat/approval/{}", request.request_id);
    let params = parameters(request, &request.title);
    let sent = s.sent_answer(&request.request_id);
    let open = sent.is_none() && !s.chat_column.open_steps.contains(&format!("approval/{}", request.request_id));
    let (chip, chip_fill, chip_ink) = match sent {
        None => ("Approval required", t.orange_tint, t.orange_ink),
        Some(SentAnswer::Deny) => ("Denied", t.red_tint, t.red_ink),
        Some(_) => ("Approving", t.hover2, t.ink2),
    };
    let note = approval_note(request, waiting_count(s));
    let header = col()
        .w_full()
        .padding(16.0)
        .gap(4.0)
        .child(
            row()
                .w_full()
                .gap(8.0)
                .items_center()
                .child(text(approval_kind(request)).font(look.ui(weight(TEXT_11, MEDIUM))).color(t.ink3).grow(1.0))
                .child(
                    el().h(24.0)
                        .px(8.0)
                        .radius(RADIUS_CHIP)
                        .fill(chip_fill)
                        .center()
                        .child(text(chip).font(look.ui(weight(TEXT_10, SEMIBOLD))).color(chip_ink)),
                ),
        )
        .child(text(request.title.replace('`', "")).font(look.ui(weight(TEXT_15, SEMIBOLD))).color(t.ink).wrap())
        .children((!note.is_empty()).then(|| text(note).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).wrap()));
    let toggle = format!("approval/{}", request.request_id);
    let details = (!params.is_empty()).then(|| {
        col()
            .w_full()
            .child(
                row()
                    .key(format!("{key}/details"))
                    .h(36.0)
                    .px(16.0)
                    .gap(6.0)
                    .items_center()
                    .hover(t.hover)
                    .role("button")
                    .label(if open { "Hide details" } else { "View details" })
                    .on_press(move |s: &mut State| {
                        if !s.chat_column.open_steps.remove(&toggle) {
                            s.chat_column.open_steps.insert(toggle.clone());
                        }
                    })
                    .justify_between()
                    .child(text(if open { "Hide details" } else { "View details" }).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2))
                    .child(icons::glyph(if open { &icons::ARROW_UP_01 } else { &icons::ARROW_DOWN_01 }, IconSize::S14, t.ink2)),
            )
            .children(open.then(|| el().w_full().px(16.0).py(12.0).fill(t.inset).child(parameter_grid(look, &params))))
    });
    let card = col()
        .key(key.clone())
        .w_full()
        .radius(RADIUS_CARD)
        .fill(t.surface)
        .clip_rounded(RADIUS_CARD)
        .role("dialog")
        .label("Tool approval")
        .child(header)
        .children(details)
        .child(row().w_full().justify_end().px(16.0).py(12.0).fill(t.inset).border_sides([1.0, 0.0, 0.0, 0.0], t.line).child(answers(
            look,
            &key,
            request,
            sent,
            Size::Md,
        )));
    with_shadows(card, shadow_card(t))
}
