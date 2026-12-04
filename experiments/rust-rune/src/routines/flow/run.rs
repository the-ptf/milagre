//! A Run on the flow page (`FlowRun.tsx`): the Run bar above the canvas, each step's state glyph and words, and the
//! Run's inspector with an approval to answer, a receipt, a failed step's tries and Retry, and what a step gave.

use rune::{Color, El, Icon, TextEdit, Tx, col, el, row, text};

use super::parts::note;
use crate::app::State;
use crate::data::routines::act::Act;
use crate::data::routines::{ChatUse, Decision, FlowStatus, FlowStep, Receipt, Routine, RunEvent, StepBody, StepRun, StepStatus, Value};
use crate::icons::{self, IconSize};
use crate::logic::routines::flow_look::{
    Tone, clock_with_date, first_line, flow_status_look, run_headline, run_name, took_text, trigger_run_text, trigger_title,
};
use crate::logic::routines::ops::{
    RunRow, failed_step, flatten, flow_run_text, needs_answer, output_summary, run_rows, step_reads, step_title,
};
use crate::logic::routines::words::clock;
use crate::logic::usage::time::Zone;
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CHIP, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_12, TEXT_13, weight};
use crate::ui::field::{FieldLook, text_area};
use crate::ui::overlay::Layer;

use super::inspector::card;
use crate::data::routines::Run;

/// What the Run canvas shows on a node: its state and the words under its title (`RunMark`).
#[derive(Clone, Debug)]
pub struct Mark {
    pub status: StepStatus,
    pub state: Option<StepRun>,
    pub text: String,
    pub tone: Color,
}

/// `StateIcon`.
pub fn state_icon(look: Look, status: StepStatus) -> El {
    let t = look.t;
    let (icon, ink, label): (&'static Icon, Color, &str) = match status {
        StepStatus::Done => (&icons::CHECKMARK_CIRCLE_02, t.green, "Done"),
        StepStatus::Waiting => (&icons::PAUSE_CIRCLE, t.orange, "Waiting"),
        StepStatus::Running => (&icons::LOADING_03, t.accent, "Running"),
        StepStatus::Failed => (&icons::CANCEL_CIRCLE, t.red, "Failed"),
        StepStatus::Pending => (&icons::DASHED_LINE_CIRCLE, t.ink4, "Not started"),
        StepStatus::Skipped => (&icons::MINUS_SIGN_CIRCLE, t.ink4, "Skipped"),
        StepStatus::NotTaken => (&icons::MINUS_SIGN_CIRCLE, t.ink4, "Not taken"),
        StepStatus::NotRun => (&icons::MINUS_SIGN_CIRCLE, t.ink4, "Did not run"),
    };
    let size = if status == StepStatus::Running { IconSize::S14 } else { IconSize::S16 };
    el().size(20.0, 20.0).center().role("img").label(label).child(icons::glyph(icon, size, ink))
}

/// `rowText`: the words under a step in a Run, and their ink.
pub fn row_text(look: Look, step: &FlowStep, status: StepStatus, state: Option<&StepRun>, now: i64, zone: &dyn Zone) -> (String, Color) {
    let t = look.t;
    let quiet = t.ink3;
    let Some(state) = state.filter(|_| !matches!(status, StepStatus::Pending | StepStatus::NotTaken | StepStatus::NotRun)) else {
        let words = match status {
            StepStatus::NotTaken => "Not taken",
            StepStatus::NotRun => "Did not run",
            _ => "Not started",
        };
        return (words.into(), quiet);
    };
    match status {
        StepStatus::Skipped => (state.summary.clone().unwrap_or_else(|| "Skipped".into()), quiet),
        StepStatus::Running => {
            let own = if step.as_agent().is_some_and(|agent| agent.chat == ChatUse::Own) { " in its own Chat" } else { "" };
            let words = state.started_at.map_or(format!("Running{own}"), |at| format!("Running for {}{own}", took_text(now - at)));
            (words, t.accent_ink)
        }
        StepStatus::Waiting => {
            let words = match (&state.approval, state.wait_until) {
                (Some(approval), _) if approval.decision.is_none() => format!("Waiting for you since {}", clock(approval.asked_at, zone)),
                (_, Some(until)) => format!("Waiting, up to {}", clock(until, zone)),
                _ => "Waiting".into(),
            };
            (words, t.orange_ink)
        }
        StepStatus::Failed => {
            let tries = state.tries.len() + 1;
            let error = Some(first_line(state.error.as_deref())).filter(|e| !e.is_empty()).unwrap_or_else(|| "Failed".into());
            (if tries > 1 { format!("Failed {tries} times, {error}") } else { error }, t.red_ink)
        }
        _ => {
            let mut parts = vec![state.summary.clone().unwrap_or_else(|| output_summary(&state.output))];
            if state.summary.is_none()
                && let Some(approval) = state.approval.as_ref().filter(|a| a.decision == Some(Decision::Approved))
                && let Some(at) = approval.decided_at
            {
                parts.push(format!("approved at {}", clock(at, zone)));
            }
            if step.as_agent().is_some()
                && let (Some(start), Some(end)) = (state.started_at, state.ended_at)
            {
                parts.push(took_text(end - start));
            }
            let words = parts.into_iter().filter(|part| !part.is_empty()).collect::<Vec<_>>().join(", ");
            (if words.is_empty() { "Done".into() } else { words }, quiet)
        }
    }
}

/// `runMarker`: each node's mark on the Run canvas.
pub fn marks(look: Look, routine: &Routine, run: &Run, now: i64, zone: &dyn Zone) -> Vec<(String, Mark)> {
    let mut found = vec![(
        "trigger".to_string(),
        Mark { status: StepStatus::Done, state: None, text: trigger_run_text(routine, run, zone), tone: look.t.ink3 },
    )];
    let Some(flow) = &run.flow else { return found };
    for entry in run_rows(flow) {
        if let RunRow::Step { step, status, run: state, .. } = entry {
            let (text, tone) = row_text(look, step, status, state, now, zone);
            found.push((step.id.clone(), Mark { status, state: state.cloned(), text, tone }));
        }
    }
    found
}

fn tone_colors(look: Look, tone: Tone) -> (Color, Color) {
    let t = look.t;
    match tone {
        Tone::Accent => (t.accent_tint, t.accent_ink),
        Tone::Orange => (t.orange_tint, t.orange_ink),
        Tone::Green => (t.green_tint, t.green_ink),
        Tone::Red => (t.red_tint, t.red_ink),
        Tone::Field => (t.field, t.ink2),
    }
}

/// `RunBar`: All Runs, the Run picker, its state, headline and revision.
pub fn bar(s: &State, look: Look, routine: &Routine, run: &Run, draft: bool, layer: &mut Layer) -> El {
    use crate::routines::editor::pick::{Opt, Trigger, select};
    let t = look.t;
    let zone = s.routines.zone();
    let Some(flow) = &run.flow else { return el() };
    let (status, tone) = flow_status_look(flow, needs_answer(flow));
    let chip_words = if matches!(flow.status, FlowStatus::Failed | FlowStatus::Paused) {
        flow_run_text(flow, run.error.as_deref())
    } else {
        status.to_string()
    };
    let (fill, ink) = tone_colors(look, tone);
    let runs = super::flow_runs(routine);
    let ids: Vec<String> = runs.iter().map(|entry| entry.id.clone()).collect();
    let options = runs
        .iter()
        .map(|entry| {
            let words = entry.flow.as_ref().map_or(String::new(), |flow| flow_run_text(flow, entry.error.as_deref()));
            Opt::new(run_name(routine, entry)).note(&format!("{} \u{b7} {words}", run_headline(entry, zone)))
        })
        .collect();
    let picked = ids.iter().position(|id| *id == run.id).unwrap_or(0);
    let picker = select(
        s,
        look,
        "flow/run-picker",
        "Run",
        Trigger::Compact,
        options,
        picked,
        340.0,
        move |s: &mut State, i, _| {
            if let Some(id) = ids.get(i) {
                s.routines.flow.run = Some(id.clone());
            }
        },
        layer,
    );
    let back = row()
        .key("flow/all-runs")
        .role("button")
        .label("All Runs")
        .h(28.0)
        .ml(-4.0)
        .pl(4.0)
        .pr(8.0)
        .gap(4.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .hover(t.hover2)
        .no_window_drag()
        .focusable(true)
        .on_press(|s: &mut State| s.routines.flow.run_open = false)
        .child(icons::glyph(&icons::ARROW_LEFT_02, IconSize::S14, t.ink2))
        .child(text("All Runs").font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2).nowrap());
    let hidden = if draft { ", your draft is hidden" } else { "" };
    let meta = row()
        .gap(8.0)
        .center_y()
        .child(
            text(format!("revision {}, started {}{hidden}", flow.revision, clock(run.started_at, zone)))
                .font(look.ui(weight(TEXT_12, REGULAR)))
                .color(t.ink3)
                .nowrap(),
        )
        .children(draft.then(|| icons::glyph(&icons::LOCK, IconSize::S14, t.ink3).label("The Run keeps its own steps")));
    row()
        .key("flow/run-bar")
        .w_full()
        .min_h(44.0)
        .px(12.0)
        .py(6.0)
        .gap(12.0)
        .center_y()
        .flex_wrap()
        .radius(RADIUS_CARD)
        .border(1.0, t.line)
        .fill(t.inset)
        .child(back)
        .child(picker)
        .child(
            row()
                .key("flow/run-status")
                .h(24.0)
                .px(8.0)
                .center_y()
                .radius(RADIUS_CHIP)
                .fill(fill)
                .child(text(chip_words).font(look.ui(weight(TEXT_12, MEDIUM))).color(ink).nowrap()),
        )
        .child(text(run_headline(run, zone)).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).grow(1.0).min_w(0.0).truncate())
        .child(meta)
}

fn table(look: Look, key: &str, header: Option<El>, rows: Vec<(String, String)>) -> El {
    let t = look.t;
    let mut list = col().key(key).w_full().radius(RADIUS_CONTROL).border(1.0, t.line).clip_rounded(RADIUS_CONTROL).children(header);
    for (i, (label, value)) in rows.into_iter().enumerate() {
        let mut line = row()
            .w_full()
            .gap(12.0)
            .px(12.0)
            .py(8.0)
            .child(text(label).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2).w(112.0))
            .child(text(value).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink).grow(1.0).min_w(0.0).wrap());
        if i > 0 {
            line = line.border_sides([1.0, 0.0, 0.0, 0.0], t.line);
        }
        list = list.child(line);
    }
    list
}

fn wide(look: Look, key: &str, label: &str, primary: bool, on: impl Fn(&mut State, &mut Tx) + 'static) -> El {
    let t = look.t;
    let (fill, ink, hover) = if primary { (t.ink, t.surface, t.ink.alpha(t.ink.a * 0.9)) } else { (t.field, t.ink, t.hover2) };
    row()
        .key(key)
        .role("button")
        .label(label)
        .h(32.0)
        .grow(1.0)
        .px(12.0)
        .gap(8.0)
        .center()
        .radius(RADIUS_CONTROL)
        .fill(fill)
        .hover_fill(hover)
        .no_window_drag()
        .focusable(true)
        .on_press_tx(on)
        .child(text(label.to_string()).font(look.ui(weight(TEXT_13, MEDIUM))).color(ink).nowrap())
}

fn small(look: Look, words: String, ink: Color) -> El {
    text(words).font(look.ui(weight(TEXT_12, REGULAR))).color(ink).w_full().wrap()
}

fn approval(s: &State, look: Look, name: &str, step: &FlowStep, state: &StepRun) -> Vec<El> {
    let t = look.t;
    let zone = s.routines.zone();
    let Some(approval) = &state.approval else { return Vec::new() };
    let mut out = Vec::new();
    match &approval.preview {
        Some(preview) => {
            out.push(text("This will open").font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2));
            let mut rows = Vec::new();
            if let Some(repository) = &preview.repository {
                rows.push(("Repository".into(), repository.clone()));
            }
            rows.push(("Branches".into(), format!("{} into {}", preview.branch, preview.base)));
            rows.push(("Title".into(), preview.title.clone()));
            if let Some(changes) = &preview.changes {
                rows.push(("Changes".into(), changes.clone()));
            }
            rows.push(("Opens as".into(), if preview.draft { "Draft PR".into() } else { "Ready PR".into() }));
            out.push(table(look, "flow/approval-preview", None, rows));
            if step.kind() == crate::data::routines::StepKind::PullRequest {
                let words =
                    format!("Keeps a receipt. If {name} restarts, it finds this pull request by branch instead of opening a second one.");
                out.push(note(look, &icons::INVOICE_03, t.green_tint, t.green_ink, words));
            }
        }
        None => {
            let message = if approval.message.is_empty() { "Approve to go on.".to_string() } else { approval.message.clone() };
            out.push(
                text(message)
                    .key("flow/approval-message")
                    .font(look.ui(weight(TEXT_13, REGULAR)))
                    .color(t.ink)
                    .w_full()
                    .wrap()
                    .px(12.0)
                    .py(8.0)
                    .radius(RADIUS_CONTROL)
                    .fill(t.field),
            );
        }
    }
    if let Some(reason) = &s.routines.flow.reject {
        out.push(text_area(
            look,
            "flow/reject-reason",
            reason,
            3.0 * 20.0 + 16.0,
            FieldLook { label: "Reason", placeholder: "Why not? The Run ends with your reason.", invalid: false },
            |s: &mut State| s.routines.flow.reject.get_or_insert_with(|| TextEdit::new("")),
        ));
        out.push(
            row()
                .gap(8.0)
                .child(wide(look, "flow/reject-cancel", "Cancel", false, |s: &mut State, _: &mut Tx| s.routines.flow.reject = None))
                .child(wide(look, "flow/reject", "Reject", false, |s: &mut State, _: &mut Tx| {
                    let reason = s.routines.flow.reject.as_ref().map(|edit| edit.text.trim().to_string()).filter(|r| !r.is_empty());
                    s.flow_act(Act::Reject { reason });
                })),
        );
    } else {
        let approve = match &approval.preview {
            Some(preview) if preview.draft => "Open draft PR",
            Some(_) => "Open PR",
            None => "Approve",
        };
        out.push(
            row().gap(8.0).child(wide(look, "flow/approve", approve, true, |s: &mut State, _: &mut Tx| s.flow_act(Act::Approve))).child(
                wide(look, "flow/reject-start", "Reject with reason", false, |s: &mut State, _: &mut Tx| {
                    s.routines.flow.reject = Some(TextEdit::new(""));
                }),
            ),
        );
    }
    out.push(small(
        look,
        format!("Rejecting ends {name}. No answer by {} ends it too.", clock_with_date(approval.expires_at, zone)),
        t.ink3,
    ));
    out
}

fn receipt(s: &State, look: Look, name: &str, receipt: &Receipt, readers: &[String]) -> Vec<El> {
    let t = look.t;
    let zone = s.routines.zone();
    let header = row()
        .gap(8.0)
        .px(12.0)
        .py(8.0)
        .center_y()
        .fill(t.green_tint)
        .child(icons::glyph(&icons::INVOICE_03, IconSize::S14, t.green_ink))
        .child(text("Receipt").font(look.ui(weight(TEXT_13, SEMIBOLD))).color(t.green_ink).grow(1.0))
        .child(text(format!("saved {}", clock(receipt.at(), zone))).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.green_ink));
    let mut out = Vec::new();
    match receipt {
        Receipt::PullRequest { number, branch, draft, matched, .. } => {
            let gave = if readers.is_empty() { "url".to_string() } else { format!("url, read by {}", readers.join(", ")) };
            let matched_by = if *matched { format!("branch {branch}, already open") } else { format!("opened from {branch}") };
            let rows = vec![
                ("Pull request".into(), format!("#{number}{}", if *draft { ", draft" } else { "" })),
                ("Matched by".into(), matched_by),
                ("Gave".into(), gave),
            ];
            out.push(table(look, "flow/receipt", Some(header), rows));
            out.push(small(look, format!("If {name} restarts, this step finds #{number} and skips."), t.ink3));
        }
        Receipt::LinearComment { issue, .. } => {
            out.push(table(look, "flow/receipt", Some(header), vec![("Comment".into(), format!("On {issue}"))]))
        }
    }
    if let Some(url) = receipt.url() {
        let (open_url, copy_url) = (url.to_string(), url.to_string());
        let copied = s.routines.timers.is_copied();
        let open = if matches!(receipt, Receipt::PullRequest { .. }) { "Open on GitHub" } else { "Open on Linear" };
        out.push(
            row()
                .gap(8.0)
                .child(wide(look, "flow/receipt-open", open, true, move |_: &mut State, tx: &mut Tx| {
                    let _ = tx.open_url(&open_url);
                }))
                .child(wide(
                    look,
                    "flow/receipt-copy",
                    if copied { "Copied" } else { "Copy link" },
                    false,
                    move |s: &mut State, tx: &mut Tx| {
                        crate::platform::clipboard::copy_rich_text(tx, &copy_url, None);
                        s.routines.timers.copied(s.routines.timers.last_clock);
                    },
                )),
        );
    }
    out
}

fn failed(s: &State, look: Look, name: &str, step: &FlowStep, state: &StepRun, run: &Run) -> Vec<El> {
    let t = look.t;
    let flow = run.flow.as_ref();
    let mut out =
        vec![note(look, &icons::ALERT_02, t.red_tint, t.red_ink, state.error.clone().unwrap_or_else(|| "The step failed.".into()))];
    let mut tries: Vec<(i64, i64, String, Option<String>)> =
        state.tries.iter().map(|entry| (entry.started_at, entry.ended_at, entry.error.clone(), entry.chat_id.clone())).collect();
    if let Some(start) = state.started_at {
        tries.push((start, state.ended_at.unwrap_or(start), state.error.clone().unwrap_or_else(|| "Failed".into()), state.chat_id.clone()));
    }
    let can_open = |key: &str| crate::routines::chat_title(s, key).is_some();
    if !tries.is_empty() {
        let mut list = col().key("flow/tries").w_full().radius(RADIUS_CONTROL).border(1.0, t.line);
        for (i, (start, end, error, chat)) in tries.iter().enumerate() {
            let mut line = row()
                .key(format!("flow/try/{}", i + 1))
                .min_h(36.0)
                .px(12.0)
                .py(6.0)
                .gap(8.0)
                .center_y()
                .child(icons::glyph(&icons::CANCEL_CIRCLE, IconSize::S14, t.red))
                .child(
                    text(format!("Try {}, {}, {}", i + 1, took_text(end - start), first_line(Some(error))))
                        .font(look.ui(weight(TEXT_13, REGULAR)))
                        .color(t.ink)
                        .grow(1.0)
                        .min_w(0.0)
                        .truncate(),
                );
            if let Some(chat) = chat.clone().filter(|chat| can_open(chat)) {
                line = line.child(
                    text("Chat")
                        .font(look.ui(weight(TEXT_12, MEDIUM)))
                        .color(t.accent_ink)
                        .role("button")
                        .on_press(move |s: &mut State| s.open_run_chat(&chat)),
                );
            }
            if i > 0 {
                line = line.border_sides([1.0, 0.0, 0.0, 0.0], t.line);
            }
            list = list.child(line);
        }
        out.push(col().gap(8.0).child(text("Tries").font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2)).child(list));
    }
    let receipts: Vec<String> = flow
        .map(|flow| {
            flow.state
                .values()
                .filter_map(|entry| entry.receipt.as_ref())
                .map(|receipt| match receipt {
                    Receipt::PullRequest { number, .. } => format!("pull request #{number}"),
                    Receipt::LinearComment { issue, .. } => format!("a comment on {issue}"),
                })
                .collect()
        })
        .unwrap_or_default();
    let left = if receipts.is_empty() {
        "No action receipt is recorded. Check the last Chat for any effects of its tools.".to_string()
    } else {
        format!("Already done: {}.", receipts.join(", "))
    };
    out.push(note(look, &icons::SHIELD_01, t.page, t.ink2, format!("{left} The Worktree and its commits stay.")));
    if let Some(edit) = &s.routines.flow.note {
        out.push(text_area(
            look,
            "flow/retry-note",
            edit,
            3.0 * 20.0 + 16.0,
            FieldLook { label: "Note", placeholder: "What should go differently this time?", invalid: false },
            |s: &mut State| s.routines.flow.note.get_or_insert_with(|| TextEdit::new("")),
        ));
    }
    let can_retry = flow.is_some_and(|flow| flow.status == FlowStatus::Failed);
    let last_chat = tries.iter().rev().find_map(|entry| entry.3.clone().filter(|chat| can_open(chat)));
    let noting = s.routines.flow.note.is_some();
    let mut buttons = row().gap(8.0);
    if can_retry {
        buttons = buttons.child(wide(
            look,
            "flow/retry",
            if noting { "Retry" } else { "Retry with a note" },
            true,
            |s: &mut State, _: &mut Tx| match &s.routines.flow.note {
                None => s.routines.flow.note = Some(TextEdit::new("")),
                Some(edit) => {
                    let note = Some(edit.text.trim().to_string()).filter(|note| !note.is_empty());
                    s.flow_act(Act::Retry { note });
                }
            },
        ));
    }
    if let Some(chat) = last_chat {
        buttons = buttons
            .child(wide(look, "flow/open-last-chat", "Open last Chat", false, move |s: &mut State, _: &mut Tx| s.open_run_chat(&chat)));
    }
    out.push(buttons);
    if can_retry {
        let with_note = if step.as_agent().is_some() { " with your note added to the prompt" } else { "" };
        out.push(small(
            look,
            format!(
                "Retry runs {} again in the same Worktree{with_note}. Later steps run as usual. {name} keeps its place.",
                step_title(step)
            ),
            t.ink3,
        ));
    }
    out
}

fn decision_text(state: &StepRun, zone: &dyn Zone) -> String {
    let Some(approval) = &state.approval else { return String::new() };
    let at = approval.decided_at.map_or(String::new(), |at| format!(" at {}", clock(at, zone)));
    match approval.decision {
        Some(Decision::Approved) => format!("Approved{at}"),
        Some(Decision::Rejected) => {
            format!("Rejected{at}{}", approval.reason.as_ref().map_or(String::new(), |reason| format!(": {reason}")))
        }
        _ => "No answer in time".into(),
    }
}

fn value_words(value: &Value) -> String {
    match value {
        Value::Bool(true) => "yes".into(),
        Value::Bool(false) => "no".into(),
        Value::Num(n) => {
            if n.fract() == 0.0 {
                format!("{}", *n as i64)
            } else {
                n.to_string()
            }
        }
        Value::Text(text) => text.clone(),
        Value::Null => String::new(),
        Value::Object(_) => "[object]".into(),
    }
}

fn subtitle(step: &FlowStep, status: StepStatus, state: Option<&StepRun>, run: &Run, zone: &dyn Zone) -> String {
    let flow = run.flow.as_ref();
    let ended = flow.is_some_and(|flow| matches!(flow.status, FlowStatus::Failed | FlowStatus::Ended));
    let Some(state) = state.filter(|_| status != StepStatus::Pending) else {
        return if ended { "Did not run".into() } else { "Not started".into() };
    };
    let pending_approval = status == StepStatus::Waiting && state.approval.as_ref().is_some_and(|a| a.decision.is_none());
    match status {
        StepStatus::NotTaken => "Not taken".into(),
        StepStatus::NotRun => match flow.and_then(failed_step) {
            Some(stopped) => format!("Did not run: the Run stopped at {}", step_title(stopped)),
            None => "Did not run".into(),
        },
        _ if pending_approval => {
            if matches!(step.body, StepBody::PullRequest(_)) {
                "Action, asks you before it runs".into()
            } else {
                "Approval, waiting for you".into()
            }
        }
        StepStatus::Waiting => "Waiting".into(),
        StepStatus::Running => state.started_at.map_or("Running".into(), |at| format!("Running since {}", clock(at, zone))),
        StepStatus::Failed => {
            let tries = state.tries.len() + 1;
            let at = state.ended_at.map_or(String::new(), |at| format!(" at {}", clock(at, zone)));
            format!("Stopped{at}{}", if tries > 1 { format!(" after {tries} tries") } else { String::new() })
        }
        StepStatus::Skipped => state.summary.clone().unwrap_or_else(|| "Skipped".into()),
        _ => {
            let at = state.ended_at.map_or(String::new(), |at| format!(" at {}", clock(at, zone)));
            let approved = state
                .approval
                .as_ref()
                .filter(|a| a.decision == Some(Decision::Approved))
                .and_then(|a| a.decided_at)
                .map_or(String::new(), |at| format!(", approved at {}", clock(at, zone)));
            format!("Done{at}{approved}")
        }
    }
}

fn trigger_card(s: &State, look: Look, routine: &Routine, run: &Run) -> El {
    let t = look.t;
    let zone = s.routines.zone();
    let mut body = Vec::new();
    match &run.event {
        Some(RunEvent::Linear { issue, .. }) => {
            body.push(text(format!("{} {}", issue.key, issue.title)).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink).wrap());
            let labels = if issue.labels.is_empty() { String::new() } else { format!(", {}", issue.labels.join(", ")) };
            body.push(small(look, format!("{}{labels}", issue.state), t.ink3));
            if let Some(url) = issue.url.clone() {
                body.push(text("Open on Linear").font(look.ui(weight(TEXT_13, MEDIUM))).color(t.accent_ink).role("link").on_press_tx(
                    move |_: &mut State, tx: &mut Tx| {
                        let _ = tx.open_url(&url);
                    },
                ));
            }
        }
        _ => {
            let dry = run.flow.as_ref().is_some_and(|flow| flow.dry_run);
            let words = if dry {
                "Simulation of the draft. Agents use sample or saved fields. Actions and waits do not run."
            } else {
                "The trigger started this Run."
            };
            body.push(text(words).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2).wrap());
        }
    }
    card(
        look,
        "flow/run-inspector/trigger",
        None,
        trigger_title(&routine.trigger).to_string(),
        trigger_run_text(routine, run, zone),
        None,
        body,
    )
}

/// `RunInspector`: the step picked on the Run canvas.
pub fn inspector(s: &State, look: Look, routine: &Routine, run: &Run, step_id: &str) -> El {
    let t = look.t;
    let zone = s.routines.zone();
    let Some(flow) = &run.flow else { return el() };
    if step_id == "trigger" {
        return trigger_card(s, look, routine, run);
    }
    let Some(step) = flatten(&flow.steps).into_iter().find(|entry| entry.step.id == step_id).map(|entry| entry.step) else {
        return trigger_card(s, look, routine, run);
    };
    let status = run_rows(flow)
        .into_iter()
        .find_map(|row| match row {
            RunRow::Step { step: found, status, .. } if found.id == step_id => Some(status),
            _ => None,
        })
        .unwrap_or(StepStatus::Pending);
    let state = flow.state.get(&step.id);
    let name = run_name(routine, run);
    let mut body = Vec::new();
    if let Some(state) =
        state.filter(|state| status == StepStatus::Waiting && state.approval.as_ref().is_some_and(|a| a.decision.is_none()))
    {
        body.push(col().key("flow/approval").gap(12.0).children(approval(s, look, &name, step, state)));
    }
    if let Some(state) = state.filter(|state| state.approval.as_ref().is_some_and(|a| a.decision.is_some())) {
        body.push(text(decision_text(state, zone)).key("flow/decision").font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2).wrap());
    }
    if let Some(found) = state.and_then(|state| state.receipt.as_ref()) {
        let readers: Vec<String> = if matches!(found, Receipt::PullRequest { .. }) {
            let url = format!("{}.url", step.id);
            flatten(&flow.steps)
                .into_iter()
                .filter(|entry| step_reads(entry.step).contains(&url))
                .map(|entry| entry.step.name.clone())
                .collect()
        } else {
            Vec::new()
        };
        body.push(col().gap(12.0).children(receipt(s, look, &name, found, &readers)));
    }
    if let Some(state) = state.filter(|_| status == StepStatus::Failed) {
        body.push(col().key("flow/failed").gap(12.0).children(failed(s, look, &name, step, state, run)));
    }
    if let Some(state) = state.filter(|state| !state.output.is_empty()) {
        body.push(table(look, "flow/output", None, state.output.iter().map(|(key, value)| (key.clone(), value_words(value))).collect()));
    }
    if let Some(words) = state.and_then(|state| state.note.clone()) {
        body.push(note(look, &icons::REFRESH, t.page, t.ink2, format!("Your note on retry: {words}")));
    }
    if status != StepStatus::Failed
        && let Some(chat) = state.and_then(|state| state.chat_id.clone()).filter(|chat| crate::routines::chat_title(s, chat).is_some())
    {
        body.push(row().child(super::parts::outline(
            look,
            "flow/open-chat",
            None,
            "Open Chat",
            false,
            move |s: &mut State, _: &mut Tx| s.open_run_chat(&chat),
        )));
    }
    let title = step_title(step);
    card(look, &format!("flow/run-inspector/{}", step.id), Some(step.kind()), title, subtitle(step, status, state, run, zone), None, body)
}
