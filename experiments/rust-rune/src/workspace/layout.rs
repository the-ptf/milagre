//! What the shell keeps across launches, under the desktop's `localStorage` keys in one JSON object
//! (`layout.json` in [`crate::platform::state_dir`]):
//!
//! - `milagre.sidebarWidth`: the open sidebar's width, 224 to 420, dragged on its edge (`useSidebarCollapse`).
//! - `milagre.detailsPanel`: `"1"` while the Details overlay is open, for every Chat (`DetailsPanel`).
//!
//! The sidebar's collapse is not kept: the desktop starts it open, or collapsed in a window 1024 points wide or less.

use std::collections::BTreeMap;
use std::path::PathBuf;

use serde_json::Value;

pub const SIDEBAR_WIDTH_KEY: &str = "milagre.sidebarWidth";
pub const DETAILS_KEY: &str = "milagre.detailsPanel";
pub const FILE_NAME: &str = "layout.json";

/// The open sidebar's narrowest, default and reset width.
pub const SIDEBAR_MIN_WIDTH: f32 = 224.0;
pub const SIDEBAR_MAX_WIDTH: f32 = 420.0;

pub fn clamp_sidebar_width(width: f32) -> f32 {
    width.clamp(SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH).round()
}

#[derive(Clone, Debug, PartialEq)]
pub struct Layout {
    pub sidebar_width: f32,
    pub details_open: bool,
    store: Option<PathBuf>,
}

impl Default for Layout {
    fn default() -> Self {
        Layout { sidebar_width: SIDEBAR_MIN_WIDTH, details_open: false, store: None }
    }
}

impl Layout {
    /// The layout saved in `store`, or the defaults; later changes save there.
    pub fn load(store: Option<PathBuf>) -> Layout {
        let saved: BTreeMap<String, Value> = store
            .as_ref()
            .and_then(|path| std::fs::read(path).ok())
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        let width = saved.get(SIDEBAR_WIDTH_KEY).and_then(number).filter(|w| w.is_finite() && *w > 0.0);
        Layout {
            sidebar_width: width.map_or(SIDEBAR_MIN_WIDTH, clamp_sidebar_width),
            details_open: saved.get(DETAILS_KEY).and_then(Value::as_str) == Some("1"),
            store,
        }
    }

    /// The sidebar's width while its edge is dragged: not saved until [`Self::commit_sidebar_width`].
    pub fn drag_sidebar_width(&mut self, width: f32) {
        self.sidebar_width = clamp_sidebar_width(width);
    }

    pub fn commit_sidebar_width(&mut self, width: f32) {
        self.sidebar_width = clamp_sidebar_width(width);
        self.persist();
    }

    pub fn set_details_open(&mut self, open: bool) {
        if self.details_open != open {
            self.details_open = open;
            self.persist();
        }
    }

    fn persist(&self) {
        let Some(path) = &self.store else { return };
        let value = serde_json::json!({
            SIDEBAR_WIDTH_KEY: self.sidebar_width.to_string(),
            DETAILS_KEY: if self.details_open { "1" } else { "0" },
        });
        if let Err(error) = crate::platform::write_json(path, &value) {
            eprintln!("layout: {error}");
        }
    }
}

fn number(value: &Value) -> Option<f32> {
    value.as_f64().or_else(|| value.as_str().and_then(|s| s.parse().ok())).map(|n| n as f32)
}
