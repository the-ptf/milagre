//! Comments on a simulator (`shared/simulator-comments.mjs`): the part of the screen a comment captures, the message
//! that carries the comments to the agent, and the reading of that message back into a card.

use regex::Regex;

pub const CLICK_CAPTURE: f64 = 0.4;
/// A drag shorter than this many points on either side is a click.
pub const MIN_DRAG: f64 = 8.0;

const FOOTER: &str = "Coordinates are fractions of the simulator screen, from its top-left corner. Each comment's capture of the screen is attached, in order; the screen may have changed since.";
const CONTINUED: &str = "     ";

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Area {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Device {
    pub name: String,
    pub runtime: Option<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Comment {
    pub id: String,
    pub device: Device,
    pub point: Point,
    pub area: Area,
    pub drawn: bool,
    pub text: String,
}

/// A comment read back from a sent message.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Parsed {
    pub id: String,
    pub number: usize,
    pub device: Device,
    pub place: String,
    pub drawn: bool,
    pub text: String,
}

fn fraction(value: f64) -> String {
    ((value.clamp(0.0, 1.0) * 100.0).round() / 100.0).to_string()
}

fn one_line(text: &str, max: usize) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(max).collect()
}

/// The part of the screen a comment captures, as fractions of it: the box drawn, or for a click a square of the
/// standard size around it, slid back inside the screen. `screen` is the screen's size on the viewer.
pub fn area(point: Point, screen: (f64, f64), drawn: Option<Area>) -> Area {
    if let Some(drawn) = drawn {
        let x = drawn.x.clamp(0.0, 1.0);
        let y = drawn.y.clamp(0.0, 1.0);
        return Area { x, y, w: drawn.w.clamp(0.0, 1.0 - x), h: drawn.h.clamp(0.0, 1.0 - y) };
    }
    let side = screen.0.min(screen.1) * CLICK_CAPTURE;
    let w = (side / screen.0).min(1.0);
    let h = (side / screen.1).min(1.0);
    Area { x: (point.x - w / 2.0).clamp(0.0, 1.0 - w), y: (point.y - h / 2.0).clamp(0.0, 1.0 - h), w, h }
}

pub fn image_name(id: &str) -> String {
    format!("simulator-comment-{id}.png")
}

fn place(comment: &Comment) -> String {
    if comment.drawn {
        let a = comment.area;
        format!("Area at x {}, y {}, {}×{} of the screen", fraction(a.x), fraction(a.y), fraction(a.w), fraction(a.h))
    } else {
        format!("Tap at x {}, y {}", fraction(comment.point.x), fraction(comment.point.y))
    }
}

fn by_device(comments: &[Comment]) -> Vec<Vec<&Comment>> {
    let mut devices: Vec<(&Device, Vec<&Comment>)> = Vec::new();
    for comment in comments {
        match devices.iter_mut().find(|(device, _)| *device == &comment.device) {
            Some((_, list)) => list.push(comment),
            None => devices.push((&comment.device, vec![comment])),
        }
    }
    devices.into_iter().map(|(_, list)| list).collect()
}

/// The comments in the order [`message`] numbers them, grouped by device: attach their captures in this order.
pub fn in_order(comments: &[Comment]) -> Vec<Comment> {
    by_device(comments).into_iter().flatten().cloned().collect()
}

/// The agent's message for comments on a simulator, one block per device; [`parse`] reads it back.
pub fn message(comments: &[Comment]) -> String {
    let mut number = 0;
    let mut blocks: Vec<String> = by_device(comments)
        .into_iter()
        .map(|list| {
            let device = &list[0].device;
            let lines: Vec<String> = list
                .iter()
                .map(|comment| {
                    number += 1;
                    let text = comment
                        .text
                        .trim()
                        .lines()
                        .enumerate()
                        .map(|(index, line)| if index > 0 { format!("{CONTINUED}{}", line.trim_end()) } else { line.trim_end().to_owned() })
                        .collect::<Vec<_>>()
                        .join("\n");
                    let capture = if comment.drawn {
                        "   Capture: the area drawn".to_owned()
                    } else {
                        let a = comment.area;
                        format!(
                            "   Capture: {}×{} of the screen at x {}, y {}, around the tap",
                            fraction(a.w),
                            fraction(a.h),
                            fraction(a.x),
                            fraction(a.y)
                        )
                    };
                    format!("{number}. (comment {}) {}\n   Comment: {text}\n{capture}", comment.id, place(comment))
                })
                .collect();
            let runtime =
                device.runtime.as_ref().map(|runtime| format!(" ({})", one_line(runtime, 60).replace(['(', ')'], ""))).unwrap_or_default();
            let count = if list.len() == 1 { "A comment".to_owned() } else { format!("{} comments", list.len()) };
            let name = one_line(&device.name, 120).replace('"', "'");
            format!("{count} on the simulator \"{name}\"{runtime}:\n\n{}", lines.join("\n\n"))
        })
        .collect();
    blocks.push(FOOTER.to_owned());
    blocks.join("\n\n")
}

/// The comments a [`message`] carries, to show it as a card; `None` for any other message.
pub fn parse(body: &str) -> Option<Vec<Parsed>> {
    let heading = Regex::new(r#"^(?:A comment|\d+ comments) on the simulator "(.*)"(?: \((.*)\))?:$"#).ok()?;
    let item = Regex::new(
        r"^(\d+)\. \(comment ([a-f0-9]{8})\) (Tap at x [\d.]+, y [\d.]+|Area at x [\d.]+, y [\d.]+, [\d.]+×[\d.]+ of the screen)$",
    )
    .ok()?;
    let lines: Vec<&str> = body.split('\n').collect();
    if lines.last() != Some(&FOOTER) {
        return None;
    }
    let mut comments: Vec<Parsed> = Vec::new();
    let mut device: Option<Device> = None;
    let mut in_text = false;
    for line in &lines[..lines.len() - 1] {
        if let Some(found) = heading.captures(line) {
            device = Some(Device { name: found[1].to_owned(), runtime: found.get(2).map(|runtime| runtime.as_str().to_owned()) });
            in_text = false;
            continue;
        }
        if let (Some(found), Some(device)) = (item.captures(line), device.as_ref()) {
            comments.push(Parsed {
                id: found[2].to_owned(),
                number: found[1].parse().ok()?,
                device: device.clone(),
                place: found[3].to_owned(),
                drawn: found[3].starts_with("Area"),
                text: String::new(),
            });
            in_text = false;
            continue;
        }
        let current = comments.last_mut();
        if let (Some(current), Some(text)) = (current, line.strip_prefix("   Comment: ")) {
            current.text = text.to_owned();
            in_text = true;
        } else if let (true, Some(current), Some(more)) = (in_text, comments.last_mut(), line.strip_prefix(CONTINUED)) {
            current.text.push('\n');
            current.text.push_str(more);
        } else if comments.last().is_some() && line.starts_with("   Capture: ") {
            in_text = false;
        } else if !line.trim().is_empty() {
            return None;
        } else {
            in_text = false;
        }
    }
    (!comments.is_empty()).then_some(comments)
}

/// Where to cut a capture from the frame: the screen drawn upright at the frame's own resolution, the area's box in
/// it and the size of the image, at most 1600 pixels on its longer side. `screen` is the screen on the viewer
/// (`width`, `height`) and the capture's own width there (`raw_width`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CaptureBox {
    pub screen_width: f64,
    pub screen_height: f64,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub scale: f64,
    pub output_width: u32,
    pub output_height: u32,
}

pub fn capture_box(screen: (f64, f64, f64), natural: (f64, f64), area: Area) -> Option<CaptureBox> {
    let (width, height, raw_width) = screen;
    if !(natural.0 > 0.0 && natural.1 > 0.0 && area.w > 0.0 && area.h > 0.0 && raw_width > 0.0) {
        return None;
    }
    let density = natural.0 / raw_width;
    let (screen_width, screen_height) = (width * density, height * density);
    let x = area.x.clamp(0.0, 1.0) * screen_width;
    let y = area.y.clamp(0.0, 1.0) * screen_height;
    let box_width = (area.w * screen_width).min(screen_width - x);
    let box_height = (area.h * screen_height).min(screen_height - y);
    if !(box_width >= 1.0 && box_height >= 1.0) {
        return None;
    }
    let scale = (1600.0 / box_width.max(box_height)).min(1.0);
    Some(CaptureBox {
        screen_width,
        screen_height,
        x,
        y,
        width: box_width,
        height: box_height,
        scale,
        output_width: ((box_width * scale).round() as u32).max(1),
        output_height: ((box_height * scale).round() as u32).max(1),
    })
}

#[cfg(test)]
mod tests;
