//! The fixture's `routines:list` for Angelo's Today (`routines:list` as the host sends it): a PR watch on this
//! computer's Live Activity PR and a morning Routine whose Runs become Angelo tasks.

use serde_json::{Value, json};

use super::Handler;
use crate::data::fixture::NOW;

#[derive(Debug, Default)]
pub struct Host;

impl Handler for Host {
    fn call(&mut self, _computer: &str, method: &str, _args: &Value) -> Option<anyhow::Result<Value>> {
        (method == "routines:list").then(|| {
            Ok(json!({
                "routines": [
                    {
                        "id": "watch-214", "name": "Watch #214", "enabled": true, "angelo": true, "runs": [],
                        "trigger": { "kind": "pull-request", "url": "https://github.com/alex/fieldnotes/pull/214", "number": 214 },
                        "target": { "kind": "chat", "chatId": "1" },
                    },
                    {
                        "id": "morning-sweep", "name": "Morning PR sweep", "enabled": true, "runs": [],
                        "trigger": { "kind": "schedule", "cron": "0 9 * * *", "timezone": "UTC" },
                        "target": { "kind": "orchestrator" }, "nextRunAt": NOW + 23 * 3_600_000,
                    },
                ],
            }))
        })
    }
}
