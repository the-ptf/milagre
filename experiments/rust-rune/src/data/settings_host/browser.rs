//! The fixture's answers to Browser's daemon methods (`browser:sign-ins`, `browser:sign-ins:clear`), and to the
//! Browser panel's (`browser:list`, `browser:attach`, `browser:detach`, `agent:ports`), kept in memory. A Chat lists
//! nothing until `fixture:browser-list [chatId, list]` gives it a list; Attach streams in one page of the browser.

use std::collections::HashMap;

use anyhow::anyhow;
use serde_json::{Value, json};

use super::Handler;
use crate::data::LOCAL;
use crate::data::fixture::{ATLAS, HARBOR, NOW};

const MINUTE: i64 = 60_000;

#[derive(Debug)]
pub struct Host {
    /// `{ site, from, at }` per imported site.
    imported: Vec<Value>,
    /// The sessions signed out so far, by computer id.
    pub cleared: Vec<String>,
    /// Each Chat's `BrowserList`, by Chat id.
    lists: HashMap<String, Value>,
}

impl Default for Host {
    fn default() -> Self {
        Host {
            imported: vec![
                json!({ "site": "github.com", "from": "Chrome", "at": NOW - 3 * 60 * MINUTE }),
                json!({ "site": "linear.app", "from": "Arc", "at": NOW - 2 * 24 * 60 * MINUTE }),
            ],
            cleared: Vec::new(),
            lists: HashMap::new(),
        }
    }
}

impl Handler for Host {
    fn call(&mut self, _computer: &str, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        match method {
            "browser:sign-ins" => Some(Ok(json!({
                "sessions": [
                    { "id": LOCAL, "name": null },
                    { "id": ATLAS, "name": "atlas" },
                    { "id": HARBOR, "name": "harbor" },
                ],
                "imported": self.imported,
            }))),
            "browser:sign-ins:clear" => {
                let computer = args.get(0).and_then(Value::as_str).unwrap_or(LOCAL);
                if ![LOCAL, ATLAS, HARBOR].contains(&computer) {
                    return Some(Err(anyhow!("This Mac has no Browser sign-ins for that computer.")));
                }
                self.cleared.push(computer.to_string());
                Some(Ok(json!({ "cleared": true })))
            }
            "fixture:browser-list" => {
                let chat = args.get(0).and_then(Value::as_str).unwrap_or_default().to_owned();
                self.lists.insert(chat, args.get(1).cloned().unwrap_or(Value::Null));
                Some(Ok(Value::Null))
            }
            "browser:list" => Some(Ok(self.list(&args[0]["chatId"]).clone())),
            "browser:attach" | "browser:detach" => Some(self.change(&args[0], method == "browser:attach")),
            "agent:ports" => Some(Ok(json!({}))),
            _ => None,
        }
    }
}

impl Host {
    fn list(&mut self, chat: &Value) -> &mut Value {
        let chat = chat.as_str().unwrap_or_default().to_owned();
        self.lists.entry(chat).or_insert_with(|| json!({ "supported": true, "targets": [], "others": [] }))
    }

    fn change(&mut self, request: &Value, attach: bool) -> anyhow::Result<Value> {
        let browser = request["browserId"].as_str().unwrap_or_default().to_owned();
        let list = self.list(&request["chatId"]);
        let others = list["others"].as_array().cloned().unwrap_or_default();
        let targets = list["targets"].as_array().cloned().unwrap_or_default();
        let ours = |value: &Value| value["id"].as_str().and_then(|id| id.split_once(':')).is_some_and(|(id, _)| id == browser);
        if attach {
            let found = others.iter().find(|other| other["id"] == browser.as_str()).cloned();
            let other = found.ok_or_else(|| anyhow!("That browser closed."))?;
            list["others"] = others.into_iter().filter(|other| other["id"] != browser.as_str()).collect();
            let page = json!({
                "id": format!("{browser}:page-1"),
                "title": other["title"],
                "url": "http://localhost:4173/",
                "browser": other["browser"],
                "source": "attached",
            });
            list["targets"] = targets.into_iter().chain([page]).collect();
        } else {
            let (gone, kept): (Vec<Value>, Vec<Value>) = targets.into_iter().partition(ours);
            let name = gone.first().map(|page| page["browser"].clone()).unwrap_or(Value::Null);
            let back = json!({ "id": browser, "browser": name, "pages": gone.len(), "title": "" });
            list["targets"] = Value::Array(kept);
            list["others"] = others.into_iter().chain([back]).collect();
        }
        Ok(list.clone())
    }
}
