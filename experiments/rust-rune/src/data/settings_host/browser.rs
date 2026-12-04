//! The fixture's answers to Browser's daemon methods (`browser:sign-ins`, `browser:sign-ins:clear`), kept in memory.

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
}

impl Default for Host {
    fn default() -> Self {
        Host {
            imported: vec![
                json!({ "site": "github.com", "from": "Chrome", "at": NOW - 3 * 60 * MINUTE }),
                json!({ "site": "linear.app", "from": "Arc", "at": NOW - 2 * 24 * 60 * MINUTE }),
            ],
            cleared: Vec::new(),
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
            _ => None,
        }
    }
}
