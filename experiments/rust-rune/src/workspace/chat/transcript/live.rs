//! The turn still running: its reply drawn like a saved one as it streams, the approval card no tool row claims, and
//! the run indicator under them. The indicator is the running logo and the elapsed time; while the reply runs calls
//! after its last text it names the current one instead and opens on them, and the transcript leaves them out.
//! Sources: `ThinkingIndicator.tsx` (`RunIndicator`, `RunningLogo`), `ChatComposer.tsx` and `lib/live-activity.ts` in
//! `apps/desktop/app/src/`.

use std::collections::BTreeSet;

use rune::{Cycle, El, col, el, row, text};

use super::build::live_rows as reply_rows;
use super::summary::current_step;
use super::tick::Clock;
use crate::app::State;
use crate::data::{AgentRun, ChatStep, StepStatus};
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CONTROL;
use crate::theme::typography::{REGULAR, TEXT_12, weight};
use crate::workspace::model::TranscriptItem;

const LOGO: f32 = 16.0;
const GLOW: [(f32, f32); 12] = [
    (0.0, 0.15),
    (0.0333, 0.214),
    (0.0667, 0.388),
    (0.1, 0.528),
    (0.12, 0.55),
    (0.22, 0.55),
    (0.2667, 0.494),
    (0.3, 0.388),
    (0.3333, 0.264),
    (0.3667, 0.178),
    (0.4, 0.15),
    (1.0, 0.15),
];
const TWINKLE: [(f32, f32); 9] =
    [(0.0, 0.45), (0.5, 0.45), (0.5667, 0.532), (0.6, 0.725), (0.6333, 0.918), (0.7, 1.0), (0.85, 1.0), (0.9333, 0.642), (1.0, 0.45)];
const LOGO_PERIOD: f32 = 2.4;
const LOGO_FPS: f32 = 12.5;

/// The steps that wait, or waited this turn, for an approval.
pub fn waited(s: &State) -> BTreeSet<String> {
    let mut waited = s.chat_column.waited.clone();
    waited.extend(super::fold::waiting_steps(s));
    waited
}

/// Whether the turn waits on an approval or a question not yet answered here.
pub fn asking(s: &State, run: &AgentRun) -> bool {
    let open = |id: &str| s.sent_answer(id).is_none();
    run.approvals.iter().any(|r| open(&r.request_id)) || run.questions.iter().any(|q| open(&q.request_id))
}

/// The running turn's rows and keys, and the calls the indicator holds.
pub struct LiveTurn {
    pub items: Vec<TranscriptItem>,
    pub keys: Vec<String>,
    pub loader: Vec<ChatStep>,
}

/// The running turn, drawn as its reply would be.
pub fn live_turn(s: &State) -> Option<LiveTurn> {
    let run = s.model.chat.thread.run.as_ref()?;
    let (items, keys, loader) = reply_rows(run, &waited(s), asking(s, run));
    Some(LiveTurn { items, keys, loader })
}

/// `RunningLogo`: the two legs glowing in turn and the star twinkling, 16 px in `ink`.
pub fn running_logo(look: Look) -> El {
    let t = look.t;
    let part = |icon: &'static rune::Icon, stops: &'static [(f32, f32)], phase: f32, still: f32| {
        let glyph = rune::icon(icon, LOGO).color(t.ink).absolute(0.0, 0.0);
        if look.ap.motion == crate::theme::MotionSpeed::Off {
            glyph.opacity(still)
        } else {
            glyph.cycle(Cycle { period: LOGO_PERIOD, phase, stops, still, fps: LOGO_FPS })
        }
    };
    el().size(LOGO, LOGO)
        .a11y_hidden()
        .child(part(&icons::UI_RUNNING_LEG_LEFT, &GLOW, 0.0, 0.15))
        .child(part(&icons::UI_RUNNING_LEG_RIGHT, &GLOW, 0.1, 0.15))
        .child(part(&icons::UI_RUNNING_STAR, &TWINKLE, 0.0, 0.45))
}

/// Where the indicator's clock counts from.
pub fn started(s: &State, run: &AgentRun) -> crate::data::Millis {
    run.started_at.unwrap_or(s.model.chat.thread.at)
}

/// The indicator's label: "Waiting on subagents" or "Working with" the model.
pub fn label(run: &AgentRun) -> String {
    if run.waiting_for_subagents { "Waiting on subagents".into() } else { format!("Working with {}", run.model) }
}

fn dot(look: Look) -> El {
    el().size(3.0, 3.0).radius(1.5).fill(look.t.ink4).a11y_hidden()
}

fn live_title(s: &State, look: Look, steps: &[ChatStep]) -> El {
    let t = look.t;
    let running = steps.iter().filter(|step| step.status == StepStatus::Running).count();
    if running > 1 {
        return text(format!("Running {running} calls")).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).nowrap().truncate().shrink();
    }
    let waiting = super::fold::waiting_steps(s);
    let refs: Vec<&str> = waiting.iter().map(String::as_str).collect();
    current_step(steps, &refs)
        .or(steps.last())
        .map_or_else(el, |step| super::fold::title(look, "chat/run/title", step, step.status == StepStatus::Running, false).shrink())
}

/// `RunIndicator`: the logo and elapsed time, or with live calls the current call, the count and a chevron that opens
/// them.
pub fn indicator(s: &State, look: Look, run: &AgentRun, steps: &[ChatStep]) -> El {
    let t = look.t;
    let label = label(run);
    let now = s.model.chat.thread.at + s.chat_column.elapsed_ms();
    let time = s
        .chat_column
        .ticks
        .text("chat/run/elapsed", Clock::Elapsed(started(s, run)), now, look.ui(weight(TEXT_12, REGULAR)))
        .color(t.ink3)
        .nowrap()
        .a11y_hidden();
    if steps.is_empty() {
        return row()
            .key("chat/run")
            .gap(8.0)
            .py(4.0)
            .pr(4.0)
            .items_center()
            .role("status")
            .label(label)
            .child(running_logo(look))
            .child(time);
    }
    let open = s.chat_column.live_calls_open;
    let all_running = steps.len() > 1 && steps.iter().all(|step| step.status == StepStatus::Running);
    let calls = if steps.len() == 1 { "1 call".to_owned() } else { format!("{} calls", steps.len()) };
    let mut button = row()
        .key("chat/run/calls")
        .max_w(f32::INFINITY)
        .gap(8.0)
        .py(4.0)
        .pr(6.0)
        .items_center()
        .radius(RADIUS_CONTROL)
        .hover(t.hover)
        .role("button")
        .label(format!("{label}. {} running calls", if open { "Hide" } else { "Show" }))
        .expanded(open)
        .on_press(|s: &mut State| s.chat_column.live_calls_open = !s.chat_column.live_calls_open)
        .child(running_logo(look))
        .child(live_title(s, look, steps));
    if !all_running {
        button = button.child(dot(look)).child(text(calls).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).nowrap());
    }
    button = button.child(dot(look)).child(time).child(icons::glyph(
        if open { &icons::ARROW_UP_01 } else { &icons::ARROW_DOWN_01 },
        IconSize::S12,
        t.ink3,
    ));
    let thought = if s.settings.store.expand_reasoning { super::signoff::live_thought_line(steps) } else { String::new() };
    let line = rune::TextStyle { line_height: 18.6, ..look.ui(weight(TEXT_12, REGULAR)) };
    col()
        .key("chat/run")
        .min_w(0.0)
        .children(
            (!thought.is_empty())
                .then(|| text(thought).key("chat/run/thought").font(line).color(t.ink2).wrap().max_lines(3).pr(6.0).pb(2.0)),
        )
        .child(button)
        .children(open.then(|| {
            col()
                .key("chat/run/steps")
                .role("group")
                .label("Running calls")
                .min_w(0.0)
                .children(steps.iter().map(|step| super::fold::step_row(s, look, &format!("chat/run/step/{}", step.id), step, false, None)))
        }))
}

/// The live rows after the saved ones, in order.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum LiveRow {
    /// A row of the running reply.
    Item(usize),
    /// The approval card no tool row of the turn shows.
    Approval,
    Indicator,
}

/// Which live rows the running turn draws.
pub fn live_rows(s: &State, turn: Option<&LiveTurn>) -> Vec<LiveRow> {
    let (Some(run), Some(turn)) = (s.model.chat.thread.run.as_ref(), turn) else { return Vec::new() };
    let mut rows: Vec<LiveRow> = (0..turn.items.len()).map(LiveRow::Item).collect();
    if unclaimed_approval(s, run, turn) {
        rows.push(LiveRow::Approval);
    }
    if !asking(s, run) {
        rows.push(LiveRow::Indicator);
    }
    rows
}

fn shown_steps(turn: &LiveTurn) -> impl Iterator<Item = &ChatStep> {
    turn.items
        .iter()
        .filter_map(|item| match item {
            TranscriptItem::Activity { fold: Some(fold), .. } => Some(fold.steps.iter()),
            _ => None,
        })
        .flatten()
}

fn unclaimed_approval(s: &State, run: &AgentRun, turn: &LiveTurn) -> bool {
    let Some(request) = run.approvals.first() else { return false };
    if s.sent_answer(&request.request_id).is_some() {
        return false;
    }
    let claimed = request.step_id.as_ref().is_some_and(|id| shown_steps(turn).any(|step| step.id == *id));
    !claimed
}

/// A live row's element.
pub fn live_row(s: &State, look: Look, row: LiveRow, turn: &LiveTurn) -> El {
    let Some(run) = s.model.chat.thread.run.as_ref() else { return el() };
    match row {
        LiveRow::Item(ix) => {
            super::view::item_el(s, look, &format!("chat/item/{}", s.model.chat.items.len() + ix), &turn.keys[ix], &turn.items[ix], true)
        }
        LiveRow::Approval => run.approvals.first().map_or_else(el, |request| super::approval::card(s, look, request)),
        LiveRow::Indicator => indicator(s, look, run, &turn.loader),
    }
}
