//! The fixture's side questions: `chat:btw` answers at once with a made-up reply (or refuses a provider it doesn't
//! know, as the host does), `chat:btw-read` gives the Chat's last one (or `null`), and `chat:btw-stop` cancels a
//! running one, or forgets it with `{ clear: true }`.

use std::collections::HashMap;

use serde_json::{Value, json};

use super::Handler;

#[derive(Debug, Default)]
pub struct Host {
    asked: u64,
    chats: HashMap<String, Value>,
}

const REPLY: &str = "It comes down to the journal's **sync queue**.\n\n- It retries every 30 seconds while offline.\n- `SyncWorker::flush` drains it once the network is back.";

impl Handler for Host {
    fn call(&mut self, _computer: &str, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        let chat = |args: &Value| args.get(0).and_then(Value::as_str).unwrap_or_default().to_owned();
        Some(Ok(match method {
            "chat:btw" => {
                let request = args.get(0).cloned().unwrap_or(Value::Null);
                let chat_id = request["chatId"].as_str().unwrap_or_default().to_owned();
                let question = request["prompt"].as_str().unwrap_or_default().trim().to_owned();
                if question.is_empty() {
                    return Some(Err(anyhow::anyhow!("Type a question after /btw.")));
                }
                let provider = request["provider"].as_str().unwrap_or("claude");
                if !crate::logic::identity::providers::PROVIDERS.contains(&provider) {
                    return Some(Err(anyhow::anyhow!("Choose an available provider for the side question.")));
                }
                self.asked += 1;
                let state = json!({
                    "requestId": format!("btw-{}", self.asked),
                    "chatId": chat_id,
                    "question": question,
                    "text": REPLY,
                    "steps": [],
                    "status": "completed",
                    "provider": provider,
                    "model": request["model"].as_str().unwrap_or_default(),
                    "startedAt": 0,
                    "endedAt": 0,
                });
                self.chats.insert(chat_id, state.clone());
                state
            }
            "chat:btw-read" => self.chats.get(&chat(args)).cloned().unwrap_or(Value::Null),
            "chat:btw-stop" => {
                let id = chat(args);
                if args.get(1).and_then(|options| options["clear"].as_bool()) == Some(true) {
                    self.chats.remove(&id);
                    return Some(Ok(Value::Null));
                }
                let asked = args.get(1).and_then(|options| options["requestId"].as_str()).map(str::to_owned);
                match self.chats.get_mut(&id) {
                    Some(state) if asked.as_deref().is_some_and(|asked| state["requestId"] != asked) => state.clone(),
                    Some(state) if state["status"] == "running" => {
                        state["status"] = json!("cancelled");
                        state.clone()
                    }
                    Some(state) => state.clone(),
                    None => Value::Null,
                }
            }
            _ => return None,
        }))
    }
}
