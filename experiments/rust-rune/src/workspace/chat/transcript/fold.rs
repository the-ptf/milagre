//! The activity fold and its tool rows. The fold's header sums the reply's steps up ("Thought for 13s · read 8
//! files · ran 2 commands"); open, each step is a row with its icon, title and time, and a row opens on its details:
//! the command and its output, the diff, the thinking or the MCP call. A running step's title shimmers. Sources:
//! `ActivityFold`, `StepRow`, `StepDetail` in `apps/desktop/app/src/chat/`.

use rune::{Easing, El, LoopSpec, col, el, row, text};

use super::build::Fold;
use super::summary::{diff_counts, step_display_title, step_duration, step_icon, title_spans};
use crate::app::State;
use crate::data::{ChatStep, PermissionRequest, StepKind, StepStatus};
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CARD, RADIUS_INLINE};
use crate::theme::typography::{CODE_TEXT, MEDIUM, REGULAR, TEXT_12, TEXT_13, weight};

/// How far the shimmer's band travels a second, in points.
const SHIMMER_SPEED: f32 = 90.0;
const SHIMMER_BAND: f32 = 36.0;
/// The tallest a step's detail grows before it scrolls.
const DETAIL_MAX: f32 = 280.0;
const STEP_GAP: f32 = 6.0;

/// `text` with a band of light sweeping across it, the desktop's `.shimmer` on a running step's title.
pub fn shimmer(look: Look, key: &str, label: &str, style: rune::TextStyle) -> El {
    let t = look.t;
    let base = text(label.to_owned()).font(style).color(t.ink3).nowrap();
    if look.ap.motion == crate::theme::MotionSpeed::Off {
        return row().key(key.to_owned()).child(base);
    }
    let width = (label.chars().count() as f32 * style.size * 0.56).max(SHIMMER_BAND);
    let period = f64::from((width + SHIMMER_BAND) / SHIMMER_SPEED);
    let spec = |a: f32, b: f32| LoopSpec::slide(period, [a, 0.0], [b, 0.0]).easing(Easing::LINEAR);
    let lit = el()
        .absolute(0.0, 0.0)
        .w(SHIMMER_BAND)
        .h_full()
        .looping(spec(1.0, -width / SHIMMER_BAND))
        .child(text(label.to_owned()).font(style).color(t.ink).nowrap().absolute(0.0, 0.0));
    let sheen = el()
        .key(format!("{key}/sheen"))
        .absolute(0.0, 0.0)
        .w(SHIMMER_BAND)
        .h_full()
        .clip_fade(SHIMMER_BAND / 2.0, 0.0, SHIMMER_BAND / 2.0, 0.0)
        .looping(spec(-1.0, width / SHIMMER_BAND))
        .a11y_hidden()
        .child(lit);
    row().key(key.to_owned()).child(base).child(sheen)
}

fn title(look: Look, key: &str, step: &ChatStep, running: bool) -> El {
    let t = look.t;
    let label = step_display_title(step, running);
    let style = look.ui(weight(TEXT_13, REGULAR));
    if running {
        return shimmer(look, &format!("{key}/title"), &label.replace('`', ""), style);
    }
    let color = if step.status == StepStatus::Failed { t.red_ink } else { t.ink2 };
    row().key(format!("{key}/title")).gap(4.0).items_center().shrink().children(title_spans(&label).into_iter().map(|(part, code)| {
        if code {
            el().px(4.0).radius(RADIUS_INLINE).fill(t.field).child(text(part).font(look.ui(CODE_TEXT)).color(color).truncate()).shrink()
        } else {
            text(part).font(style).color(color).truncate()
        }
    }))
}

fn diff_lines(look: Look, diff: &str) -> El {
    let t = look.t;
    col().w_full().children(diff.lines().filter(|line| !line.starts_with("+++") && !line.starts_with("---")).map(|line| {
        let (fill, ink) = if line.starts_with('+') {
            (t.green_tint, t.green_ink)
        } else if line.starts_with('-') {
            (t.red_tint, t.red_ink)
        } else if line.starts_with("@@") {
            (t.field, t.ink3)
        } else {
            (rune::Color::TRANSPARENT, t.ink2)
        };
        el().w_full().px(10.0).fill(fill).child(text(line.to_owned()).font(look.ui(CODE_TEXT)).color(ink).selectable(true))
    }))
}

fn detail(look: Look, key: &str, step: &ChatStep) -> El {
    let t = look.t;
    let mut body = col().w_full().gap(6.0);
    if let Some(input) = &step.input {
        body = body.child(text(input.to_string()).font(look.ui(CODE_TEXT)).color(t.ink3).px(10.0).wrap().selectable(true));
    }
    if let Some(summary) = &step.summary {
        body = body.child(text(summary.to_string()).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2).px(10.0).wrap().selectable(true));
    }
    match (step.kind, step.detail.as_deref()) {
        (Some(StepKind::Edit), Some(diff)) => body = body.child(diff_lines(look, diff)),
        (Some(StepKind::Thinking), Some(thought)) => {
            body = body.child(text(thought.to_owned()).font(look.ap.chat()).color(t.ink3).px(10.0).wrap().selectable(true));
        }
        (_, Some(output)) => {
            body = body.child(text(output.to_owned()).font(look.ui(CODE_TEXT)).color(t.ink2).px(10.0).wrap().selectable(true))
        }
        (_, None) if step.has_detail => body = body.child(text("Loading the output…").font(look.ui(TEXT_12)).color(t.ink4).px(10.0)),
        _ => {}
    }
    if let Some(error) = &step.error {
        body = body.child(text(error.to_string()).font(look.ui(TEXT_12)).color(t.red_ink).px(10.0));
    }
    col()
        .key(format!("{key}/detail"))
        .w_full()
        .max_h(DETAIL_MAX)
        .scroll(rune::ScrollSpec::default())
        .py(8.0)
        .radius(RADIUS_CARD)
        .fill(t.surface)
        .border(1.0, t.line)
        .clip_rounded(RADIUS_CARD)
        .child(body)
}

/// One step: its row, its details when open, and the approval it waits on.
pub fn step_row(s: &State, look: Look, key: &str, step: &ChatStep, approval: Option<&PermissionRequest>) -> El {
    let t = look.t;
    let running = step.status == StepStatus::Running;
    let open = s.chat_column.open_steps.contains(key);
    let openable = step.detail.is_some() || step.input.is_some() || step.summary.is_some() || step.has_detail;
    let at = s.model.chat.thread.run.as_ref().and_then(|run| run.started_at).unwrap_or(0) + s.chat_column.elapsed_ms();
    let lead = if running {
        crate::ui::spinner(t, 14.0).looping(LoopSpec::rotation(0.9))
    } else if step.status == StepStatus::Failed {
        icons::glyph(&icons::ALERT_CIRCLE, IconSize::S14, t.red_ink)
    } else {
        icons::glyph(step_icon(step.kind), IconSize::S14, t.ink3)
    };
    let mut line = row()
        .key(key.to_owned())
        .w_full()
        .h(26.0)
        .gap(8.0)
        .items_center()
        .px(4.0)
        .radius(RADIUS_INLINE)
        .child(lead)
        .child(title(look, key, step, running));
    if let (Some(StepKind::Edit), Some(diff)) = (step.kind, step.detail.as_deref()) {
        let (added, removed) = diff_counts(diff);
        line = line
            .child(text(format!("+{added}")).font(look.ui(TEXT_12)).color(t.green_ink))
            .child(text(format!("−{removed}")).font(look.ui(TEXT_12)).color(t.red_ink));
    }
    let note = step.note.as_ref().map(|note| note.to_string()).or_else(|| step_duration(step, at));
    line = line.child(el().grow(1.0)).children(note.map(|note| text(note).font(look.ui(TEXT_12)).color(t.ink4).nowrap()));
    if openable {
        let toggle = key.to_owned();
        line = line
            .child(icons::glyph(if open { &icons::ARROW_UP_01 } else { &icons::ARROW_DOWN_01 }, IconSize::S12, t.ink4))
            .hover(t.hover)
            .role("button")
            .label(step_display_title(step, running).replace('`', ""))
            .on_press(move |s: &mut State| {
                if !s.chat_column.open_steps.remove(&toggle) {
                    s.chat_column.open_steps.insert(toggle.clone());
                }
            });
    }
    col()
        .w_full()
        .gap(4.0)
        .child(line)
        .children(open.then(|| detail(look, key, step)))
        .children(approval.map(|request| super::live::approval(s, look, request)))
}

/// A reply's fold: the summary line, and its steps once opened. `live` is the turn still running: folded, it shows
/// the running step under the summary. A lone step draws as its row.
pub fn fold(s: &State, look: Look, key: &str, fold: &Fold, live: bool) -> El {
    let t = look.t;
    let run = s.model.chat.thread.run.as_ref();
    let approval_for = |step: &ChatStep| {
        run.filter(|_| live)
            .and_then(|run| run.approvals.iter().find(|request| request.step_id.as_deref() == Some(step.id.as_ref())))
            .filter(|request| !s.chat_column.sent.contains_key(request.request_id.as_ref()))
    };
    let step_key = |step: &ChatStep| format!("{key}/step/{}", step.id);
    if fold.steps.len() == 1 {
        let step = &fold.steps[0];
        return col().key(key.to_owned()).w_full().child(step_row(s, look, &step_key(step), step, approval_for(step)));
    }
    let open = if live { s.chat_column.live_open } else { s.chat_column.open_folds.contains(key) };
    let running = fold.running();
    let at = run.and_then(|run| run.started_at).unwrap_or(0) + s.chat_column.elapsed_ms();
    let duration = super::summary::activity_duration(&fold.steps, running, at);
    let style = look.ui(weight(TEXT_13, MEDIUM));
    let summary = if fold.summary.is_empty() { "Working".to_owned() } else { fold.summary.clone() };
    let toggle = key.to_owned();
    let header = row()
        .key(format!("{key}/header"))
        .h(26.0)
        .gap(6.0)
        .items_center()
        .px(4.0)
        .radius(RADIUS_INLINE)
        .hover(t.hover)
        .role("button")
        .label(summary.clone())
        .on_press(move |s: &mut State| {
            if live {
                s.chat_column.live_open = !s.chat_column.live_open;
            } else if !s.chat_column.open_folds.remove(&toggle) {
                s.chat_column.open_folds.insert(toggle.clone());
            }
        })
        .child(if running { shimmer(look, &format!("{key}/summary"), &summary, style) } else { text(summary).font(style).color(t.ink3) })
        .children(duration.map(|d| text(format!("· {d}")).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink4)))
        .children(
            (fold.failed > 0).then(|| text(format!("· {} failed", fold.failed)).font(look.ui(weight(TEXT_13, REGULAR))).color(t.red_ink)),
        )
        .child(icons::glyph(if open { &icons::ARROW_UP_01 } else { &icons::ARROW_DOWN_01 }, IconSize::S12, t.ink4));
    let steps = open.then(|| {
        col()
            .w_full()
            .gap(STEP_GAP)
            .pl(10.0)
            .border_sides([0.0, 0.0, 0.0, 1.0], t.line)
            .children(fold.steps.iter().map(|step| step_row(s, look, &step_key(step), step, approval_for(step))))
    });
    let current = (!open && running)
        .then(|| fold.steps.iter().rev().find(|step| step.status == StepStatus::Running))
        .flatten()
        .map(|step| step_row(s, look, &step_key(step), step, approval_for(step)));
    col().key(key.to_owned()).w_full().gap(4.0).child(header).children(steps).children(current)
}
