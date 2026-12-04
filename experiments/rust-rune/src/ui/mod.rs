//! Milagre's own primitives on top of Rune elements: what DESIGN.md draws the same way everywhere and rune-kit
//! has no exact match for. Kit components (Button, Switch, Menu, Dialog, Tooltip, TextInput) come from
//! `rune_kit` themed through [`crate::theme::kit()`].

use rune::{Color, El, Icon, el, row, text};

use crate::icons::{self, IconSize};
use crate::logic::marks::tone::Tone;
use crate::theme::metrics::{CONTROL_SM, RADIUS_CONTROL, project_avatar_radius};
use crate::theme::typography::{SEMIBOLD, TEXT_10, weight};
use crate::theme::{Look, Theme};

pub mod button;
pub mod chip;
pub mod choice;
pub mod field;
pub mod gallery;
pub mod motion;
pub mod overlay;
pub mod scroll;
pub mod slider;

#[cfg(test)]
mod tests;

/// A square icon-only button: no fill at rest, `hover` with an `ink` glyph under the pointer, `hover-2` pressed. `side` is a control
/// height (28 in the top row, 32 in the footer).
pub fn icon_button(look: Look, key: &str, icon: &'static Icon, label: &str, side: f32) -> El {
    let t = look.t;
    row()
        .key(key)
        .size(side, side)
        .center()
        .radius(RADIUS_CONTROL)
        .hover(t.hover)
        .press(t.hover2)
        .no_window_drag()
        .hover_group_pointer()
        .role("button")
        .label(label)
        .help(label)
        .child(icons::glyph(icon, IconSize::S16, t.ink3).group_color(t.ink))
}

/// The top row's button size.
pub const TOP_BUTTON: f32 = CONTROL_SM;

/// A Project's tile: its colour (or `field`) with its initial, `size` points square.
pub fn project_tile(look: Look, initial: &str, tile: Option<Color>, size: f32) -> El {
    let t = look.t;
    let (fill, ink) = match tile {
        Some(color) => (color, Color::WHITE),
        None => (t.field, t.ink2),
    };
    let letter = TEXT_10.lh(size);
    el().size(size, size)
        .radius(project_avatar_radius(size))
        .fill(fill)
        .center()
        .child(text(initial).font(look.ui(weight(letter, SEMIBOLD))).color(ink))
}

/// The colour a mark tone names.
pub fn tone_color(t: &Theme, tone: Tone) -> Color {
    match tone {
        Tone::Accent => t.accent,
        Tone::Green => t.green,
        Tone::Orange => t.orange,
        Tone::Red => t.red,
        Tone::Ink3 => t.ink3,
        Tone::Ink4 => t.ink4,
    }
}

/// A dot `size` points wide.
pub fn dot(color: Color, size: f32) -> El {
    el().size(size, size).radius(size / 2.0).fill(color)
}

/// The desktop's `SpinnerRing`, standing still: the track and the arc.
pub fn spinner(t: &Theme, size: f32) -> El {
    el().size(size, size)
        .child(rune::icon(&icons::UI_SPINNER_TRACK, size).color(t.line_strong).absolute(0.0, 0.0))
        .child(rune::icon(&icons::UI_SPINNER_ARC, size).color(t.ink3).absolute(0.0, 0.0))
}

/// The desktop's `SpinnerRing`, turning: the arc goes round once every 0.9 seconds over the track.
pub fn spinner_turning(t: &Theme, size: f32) -> El {
    el().size(size, size)
        .child(rune::icon(&icons::UI_SPINNER_TRACK, size).color(t.line_strong).absolute(0.0, 0.0))
        .child(rune::icon(&icons::UI_SPINNER_ARC, size).color(t.ink3).absolute(0.0, 0.0).looping(rune::LoopSpec::rotation(0.9)))
}
