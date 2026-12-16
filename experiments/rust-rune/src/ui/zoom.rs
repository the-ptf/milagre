//! The pieces `ZoomControls` (the Link canvas) and `ZoomBar` (Paradise) share: round 28-point icon buttons, the
//! percentage that zooms back to 100%, and the hairline between groups.

use rune::{El, Icon, el, row, text};

use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::typography::{MEDIUM, TEXT_12, weight};

/// The hairline between a zoom bar's groups.
pub fn divider(look: Look) -> El {
    el().mx(2.0).w(1.0).h(16.0).fill(look.t.line).a11y_hidden()
}

/// A round icon button, `ink-4` when it can't act.
pub fn pill(look: Look, key: &str, label: &str, icon: &'static Icon, enabled: bool) -> El {
    let t = look.t;
    row()
        .key(key.to_owned())
        .role("button")
        .label(label.to_owned())
        .help(label.to_owned())
        .size(28.0, 28.0)
        .radius(14.0)
        .center()
        .hover(t.hover)
        .no_window_drag()
        .disabled(!enabled)
        .child(icons::glyph(icon, IconSize::S16, if enabled { t.ink3 } else { t.ink4 }).group_color(t.ink))
        .hover_group()
}

/// `percent`, the zoom already rounded to a whole percentage, as a button that zooms to 100%.
pub fn percent(look: Look, key: &str, percent: impl std::fmt::Display) -> El {
    let t = look.t;
    row()
        .key(key.to_owned())
        .role("button")
        .label("Zoom to 100%")
        .h(28.0)
        .w(48.0)
        .radius(14.0)
        .center()
        .hover(t.hover)
        .no_window_drag()
        .child(text(format!("{percent}%")).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink).nowrap())
}
