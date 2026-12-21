//! turn-defaults.cjs: the reply style a send without its own takes, kept in `turn-defaults.json`.
use crate::settings::Files;
use serde_json::{json, Map, Value};

const FILE: &str = "turn-defaults.json";

pub struct TurnDefaults {
    files: Files,
    cached: Option<&'static str>,
}

fn style(value: &Value) -> Option<&'static str> {
    ["concise", "normal"]
        .into_iter()
        .find(|style| value["replies"] == *style)
}

impl TurnDefaults {
    pub fn new(files: Files) -> Self {
        Self {
            files,
            cached: None,
        }
    }

    fn read(&mut self) -> &'static str {
        self.cached
            .get_or_insert_with(|| style(&self.files.value(FILE)).unwrap_or("concise"))
    }

    /// `beforeSend`'s `Object.assign(request, turnDefaults.resolve(request))`: the request's own style, else the saved
    /// one.
    pub fn complete(&mut self, request: &mut Map<String, Value>) {
        let saved = self.read();
        let own = request
            .get("replies")
            .and_then(|replies| style(&json!({"replies": replies})));
        request.insert("replies".into(), json!(own.unwrap_or(saved)));
    }

    /// `remember`, which `chat:send` calls before anything else: a changed choice is saved; a failed save only warns.
    pub fn remember(&mut self, request: &Value) {
        let saved = self.read();
        let value = style(request).unwrap_or(saved);
        if value == saved {
            return;
        }
        self.cached = Some(value);
        if let Err(error) = self.files.save(FILE, &json!({"replies": value}), false) {
            eprintln!("Could not save turn defaults: {}", error.message);
        }
    }
}
