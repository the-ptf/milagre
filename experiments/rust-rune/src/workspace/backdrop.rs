//! The window behind the cards, as `DotBackground` draws it: `page`, a 20-point dot grid that fades out toward the
//! edges, and the film grain over everything. Settings › Appearance turns the dots and the grain off.
//!
//! - Dots: one 1-point-radius dot centred in each 20-point tile, in `line-strong` (light) or `line` (dark).
//! - Fade: `page` over the dots through an ellipse from the centre, clear to 20% and solid at the far corners.
//! - Grain: `--grain-window`, a 180-point fractal noise tile whose specks are black at
//!   `0.08 · noise − 0.038` in light and white at `0.065 · noise − 0.03` in dark. The cards draw `--grain-panel`, at
//!   about half that ([`panel_grain`]).

use std::sync::LazyLock;

use rune::{Color, El, Pixels, el};

use crate::theme::Look;

pub const DOT_PITCH: f32 = 20.0;
pub const DOT_RADIUS: f32 = 1.0;
/// Where the fade starts, from the centre to the far corner.
pub const FADE_FROM: f32 = 0.2;
pub const GRAIN_TILE: f32 = 180.0;

/// Backing pixels per point in the generated tiles.
const DENSITY: u32 = 2;

static DOT: LazyLock<Pixels> = LazyLock::new(dot_tile);
static GRAIN_LIGHT: LazyLock<Pixels> = LazyLock::new(|| grain_tile(0.08, 0.038));
static GRAIN_DARK: LazyLock<Pixels> = LazyLock::new(|| grain_tile(0.065, 0.03));
static PANEL_GRAIN_LIGHT: LazyLock<Pixels> = LazyLock::new(|| grain_tile(0.045, 0.021));
static PANEL_GRAIN_DARK: LazyLock<Pixels> = LazyLock::new(|| grain_tile(0.038, 0.018));

fn dot_tile() -> Pixels {
    let side = (DOT_PITCH as u32) * DENSITY;
    let centre = side as f32 / 2.0;
    let radius = DOT_RADIUS * DENSITY as f32;
    let mut rgba = vec![0u8; (side * side * 4) as usize];
    for y in 0..side {
        for x in 0..side {
            let d = ((x as f32 + 0.5 - centre).powi(2) + (y as f32 + 0.5 - centre).powi(2)).sqrt();
            let coverage = (radius + 0.5 - d).clamp(0.0, 1.0);
            let i = ((y * side + x) * 4) as usize;
            rgba[i..i + 4].copy_from_slice(&[255, 255, 255, (coverage * 255.0).round() as u8]);
        }
    }
    Pixels::from_rgba(side, side, rgba)
}

fn hash(x: u32, y: u32, seed: u32) -> f32 {
    let mut h = x.wrapping_mul(0x8da6_b343) ^ y.wrapping_mul(0xd816_3841) ^ seed.wrapping_mul(0xcb1a_b31f);
    h ^= h >> 13;
    h = h.wrapping_mul(0x5bd1_e995);
    h ^= h >> 15;
    (h & 0xffff) as f32 / 65535.0
}

/// Value noise that wraps every `period` cells, so the tile repeats without a seam.
fn value_noise(x: f32, y: f32, period: u32, seed: u32) -> f32 {
    let (x0, y0) = (x.floor(), y.floor());
    let (fx, fy) = (x - x0, y - y0);
    let smooth = |t: f32| t * t * (3.0 - 2.0 * t);
    let (sx, sy) = (smooth(fx), smooth(fy));
    let cell = |dx: u32, dy: u32| hash((x0 as u32 + dx) % period, (y0 as u32 + dy) % period, seed);
    let top = cell(0, 0) + (cell(1, 0) - cell(0, 0)) * sx;
    let bottom = cell(0, 1) + (cell(1, 1) - cell(0, 1)) * sx;
    top + (bottom - top) * sy
}

/// `feTurbulence type=fractalNoise baseFrequency=0.85 numOctaves=2` through the colour matrix's alpha row:
/// `alpha = gain · noise − offset`, as an alpha mask the caller tints.
fn grain_tile(gain: f32, offset: f32) -> Pixels {
    let side = (GRAIN_TILE as u32) * DENSITY;
    let period = |frequency: f32| ((GRAIN_TILE * frequency).round() as u32).max(1);
    let (p1, p2) = (period(0.85), period(1.7));
    let mut rgba = vec![0u8; (side * side * 4) as usize];
    for y in 0..side {
        for x in 0..side {
            let (u, v) = (x as f32 / side as f32, y as f32 / side as f32);
            let noise = (value_noise(u * p1 as f32, v * p1 as f32, p1, 1) * 2.0 + value_noise(u * p2 as f32, v * p2 as f32, p2, 2)) / 3.0;
            let alpha = (gain * noise - offset).clamp(0.0, 1.0);
            let i = ((y * side + x) * 4) as usize;
            rgba[i..i + 4].copy_from_slice(&[255, 255, 255, (alpha * 255.0).round() as u8]);
        }
    }
    Pixels::from_rgba(side, side, rgba)
}

fn grain_layer(look: Look, light: &Pixels, dark: &Pixels) -> El {
    let (tile, ink) = if look.dark() { (dark, Color::WHITE) } else { (light, Color::BLACK) };
    el().key("backdrop/grain").w_full().h_full().absolute(0.0, 0.0).pixels_tile(tile, [GRAIN_TILE, GRAIN_TILE]).pixels_tint(ink)
}

/// `.panel-grain` over a card, filling it; put it first among the card's children.
pub fn panel_grain(look: Look) -> Option<El> {
    look.ap.grain.then(|| grain_layer(look, &PANEL_GRAIN_LIGHT, &PANEL_GRAIN_DARK))
}

/// The page behind everything, `window` points big.
pub fn view(look: Look, window: [f32; 2]) -> El {
    let t = look.t;
    let fade = [window[0] / 2.0 * std::f32::consts::SQRT_2, window[1] / 2.0 * std::f32::consts::SQRT_2];
    let dots = look.ap.dots.then(|| {
        el().key("backdrop/dots").w_full().h_full().absolute(0.0, 0.0).pixels_tile(&DOT, [DOT_PITCH, DOT_PITCH]).pixels_tint(t.dots)
    });
    let vignette = look.ap.dots.then(|| {
        el().key("backdrop/fade").w_full().h_full().absolute(0.0, 0.0).radial_gradient(
            [0.5, 0.5],
            fade,
            [(0.0, t.page.alpha(0.0)), (FADE_FROM, t.page.alpha(0.0)), (1.0, t.page)],
        )
    });
    let grain = look.ap.grain.then(|| grain_layer(look, &GRAIN_LIGHT, &GRAIN_DARK));
    el().key("backdrop").w_full().h_full().absolute(0.0, 0.0).fill(t.page).children(dots).children(vignette).children(grain)
}
