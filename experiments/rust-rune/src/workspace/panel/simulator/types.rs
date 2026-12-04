//! The Simulator panel's daemon types, after `packages/shared/src/simulator.ts` (`SimulatorDevice`,
//! `SimulatorStatus`, `SimulatorList`, `SimulatorOpen`, `SimulatorFrame`, `SimulatorInput`, `SimlockModel`), read from
//! and written to the daemon's JSON.

use serde_json::{Value, json};

/// Simlock leases are listed under this prefix (`SIMLOCK_DEVICE_PREFIX`).
pub const SIMLOCK_DEVICE_PREFIX: &str = "simlock:";
/// iPhones on a cable, streamed through Baguette (`BAGUETTE_DEVICE_PREFIX`).
pub const BAGUETTE_DEVICE_PREFIX: &str = "baguette:";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Platform {
    #[default]
    Ios,
    Android,
}

impl Platform {
    pub fn parse(value: &str) -> Platform {
        if value == "android" { Platform::Android } else { Platform::Ios }
    }

    pub fn name(self) -> &'static str {
        match self {
            Platform::Ios => "ios",
            Platform::Android => "android",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Platform::Ios => "iOS",
            Platform::Android => "Android",
        }
    }
}

/// `SimulatorKind`: what the device's icon shows.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    IPhone,
    IPad,
    Watch,
    Tv,
    Vision,
    Android,
}

/// `SimulatorDevice`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Device {
    pub id: String,
    pub name: String,
    pub platform: Platform,
    pub version: String,
    /// CoreSimulator's model identifier, which a rename doesn't change.
    pub device_type: Option<String>,
    pub product_family: Option<String>,
    pub runtime_version: Option<String>,
    /// What the host lets a viewer do (`home`, `back`, `rotate`, `repair`, `keyboard`); `None` from older hosts.
    pub capabilities: Option<Vec<String>>,
}

fn string(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(Value::as_str).map(str::to_owned)
}

fn strings(value: &Value, key: &str) -> Option<Vec<String>> {
    value.get(key)?.as_array().map(|items| items.iter().filter_map(Value::as_str).map(str::to_owned).collect())
}

impl Device {
    pub fn parse(value: &Value) -> Option<Device> {
        Some(Device {
            id: string(value, "id")?,
            name: string(value, "name").unwrap_or_default(),
            platform: Platform::parse(value.get("platform").and_then(Value::as_str).unwrap_or("ios")),
            version: string(value, "version").unwrap_or_default(),
            device_type: string(value, "deviceType"),
            product_family: string(value, "productFamily"),
            runtime_version: string(value, "runtimeVersion"),
            capabilities: strings(value, "capabilities"),
        })
    }

    pub fn to_json(&self) -> Value {
        let mut value = json!({ "id": self.id, "name": self.name, "platform": self.platform.name(), "version": self.version });
        let fields =
            [("deviceType", &self.device_type), ("productFamily", &self.product_family), ("runtimeVersion", &self.runtime_version)];
        for (key, field) in fields {
            if let Some(field) = field {
                value[key] = json!(field);
            }
        }
        if let Some(capabilities) = &self.capabilities {
            value["capabilities"] = json!(capabilities);
        }
        value
    }

    /// `simulatorKind`.
    pub fn kind(&self) -> Kind {
        if self.platform == Platform::Android {
            return Kind::Android;
        }
        match self.product_family.as_deref() {
            Some("iPad") => return Kind::IPad,
            Some("Watch") => return Kind::Watch,
            Some("TV") => return Kind::Tv,
            Some("Vision") => return Kind::Vision,
            Some(_) => return Kind::IPhone,
            None => {}
        }
        let model = self.device_type.as_deref().unwrap_or(&self.name).replace(['-', '_'], " ").to_lowercase();
        let compact = model.replace(' ', "");
        if model.contains("ipad") {
            Kind::IPad
        } else if model.contains("watch") {
            Kind::Watch
        } else if compact.contains("appletv") {
            Kind::Tv
        } else if model.contains("vision") {
            Kind::Vision
        } else {
            Kind::IPhone
        }
    }

    /// `simulatorRuntimeLabel`: "iOS 26.4", "Android 15", or "On a cable · iOS 26.4".
    pub fn runtime_label(&self) -> String {
        let version = self.runtime_version.as_deref().filter(|v| !v.is_empty()).unwrap_or(&self.version);
        let os = format!("{} {version}", self.platform.label()).trim().to_owned();
        if !self.cabled() {
            return os;
        }
        if version.is_empty() { "On a cable".into() } else { format!("On a cable · {os}") }
    }

    pub fn leased(&self) -> bool {
        self.id.starts_with(SIMLOCK_DEVICE_PREFIX)
    }

    /// `isCabledIPhone`.
    pub fn cabled(&self) -> bool {
        self.id.starts_with(BAGUETTE_DEVICE_PREFIX)
    }
}

/// `SimulatorOrientation`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Orientation {
    #[default]
    Portrait,
    PortraitUpsideDown,
    LandscapeLeft,
    LandscapeRight,
}

impl Orientation {
    pub fn parse(value: &str) -> Orientation {
        match value {
            "portrait-upside-down" => Orientation::PortraitUpsideDown,
            "landscape-left" => Orientation::LandscapeLeft,
            "landscape-right" => Orientation::LandscapeRight,
            _ => Orientation::Portrait,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Orientation::Portrait => "portrait",
            Orientation::PortraitUpsideDown => "portrait-upside-down",
            Orientation::LandscapeLeft => "landscape-left",
            Orientation::LandscapeRight => "landscape-right",
        }
    }

    pub fn landscape(self) -> bool {
        matches!(self, Orientation::LandscapeLeft | Orientation::LandscapeRight)
    }

    /// Rotate's next orientation: iPhones have no upside-down portrait, so it always offers a usable one.
    pub fn next(self) -> Orientation {
        if self.landscape() { Orientation::Portrait } else { Orientation::LandscapeLeft }
    }
}

/// `SimulatorStatus`. `width` and `height` are the raw capture's, in Device Hub's portrait orientation.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Status {
    pub width: f32,
    pub height: f32,
    pub orientation: Orientation,
    pub generation: u64,
    pub display_generation: Option<u64>,
    pub controlling: bool,
    pub ready: bool,
    pub supports_hinge: bool,
    pub hinge_angle: Option<f64>,
    pub hinge_pose: Option<String>,
    pub device_hub_input_active: bool,
    pub input_blocked: bool,
    pub keyboard: bool,
    pub copy: bool,
    pub capabilities: Option<Vec<String>>,
}

fn flag(value: &Value, key: &str) -> bool {
    value.get(key).and_then(Value::as_bool).unwrap_or(false)
}

impl Status {
    pub fn parse(value: &Value) -> Option<Status> {
        let number = |key| value.get(key).and_then(Value::as_f64);
        Some(Status {
            width: number("width").unwrap_or(0.0) as f32,
            height: number("height").unwrap_or(0.0) as f32,
            orientation: Orientation::parse(value.get("orientation").and_then(Value::as_str).unwrap_or("portrait")),
            generation: value.get("generation")?.as_u64()?,
            display_generation: value.get("displayGeneration").and_then(Value::as_u64),
            controlling: flag(value, "controlling"),
            ready: flag(value, "ready"),
            supports_hinge: flag(value, "supportsHingeAngle"),
            hinge_angle: number("hingeAngle"),
            hinge_pose: string(value, "hingePose"),
            device_hub_input_active: flag(value, "deviceHubInputActive"),
            input_blocked: flag(value, "inputBlocked"),
            keyboard: flag(value, "keyboard"),
            copy: flag(value, "copy"),
            capabilities: strings(value, "capabilities"),
        })
    }

    /// The generation the displayed pixels belong to (`displayGeneration ?? generation`).
    pub fn shown_generation(&self) -> u64 {
        self.display_generation.unwrap_or(self.generation)
    }
}

/// `SimulatorList`.
#[derive(Clone, Debug, PartialEq)]
pub struct SimList {
    pub chat_id: Option<String>,
    /// The attached devices that are running.
    pub devices: Vec<Device>,
    pub attached: Vec<Device>,
    pub available: Vec<Device>,
    pub supported: bool,
    pub error: Option<String>,
}

impl Default for SimList {
    fn default() -> Self {
        SimList { chat_id: None, devices: Vec::new(), attached: Vec::new(), available: Vec::new(), supported: true, error: None }
    }
}

fn devices(value: &Value, key: &str) -> Vec<Device> {
    value.get(key).and_then(Value::as_array).map(|items| items.iter().filter_map(Device::parse).collect()).unwrap_or_default()
}

impl SimList {
    pub fn parse(value: &Value) -> SimList {
        SimList {
            chat_id: string(value, "chatId"),
            devices: devices(value, "devices"),
            attached: devices(value, "attached"),
            available: devices(value, "available"),
            supported: value.get("supported").and_then(Value::as_bool).unwrap_or(true),
            error: string(value, "error"),
        }
    }

    pub fn running(&self, id: &str) -> bool {
        self.devices.iter().any(|device| device.id == id)
    }
}

/// `SimulatorOpen`, less the ICE servers a WebRTC receiver would use.
#[derive(Clone, Debug, PartialEq)]
pub struct Opened {
    pub viewer: String,
    pub device: Option<Device>,
    /// `transport: "frames"`: pulled frames rather than WebRTC.
    pub relays: bool,
    pub formats: Vec<String>,
}

impl Opened {
    pub fn parse(value: &Value) -> Option<Opened> {
        Some(Opened {
            viewer: string(value, "viewerId")?,
            device: value.get("device").and_then(Device::parse),
            relays: value.get("transport").and_then(Value::as_str) == Some("frames"),
            formats: strings(value, "formats").unwrap_or_default(),
        })
    }
}

/// The frame format a request asks for (`simulatorFrameRequest`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Format {
    Video,
    Image,
}

/// What `simulator:frame` asks besides the viewer and `after`: nothing for a host that listed no formats.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct FrameRequest {
    pub format: Option<Format>,
    pub reduced: bool,
}

impl FrameRequest {
    /// `simulatorFrameRequest`: H.264 when the host offers it and `video` is still worth trying, else images.
    pub fn choose(formats: &[String], reduced: bool, video: bool) -> FrameRequest {
        let offers = |name: &str| formats.iter().any(|format| format == name);
        let format = if offers("video/avcc") && video {
            Some(Format::Video)
        } else if offers("image") {
            Some(Format::Image)
        } else {
            None
        };
        FrameRequest { format, reduced: format.is_some() && reduced }
    }

    pub fn args(self, viewer: &str, after: u64) -> Value {
        let mut request = json!({ "viewerId": viewer, "after": after });
        if let Some(format) = self.format {
            request["format"] = json!(if format == Format::Video { "video/avcc" } else { "image" });
            request["quality"] = json!(if self.reduced { "reduced" } else { "full" });
        }
        json!([request])
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TouchPhase {
    Begin,
    Move,
    End,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum KeyPhase {
    Down,
    Up,
}

/// A point on the raw capture, each axis 0 to 1.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Point {
    pub x: f32,
    pub y: f32,
}

/// `SimulatorInput`.
#[derive(Clone, Debug, PartialEq)]
pub enum Input {
    Touch { phase: TouchPhase, points: Vec<Point> },
    Home,
    Back,
    Rotate(Orientation),
    Pose(String),
    Hinge(f64),
    Key { phase: KeyPhase, usage: u8, key: Option<(String, bool)> },
    Text(String),
    Paste(String),
    Copy { press: bool },
}

impl Input {
    pub fn to_json(&self) -> Value {
        match self {
            Input::Touch { phase, points } => {
                let phase = match phase {
                    TouchPhase::Begin => "begin",
                    TouchPhase::Move => "move",
                    TouchPhase::End => "end",
                };
                let points: Vec<Value> = points.iter().map(|p| json!({ "x": p.x, "y": p.y })).collect();
                json!({ "kind": "touch", "phase": phase, "points": points })
            }
            Input::Home => json!({ "kind": "button", "button": "home" }),
            Input::Back => json!({ "kind": "button", "button": "back" }),
            Input::Rotate(orientation) => json!({ "kind": "rotate", "orientation": orientation.name() }),
            Input::Pose(pose) => json!({ "kind": "pose", "pose": pose }),
            Input::Hinge(angle) => json!({ "kind": "hinge", "angle": angle }),
            Input::Key { phase, usage, key } => {
                let mut value = json!({ "kind": "key", "phase": if *phase == KeyPhase::Down { "down" } else { "up" }, "usage": usage });
                if let Some((key, shifted)) = key {
                    value["key"] = json!(key);
                    value["shifted"] = json!(shifted);
                }
                value
            }
            Input::Text(text) => json!({ "kind": "text", "text": text }),
            Input::Paste(text) => json!({ "kind": "paste", "text": text }),
            Input::Copy { press } => json!({ "kind": "copy", "press": press }),
        }
    }

    /// Text, paste and copy wait longer for the host (25 s, not 12).
    pub fn slow(&self) -> bool {
        matches!(self, Input::Text(_) | Input::Paste(_) | Input::Copy { .. })
    }
}

/// `SimlockModel`: what the Simlock pool can lease.
#[derive(Clone, Debug, PartialEq)]
pub struct SimlockModel {
    pub platform: Platform,
    pub model: String,
    pub version: String,
    pub tablet: bool,
}

impl SimlockModel {
    pub fn parse(value: &Value) -> Option<SimlockModel> {
        Some(SimlockModel {
            platform: Platform::parse(value.get("platform")?.as_str()?),
            model: string(value, "model")?,
            version: string(value, "version").unwrap_or_default(),
            tablet: value.get("kind").and_then(Value::as_str) == Some("tablet"),
        })
    }

    /// `${platform}:${model}`, the row's key and what a lease in progress names.
    pub fn id(&self) -> String {
        format!("{}:{}", self.platform.name(), self.model)
    }
}

/// The connection states the header shows (`SIMULATOR_CONNECTION_LABELS`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Connection {
    #[default]
    Connecting,
    Live,
    ViewOnly,
    Rotating,
    Blocked,
    Paused,
    Error,
}

impl Connection {
    pub fn label(self) -> &'static str {
        match self {
            Connection::Connecting => "Connecting",
            Connection::Live => "Live",
            Connection::ViewOnly => "View only",
            Connection::Rotating => "Changing display",
            Connection::Blocked => "Input blocked",
            Connection::Paused => "Paused",
            Connection::Error => "Disconnected",
        }
    }
}
