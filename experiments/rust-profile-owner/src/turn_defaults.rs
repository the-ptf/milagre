//! turn-defaults.cjs: the reply style and TL;DR setting a send without its own takes, kept in `turn-defaults.json`.
use crate::settings::Files;
use serde_json::{json, Map, Value};

const FILE: &str = "turn-defaults.json";

pub struct TurnDefaults {
    files: Files,
    cached: Option<(String, bool)>,
}

fn normalize(value: &Value) -> (String, bool) {
    let replies = if value.get("replies").and_then(Value::as_str) == Some("normal") {
        "normal"
    } else {
        "concise"
    };
    (
        replies.into(),
        value.get("tldrEnabled") != Some(&Value::Bool(false)),
    )
}

impl TurnDefaults {
    pub fn new(files: Files) -> Self {
        Self {
            files,
            cached: None,
        }
    }

    fn read(&mut self) -> (String, bool) {
        if let Some(saved) = &self.cached {
            return saved.clone();
        }
        let saved = normalize(&self.files.value(FILE));
        self.cached = Some(saved.clone());
        saved
    }

    /// `resolve`: the request's own values, else the saved ones.
    pub fn resolve(&mut self, request: &Map<String, Value>) -> (String, bool) {
        let (replies, tldr) = self.read();
        (
            match request.get("replies").and_then(Value::as_str) {
                Some(own @ ("concise" | "normal")) => own.into(),
                _ => replies,
            },
            request
                .get("tldrEnabled")
                .and_then(Value::as_bool)
                .unwrap_or(tldr),
        )
    }

    /// `beforeSend`'s `Object.assign(request, turnDefaults.resolve(request))`.
    pub fn complete(&mut self, request: &mut Map<String, Value>) {
        let (replies, tldr) = self.resolve(request);
        request.insert("replies".into(), json!(replies));
        request.insert("tldrEnabled".into(), json!(tldr));
    }

    /// `remember`, which `chat:send` calls before anything else: a changed choice is saved; a failed save only warns.
    pub fn remember(&mut self, request: &Value) {
        let empty = Map::new();
        let request = request.as_object().unwrap_or(&empty);
        let saved = self.read();
        let value = self.resolve(request);
        if value == saved {
            return;
        }
        self.cached = Some(value.clone());
        let text = json!({"replies": value.0, "tldrEnabled": value.1});
        if let Err(error) = self.files.save(FILE, &text, false) {
            eprintln!("Could not save turn defaults: {}", error.message);
        }
    }
}
