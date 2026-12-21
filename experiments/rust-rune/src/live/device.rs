//! What the window keeps for this device between launches, in its own folder ([`crate::platform::state_dir`]), as
//! main keeps it in its preferences store: the composer's drafts and the sidebar's own choices. One JSON object in
//! [`DEVICE_FILE`]; a missing or unreadable file starts empty.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use serde_json::{Map, Value};

/// The file in this app's folder.
pub const DEVICE_FILE: &str = "device.json";
const DRAFTS: &str = "drafts";
const SIDEBAR: &str = "sidebar";
const MODEL_PINS: &str = "modelPins";
const UPDATE_SNOOZES: &str = "updateSnoozes";

/// The device file and what it holds.
pub struct DeviceFile {
    file: Option<PathBuf>,
    kept: Mutex<Map<String, Value>>,
}

impl DeviceFile {
    /// Reads `file`; without one, keeps everything in memory only.
    pub fn open(file: Option<PathBuf>) -> DeviceFile {
        let kept = file
            .as_deref()
            .and_then(|file| std::fs::read_to_string(file).ok())
            .and_then(|text| serde_json::from_str::<Map<String, Value>>(&text).ok())
            .unwrap_or_default();
        DeviceFile { file, kept: Mutex::new(kept) }
    }

    fn change(&self, change: impl FnOnce(&mut Map<String, Value>)) -> std::io::Result<()> {
        let mut kept = self.kept.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        change(&mut kept);
        match &self.file {
            Some(file) => crate::platform::write_json(file, &Value::Object(kept.clone())),
            None => Ok(()),
        }
    }

    /// Every Chat's kept draft.
    pub fn drafts(&self) -> Vec<(String, Arc<str>)> {
        let kept = self.kept.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let drafts = kept.get(DRAFTS).and_then(Value::as_object);
        drafts.into_iter().flatten().filter_map(|(key, text)| Some((key.clone(), text.as_str()?.into()))).collect()
    }

    /// Keeps a Chat's draft; an empty one forgets it.
    pub fn save_draft(&self, chat_key: &str, text: &str) -> std::io::Result<()> {
        let unchanged = {
            let kept = self.kept.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            let held = kept.get(DRAFTS).and_then(|drafts| drafts.get(chat_key)).and_then(Value::as_str);
            held.unwrap_or_default() == text
        };
        if unchanged {
            return Ok(());
        }
        self.change(|kept| {
            let drafts = kept.entry(DRAFTS).or_insert_with(|| Value::Object(Map::new()));
            if let Some(drafts) = drafts.as_object_mut() {
                if text.is_empty() {
                    drafts.remove(chat_key);
                } else {
                    drafts.insert(chat_key.to_owned(), Value::String(text.to_owned()));
                }
            }
        })
    }

    /// The sidebar's kept choices (`Value::Null` when none).
    pub fn sidebar(&self) -> Value {
        self.kept.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).get(SIDEBAR).cloned().unwrap_or(Value::Null)
    }

    /// The starred models (`Value::Null` when none).
    pub fn model_pins(&self) -> Value {
        self.kept.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).get(MODEL_PINS).cloned().unwrap_or(Value::Null)
    }

    pub fn save_model_pins(&self, pins: Value) -> std::io::Result<()> {
        if self.model_pins() == pins {
            return Ok(());
        }
        self.change(|kept| {
            kept.insert(MODEL_PINS.to_owned(), pins);
        })
    }

    /// The dismissed updates (`Value::Null` when none).
    pub fn update_snoozes(&self) -> Value {
        self.kept.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).get(UPDATE_SNOOZES).cloned().unwrap_or(Value::Null)
    }

    pub fn save_update_snoozes(&self, snoozes: Value) -> std::io::Result<()> {
        if self.update_snoozes() == snoozes {
            return Ok(());
        }
        self.change(|kept| {
            kept.insert(UPDATE_SNOOZES.to_owned(), snoozes);
        })
    }

    pub fn save_sidebar(&self, prefs: Value) -> std::io::Result<()> {
        if self.sidebar() == prefs {
            return Ok(());
        }
        self.change(|kept| {
            kept.insert(SIDEBAR.to_owned(), prefs);
        })
    }
}
