//! The capture a comment carries: the part of the frame on screen the comment is about, cut upright from the frame
//! at its own resolution (`simulatorScreenComments` in `shared/simulator-receiver.mjs`).

use std::io::Cursor;

use image::imageops::{FilterType, crop_imm, resize, rotate90, rotate180, rotate270};
use image::{ImageFormat, RgbaImage};

use crate::logic::simulator_comments::{Area, capture_box};
use crate::workspace::panel::simulator::geometry::Geometry;

pub const TURNING: &str = "The simulator screen is still turning. Try again.";
pub const NOTHING: &str = "Nothing to capture there.";
pub const CHANGED: &str = "The simulator screen changed. Comment again.";
pub const FAILED: &str = "Could not capture the screen.";
pub const NOT_SHOWING: &str = "The simulator screen isn't showing yet.";

/// A frame, drawn on a screen of `geometry`, cut to `area` as a PNG; its pixels too, for the bubble.
pub struct Shot {
    pub png: Vec<u8>,
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

pub fn cut(width: u32, height: u32, rgba: Vec<u8>, g: &Geometry, area: Area) -> Result<Shot, String> {
    let (natural_width, natural_height) = (f64::from(width), f64::from(height));
    let (raw_width, raw_height) = (f64::from(g.raw_width), f64::from(g.raw_height));
    if (natural_width * raw_height - natural_height * raw_width).abs() > 0.02 * natural_width * raw_height {
        return Err(TURNING.to_owned());
    }
    let found = capture_box((f64::from(g.width), f64::from(g.height), raw_width), (natural_width, natural_height), area).ok_or(NOTHING)?;
    let frame = RgbaImage::from_raw(width, height, rgba).ok_or(FAILED)?;
    let upright = match g.rotation {
        90 => rotate90(&frame),
        -90 => rotate270(&frame),
        180 => rotate180(&frame),
        _ => frame,
    };
    let (x, y) = (found.x.round() as u32, found.y.round() as u32);
    let cropped_width = (found.width.round() as u32).min(upright.width().saturating_sub(x)).max(1);
    let cropped_height = (found.height.round() as u32).min(upright.height().saturating_sub(y)).max(1);
    let mut piece = crop_imm(
        &upright,
        x.min(upright.width().saturating_sub(1)),
        y.min(upright.height().saturating_sub(1)),
        cropped_width,
        cropped_height,
    )
    .to_image();
    if found.scale < 1.0 {
        piece = resize(&piece, found.output_width, found.output_height, FilterType::Lanczos3);
    }
    let mut png = Vec::new();
    piece.write_to(&mut Cursor::new(&mut png), ImageFormat::Png).map_err(|_| FAILED.to_owned())?;
    let (width, height) = piece.dimensions();
    Ok(Shot { png, width, height, rgba: piece.into_raw() })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn geometry(rotation: i32, sideways: bool) -> Geometry {
        let (width, height) = if sideways { (200.0, 100.0) } else { (100.0, 200.0) };
        let (raw_width, raw_height) = if sideways { (100.0, 200.0) } else { (width, height) };
        Geometry { left: 0.0, top: 0.0, width, height, raw_width, raw_height, rotation }
    }

    fn striped(width: u32, height: u32) -> Vec<u8> {
        (0..width * height).flat_map(|n| if n % width < width / 2 { [255, 0, 0, 255] } else { [0, 0, 255, 255] }).collect()
    }

    #[test]
    fn a_screen_is_cut_at_the_frames_resolution() {
        let shot = cut(200, 400, striped(200, 400), &geometry(0, false), Area { x: 0.0, y: 0.0, w: 0.5, h: 0.25 }).unwrap();
        assert_eq!((shot.width, shot.height), (100, 100));
        assert!(shot.png.starts_with(&[0x89, b'P', b'N', b'G']));
        assert_eq!(&shot.rgba[..4], &[255, 0, 0, 255]);
    }

    #[test]
    fn a_sideways_screen_is_cut_upright() {
        let shot = cut(100, 200, striped(100, 200), &geometry(90, true), Area { x: 0.0, y: 0.0, w: 1.0, h: 0.5 }).unwrap();
        assert_eq!((shot.width, shot.height), (200, 50));
    }

    #[test]
    fn a_frame_of_the_wrong_shape_is_still_turning() {
        let result = cut(400, 200, striped(400, 200), &geometry(0, false), Area { x: 0.0, y: 0.0, w: 1.0, h: 1.0 });
        assert_eq!(result.err().as_deref(), Some(TURNING));
    }

    #[test]
    fn nothing_is_captured_from_an_empty_area() {
        let result = cut(200, 400, striped(200, 400), &geometry(0, false), Area { x: 0.5, y: 0.5, w: 0.0, h: 0.2 });
        assert_eq!(result.err().as_deref(), Some(NOTHING));
    }
}
