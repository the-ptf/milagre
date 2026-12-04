//! The fixture's answers to the Simulator panel's daemon methods (`simulator:*`, `simlock:models`, `simlock:lease`,
//! `simlock:release`), kept in memory: a few made-up devices, attachments per Chat, viewers that stream generated PNG
//! frames and take input, Rotate turning the display and Simlock leasing a fresh device. Some devices stand for the
//! panel's other states: `fixture-lantern` is controlled by another viewer, `fixture-slate` never sends a frame,
//! `fixture-ember` fails to open and `fixture-tide` is attached but stopped.

use std::collections::HashMap;
use std::io::Cursor;
use std::sync::{Mutex, OnceLock};

use anyhow::anyhow;
use base64::Engine;
use serde_json::{Value, json};

pub const HARBOR: &str = "fixture-harbor";
pub const LANTERN: &str = "fixture-lantern";
pub const ORBIT: &str = "emulator-fixture";
pub const SLATE: &str = "fixture-slate";
pub const EMBER: &str = "fixture-ember";
pub const TIDE: &str = "fixture-tide";
pub const DESK: &str = "baguette:fixture-desk";

const METHODS: [&str; 13] = [
    "simulator:list",
    "simulator:attach",
    "simulator:detach",
    "simulator:open",
    "simulator:frame",
    "simulator:status",
    "simulator:control",
    "simulator:input",
    "simulator:repair",
    "simulator:close",
    "simlock:models",
    "simlock:lease",
    "simlock:release",
];

fn device(id: &str, name: &str, platform: &str, version: &str, family: Option<&str>, capabilities: &[&str]) -> Value {
    let mut value = json!({ "id": id, "name": name, "platform": platform, "version": version, "capabilities": capabilities });
    if let Some(family) = family {
        value["productFamily"] = json!(family);
    }
    value
}

const PHONE: [&str; 5] = ["touch", "home", "rotate", "repair", "keyboard"];

fn running() -> Vec<Value> {
    vec![
        device(HARBOR, "Harbor Phone", "ios", "26.1", Some("iPhone"), &PHONE),
        device(LANTERN, "Lantern Pad", "ios", "26.1", Some("iPad"), &PHONE),
        device(ORBIT, "Orbit", "android", "16", None, &["touch", "home", "back", "rotate", "keyboard"]),
        device(SLATE, "Slate Phone", "ios", "26.0", Some("iPhone"), &PHONE),
        device(EMBER, "Ember Phone", "ios", "26.0", Some("iPhone"), &PHONE),
        device(DESK, "Desk Phone", "ios", "26.0", Some("iPhone"), &["touch", "home"]),
    ]
}

#[derive(Clone, Debug)]
struct Display {
    generation: u64,
    orientation: &'static str,
}

#[derive(Clone, Debug)]
struct Viewer {
    device: String,
    controlling: bool,
    sequence: u64,
}

#[derive(Debug, Default)]
pub struct Host {
    attached: HashMap<String, Vec<Value>>,
    leased: Vec<Value>,
    displays: HashMap<String, Display>,
    viewers: HashMap<String, Viewer>,
    next: u64,
}

fn request(args: &Value) -> &Value {
    args.get(0).unwrap_or(&Value::Null)
}

fn text<'a>(value: &'a Value, key: &str) -> &'a str {
    value.get(key).and_then(Value::as_str).unwrap_or_default()
}

impl Host {
    fn devices(&self) -> Vec<Value> {
        running().into_iter().chain(self.leased.iter().cloned()).collect()
    }

    fn records(&self, chat: &str) -> Vec<Value> {
        self.attached.get(chat).cloned().unwrap_or_default()
    }

    fn listing(&self, chat: &str, attached_only: bool) -> Value {
        let attached = self.records(chat);
        if attached_only && attached.is_empty() {
            return json!({ "chatId": chat, "attached": [], "devices": [], "available": [], "supported": true });
        }
        let ids: Vec<&str> = attached.iter().map(|d| text(d, "id")).collect();
        let (mine, others): (Vec<Value>, Vec<Value>) = self.devices().into_iter().partition(|d| ids.contains(&text(d, "id")));
        json!({ "chatId": chat, "attached": attached, "devices": mine, "available": others, "supported": true })
    }

    fn attach(&mut self, chat: &str, id: &str) -> anyhow::Result<Value> {
        let device = self.devices().into_iter().find(|d| text(d, "id") == id);
        let device = device.ok_or_else(|| anyhow!("Unknown or stopped simulator device. Refresh the device list."))?;
        let records = self.attached.entry(chat.to_owned()).or_default();
        if !records.iter().any(|d| text(d, "id") == id) {
            records.push(device);
        }
        Ok(self.listing(chat, false))
    }

    fn detach(&mut self, chat: &str, id: &str) -> Value {
        if let Some(records) = self.attached.get_mut(chat) {
            records.retain(|d| text(d, "id") != id);
        }
        self.viewers.retain(|_, viewer| viewer.device != id);
        self.listing(chat, false)
    }

    fn display(&mut self, id: &str) -> Display {
        self.displays.entry(id.to_owned()).or_insert(Display { generation: 1, orientation: "portrait" }).clone()
    }

    fn status(&mut self, viewer: &str) -> anyhow::Result<Value> {
        let Viewer { device, controlling, .. } = self.viewers.get(viewer).cloned().ok_or_else(|| anyhow!("Unknown simulator viewer."))?;
        let display = self.display(&device);
        let android = device == ORBIT;
        let (w, h) = if android {
            (412, 915)
        } else if device == LANTERN {
            (820, 1180)
        } else {
            (390, 844)
        };
        let sideways = android && display.orientation.starts_with("landscape");
        let (width, height) = if sideways { (h, w) } else { (w, h) };
        let capabilities = running().into_iter().find(|d| text(d, "id") == device).map(|d| d["capabilities"].clone());
        Ok(json!({
            "width": width, "height": height, "orientation": display.orientation,
            "generation": display.generation, "controlling": controlling, "ready": true,
            "keyboard": true, "copy": device == HARBOR, "capabilities": capabilities.unwrap_or(json!(PHONE)),
        }))
    }

    fn open(&mut self, chat: &str, id: &str) -> anyhow::Result<Value> {
        if !self.records(chat).iter().any(|d| text(d, "id") == id) || !self.devices().iter().any(|d| text(d, "id") == id) {
            return Err(anyhow!("This running simulator is not attached to this Chat. Attach it first."));
        }
        if id == EMBER {
            return Err(anyhow!("Simulator video could not start. Check that the simulator is running and retry."));
        }
        self.next += 1;
        let viewer = format!("fixture-viewer-{}", self.next);
        self.viewers.insert(viewer.clone(), Viewer { device: id.to_owned(), controlling: false, sequence: 0 });
        let device = self.devices().into_iter().find(|d| text(d, "id") == id);
        Ok(json!({ "viewerId": viewer, "device": device, "iceServers": [], "transport": "frames", "formats": ["image"] }))
    }

    fn frame(&mut self, viewer: &str) -> anyhow::Result<Value> {
        let status = self.status(viewer)?;
        let entry = self.viewers.get_mut(viewer).ok_or_else(|| anyhow!("Unknown simulator viewer."))?;
        if entry.device == SLATE {
            return Ok(Value::Null);
        }
        entry.sequence += 1;
        let (width, height) = (status["width"].as_u64().unwrap_or(390) as u32, status["height"].as_u64().unwrap_or(844) as u32);
        let data = frame_png(width, height, entry.device == ORBIT, entry.sequence);
        Ok(json!({ "sequence": entry.sequence, "data": data, "mimeType": "image/png", "status": status }))
    }

    fn control(&mut self, viewer: &str, take_over: bool) -> anyhow::Result<Value> {
        let entry = self.viewers.get_mut(viewer).ok_or_else(|| anyhow!("Unknown simulator viewer."))?;
        entry.controlling = take_over || entry.device != LANTERN;
        self.status(viewer)
    }

    fn input(&mut self, request: &Value) -> anyhow::Result<Value> {
        let viewer = text(request, "viewerId");
        let entry = self.viewers.get(viewer).cloned().ok_or_else(|| anyhow!("Unknown simulator viewer."))?;
        let display = self.display(&entry.device);
        let current = request.get("generation").and_then(Value::as_u64) == Some(display.generation);
        if !entry.controlling || !current {
            return Ok(json!({ "accepted": false }));
        }
        let event = &request["event"];
        match text(event, "kind") {
            "rotate" => {
                let orientation = if text(event, "orientation") == "portrait" { "portrait" } else { "landscape-left" };
                self.displays.insert(entry.device.clone(), Display { generation: display.generation + 1, orientation });
            }
            "copy" => return Ok(json!({ "accepted": true, "text": "Copied from the fixture" })),
            _ => {}
        }
        Ok(json!({ "accepted": true }))
    }

    fn lease(&mut self, chat: &str, request: &Value) -> Value {
        self.next += 1;
        let id = format!("simlock:fixture-lease-{}", self.next);
        let platform = if text(request, "platform") == "android" { "android" } else { "ios" };
        let model = text(request, "model").to_owned();
        let version = if platform == "android" { "16" } else { "26.1" };
        let leased = device(&id, &model, platform, version, (platform == "ios").then_some("iPhone"), &PHONE);
        self.leased.push(leased.clone());
        self.attached.entry(chat.to_owned()).or_default().push(leased);
        json!({ "deviceId": id, "leaseId": format!("lease-{}", self.next), "platform": platform, "name": model, "version": version, "chatId": chat, "startedAt": 0, "endsAt": 0 })
    }
}

impl super::Handler for Host {
    fn call(&mut self, _computer: &str, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        if !METHODS.contains(&method) {
            return None;
        }
        let request = request(args);
        let chat = text(request, "chatId").to_owned();
        let viewer = text(request, "viewerId").to_owned();
        Some(match method {
            "simulator:list" => Ok(self.listing(&chat, request.get("attachedOnly").and_then(Value::as_bool) == Some(true))),
            "simulator:attach" => self.attach(&chat, text(request, "deviceId")),
            "simulator:detach" => Ok(self.detach(&chat, text(request, "deviceId"))),
            "simulator:open" => self.open(&chat, text(request, "deviceId")),
            "simulator:frame" => self.frame(&viewer),
            "simulator:status" => self.status(&viewer),
            "simulator:control" => self.control(&viewer, request.get("takeOver").and_then(Value::as_bool) == Some(true)),
            "simulator:input" => self.input(request),
            "simulator:repair" => {
                if let Some(device) = self.viewers.get(&viewer).map(|v| v.device.clone()) {
                    let display = self.display(&device);
                    self.displays.insert(device, Display { generation: display.generation + 1, ..display });
                }
                Ok(Value::Null)
            }
            "simulator:close" => {
                self.viewers.remove(&viewer);
                Ok(Value::Null)
            }
            "simlock:models" => Ok(json!({ "models": [
                { "platform": "ios", "model": "Fixture Phone", "version": "26.1", "kind": "phone" },
                { "platform": "ios", "model": "Fixture Pad", "version": "26.1", "kind": "tablet" },
                { "platform": "android", "model": "Fixture Droid", "version": "16", "kind": "phone" },
            ] })),
            "simlock:lease" => Ok(self.lease(&chat, request)),
            "simlock:release" => {
                let id = text(request, "deviceId").to_owned();
                self.leased.retain(|d| text(d, "id") != id);
                Ok(Value::Null)
            }
            _ => return None,
        })
    }
}

type Rgba = [u8; 4];

fn mix(a: Rgba, b: Rgba, t: f32) -> Rgba {
    let lerp = |x: u8, y: u8| (f32::from(x) + (f32::from(y) - f32::from(x)) * t).round() as u8;
    [lerp(a[0], b[0]), lerp(a[1], b[1]), lerp(a[2], b[2]), 255]
}

fn inside(x: f32, y: f32, rect: [f32; 4], radius: f32) -> bool {
    let [left, top, w, h] = rect;
    if x < left || y < top || x >= left + w || y >= top + h {
        return false;
    }
    let cx = x.clamp(left + radius, left + w - radius);
    let cy = y.clamp(top + radius, top + h - radius);
    (x - cx).powi(2) + (y - cy).powi(2) <= radius * radius
}

const TILES: [Rgba; 8] = [
    [255, 159, 67, 255],
    [72, 219, 251, 255],
    [29, 209, 161, 255],
    [255, 107, 107, 255],
    [254, 202, 87, 255],
    [95, 39, 205, 255],
    [84, 160, 255, 255],
    [200, 214, 229, 255],
];

/// A made-up home screen, `width` by `height`: a wallpaper, a grid of tiles, a dock and a page dot that moves with
/// `tick`, so a live stream visibly changes.
pub fn home_screen(width: u32, height: u32, android: bool, tick: u64) -> Vec<u8> {
    let (w, h) = (width as f32, height as f32);
    let (top, bottom): (Rgba, Rgba) =
        if android { ([18, 52, 59, 255], [45, 125, 110, 255]) } else { ([44, 30, 92, 255], [24, 108, 140, 255]) };
    let short = w.min(h);
    let cols = if w > h { 7 } else { 4 };
    let rows = if w > h { 2 } else { 5 };
    let tile = short * 0.15;
    let gap_x = (w - tile * cols as f32) / (cols as f32 + 1.0);
    let grid_top = h * 0.1;
    let gap_y = tile * 0.55;
    let mut tiles = Vec::new();
    for row in 0..rows {
        for col in 0..cols {
            let rect = [gap_x + col as f32 * (tile + gap_x), grid_top + row as f32 * (tile + gap_y), tile, tile];
            tiles.push((rect, TILES[(row * cols + col + usize::from(android) * 3) % TILES.len()]));
        }
    }
    let dock = [short * 0.04, h - tile * 1.6, w - short * 0.08, tile * 1.35];
    for col in 0..cols.min(4) {
        let pitch = dock[2] / 4.0;
        let rect = [dock[0] + pitch * col as f32 + (pitch - tile) / 2.0, dock[1] + (dock[3] - tile) / 2.0, tile, tile];
        tiles.push((rect, TILES[(col + 4) % TILES.len()]));
    }
    let dot = short * 0.018;
    let dots_y = dock[1] - dot * 3.0;
    let active = (tick % 3) as f32;
    let mut rgba = Vec::with_capacity((width * height * 4) as usize);
    for py in 0..height {
        for px in 0..width {
            let (x, y) = (px as f32 + 0.5, py as f32 + 0.5);
            let mut pixel = mix(top, bottom, y / h);
            if inside(x, y, dock, dock[3] * 0.32) {
                pixel = mix(pixel, [255, 255, 255, 255], 0.22);
            }
            if let Some((_, color)) = tiles.iter().find(|(rect, _)| inside(x, y, *rect, tile * 0.23)) {
                pixel = *color;
            }
            for index in 0..3 {
                let cx = w / 2.0 + (index as f32 - 1.0) * dot * 3.0;
                if (x - cx).powi(2) + (y - dots_y).powi(2) <= dot * dot {
                    pixel = mix(pixel, [255, 255, 255, 255], if index as f32 == active { 0.95 } else { 0.4 });
                }
            }
            if inside(x, y, [short * 0.07, short * 0.035, short * 0.12, short * 0.04], short * 0.02)
                || inside(x, y, [w - short * 0.17, short * 0.04, short * 0.1, short * 0.035], short * 0.01)
            {
                pixel = [255, 255, 255, 255];
            }
            rgba.extend_from_slice(&pixel);
        }
    }
    rgba
}

type FrameKey = (u32, u32, bool, u64);

fn frame_png(width: u32, height: u32, android: bool, sequence: u64) -> String {
    static FRAMES: OnceLock<Mutex<HashMap<FrameKey, String>>> = OnceLock::new();
    let key = (width, height, android, sequence % 3);
    let cache = FRAMES.get_or_init(Mutex::default);
    if let Some(found) = cache.lock().unwrap_or_else(|p| p.into_inner()).get(&key) {
        return found.clone();
    }
    let rgba = home_screen(width, height, android, sequence);
    let mut png = Vec::new();
    if let Some(image) = image::RgbaImage::from_raw(width, height, rgba) {
        let _ = image.write_to(&mut Cursor::new(&mut png), image::ImageFormat::Png);
    }
    let data = base64::engine::general_purpose::STANDARD.encode(png);
    cache.lock().unwrap_or_else(|p| p.into_inner()).insert(key, data.clone());
    data
}
