//! The viewer's letterbox geometry and touch mapping (`simulatorGeometry`, `simulatorPoint`, `simulatorAppearance` in
//! `shared/simulator-receiver.mjs`), the rail controls a device hides (`simulatorHiddenControls`) and the keyboard's
//! HID usages (`simulatorKeyUsage`). `tests` checks them against vectors main's receiver produced (`vectors.mjs`).

use super::types::{Device, Orientation, Platform, Point, Status};

/// The room the stage keeps around the device on every side; the bezel is drawn inside it.
pub const STAGE_INSET: f32 = 24.0;

/// Where the screen sits in the stage, in points. `width` and `height` are on screen, after the turn; `raw_width` and
/// `raw_height` are the capture's own axes at the same scale. `rotation` is 0, 90, -90 or 180 degrees clockwise.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Geometry {
    pub left: f32,
    pub top: f32,
    pub width: f32,
    pub height: f32,
    pub raw_width: f32,
    pub raw_height: f32,
    pub rotation: i32,
}

/// What the stage lays out: the capture's size and orientation.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Capture {
    pub width: f32,
    pub height: f32,
    pub orientation: Orientation,
}

impl Capture {
    /// Before any status: an iPhone's 390 by 844 portrait (`capture()`).
    pub const DEFAULT: Capture = Capture { width: 390.0, height: 844.0, orientation: Orientation::Portrait };

    pub fn of(status: &Status) -> Option<Capture> {
        (status.width > 0.0 && status.height > 0.0).then_some(Capture {
            width: status.width,
            height: status.height,
            orientation: status.orientation,
        })
    }
}

/// `simulatorGeometry`: `None` without a capture or without room past `inset`.
pub fn geometry(capture: Capture, box_width: f32, box_height: f32, inset: f32) -> Option<Geometry> {
    if capture.width <= 0.0 || capture.height <= 0.0 || box_width <= inset * 2.0 || box_height <= inset * 2.0 {
        return None;
    }
    let degrees: i32 = match capture.orientation {
        Orientation::LandscapeLeft => 90,
        Orientation::LandscapeRight => -90,
        Orientation::PortraitUpsideDown => 180,
        Orientation::Portrait => 0,
    };
    let rotation = if degrees.abs() == 90 && capture.width > capture.height { 0 } else { degrees };
    let sideways = rotation.abs() == 90;
    let (width, height) = if sideways { (capture.height, capture.width) } else { (capture.width, capture.height) };
    let scale = ((box_width - inset * 2.0) / width).min((box_height - inset * 2.0) / height);
    Some(Geometry {
        left: (box_width - width * scale) / 2.0,
        top: (box_height - height * scale) / 2.0,
        width: width * scale,
        height: height * scale,
        raw_width: capture.width * scale,
        raw_height: capture.height * scale,
        rotation,
    })
}

/// `simulatorPoint`: a stage point on the capture's 0..1 axes. A start off the screen, or on its rounded corners when
/// `radius` is above 0, is `None`; a captured drag (`clamp`) holds at the edge.
pub fn point(x: f32, y: f32, g: &Geometry, clamp: bool, radius: f32) -> Option<Point> {
    let nx = (x - g.left) / g.width;
    let ny = (y - g.top) / g.height;
    if !nx.is_finite() || !ny.is_finite() || (!clamp && !((0.0..=1.0).contains(&nx) && (0.0..=1.0).contains(&ny))) {
        return None;
    }
    if !clamp && radius > 0.0 {
        let r = radius.min(g.width / 2.0).min(g.height / 2.0);
        let (px, py) = (nx * g.width, ny * g.height);
        let (cx, cy) = (px.clamp(r, g.width - r), py.clamp(r, g.height - r));
        if (px - cx).powi(2) + (py - cy).powi(2) > r * r {
            return None;
        }
    }
    let (x, y) = (nx.clamp(0.0, 1.0), ny.clamp(0.0, 1.0));
    Some(match g.rotation {
        90 => Point { x: y, y: 1.0 - x },
        -90 => Point { x: 1.0 - y, y: x },
        180 => Point { x: 1.0 - x, y: 1.0 - y },
        _ => Point { x, y },
    })
}

fn word_end(rest: &str) -> bool {
    !rest.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_')
}

/// `simulatorAppearance(device).radius`: the screen's corner radius as a share of its short side. A custom name can't
/// override a known model type.
pub fn corner_share(device: &Device) -> f32 {
    if device.platform == Platform::Android {
        return 0.09;
    }
    let model = device.device_type.as_deref().unwrap_or(&device.name).replace(['-', '_'], " ").to_lowercase();
    if device.product_family.as_deref() == Some("iPad") || (device.product_family.is_none() && model.contains("ipad")) {
        return 0.045;
    }
    for (index, _) in model.match_indices("iphone") {
        if model[index + 6..].trim_start().starts_with("se") {
            return 0.025;
        }
    }
    for (index, _) in model.match_indices("iphone") {
        let after = model[index + 6..].trim_start();
        let digits: String = after.chars().take_while(char::is_ascii_digit).collect();
        if digits.is_empty() {
            continue;
        }
        let tail = &after[digits.len()..];
        let tail = tail.strip_prefix('e').unwrap_or(tail);
        if tail.is_empty() || tail.starts_with(char::is_whitespace) {
            return if digits.parse::<u32>().unwrap_or(0) >= 11 { 0.14 } else { 0.025 };
        }
    }
    for (index, _) in model.match_indices("iphone") {
        let after = model[index + 6..].trim_start();
        if let Some(tail) = after.strip_prefix('x') {
            let tail = tail.strip_prefix(['r', 's']).unwrap_or(tail);
            if word_end(tail) {
                return 0.12;
            }
        }
    }
    for (index, _) in model.match_indices("iphone") {
        if model[index + 6..].trim_start().strip_prefix("air").is_some_and(word_end) {
            return 0.14;
        }
    }
    0.09
}

/// The frame around the screen: the bezel and the screen's corner radius, in points (the receiver's `layout`).
pub fn bezel_and_radius(g: &Geometry, device: &Device) -> (f32, f32) {
    let short = g.width.min(g.height);
    ((short * 0.025).min(8.0), short * corner_share(device))
}

/// `simulatorHiddenControls`: which rail controls a device hides, by its status or else its listing. Older hosts send
/// no capabilities: every control its platform offers.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Hidden {
    pub back: bool,
    pub home: bool,
    pub rotate: bool,
    pub repair: bool,
    pub keyboard: bool,
}

pub fn hidden(device: &Device, status: Option<&Status>) -> Hidden {
    let capabilities = status.and_then(|s| s.capabilities.as_ref()).or(device.capabilities.as_ref());
    let can = |name: &str| capabilities.is_none_or(|list| list.iter().any(|c| c == name));
    Hidden {
        back: device.platform != Platform::Android || !can("back"),
        home: !can("home"),
        rotate: !can("rotate"),
        repair: device.platform == Platform::Android || !can("repair"),
        keyboard: !can("keyboard"),
    }
}

/// `simulatorKeyUsage`: a W3C `KeyboardEvent.code` (a Rune physical key's name) as a USB HID usage, or 0. Command
/// keys stay with the app.
pub fn key_usage(code: &str) -> u8 {
    if let Some(letter) = code.strip_prefix("Key")
        && let [c @ b'A'..=b'Z'] = letter.as_bytes()
    {
        return c - 61;
    }
    if let Some(digit) = code.strip_prefix("Digit")
        && let [c @ b'0'..=b'9'] = digit.as_bytes()
    {
        return if *c == b'0' { 39 } else { c - 19 };
    }
    match code {
        "Enter" | "NumpadEnter" => 40,
        "Escape" => 41,
        "Backspace" => 42,
        "Tab" => 43,
        "Space" => 44,
        "Minus" => 45,
        "Equal" => 46,
        "BracketLeft" => 47,
        "BracketRight" => 48,
        "Backslash" => 49,
        "Semicolon" => 51,
        "Quote" => 52,
        "Backquote" => 53,
        "Comma" => 54,
        "Period" => 55,
        "Slash" => 56,
        "Home" => 74,
        "PageUp" => 75,
        "Delete" => 76,
        "End" => 77,
        "PageDown" => 78,
        "ArrowRight" => 79,
        "ArrowLeft" => 80,
        "ArrowDown" => 81,
        "ArrowUp" => 82,
        "ControlLeft" => 224,
        "ShiftLeft" => 225,
        "AltLeft" => 226,
        "ControlRight" => 228,
        "ShiftRight" => 229,
        "AltRight" => 230,
        _ => 0,
    }
}
