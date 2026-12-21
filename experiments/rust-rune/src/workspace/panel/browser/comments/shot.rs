//! The part of the page a comment is about, cut from a screenshot of the page's viewport.

use std::io::Cursor;

use image::{GenericImageView, ImageFormat};

use crate::logic::page_comments::Rect;

/// Room kept around the element, in CSS pixels (`capturePageElement`'s margin).
pub const MARGIN: f64 = 12.0;

/// The part of `png` (a screenshot of a viewport `viewport_width` CSS pixels wide) that holds `bounds` and its margin,
/// as a PNG. `None` when the screenshot can't be read or the element is off it.
pub fn crop(png: &[u8], bounds: Rect, viewport_width: f64) -> Option<Vec<u8>> {
    let image = image::load_from_memory_with_format(png, ImageFormat::Png).ok()?;
    let (width, height) = image.dimensions();
    if viewport_width < 1.0 || width == 0 || height == 0 {
        return None;
    }
    let scale = f64::from(width) / viewport_width;
    let left = ((bounds.x - MARGIN) * scale).floor().clamp(0.0, f64::from(width));
    let top = ((bounds.y - MARGIN) * scale).floor().clamp(0.0, f64::from(height));
    let right = ((bounds.x + bounds.width + MARGIN) * scale).ceil().clamp(0.0, f64::from(width));
    let bottom = ((bounds.y + bounds.height + MARGIN) * scale).ceil().clamp(0.0, f64::from(height));
    if right - left < 1.0 || bottom - top < 1.0 {
        return None;
    }
    let part = image.crop_imm(left as u32, top as u32, (right - left) as u32, (bottom - top) as u32);
    let mut out = Cursor::new(Vec::new());
    part.write_to(&mut out, ImageFormat::Png).ok()?;
    Some(out.into_inner())
}
