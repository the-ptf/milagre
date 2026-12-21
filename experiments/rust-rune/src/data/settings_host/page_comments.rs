//! The fixture's comments on Browser pages: `browser-comments:add` keeps what it was given with a date, and
//! `browser-comments:list` gives a Chat's back, so the panel shows what it sent.

use std::collections::HashMap;

use serde_json::{Value, json};

use super::Handler;

const NOW: u64 = 1_800_000_000_000;

#[derive(Debug, Default)]
pub struct Host {
    chats: HashMap<String, Vec<Value>>,
}

impl Host {
    /// Marks the comment `id` of `chat` resolved with `note`, as the agent's `browser_resolve_comment` does.
    pub fn resolve(&mut self, chat: &str, id: &str, note: &str) {
        if let Some(comment) = self.chats.get_mut(chat).and_then(|list| list.iter_mut().find(|comment| comment["id"] == id)) {
            comment["resolved"] = json!({ "note": note, "at": NOW });
        }
    }
}

fn chat(args: &Value) -> Option<String> {
    args.get(0)?.get("chatId")?.as_str().map(str::to_owned)
}

impl Handler for Host {
    fn call(&mut self, _computer: &str, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        match method {
            "browser-comments:list" => {
                let Some(chat) = chat(args) else { return Some(Err(anyhow::anyhow!("Name an existing Chat."))) };
                Some(Ok(Value::Array(self.chats.get(&chat).cloned().unwrap_or_default())))
            }
            "browser-comments:add" => {
                let Some(chat) = chat(args) else { return Some(Err(anyhow::anyhow!("Name an existing Chat."))) };
                let incoming = args[0]["comments"].as_array().cloned().unwrap_or_default();
                if incoming.is_empty() || incoming.len() > 50 {
                    return Some(Err(anyhow::anyhow!("Send between 1 and 50 comments at once.")));
                }
                let mut added = Vec::new();
                for comment in incoming {
                    let element = &comment["element"];
                    let selector = element["selector"].as_str().unwrap_or_default();
                    let mut saved = json!({
                        "id": comment["id"],
                        "url": comment["url"],
                        "title": comment["title"],
                        "label": element["label"].as_str().filter(|label| !label.is_empty()).unwrap_or(selector),
                        "selector": selector,
                        "text": comment["text"],
                        "createdAt": NOW,
                    });
                    if let Some(point) = element.get("point") {
                        saved["point"] = point.clone();
                    }
                    added.push(saved);
                }
                let kept = self.chats.entry(chat).or_default();
                for comment in &added {
                    if !kept.iter().any(|known| known["id"] == comment["id"]) {
                        kept.push(comment.clone());
                    }
                }
                Some(Ok(Value::Array(added)))
            }
            _ => None,
        }
    }
}
