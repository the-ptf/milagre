//! Simulator comments for the headless runs: the toggle armed on a docked iPhone, a drawn area and a tap written and
//! captured, and one bubble open.

use rune::{Pixels, TextEdit};

use super::Draft;
use crate::app::State;
use crate::data::settings_host::simulators::HARBOR;
use crate::logic::simulator_comments::{Area, Device, Point};

fn capture(width: u32, height: u32, tint: [u8; 3]) -> (Vec<u8>, Pixels) {
    let rgba: Vec<u8> = (0..width * height)
        .flat_map(|n| {
            let (x, y) = (n % width, n / width);
            let shade = 150 + (x * 90 / width + y * 15 / height) as u8;
            [tint[0].min(shade), tint[1].min(shade), tint[2], 255]
        })
        .collect();
    let mut png = Vec::new();
    if let Some(image) = image::RgbaImage::from_raw(width, height, rgba.clone()) {
        let _ = image.write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png);
    }
    (png, Pixels::from_rgba(width, height, rgba))
}

fn draft(s: &State, key: &str, point: (f64, f64), drawn: Option<Area>, text: &str, tint: [u8; 3]) -> Draft {
    let (png, thumb) = capture(160, 96, tint);
    Draft {
        key: key.into(),
        chat: s.simulator.chat.clone().unwrap_or_default(),
        device_id: HARBOR.into(),
        device: Device { name: HARBOR.into(), runtime: Some("iOS 26.0".into()) },
        point: Point { x: point.0, y: point.1 },
        area: drawn.unwrap_or(Area { x: point.0 - 0.2, y: point.1 - 0.1, w: 0.4, h: 0.2 }),
        drawn: drawn.is_some(),
        text: text.into(),
        png: Some(png),
        thumb: Some(thumb),
        pending: false,
        error: None,
        screen: (0.0, 0.0),
    }
}

fn armed(s: &mut State) {
    crate::workspace::panel::simulator::scenes::docked(s);
    s.simulator.stage = [330.0, 690.0];
    s.simulator.area = 700.0;
    let first =
        draft(s, "11112222", (0.2, 0.18), Some(Area { x: 0.2, y: 0.18, w: 0.5, h: 0.16 }), "This card is too tall.", [60, 140, 255]);
    let second = draft(s, "33334444", (0.55, 0.62), None, "Make this button green.", [60, 200, 120]);
    let comments = &mut s.simulator.comments;
    comments.drafts.extend([first, second]);
    comments.commenting = true;
}

/// The toggle armed with two written comments, the second one's bubble open.
pub fn drafts(s: &mut State) {
    armed(s);
    s.sim_comments_open("33334444");
}

/// The same with no bubble open, so both pins show.
pub fn pins(s: &mut State) {
    armed(s);
    s.simulator.comments.edit = TextEdit::default();
}
