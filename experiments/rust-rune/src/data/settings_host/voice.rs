//! The fixture's answers to Voice's speech-model methods (`app:dictation-status`, `-download`, `-cancel` and
//! `-remove`, the window's `dictation` bridge in main), kept in memory: Whisper Large v3 Turbo downloaded, Parakeet
//! part way down.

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
            _ => return None,
        })
    }
}
