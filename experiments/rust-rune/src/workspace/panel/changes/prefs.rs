//! The review panels' saved choices, under the same keys main keeps in `localStorage`: the merge method per
//! repository (`milagre:pr-merge-method`), the diff layout and wrap (`milagre:diff-layout`, `milagre:diff-wrap`) and
//! each Chat's draft diff comments (`milagre:diff-comments:<chat>`). They live in `review.json` in this app's own
//! state folder ([`crate::platform::state_dir`]); a test window keeps them in memory only.

use std::collections::BTreeMap;
use std::path::PathBuf;

use serde_json::{Map, Value};

use crate::data::review::pr::MergeMethod;
use crate::workspace::panel::pr::rules::repo_of;

pub const METHOD_KEY: &str = "milagre:pr-merge-method";
pub const LAYOUT_KEY: &str = "milagre:diff-layout";
pub const WRAP_KEY: &str = "milagre:diff-wrap";
pub const COMMENTS_PREFIX: &str = "milagre:diff-comments:";

/// The saved values by key, and the file they persist to.
#[derive(Clone, Debug, Default)]
pub struct Prefs {
    values: BTreeMap<String, String>,
    file: Option<PathBuf>,
}

impl Prefs {
    /// The window's saved values: none and nowhere to save in a test.
    pub fn load() -> Prefs {
        if cfg!(test) {
            return Prefs::default();
        }
        let Some(file) = crate::platform::state_dir().map(|dir| dir.join("review.json")) else { return Prefs::default() };
        let values = std::fs::read_to_string(&file)
            .ok()
            .and_then(|text| serde_json::from_str::<Map<String, Value>>(&text).ok())
            .map(|map| map.into_iter().filter_map(|(key, value)| value.as_str().map(|v| (key, v.to_owned()))).collect())
            .unwrap_or_default();
        Prefs { values, file: Some(file) }
    }

    pub fn get(&self, key: &str) -> Option<&str> {
        self.values.get(key).map(String::as_str)
    }

    pub fn set(&mut self, key: &str, value: String) {
        self.values.insert(key.to_owned(), value);
        self.save();
    }

    pub fn remove(&mut self, key: &str) {
        if self.values.remove(key).is_some() {
            self.save();
        }
    }

    fn save(&self) {
        let Some(file) = &self.file else { return };
        let map: Map<String, Value> = self.values.iter().map(|(k, v)| (k.clone(), Value::String(v.clone()))).collect();
        if let Err(error) = crate::platform::write_json(file, &Value::Object(map)) {
            eprintln!("review prefs: {error}");
        }
    }

    /// `readMergeMethod`: the method last chosen for the PR's repository, else squash.
    pub fn merge_method(&self, url: &str) -> MergeMethod {
        let saved = self.get(METHOD_KEY).and_then(|text| serde_json::from_str::<Map<String, Value>>(text).ok());
        let repo = repo_of(url).unwrap_or_default();
        saved.and_then(|map| map.get(&repo).and_then(Value::as_str).and_then(MergeMethod::from_key)).unwrap_or(MergeMethod::Squash)
    }

    /// `saveMergeMethod`: remembers `method` for the PR's repository.
    pub fn save_merge_method(&mut self, url: &str, method: MergeMethod) {
        let Some(repo) = repo_of(url) else { return };
        let mut saved = self.get(METHOD_KEY).and_then(|text| serde_json::from_str::<Map<String, Value>>(text).ok()).unwrap_or_default();
        saved.insert(repo, Value::String(method.key().to_owned()));
        self.set(METHOD_KEY, Value::Object(saved).to_string());
    }

    pub fn split(&self) -> bool {
        self.get(LAYOUT_KEY) == Some("split")
    }

    pub fn set_split(&mut self, split: bool) {
        self.set(LAYOUT_KEY, if split { "split" } else { "unified" }.to_owned());
    }

    pub fn wrap(&self) -> bool {
        self.get(WRAP_KEY) == Some("on")
    }

    pub fn set_wrap(&mut self, wrap: bool) {
        self.set(WRAP_KEY, if wrap { "on" } else { "off" }.to_owned());
    }
}
