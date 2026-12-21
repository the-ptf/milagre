//! `FileDropOverlay`: where dropped files go, drawn over a whole zone while files hover it.

use rune::{El, el, row, text};

use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::elevation::{shadow_raised, with_shadows};
use crate::theme::metrics::RADIUS_WINDOW;
use crate::theme::typography::{MEDIUM, TEXT_13, weight};

/// The target's inset from the zone (`inset-2`).
const INSET: f32 = 8.0;
pub const LABEL: &str = "Drop to attach";

/// The dashed target and its "Drop to attach" pill, or nothing while no files hover the zone.
pub fn overlay(look: Look, key: &str, over: bool) -> Option<El> {
    if !over {
        return None;
    }
    let t = look.t;
    let pill = with_shadows(
        row()
            .gap(6.0)
            .px(12.0)
            .py(6.0)
            .items_center()
            .radius(999.0)
            .fill(t.accent_ink)
            .child(icons::glyph(&icons::ATTACHMENT_01, IconSize::S14, t.on_accent))
            .child(text(LABEL).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.on_accent).nowrap()),
        shadow_raised(t),
    );
    Some(
        el().key(key.to_owned())
            .a11y_hidden()
            .pin(Some(INSET), Some(INSET), Some(INSET), Some(INSET))
            .center()
            .radius(RADIUS_WINDOW)
            .border(2.0, t.accent)
            .border_dash(6.0, 4.0)
            .fill(t.accent_tint.alpha(t.accent_tint.a * 0.6))
            .child(pill),
    )
}
