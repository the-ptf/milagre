//! DESIGN.md "Elevation": a ring plus a soft drop. Light rings with a line colour, dark with white at low alpha.

use rune::{Color, El, Shadow};

use super::Theme;

fn ring(color: Color) -> Shadow {
    Shadow { x: 0.0, y: 0.0, blur: 0.0, spread: 1.0, color, inset: false }
}

fn drop(y: f32, blur: f32, alpha: f32) -> Shadow {
    Shadow { x: 0.0, y, blur, spread: 0.0, color: Color::BLACK.alpha(alpha), inset: false }
}

/// `--shadow-btn`: buttons and chips that sit on a surface.
pub fn shadow_btn(t: &Theme) -> [Shadow; 2] {
    if t.is_dark() { [ring(Color::WHITE.alpha(0.10)), drop(1.0, 2.0, 0.30)] } else { [ring(t.line_strong), drop(1.0, 2.0, 0.05)] }
}

/// `--shadow-raised`: cards, popovers and menus over the page.
pub fn shadow_raised(t: &Theme) -> [Shadow; 2] {
    if t.is_dark() { [ring(Color::WHITE.alpha(0.13)), drop(2.0, 10.0, 0.22)] } else { [ring(t.line), drop(2.0, 10.0, 0.08)] }
}

/// `--shadow-overlay`: dialogs, the command palette, toasts.
pub fn shadow_overlay(t: &Theme) -> [Shadow; 2] {
    if t.is_dark() { [ring(Color::WHITE.alpha(0.15)), drop(8.0, 28.0, 0.34)] } else { [ring(t.line), drop(8.0, 28.0, 0.12)] }
}

/// `--shadow-card`: inline transcript cards.
pub fn shadow_card(t: &Theme) -> [Shadow; 2] {
    if t.is_dark() { [ring(Color::WHITE.alpha(0.11)), drop(2.0, 6.0, 0.20)] } else { [ring(t.line), drop(1.0, 3.0, 0.06)] }
}

/// `backdrop-blur-overlay`: the scrim behind a dialog, the palette or a viewer.
pub const BLUR_OVERLAY: f32 = 3.0;
/// `backdrop-blur-chip`: a floating control such as the composer or a status pill.
pub const BLUR_CHIP: f32 = 8.0;
/// `backdrop-blur-edge`: content scrolling under a window edge.
pub const BLUR_EDGE: f32 = 4.0;

/// Draws `shadows` under `el`.
pub fn with_shadows(el: El, shadows: [Shadow; 2]) -> El {
    shadows.into_iter().fold(el, El::box_shadow)
}
