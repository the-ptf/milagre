//! The context meter beside Send (`ContextUsage.tsx`): a short bar filled to the share of the model's context
//! window the Chat uses, `accent` from 75% and `red` from 90% (`contextTone`), and on hover a card with the tokens,
//! what is left, the bar at full width and the warning past 75% (`contextHint`). Claude compacts on its own at 85%.

use rune::{El, Tx, col, el, row, text};
use rune_kit::Placement;

use crate::app::State;
use crate::logic::usage::report::{CONTEXT_CRITICAL_PERCENT, CONTEXT_WARN_PERCENT, context_hint, context_summary};
use crate::theme::Look;
use crate::theme::metrics::{CONTROL_SM, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::overlay::popover::GAP;
use crate::ui::overlay::{Layer, overlay_kit};

/// The meter's bar and the card's.
const METER: (f32, f32) = (16.0, 4.0);
const CARD_BAR: f32 = 232.0;
/// Where Claude compacts on its own.
pub const AUTO_COMPACT_PERCENT: i64 = 85;
pub const KEY: &str = "composer/context";

fn bar(look: Look, ratio: f64, percent: i64, width: f32, height: f32) -> El {
    let t = look.t;
    let tone = if percent >= CONTEXT_CRITICAL_PERCENT {
        t.red
    } else if percent >= CONTEXT_WARN_PERCENT {
        t.accent
    } else {
        t.ink3
    };
    el().w(width)
        .h(height)
        .radius(height / 2.0)
        .fill(t.line_strong)
        .clip_rounded(height / 2.0)
        .child(el().w((width * ratio as f32).max(if ratio > 0.0 { height } else { 0.0 })).h(height).radius(height / 2.0).fill(tone))
}

/// The meter and its card, or nothing when the Chat has no context reading.
pub fn view(s: &State, look: Look, layer: &mut Layer) -> Option<El> {
    let t = look.t;
    let c = &s.composer;
    let (used, size) = c.context?;
    let summary = context_summary(used, size);
    let trigger = row()
        .key(format!("{KEY}-meter"))
        .role("meter")
        .label(format!("Context window {}% full", summary.percent))
        .focusable(true)
        .h(CONTROL_SM)
        .px(8.0)
        .gap(6.0)
        .center_y()
        .radius(CONTROL_SM / 2.0)
        .hover(t.hover)
        .child(bar(look, summary.ratio, summary.percent, METER.0, METER.1))
        .child(text(format!("{}%", summary.percent)).font(look.ui(weight(TEXT_11, MEDIUM))).color(t.ink3));
    let auto = (c.provider == "claude").then(|| {
        if summary.percent >= AUTO_COMPACT_PERCENT {
            "Claude compacts the conversation before its next reply.".to_owned()
        } else {
            format!("Claude compacts on its own at {AUTO_COMPACT_PERCENT}%.")
        }
    });
    let card = col()
        .key(format!("{KEY}-card"))
        .gap(8.0)
        .padding(10.0)
        .child(
            row()
                .w_full()
                .justify_between()
                .child(text("Context window").font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
                .child(text(format!("{}%", summary.percent)).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink2)),
        )
        .child(bar(look, summary.ratio, summary.percent, CARD_BAR, METER.1 * 1.5))
        .child(
            row()
                .w_full()
                .justify_between()
                .child(text(summary.tokens.clone()).font(look.ui(TEXT_12)).color(t.ink2))
                .child(text(summary.left.clone()).font(look.ui(TEXT_12)).color(t.ink3)),
        )
        .children(
            context_hint(summary.percent)
                .map(|hint| text(hint).font(look.ui(TEXT_12)).color(t.orange_ink).wrap().max_w(CARD_BAR).radius(RADIUS_INLINE)),
        )
        .children(auto.map(|auto| text(auto).font(look.ui(TEXT_12)).color(t.ink3).wrap().max_w(CARD_BAR)));
    let trigger = trigger.on_hover_change(|s: &mut State, on: bool, _: &mut Tx| s.composer.context_card = on);
    let meter = rune_kit::HoverCard::new(KEY)
        .label("Context window")
        .trigger(trigger)
        .child(card)
        .open(c.context_card)
        .placement(Placement::TopEnd)
        .gutter(GAP)
        .min_width(CARD_BAR + 28.0)
        .surface_fill(t.surface)
        .on_hover(|s: &mut State, on: bool| s.composer.context_card = on)
        .build(&overlay_kit(look), layer);
    Some(meter.w_fit())
}
