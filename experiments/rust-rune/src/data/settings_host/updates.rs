//! The fixture's answers to the updates across computers (`agent:provider-updates` on a paired computer,
//! `agent:install-offer`, `agent:install-outcome`): harbor offers a Claude CLI update, and an install removes it.

use std::collections::BTreeMap;

use anyhow::anyhow;
use serde_json::{Value, json};

use super::Handler;
use crate::data::fixture::HARBOR;

#[derive(Debug)]
pub struct Host {
    lists: BTreeMap<String, Value>,
    failing: Vec<String>,
}

impl Default for Host {
    fn default() -> Self {
        let harbor = json!([
            { "provider": "claude", "installedVersion": "2.1.300", "version": "2.1.311", "channel": "installer" },
            { "provider": "antigravity", "installedVersion": "1.4.0", "version": "1.5.2", "channel": "installer" },
        ]);
        Host { lists: BTreeMap::from([(HARBOR.to_owned(), harbor)]), failing: Vec::new() }
    }
}

impl Handler for Host {
    fn call(&mut self, computer: &str, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        match method {
            "fixture:computer-updates" => {
                let id = args.get(0).and_then(Value::as_str)?;
                self.lists.insert(id.to_owned(), args.get(1).cloned().unwrap_or_else(|| json!([])));
                Some(Ok(Value::Null))
            }
            "fixture:fail" => {
                let failed = args.get(0).and_then(Value::as_str).filter(|m| matches!(*m, "agent:install-offer"))?;
                self.failing.push(failed.to_owned());
                Some(Ok(Value::Null))
            }
            "agent:provider-updates" => self.lists.get(computer).cloned().map(Ok),
            "agent:install-outcome" => Some(Ok(Value::Null)),
            "agent:install-offer" => {
                let list = self.lists.get_mut(computer)?;
                if self.failing.iter().any(|failing| failing == method) {
                    self.failing.retain(|failing| failing != method);
                    return Some(Ok(json!({ "ok": false, "error": "The installer couldn't write to /usr/local." })));
                }
                let provider = args.get(0).and_then(Value::as_str).unwrap_or_default().to_owned();
                let version = args.get(1).cloned().unwrap_or(Value::Null);
                let items = list.as_array_mut()?;
                if !items.iter().any(|item| item["provider"] == provider) {
                    return Some(Err(anyhow!("{provider} has no update on {computer}.")));
                }
                items.retain(|item| item["provider"] != provider);
                Some(Ok(json!({ "ok": true, "version": version })))
            }
            _ => None,
        }
    }
}
