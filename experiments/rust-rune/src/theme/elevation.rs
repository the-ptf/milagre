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

/// `--shadow-overlay`: toasts and dialogs above everything.
pub fn shadow_overlay(t: &Theme) -> [Shadow; 2] {
    if t.is_dark() { [ring(Color::WHITE.alpha(0.15)), drop(8.0, 28.0, 0.34)] } else { [ring(t.line), drop(10.0, 15.0, 0.10)] }
}

/// Draws `shadows` under `el`.
pub fn with_shadows(el: El, shadows: [Shadow; 2]) -> El {
    shadows.into_iter().fold(el, El::box_shadow)
}
