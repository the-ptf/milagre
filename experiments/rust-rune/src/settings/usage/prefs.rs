//! The Analytics tab's saved choices (`readPrefs`): Cost or Tokens and the period, under main's `localStorage` key
//! `milagre.tokenUsage`, in `usage.json` in this app's own state folder ([`crate::platform::state_dir`]). A test
//! window keeps them in memory only. Picked days are never kept.

use std::path::{Path, PathBuf};

use serde_json::{Map, Value, json};

use super::report::{Metric, RANGES};

pub const KEY: &str = "milagre.tokenUsage";
pub const FILE_NAME: &str = "usage.json";
pub const DEFAULT_RANGE: &str = "7d";

/// Where the choices persist: nowhere in a test.
pub fn file() -> Option<PathBuf> {
    if cfg!(test) {
        return None;
    }
    crate::platform::state_dir().map(|dir| dir.join(FILE_NAME))
}

/// The saved metric and period: Cost and the past 7 days unless a known one was saved.
pub fn read(path: Option<&Path>) -> (Metric, String) {
    let saved = path
        .and_then(|path| std::fs::read(path).ok())
        .and_then(|bytes| serde_json::from_slice::<Map<String, Value>>(&bytes).ok())
        .and_then(|mut map| map.remove(KEY))
        .unwrap_or_default();
    let metric = if saved["metric"] == "tokens" { Metric::Tokens } else { Metric::Cost };
    let range = saved["range"].as_str().filter(|range| RANGES.iter().any(|(value, _, _)| value == range)).unwrap_or(DEFAULT_RANGE);
    (metric, range.to_owned())
}

/// Saves `metric` and `range` for the next time the page opens.
pub fn write(path: Option<&Path>, metric: Metric, range: &str) {
    let Some(path) = path else { return };
    let metric = if metric == Metric::Tokens { "tokens" } else { "cost" };
    if let Err(error) = crate::platform::write_json(path, &json!({ KEY: { "metric": metric, "range": range } })) {
        eprintln!("usage prefs: {error}");
    }
}
