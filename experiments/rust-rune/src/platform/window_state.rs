//! The window's frame, mode and the sidebar's collapse, kept across launches (Electron keeps the frame in
//! `window-state.cjs` and the renderer the collapse). One JSON file beside the other host files
//! ([`super::state_dir`]):
//!
//! ```json
//! { "x": 240, "y": 160, "width": 2880, "height": 1800, "scale": 2, "mode": "windowed", "sidebarCollapsed": false }
//! ```
//!
//! Positions and sizes are physical pixels, as Rune's [`WindowPlacement`] gives them. A saved frame that no longer
//! touches a display, or is smaller than the window's minimum, isn't restored.

use std::path::{Path, PathBuf};

use rune::WindowPlacement;

pub const FILE_NAME: &str = "window-state.json";

/// A display's top-left and size, physical pixels.
pub type DisplayFrame = ((i32, i32), (u32, u32));

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Mode {
    #[default]
    Windowed,
    Maximized,
    FullScreen,
}

impl Mode {
    fn as_str(self) -> &'static str {
        match self {
            Self::Windowed => "windowed",
            Self::Maximized => "maximized",
            Self::FullScreen => "fullscreen",
        }
    }
}

/// What is saved.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SavedWindow {
    /// The frame's top-left, physical pixels.
    pub position: (i32, i32),
    /// The content's size, physical pixels.
    pub size: (u32, u32),
    pub scale: f64,
    pub mode: Mode,
    pub sidebar_collapsed: bool,
}

impl SavedWindow {
    pub fn from_placement(placement: &WindowPlacement, sidebar_collapsed: bool) -> Self {
        let mode = if placement.full_screen {
            Mode::FullScreen
        } else if placement.maximized {
            Mode::Maximized
        } else {
            Mode::Windowed
        };
        let (position, size) = placement.restore.unwrap_or((placement.position, placement.content_size));
        Self { position, size, scale: placement.scale, mode, sidebar_collapsed }
    }

    pub fn placement(&self) -> WindowPlacement {
        WindowPlacement {
            position: self.position,
            content_size: self.size,
            scale: self.scale,
            maximized: self.mode == Mode::Maximized,
            full_screen: self.mode == Mode::FullScreen,
            ..WindowPlacement::default()
        }
    }

    pub fn to_json(&self) -> serde_json::Value {
        serde_json::json!({
            "x": self.position.0,
            "y": self.position.1,
            "width": self.size.0,
            "height": self.size.1,
            "scale": self.scale,
            "mode": self.mode.as_str(),
            "sidebarCollapsed": self.sidebar_collapsed,
        })
    }

    /// A saved state; `None` for anything malformed (the window then opens at its default).
    pub fn parse(text: &str) -> Option<Self> {
        let value: serde_json::Value = serde_json::from_str(text).ok()?;
        let int = |key: &str| value.get(key)?.as_i64().and_then(|n| i32::try_from(n).ok());
        let size = |key: &str| value.get(key)?.as_u64().and_then(|n| u32::try_from(n).ok()).filter(|n| *n > 0);
        let scale = value.get("scale").and_then(|s| s.as_f64()).filter(|s| s.is_finite() && *s > 0.0).unwrap_or(1.0);
        let mode = match value.get("mode").and_then(|m| m.as_str()) {
            Some("maximized") => Mode::Maximized,
            Some("fullscreen") => Mode::FullScreen,
            _ => Mode::Windowed,
        };
        Some(Self {
            position: (int("x")?, int("y")?),
            size: (size("width")?, size("height")?),
            scale,
            mode,
            sidebar_collapsed: value.get("sidebarCollapsed").and_then(|v| v.as_bool()).unwrap_or(false),
        })
    }

    /// Whether the saved frame is at least `min` points big, the check that needs no display.
    pub fn fits(&self, min: (f32, f32)) -> bool {
        let points = |px: u32| px as f64 / self.scale;
        self.scale > 0.0 && points(self.size.0) >= f64::from(min.0) && points(self.size.1) >= f64::from(min.1)
    }

    /// The placement to open at, given the displays' frames (physical pixels, as `Display::position` and `size`):
    /// the saved one when it is at least `min` points big and at least 100 x 60 points of it are on a display, so its
    /// title bar can be reached.
    pub fn restorable(&self, displays: &[DisplayFrame], min: (f32, f32)) -> Option<WindowPlacement> {
        if !self.fits(min) {
            return None;
        }
        let (x, y) = self.position;
        let (w, h) = (self.size.0 as i64, self.size.1 as i64);
        let reachable = displays.iter().any(|&((dx, dy), (dw, dh))| {
            let left = i64::from(x).max(i64::from(dx));
            let right = (i64::from(x) + w).min(i64::from(dx) + i64::from(dw));
            let top = i64::from(y).max(i64::from(dy));
            let bottom = (i64::from(y) + h).min(i64::from(dy) + i64::from(dh));
            (right - left) as f64 >= 100.0 * self.scale && (bottom - top) as f64 >= 60.0 * self.scale
        });
        reachable.then(|| self.placement())
    }
}

/// Where the state is kept. Headless runs and tests never make one, so pictures stay at the spec's size.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WindowStateFile(PathBuf);

impl WindowStateFile {
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self(path.into())
    }

    /// `MILAGRE_RUNE_WINDOW_STATE`, else [`FILE_NAME`] in the state directory.
    pub fn default_path() -> Option<PathBuf> {
        std::env::var_os("MILAGRE_RUNE_WINDOW_STATE").map(PathBuf::from).or_else(|| Some(super::state_dir()?.join(FILE_NAME)))
    }

    pub fn path(&self) -> &Path {
        &self.0
    }

    pub fn load(&self) -> Option<SavedWindow> {
        SavedWindow::parse(&std::fs::read_to_string(&self.0).ok()?)
    }

    pub fn save(&self, state: &SavedWindow) -> std::io::Result<()> {
        super::write_json(&self.0, &state.to_json())
    }
}
