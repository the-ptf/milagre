//! DESIGN.md "Elevation" as `styles.css` writes it: each token is a 1px ring plus a drop. Light drops are the
//! `shadow-plugin` stacks Tailwind's `--shadow-xs`…`--shadow-lg` map to; dark has its own, deeper ones.
//!
//! Also the two glass looks of floating controls: the composer (`.promptbar-surface`) and the Details overlay
//! (`.details-glass`). Main draws them at 76% over an 8px backdrop blur; here they are an opaque flat fill,
//! because any backdrop blur on screen makes Rune repaint the whole window every frame, and the transcript scrolls
//! under the composer and its pills.

use rune::{Color, El, Shadow};

use super::Theme;
use super::colors::color;

/// A ring `spread` points wide around the element (`ring-*`).
pub fn ring(color: Color, spread: f32) -> Shadow {
    Shadow { x: 0.0, y: 0.0, blur: 0.0, spread, color, inset: false }
}

fn drop(y: f32, blur: f32, spread: f32, color: Color) -> Shadow {
    Shadow { x: 0.0, y, blur, spread, color, inset: false }
}

fn black(alpha: f32) -> Color {
    Color::BLACK.alpha(alpha)
}

fn white(alpha: f32) -> Color {
    Color::WHITE.alpha(alpha)
}

/// `oklch(0.24 0.008 258 / alpha)`: the cool near-black the light glass shadows use.
fn cool(alpha: f32) -> Color {
    color("#1b1e23").alpha(alpha)
}

/// `--shadow-xs`.
pub fn shadow_xs() -> Vec<Shadow> {
    xs()
}

fn xs() -> Vec<Shadow> {
    vec![drop(0.0, 4.0, 0.0, black(0.04))]
}

/// `--shadow-sm`.
fn sm() -> Vec<Shadow> {
    vec![
        drop(18.0, 47.0, 0.0, black(0.03)),
        drop(7.5, 19.0, 0.0, black(0.02)),
        drop(4.0, 10.5, 0.0, black(0.02)),
        drop(2.3, 5.8, 0.0, black(0.01)),
        drop(1.2, 3.1, 0.0, black(0.01)),
        drop(0.5, 1.3, 0.0, black(0.01)),
    ]
}

/// `--shadow-md`.
fn md() -> Vec<Shadow> {
    vec![
        drop(17.54, 23.39, 0.0, black(0.04)),
        drop(9.4, 12.5, 0.0, black(0.03)),
        drop(5.25, 7.0, 0.0, black(0.02)),
        drop(2.79, 3.72, -2.0, black(0.01)),
        drop(1.16, 1.5, 0.0, black(0.01)),
    ]
}

/// `--shadow-lg`.
fn lg() -> Vec<Shadow> {
    vec![
        drop(25.0, 50.0, 0.0, black(0.05)),
        drop(12.0, 24.0, 0.0, black(0.04)),
        drop(6.0, 12.0, 0.0, black(0.03)),
        drop(3.0, 6.0, 0.0, black(0.02)),
        drop(1.5, 3.0, 0.0, black(0.02)),
    ]
}

fn ringed(ring_color: Color, drops: Vec<Shadow>) -> Vec<Shadow> {
    std::iter::once(ring(ring_color, 1.0)).chain(drops).collect()
}

/// `--shadow-hairline`: a flat panel's 1px ring.
pub fn shadow_hairline(t: &Theme) -> Vec<Shadow> {
    vec![ring(t.line, 1.0)]
}

/// `--shadow-btn`: secondary buttons and chips that sit on a surface.
pub fn shadow_btn(t: &Theme) -> Vec<Shadow> {
    if t.is_dark() { vec![ring(white(0.10), 1.0), drop(1.0, 2.0, 0.0, black(0.30))] } else { ringed(t.line_strong, xs()) }
}

/// `--shadow-card`: inline transcript cards, the sidebar and the side panel cards.
pub fn shadow_card(t: &Theme) -> Vec<Shadow> {
    if t.is_dark() {
        vec![ring(white(0.11), 1.0), drop(1.0, 2.0, 0.0, black(0.20)), drop(2.0, 6.0, 0.0, black(0.20))]
    } else {
        ringed(t.line, sm())
    }
}

/// `--shadow-raised`: menus and pickers.
pub fn shadow_raised(t: &Theme) -> Vec<Shadow> {
    if t.is_dark() { vec![ring(white(0.13), 1.0), drop(2.0, 10.0, 0.0, black(0.22))] } else { ringed(t.line, md()) }
}

/// `--shadow-overlay`: dialogs, the command palette, toasts.
pub fn shadow_overlay(t: &Theme) -> Vec<Shadow> {
    if t.is_dark() { vec![ring(white(0.15), 1.0), drop(8.0, 28.0, 0.0, black(0.34))] } else { ringed(t.line, lg()) }
}

/// `--shadow-pin`: a numbered pin over content, ringed in the surface.
pub fn shadow_pin(t: &Theme) -> Vec<Shadow> {
    if t.is_dark() {
        vec![ring(t.surface, 1.5), drop(1.0, 2.0, 0.0, black(0.20)), drop(2.0, 6.0, 0.0, black(0.20))]
    } else {
        std::iter::once(ring(t.surface, 1.5)).chain(sm()).collect()
    }
}

/// `.details-glass`: the Details overlay's ring and faint drop.
pub fn shadow_glass(t: &Theme) -> Vec<Shadow> {
    let shade = if t.is_dark() { black(0.16) } else { cool(0.04) };
    vec![ring(t.line, 1.0), drop(1.0, 2.0, 0.0, shade)]
}

/// `.promptbar-surface`: the composer's low shadow, with no ring (its border is `line`).
pub fn shadow_composer(t: &Theme) -> Vec<Shadow> {
    if t.is_dark() {
        vec![drop(1.0, 2.0, 0.0, black(0.24)), drop(3.0, 9.0, 0.0, black(0.20))]
    } else {
        vec![drop(1.0, 2.0, 0.0, cool(0.045)), drop(3.0, 9.0, 0.0, cool(0.055))]
    }
}

/// The glass's 76% (`color-mix(in oklab, var(--surface) 76%, transparent)`).
pub const GLASS_ALPHA: f32 = 0.76;

/// `top` at `alpha` over `under`, blended as the browser composites: in sRGB, not linear light.
pub fn composite(top: Color, alpha: f32, under: Color) -> Color {
    use rune::color::{srgb_decode, srgb_encode};
    let m = |a: f32, b: f32| srgb_decode(srgb_encode(b) + (srgb_encode(a) - srgb_encode(b)) * alpha);
    Color { r: m(top.r, under.r), g: m(top.g, under.g), b: m(top.b, under.b), a: 1.0 }
}

/// What a glass surface reads as over `under` with nothing behind it to blur: `surface` at 76% over it.
pub fn glass_fill(t: &Theme, under: Color) -> Color {
    composite(t.surface, GLASS_ALPHA, under)
}

/// `backdrop-blur-overlay`: the scrim behind a dialog, the palette or a viewer.
pub const BLUR_OVERLAY: f32 = 3.0;
/// `backdrop-blur-edge`: content scrolling under a window edge.
pub const BLUR_EDGE: f32 = 4.0;

/// A floating card: `frame` (its place, size, fill and `radius`) casts `shadows`, and `body` fills it, clipped to the
/// rounded corners. Rune's `clip_rounded` also clips an element's own shadows, so the clip goes on `body`, never on
/// the element with the shadows.
pub fn lifted(frame: El, radius: f32, shadows: impl IntoIterator<Item = Shadow>, body: El) -> El {
    with_shadows(frame.radius(radius), shadows).child(body.w_full().h_full().clip_rounded(radius))
}

/// Draws `shadows`, in CSS order, under `el`. CSS paints a list's first shadow on top and Rune paints its first at
/// the bottom, so they go to Rune reversed: the ring stays over the drops as it does in the desktop.
pub fn with_shadows(el: El, shadows: impl IntoIterator<Item = Shadow>) -> El {
    painted(shadows).into_iter().fold(el, El::box_shadow)
}

/// `shadows` in Rune's paint order, bottom first: what rune-kit's `elevation` slots and `HelpLook::shadows` take.
pub fn painted(shadows: impl IntoIterator<Item = Shadow>) -> Vec<Shadow> {
    let mut shadows: Vec<Shadow> = shadows.into_iter().collect();
    shadows.reverse();
    shadows
}
