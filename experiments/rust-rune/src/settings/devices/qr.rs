//! The pairing code: the link as a QR code the way the daemon draws its `qrSvg` (error correction M, a two-module
//! margin), dark modules on white, drawn from pixels made once per link.

use std::cell::RefCell;

use qrcode::{Color as Module, EcLevel, QrCode};
use rune::Pixels;

/// The margin around the modules, in modules (`margin: 2`).
pub const MARGIN: usize = 2;
/// Backing pixels per module.
const SCALE: usize = 8;

thread_local! {
    static MADE: RefCell<Option<(String, Pixels)>> = const { RefCell::new(None) };
}

/// The dark modules of `link`'s code with its margin, row by row; `None` when the link doesn't fit a code.
pub fn modules(link: &str) -> Option<(usize, Vec<bool>)> {
    let code = QrCode::with_error_correction_level(link.as_bytes(), EcLevel::M).ok()?;
    let width = code.width();
    let side = width + MARGIN * 2;
    let colors = code.to_colors();
    let mut dark = vec![false; side * side];
    for y in 0..width {
        for x in 0..width {
            dark[(y + MARGIN) * side + x + MARGIN] = colors[y * width + x] == Module::Dark;
        }
    }
    Some((side, dark))
}

fn draw(link: &str) -> Option<Pixels> {
    let (side, dark) = modules(link)?;
    let px = side * SCALE;
    let mut rgba = vec![255u8; px * px * 4];
    for y in 0..px {
        for x in 0..px {
            if dark[(y / SCALE) * side + x / SCALE] {
                let i = (y * px + x) * 4;
                rgba[i..i + 3].copy_from_slice(&[0, 0, 0]);
            }
        }
    }
    Some(Pixels::from_rgba(px as u32, px as u32, rgba))
}

/// `link`'s code as pixels, made again only when the link changes.
pub fn pixels(link: &str) -> Option<Pixels> {
    MADE.with(|made| {
        let mut made = made.borrow_mut();
        if let Some((for_link, pixels)) = made.as_ref()
            && for_link == link
        {
            return Some(pixels.clone());
        }
        let pixels = draw(link)?;
        *made = Some((link.to_owned(), pixels.clone()));
        Some(pixels)
    })
}
