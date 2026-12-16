//! The context capsule beside Send (`ContextCapsule.tsx`, `ContextRing.tsx`, `ContextBar.tsx`): a Compact button once
//! the Chat passes 70% of its window (`compactButtonState`), and the meter, a short bar filled to the share used and
//! the percent, orange from 70% where the Chat compacts. On hover (120ms in, 150ms out) or a click the meter opens a
//! 264-wide card 8 above it, right-aligned: the tokens, the bar from green to red with the 70% and 85% marks
//! (`CONTEXT_DEFAULTS`: Compact at 70, automatic at 85), and Compact now (Compact after turn while one runs).

use std::f32::consts::FRAC_PI_2;
use std::time::Duration;

use rune::{Color, El, Tx, col, el, row, text};
use rune_kit::Placement;

use crate::app::State;
use crate::icons::{self, IconSize};
use crate::logic::usage::report::context_summary;
use crate::theme::Look;
use crate::theme::colors::color;
use crate::theme::elevation::shadow_overlay;
use crate::theme::metrics::{RADIUS_CONTROL, RADIUS_WINDOW};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_11, TEXT_12, weight};
use crate::ui::button::DISABLED_OPACITY;
use crate::ui::overlay::{Layer, overlay_kit};

pub const KEY: &str = "composer/context";
/// `CONTEXT_DEFAULTS.buttonThreshold` and `autoThreshold`.
pub const BUTTON_THRESHOLD: i64 = 70;
pub const AUTO_THRESHOLD: i64 = 85;
const CARD_WIDTH: f32 = 264.0;
const CARD_GAP: f32 = 8.0;
/// The card's `px-4 py-3`, less the 4 rune-kit's hover card pads its body with.
const CARD_PAD: (f32, f32) = (12.0, 8.0);
const OPEN_DELAY: Duration = Duration::from_millis(120);
const CLOSE_DELAY: Duration = Duration::from_millis(150);
/// The trigger's `h-1 w-4` bar and the card bar's `h-12` box, its `top-7 h-1.5` track and `size-4` marks.
const METER: (f32, f32) = (16.0, 4.0);
const BAR_BOX: f32 = 48.0;
const TRACK: (f32, f32) = (28.0, 6.0);
const MARK: f32 = 16.0;
const HEIGHT: f32 = 28.0;

/// `CONTEXT_GRADIENT`: `#78b1b1` 0%, `#e0c271` 55%, `#f1933e` 78%, `#cf4e3e` 100%.
fn gradient() -> [(f32, Color); 4] {
    [(0.0, color("#78b1b1")), (0.55, color("#e0c271")), (0.78, color("#f1933e")), (1.0, color("#cf4e3e"))]
}

/// What the capsule shows, from `compactButtonState` and `PromptComposer.tsx`'s compact copy.
struct Capsule {
    percent: i64,
    tokens: String,
    sized: bool,
    compact_shown: bool,
    warning: bool,
    blocked: bool,
}

fn capsule(s: &State) -> Option<Capsule> {
    let c = &s.composer;
    let model = c.model_option();
    let (used, size) = c.context.or_else(|| (model.local && model.provider == "pi").then_some((0.0, model.context?)))?;
    let summary = context_summary(used, size);
    let warning = size > 0.0 && used / size * 100.0 >= BUTTON_THRESHOLD as f64;
    let supported = c.can_compact();
    let compact_shown = (supported && warning) || c.compact_queued || c.compacting;
    let sized = size > 0.0;
    if !compact_shown && !sized {
        return None;
    }
    Some(Capsule {
        percent: summary.percent,
        tokens: summary.tokens,
        sized,
        compact_shown,
        warning,
        blocked: c.compacting || c.block.is_some(),
    })
}

/// The Compact button's words.
pub fn compact_label(s: &State) -> &'static str {
    let c = &s.composer;
    if c.compacting {
        "Compacting\u{2026}"
    } else if c.compact_queued {
        "Queued for after turn"
    } else if c.running {
        "Compact after turn"
    } else {
        "Compact"
    }
}

fn compact_button(s: &State, look: Look, blocked: bool, ink: Color) -> El {
    let queued = s.composer.compact_queued;
    let font = look.ui(weight(TEXT_12, MEDIUM));
    let icon = if queued { &icons::CANCEL_01 } else { &icons::CLEAN };
    let button = row()
        .key("composer/compact")
        .role("button")
        .label(if queued { "Cancel queued compaction" } else { "Compact context" })
        .help(compact_label(s))
        .h(HEIGHT)
        .px(8.0)
        .gap(4.0)
        .items_center()
        .no_window_drag()
        .child(icons::glyph(icon, IconSize::S14, ink))
        .child(text(compact_label(s)).font(font).color(ink).nowrap());
    if blocked {
        button.opacity(DISABLED_OPACITY).disabled(true)
    } else if queued {
        button.on_press(|s: &mut State| s.composer_cancel_compact())
    } else {
        button.on_press(|s: &mut State| s.composer_compact())
    }
}

/// The card's bar: the track filled with the gradient up to `percent`, and the two marks above it.
fn context_bar(look: Look, percent: i64) -> El {
    let t = look.t;
    let filled = CARD_WIDTH - 2.0 * (CARD_PAD.0 + 4.0);
    let shown = filled * percent.clamp(0, 100) as f32 / 100.0;
    let track =
        el().absolute(0.0, TRACK.0).w(filled).h(TRACK.1).radius(TRACK.1 / 2.0).fill(t.line_strong).clip_rounded(TRACK.1 / 2.0).child(
            el().w(shown).h(TRACK.1).clip_rounded(TRACK.1 / 2.0).child(el().w(filled).h(TRACK.1).linear_gradient(FRAC_PI_2, gradient())),
        );
    let mark = |threshold: i64, label_ink: Color, ring: Color| {
        let x = filled * threshold as f32 / 100.0;
        col()
            .absolute(x - MARK, 0.0)
            .w(MARK * 2.0)
            .items_center()
            .child(text(format!("{threshold}%")).font(look.ui(weight(TEXT_11, MEDIUM))).color(label_ink))
            .child(el().mt(6.0).size(MARK, MARK).radius(MARK / 2.0).border(2.5, ring).fill(t.surface))
    };
    el().key(format!("{KEY}-bar"))
        .role("img")
        .label(format!("Context {percent}% used; Compact at {BUTTON_THRESHOLD}%; automatic at {AUTO_THRESHOLD}%"))
        .w(filled)
        .h(BAR_BOX)
        .child(track)
        .child(mark(BUTTON_THRESHOLD, t.orange_ink, t.orange))
        .child(mark(AUTO_THRESHOLD, t.ink, t.ink))
}

fn card(s: &State, look: Look, capsule: &Capsule) -> El {
    let t = look.t;
    let c = &s.composer;
    let compact = c.can_compact().then(|| {
        let label = if c.running { "Compact after turn" } else { "Compact now" };
        let button = row()
            .key("composer/compact-now")
            .role("button")
            .label(label)
            .help(if capsule.blocked { "Not available right now." } else { "Summarize this Chat to free up context." })
            .w_full()
            .h(32.0)
            .px(10.0)
            .center()
            .radius(RADIUS_CONTROL)
            .fill(t.orange.alpha(0.15))
            .child(text(label).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.orange_ink));
        if capsule.blocked {
            button.opacity(DISABLED_OPACITY).disabled(true)
        } else {
            button.on_press(|s: &mut State| {
                s.composer.context_card = false;
                s.composer_compact();
            })
        }
    });
    col()
        .key(format!("{KEY}-body"))
        .w_full()
        .gap(8.0)
        .px(CARD_PAD.0)
        .py(CARD_PAD.1)
        .child(text(capsule.tokens.clone()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2))
        .child(context_bar(look, capsule.percent))
        .children(compact)
}

fn meter(s: &State, look: Look, capsule: &Capsule, layer: &mut Layer) -> El {
    let t = look.t;
    let c = &s.composer;
    let attention = c.can_compact() && capsule.percent >= BUTTON_THRESHOLD;
    let ink = if attention { t.orange_ink } else { t.ink2 };
    let trigger = row()
        .key(format!("{KEY}-meter"))
        .role("button")
        .label(format!("Context: {}% used ({})", capsule.percent, capsule.tokens))
        .focusable(true)
        .h(HEIGHT)
        .px(8.0)
        .gap(4.0)
        .center()
        .radius(RADIUS_CONTROL)
        .no_window_drag()
        .hover_delays(OPEN_DELAY, CLOSE_DELAY)
        .on_hover_change(|s: &mut State, on: bool, tx: &mut Tx| crate::ui::hover::set(&mut s.composer.context_card, on, tx))
        .on_press(|s: &mut State| s.composer.context_card = !s.composer.context_card)
        .child(
            el().w(METER.0)
                .h(METER.1)
                .radius(METER.1 / 2.0)
                .fill(t.line_strong)
                .clip_rounded(METER.1 / 2.0)
                .child(el().w(METER.0 * capsule.percent.clamp(0, 100) as f32 / 100.0).h(METER.1).fill(ink)),
        )
        .child(
            text(format!("{}%", capsule.percent))
                .font(look.ui(weight(TEXT_12, REGULAR)).features(crate::theme::typography::UI_TABULAR))
                .color(ink),
        );
    let trigger = if c.context_card { trigger.fill(t.hover2) } else { trigger.hover(t.hover2) };
    let mut kit = overlay_kit(look);
    kit.radius.lg = RADIUS_WINDOW;
    kit.elevation.floating = crate::theme::elevation::painted(shadow_overlay(t));
    rune_kit::HoverCard::new(KEY)
        .label("Context window")
        .role("dialog")
        .trigger(trigger)
        .child(card(s, look, capsule))
        .open(c.context_card)
        .placement(Placement::TopEnd)
        .gutter(CARD_GAP)
        .width(CARD_WIDTH)
        .surface_fill(t.surface)
        .on_hover(|s: &mut State, on: bool| s.composer.context_card = on)
        .build(&kit, layer)
        .w_fit()
}

/// The capsule, or nothing when the Chat has neither a reading nor a Compact to offer.
pub fn view(s: &State, look: Look, layer: &mut Layer) -> Option<El> {
    let t = look.t;
    let capsule = capsule(s)?;
    let (fill, ink) = if capsule.warning { (Some(t.orange.alpha(0.15)), t.orange_ink) } else { (None, t.ink2) };
    let mut body = row().key(KEY).items_center().radius(RADIUS_CONTROL).clip_rounded(RADIUS_CONTROL);
    if let Some(fill) = fill {
        body = body.fill(fill);
    }
    let compact = capsule.compact_shown.then(|| compact_button(s, look, capsule.blocked, ink));
    let meter = capsule.sized.then(|| meter(s, look, &capsule, layer));
    Some(body.children(compact).children(meter))
}
