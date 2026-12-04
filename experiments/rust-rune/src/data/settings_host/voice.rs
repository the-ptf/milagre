//! The fixture's answers to dictation's methods, kept in memory: the speech models (`app:dictation-status`,
//! `-download`, `-cancel`, `-remove` and `-prepare`, the window's `dictation` bridge in main) with Whisper Large v3
//! Turbo downloaded and Parakeet part way down, and the daemon's `dictation:context` (the Project's names and saved
//! spellings) and `dictation:polish` (the fix-up, which here spells "code X" as Codex and "rune" as Rune).

use anyhow::anyhow;
use serde_json::{Value, json};

use super::Handler;

/// One speech model on this computer: whether it is downloaded, its size and, while it downloads, the bytes so far.
#[derive(Clone, Debug, PartialEq)]
struct Model {
    id: &'static str,
    size: u64,
    ready: bool,
    received: Option<u64>,
}

#[derive(Debug)]
pub struct Host {
    models: Vec<Model>,
}

impl Default for Host {
    fn default() -> Host {
        let model = |id, size, ready, received| Model { id, size, ready, received };
        Host {
            models: vec![
                model("large-v3-turbo", 574_041_195, true, None),
                model("medium-en", 539_225_533, false, None),
                model("parakeet-v3", 670_576_784, false, Some(268_230_713)),
                model("small", 190_085_487, false, None),
                model("base", 59_707_625, false, None),
            ],
        }
    }
}

impl Host {
    fn state(model: &Model) -> Value {
        json!({ "id": model.id, "ready": model.ready, "size": model.size, "received": model.received })
    }

    fn change(&mut self, args: &Value, apply: impl FnOnce(&mut Model)) -> anyhow::Result<Value> {
        let id = args.get(0).and_then(Value::as_str).unwrap_or_default();
        let model = self.models.iter_mut().find(|model| model.id == id).ok_or_else(|| anyhow!("No speech model is called {id}."))?;
        apply(model);
        Ok(Value::Null)
    }
}

impl Handler for Host {
    fn call(&mut self, _computer: &str, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        Some(match method {
            "app:dictation-status" => Ok(Value::Array(self.models.iter().map(Host::state).collect())),
            "app:dictation-download" => self.change(args, |model| {
                if !model.ready && model.received.is_none() {
                    model.received = Some(model.size / 8);
                }
            }),
            "app:dictation-cancel" => self.change(args, |model| model.received = None),
            "app:dictation-remove" => self.change(args, |model| {
                model.ready = false;
                model.received = None;
            }),
            "app:dictation-prepare" => Ok(Value::Null),
            "dictation:context" => Ok(json!({
                "terms": ["Milagre", "Codex", "PromptComposer", "voice-dictation.ts"],
                "corrections": [{ "heard": "mill agree", "spelling": "Milagre" }],
            })),
            "dictation:polish" => {
                let text = args.get(0).and_then(|request| request.get("text")).and_then(Value::as_str).unwrap_or_default();
                let fixed = text.replace("code X", "Codex").replace("rune", "Rune");
                Ok(json!({ "polished": fixed != text, "text": fixed }))
            }
            _ => return None,
        })
    }
}
