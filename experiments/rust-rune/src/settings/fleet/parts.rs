//! The pieces the Devices page and its dialogs share (`FleetCode.tsx`, `StateChip`, the request card's glyphs): the
//! code in its boxes, a state chip and a device's tile.

use rune::{El, Family, col, el, row, text};

use super::machines::MapState;
use crate::icons::{self, IconSize};
use crate::settings::computers::map::{self, Kind};
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, SEMIBOLD, TEXT_11, TEXT_12, TEXT_22, TEXT_26, weight};
use crate::ui::spinner;

/// `FleetCode`: one box per digit with a gap after the third; `big` is the page's and the join dialog's size.
pub fn code(look: Look, digits: &str, big: bool) -> El {
    let t = look.t;
    let family = look.ap.mono_font.map_or(Family::SystemMono, Family::Named);
    let (w, h, radius, style, gap) = if big { (44.0, 56.0, RADIUS_CARD, TEXT_26, 6.0) } else { (36.0, 44.0, RADIUS_CONTROL, TEXT_22, 4.0) };
    let mut boxes = row()
        .key("settings/fleet/code")
        .role("img")
        .label(format!("Code {}", digits.chars().map(String::from).collect::<Vec<_>>().join(" ")))
        .gap(gap)
        .center();
    for (i, digit) in digits.chars().enumerate() {
        if i == 3 {
            boxes = boxes.child(el().w(8.0).h(1.0).a11y_hidden());
        }
        boxes = boxes.child(
            row().w(w).h(h).radius(radius).fill(t.field).center().a11y_hidden().child(
                text(digit.to_string())
                    .font(look.ui(weight(style, SEMIBOLD)).family(family).features(crate::theme::typography::UI_TABULAR))
                    .color(t.ink),
            ),
        );
    }
    boxes
}

/// `StateChip`: the state's words on its tint.
pub fn chip(look: Look, state: MapState) -> El {
    let t = look.t;
    let (fill, ink) = match state {
        MapState::Active => (t.green_tint, t.green_ink),
        MapState::Standby | MapState::Connecting => (t.field, t.ink2),
        MapState::Offline => (t.field, t.ink3),
        MapState::Degraded => (t.red_tint, t.red_ink),
        MapState::Waiting => (t.orange_tint, t.orange_ink),
    };
    row()
        .h(22.0)
        .px(8.0)
        .radius(99.0)
        .fill(fill)
        .center()
        .child(text(state.text()).font(look.ui(weight(TEXT_11, MEDIUM))).color(ink).nowrap())
}

/// A device's tile: its kind's glyph on `field`.
pub fn tile(look: Look, kind: Kind) -> El {
    let t = look.t;
    row().size(32.0, 32.0).radius(RADIUS_CONTROL).fill(t.field).center().child(icons::glyph(map::icon(kind), IconSize::S16, t.ink2))
}

/// A line of spinner and words: "Waiting for a device…".
pub fn waiting(look: Look, words: &str) -> El {
    let t = look.t;
    row().gap(6.0).center_y().child(spinner(t, 14.0)).child(text(words.to_string()).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2))
}

/// A numbered step of Add a device.
pub fn step(look: Look, n: usize, lead: &str, words: &str) -> El {
    let t = look.t;
    let said = if lead.is_empty() { text(words.to_string()).body13(look) } else { text(format!("{lead} {words}")).body13(look) };
    row()
        .gap(10.0)
        .child(
            row()
                .size(20.0, 20.0)
                .radius(10.0)
                .fill(t.field)
                .center()
                .child(text(n.to_string()).font(look.ui(weight(TEXT_11, SEMIBOLD))).color(t.ink2)),
        )
        .child(col().grow(1.0).min_w(0.0).child(said.w_full().wrap()))
}

use crate::settings::styles::Styled;
