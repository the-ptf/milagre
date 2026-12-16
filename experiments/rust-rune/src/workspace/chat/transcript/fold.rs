//! The activity fold and its tool rows. The fold's 24 px header shows the reply's sources as stacked marks and sums
//! its steps up ("Thought for 13s · read 8 files · ran 2 commands"); while the turn runs it names the current call,
//! sweeping. Open, the steps and the text between them list as 24 px rows; a row opens on its details. Rows sit at
//! the reply's text edge and their hover fill bleeds 13 px past it. Sources: `ActivityBlock.tsx`, `StepRow.tsx`,
//! `ActivitySource.tsx` and `primitives/SweepText.tsx` in `apps/desktop/app/src/components/`.

use rune::{Easing, El, LoopSpec, TextStyle, col, el, row, text};

use super::build::{Fold, FoldEntry};
use super::summary::{
    Source, activity_duration, activity_sources, current_step, source_icon, step_display_title, step_duration, step_source, title_spans,
};
use super::tick::Clock;
use crate::app::State;
use crate::data::{ChatStep, PermissionRequest, StepKind, StepStatus};
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CONTROL, RADIUS_INLINE};
use crate::theme::typography::{REGULAR, TEXT_11, TEXT_12, weight};

/// A row's height.
pub const ROW: f32 = 24.0;
/// The finished fold's header hugs its content: its hover fill ends `pr-1.5` after it (#1507).
const HEADER_TAIL: f32 = 6.0;
/// How far a row's hover fill reaches past the text edge (`--row-bleed`).
pub const BLEED: f32 = 13.0;
/// The row text's inset inside an approval card (`--row-inset`).
pub const CARD_INSET: f32 = 12.0;
const SWEEP_TILE: f32 = 320.0;
const SWEEP_WINDOW: f32 = 100.0;
const SWEEP_PERIOD: f64 = 1.2;
const DETAIL_MAX: f32 = 384.0;
/// The least a step's title keeps beside the wait and the time, so a command chip still shows its start.
const TITLE_MIN: f32 = 96.0;
const MARK: f32 = 20.0;
const MARK_OVERLAP: f32 = 6.0;
const MARK_RING: f32 = 2.0;

/// Where a row's text starts and how far its hover fill bleeds: 0 and 13 in the transcript, 12 and 0 in a card.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Inset {
    pub inset: f32,
    pub bleed: f32,
}

impl Inset {
    pub const ROW: Inset = Inset { inset: 0.0, bleed: BLEED };
    pub const CARD: Inset = Inset { inset: CARD_INSET, bleed: 0.0 };

    /// A row at this inset: its text `inset` in, its fill `bleed` past the edge on both sides.
    pub fn row(self) -> El {
        row().h(ROW).mx(-self.bleed).px(self.bleed + self.inset).gap(8.0).items_center().radius(RADIUS_CONTROL)
    }
}

/// A title's parts in `color`: backticked parts as code chips, on `hover-2` when `filled`; the last part truncates.
fn spans(look: Look, key: &str, parts: &[(String, bool)], style: TextStyle, color: rune::Color, filled: bool) -> El {
    let last = parts.len().saturating_sub(1);
    row().gap(0.0).items_center().children(parts.iter().enumerate().map(|(i, (part, code))| {
        let part = if *code {
            code_chip(look, part.clone(), style, color, i == last, filled)
        } else {
            let words = text(part.clone()).font(style).color(color).nowrap();
            if i == last { words.truncate() } else { words }
        };
        part.key(format!("{key}/{i}"))
    }))
}

/// `SweepText`: the title's parts in `ink-3` with a brighter copy seen through a 100 px soft window that crosses it
/// every 320 px at 1.2 s a tile; still under reduced motion. Code chips keep their fill under the copy, whose own
/// chips are clear (`.sweep-band-copy *`).
pub fn shimmer(look: Look, key: &str, parts: &[(String, bool)], style: TextStyle) -> El {
    let t = look.t;
    let base = spans(look, key, parts, style, t.ink3, true).min_w(0.0).shrink();
    if look.ap.motion == crate::theme::MotionSpeed::Off {
        return row().key(key.to_owned()).min_w(0.0).shrink().child(base);
    }
    let chars: usize = parts.iter().map(|(part, _)| part.chars().count()).sum();
    let width = (chars as f32 * style.size * 0.56).max(SWEEP_WINDOW);
    let tiles = ((width + SWEEP_WINDOW) / SWEEP_TILE).ceil().max(1.0);
    let period = SWEEP_PERIOD * f64::from(tiles);
    let travel = tiles * SWEEP_TILE / SWEEP_WINDOW;
    let spec = |a: f32, b: f32| LoopSpec::slide(period, [a, 0.0], [b, 0.0]).easing(Easing::LINEAR);
    let lit = el()
        .absolute(0.0, 0.0)
        .w(SWEEP_WINDOW)
        .h_full()
        .looping(spec(1.0, 1.0 - travel))
        .child(spans(look, &format!("{key}/lit"), parts, style, t.ink, false).absolute(0.0, 0.0).h_full());
    let sweep = el()
        .key(format!("{key}/sheen"))
        .absolute(0.0, 0.0)
        .w(SWEEP_WINDOW)
        .h_full()
        .clip_fade(SWEEP_WINDOW / 2.0, 0.0, SWEEP_WINDOW / 2.0, 0.0)
        .looping(spec(-1.0, travel - 1.0))
        .a11y_hidden()
        .child(lit);
    row().key(key.to_owned()).min_w(0.0).shrink().clip_rounded(0.0).child(base).child(sweep)
}

/// `CODE_CHIP`: inline code in a title, mono at 0.875 em on `hover-2` when `filled`.
fn code_chip(look: Look, part: String, style: TextStyle, color: rune::Color, last: bool, filled: bool) -> El {
    let t = look.t;
    let code = look.ap.code();
    let font = TextStyle { size: style.size * 0.875, line_height: style.line_height, weight: REGULAR, ..code };
    let words = text(part).font(font).color(color).nowrap();
    let chip = el().px(4.0).py(1.0).radius(RADIUS_INLINE);
    let chip = if filled { chip.fill(t.hover2) } else { chip };
    if last { chip.shrink().child(words.truncate()) } else { chip.child(words) }
}

/// A step's title: backticked parts as code chips; a running one sweeps.
pub fn title(look: Look, key: &str, step: &ChatStep, running: bool, waiting: bool) -> El {
    let t = look.t;
    let label = step_display_title(step, running && !waiting, waiting);
    let style = look.ui(weight(TEXT_12, REGULAR));
    let parts = title_spans(&label);
    if running && !waiting {
        return shimmer(look, &format!("{key}/title"), &parts, style);
    }
    let last = parts.len().saturating_sub(1);
    row().key(format!("{key}/title")).gap(0.0).items_center().shrink().min_w(TITLE_MIN).clip_rounded(0.0).children(
        parts.into_iter().enumerate().map(|(i, (part, code))| {
            let part = if code {
                code_chip(look, part, style, t.ink, i == last, true)
            } else {
                let words = text(part).font(style).color(t.ink2).nowrap();
                if i == last { words.truncate() } else { words }
            };
            part.key(format!("{key}/title/{i}"))
        }),
    )
}

/// `WaitingForApproval`: an orange dot and the words, in `orange-ink`.
pub fn waiting_badge(look: Look) -> El {
    let t = look.t;
    row()
        .shrink()
        .gap(6.0)
        .items_center()
        .a11y_hidden()
        .child(el().size(6.0, 6.0).radius(3.0).fill(t.orange))
        .child(text("Waiting for approval").font(look.ui(TEXT_11)).color(t.orange_ink).nowrap().shrink().truncate())
}

fn source_glyph(source: &Source, size: IconSize, color: rune::Color) -> El {
    icons::glyph(source_icon(source), size, color)
}

/// A step's icon at 14 in `color`.
pub fn step_glyph(step: &ChatStep, color: rune::Color) -> El {
    source_glyph(&step_source(step), IconSize::S14, color)
}

fn chevron(look: Look, open: bool) -> El {
    icons::glyph(if open { &icons::ARROW_UP_01 } else { &icons::ARROW_DOWN_01 }, IconSize::S12, look.t.ink3)
}

fn failed_mark(look: Look, label: Option<String>) -> El {
    let t = look.t;
    row()
        .gap(4.0)
        .items_center()
        .child(icons::glyph(&icons::ALERT_02, IconSize::S12, t.red_ink))
        .children(label.map(|label| text(label).font(look.ui(TEXT_11)).color(t.red_ink).nowrap()))
}

fn now(s: &State) -> crate::data::Millis {
    s.model.chat.thread.at + s.chat_column.elapsed_ms()
}

/// Whether a row opens on details.
pub fn expandable(step: &ChatStep) -> bool {
    step.detail.is_some() || step.has_detail || step.input.is_some()
}

fn toggle_step(key: String) -> impl Fn(&mut State) + 'static {
    move |s: &mut State| {
        if !s.chat_column.open_steps.remove(&key) {
            s.chat_column.open_steps.insert(key.clone());
        }
    }
}

fn details(s: &State, look: Look, key: &str, step: &ChatStep, inset: Inset) -> El {
    let t = look.t;
    let body = match (step.kind, step.detail.as_deref()) {
        (Some(StepKind::Thinking), Some(thought)) => text(thought.to_owned())
            .font(TextStyle { line_height: 12.0 * 1.55, ..look.ui(weight(TEXT_12, REGULAR)) })
            .color(t.ink2)
            .wrap()
            .selectable(true)
            .px(inset.inset)
            .py(4.0),
        (_, None) if step.has_detail && step.input.is_none() => {
            text("Loading output…").font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).role("status").py(4.0).pl(inset.inset + 22.0)
        }
        _ => super::output::step_output(s, look, key, step),
    };
    col().key(format!("{key}/detail")).w_full().max_h(DETAIL_MAX).scroll(rune::ScrollSpec::default()).child(body)
}

/// `StepRow`: icon, title, summary or note, the failure or the wait, the chevron and the time; the error under it,
/// the details when open, and the approval card around it when it hosts one.
pub fn step_row(s: &State, look: Look, key: &str, step: &ChatStep, waiting: bool, approval: Option<&PermissionRequest>) -> El {
    let inset = if approval.is_some() { Inset::CARD } else { Inset::ROW };
    let t = look.t;
    let running = step.status == StepStatus::Running;
    let open = s.chat_column.open_steps.contains(key);
    let openable = expandable(step);
    let duration = step_duration(step, now(s));
    let mut line =
        inset.row().key(key.to_owned()).child(step_glyph(step, t.ink2)).child(title(look, key, step, running, waiting).grow(1.0)).children(
            (!running).then(|| step.summary.as_ref().or(step.note.as_ref())).flatten().map(|note| {
                let color = if step.status == StepStatus::Failed { t.red_ink } else { t.ink3 };
                text(note.to_string()).key(format!("{key}/note")).font(look.ui(TEXT_11)).color(color).truncate().max_w(240.0)
            }),
        );
    if waiting {
        line = line.child(waiting_badge(look));
    } else if step.status == StepStatus::Failed {
        line = line.child(failed_mark(look, step.summary.is_none().then(|| "Failed".to_owned())));
    }
    if openable {
        line = line.child(chevron(look, open));
    } else if duration.is_some() {
        line = line.child(el().w(12.0));
    }
    let ticking = step.started_at.filter(|_| running);
    let clock = format!("{key}/duration");
    line = line.children(duration.clone().map(|d| {
        match ticking {
            Some(start) => row()
                .min_w(40.0)
                .justify_end()
                .child(s.chat_column.ticks.text(&clock, Clock::Step(start), now(s), look.ui(TEXT_11)).color(t.ink3).nowrap()),
            None => text(d).font(look.ui(TEXT_11)).color(t.ink3).nowrap().min_w(40.0).align(rune::Align::End),
        }
    }));
    let state = if waiting {
        ", Waiting for approval"
    } else if running {
        ", Running"
    } else if step.status == StepStatus::Failed {
        ", Failed"
    } else {
        ""
    };
    if openable {
        line = line
            .hover(t.hover)
            .role("button")
            .label(step_name(step, running && !waiting, waiting, state, duration.as_deref().filter(|_| ticking.is_none())))
            .expanded(open)
            .on_press(toggle_step(key.to_owned()));
        if ticking.is_some() {
            line = line.described_by(clock);
        }
    }
    let line = match approval {
        Some(request) => super::approval::inline(s, look, request, &step_display_title(step, false, true), line),
        None => line,
    };
    col()
        .key(format!("{key}/step"))
        .w_full()
        .child(line)
        .children(step.error.as_ref().map(|error| {
            text(error.to_string())
                .key(format!("{key}/error"))
                .font(TextStyle { size: 11.0, line_height: 11.0 * 1.625, ..super::output::code_font(look) })
                .color(t.ink2)
                .wrap()
                .selectable(true)
                .ml(inset.inset + 22.0)
                .mb(4.0)
                .pl(8.0)
                .border_sides([0.0, 0.0, 0.0, 2.0], t.red)
        }))
        .children((open && openable).then(|| details(s, look, key, step, inset)))
}

/// A step row's accessible name: what it shows, from the title to the time. A running call's time is its
/// description instead, read from the clock as it paints, so the name holds still and the view needn't build each
/// second.
fn step_name(step: &ChatStep, running: bool, waiting: bool, state: &str, duration: Option<&str>) -> String {
    let note = (!running).then(|| step.summary.as_ref().or(step.note.as_ref())).flatten().map(ToString::to_string);
    let mut name = step_display_title(step, running, waiting).replace('`', "");
    for part in [note, duration.map(str::to_owned)].into_iter().flatten() {
        name = format!("{name}, {part}");
    }
    format!("{name}{state}")
}

/// `ActivitySources`: up to four 20 px marks, overlapping by 6, a 2 px `page` ring around each. The ring takes no
/// room (`ring-2`), so each mark sits 14 px after the one before and the row is `6 + 14n` wide.
fn sources(look: Look, steps: &[ChatStep]) -> El {
    let t = look.t;
    let ring = MARK + 2.0 * MARK_RING;
    row().pl(MARK_OVERLAP + MARK_RING).mr(-MARK_RING).items_center().a11y_hidden().children(activity_sources(steps).iter().map(|source| {
        el().ml(-MARK_OVERLAP - 2.0 * MARK_RING)
            .size(ring, ring)
            .radius(ring / 2.0)
            .fill(t.page)
            .center()
            .child(el().size(MARK, MARK).radius(MARK / 2.0).fill(t.field).center().child(source_glyph(source, IconSize::S12, t.ink2)))
    }))
}

/// The ids of the steps waiting on an approval the reader hasn't answered.
pub fn waiting_steps(s: &State) -> Vec<String> {
    let Some(run) = s.model.chat.thread.run.as_ref() else { return Vec::new() };
    run.approvals.iter().filter_map(|request| request.step_id.as_ref().map(|id| id.to_string())).collect()
}

fn approval_for<'a>(s: &'a State, step: &ChatStep) -> Option<&'a PermissionRequest> {
    let run = s.model.chat.thread.run.as_ref()?;
    run.approvals.first().filter(|request| request.step_id.as_deref() == Some(step.id.as_ref()))
}

/// `ActivityBlock`: a reply's activity under its header. `live` is the turn still running; a lone step draws as
/// its row.
pub fn fold(s: &State, look: Look, key: &str, fold: &Fold, live: bool) -> El {
    let t = look.t;
    let waiting_ids = if live { waiting_steps(s) } else { Vec::new() };
    let waiting_refs: Vec<&str> = waiting_ids.iter().map(String::as_str).collect();
    let step_key = |step: &ChatStep| format!("{key}/step/{}", step.id);
    let is_waiting = |step: &ChatStep| waiting_refs.contains(&step.id.as_ref());
    if fold.entries.len() == 1
        && let [step] = fold.steps.as_slice()
    {
        let approval = if is_waiting(step) { approval_for(s, step) } else { None };
        return col().key(key.to_owned()).w_full().child(step_row(s, look, &step_key(step), step, is_waiting(step), approval));
    }
    let open = s.chat_column.open_folds.contains(key);
    let streaming = live && fold.streaming;
    let current = if streaming { current_step(&fold.steps, &waiting_refs) } else { None };
    let waiting = current.is_some_and(is_waiting);
    let running_count = fold.steps.iter().filter(|step| step.status == StepStatus::Running).count();
    let duration = activity_duration(&fold.steps, streaming, now(s));
    let ticking = fold.steps.iter().filter_map(|step| step.started_at).min().filter(|_| streaming && duration.is_some());
    let clock = format!("{key}/duration");
    let label_style = look.ui(weight(TEXT_12, REGULAR));
    let name = match current {
        Some(_) if running_count > 1 && !waiting => format!("Running {running_count} calls"),
        Some(step) => step_display_title(step, !waiting, waiting).replace('`', ""),
        None if streaming => "Working".to_owned(),
        None => fold.summary.clone(),
    };
    let state = [
        waiting.then(|| "Waiting for approval".to_owned()),
        (fold.failed > 0).then(|| format!("{} failed", fold.failed)),
        (streaming && !waiting).then(|| format!("{} calls", fold.steps.len())),
        duration.clone().filter(|_| ticking.is_none()),
    ];
    let name = std::iter::once(name).chain(state.into_iter().flatten()).collect::<Vec<_>>().join(", ");
    let label: El = match current {
        Some(_) if running_count > 1 && !waiting => {
            text(format!("Running {running_count} calls")).font(label_style).color(t.ink2).truncate()
        }
        Some(step) => title(look, &format!("{key}/current"), step, !waiting, waiting),
        None if streaming => text("Working").font(label_style).color(t.ink2).truncate(),
        None => text(fold.summary.clone()).font(label_style).color(t.ink2).truncate(),
    };
    let toggle = key.to_owned();
    let mut header = Inset::ROW
        .row()
        .mx(0.0)
        .pl(Inset::ROW.inset)
        .pr(HEADER_TAIL)
        .self_start()
        .key(format!("{key}/header"))
        .hover(t.hover)
        .role("button")
        .label(name)
        .expanded(open)
        .on_press(move |s: &mut State| {
            if !s.chat_column.open_folds.remove(&toggle) {
                s.chat_column.open_folds.insert(toggle.clone());
            }
        })
        .child(match current.filter(|_| waiting) {
            Some(step) => step_glyph(step, t.ink3),
            None => sources(look, &fold.steps),
        })
        .child(el().min_w(0.0).shrink().child(label))
        .children(waiting.then(|| waiting_badge(look)))
        .children((fold.failed > 0).then(|| failed_mark(look, Some(format!("{} failed", fold.failed)))))
        .children(
            (streaming && !waiting).then(|| text(format!("{} calls", fold.steps.len())).font(look.ui(TEXT_11)).color(t.ink3).nowrap()),
        )
        .children(duration.map(|d| {
            match ticking {
                Some(start) => s.chat_column.ticks.text(&clock, Clock::Step(start), now(s), look.ui(TEXT_11)),
                None => text(d).key(clock.clone()).font(look.ui(TEXT_11)),
            }
            .color(t.ink3)
            .nowrap()
        }))
        .child(chevron(look, open));
    if ticking.is_some() {
        header = header.described_by(clock);
    }
    if waiting && let Some(request) = current.and_then(|step| approval_for(s, step)) {
        header = super::approval::inline(s, look, request, &step_display_title(current.unwrap_or(&fold.steps[0]), false, true), header);
    }
    let body = open.then(|| {
        let mut steps = fold.steps.iter();
        col().key(format!("{key}/body")).w_full().mt(2.0).role("group").label("Activity").children(fold.entries.iter().filter_map(
            |entry| {
                match entry {
                    FoldEntry::Text(note) => Some(
                        text(note.clone())
                            .font(TextStyle { line_height: 12.0 * 1.55, ..look.ui(weight(TEXT_12, REGULAR)) })
                            .color(t.ink2)
                            .wrap()
                            .selectable(true)
                            .py(4.0),
                    ),
                    FoldEntry::Step => {
                        steps.next().map(|step| step_row(s, look, &step_key(step), step, is_waiting(step) && !waiting, None))
                    }
                }
            },
        ))
    });
    col().key(key.to_owned()).w_full().child(header).children(body)
}
