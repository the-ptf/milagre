//! The fixture's answers to the babysit tray's daemon methods (`babysit:status`, `babysit:act`, and the routine and
//! permission calls the tray makes), kept in memory by Chat id. A watch is seeded with `fixture:babysit`
//! (`[chatId, state]`), and a pass or a button moves it as the daemon would.

use std::collections::BTreeMap;

use anyhow::anyhow;
use serde_json::{Value, json};

use super::Handler;
use crate::data::fixture::NOW;

const MINUTE: i64 = 60_000;
const ROUTINE: &str = "babysit-fixture";
const RUNNER: &str = "/fixture/milagre-ade#900";

fn items() -> Value {
    json!([
        { "kind": "fixed", "text": "Fixed the failing onboarding check", "sha": "a1b2c3d", "at": NOW - 48 * MINUTE },
        { "kind": "fixed", "text": "Rebased on main after a conflict", "sha": "e4f5a6b", "at": NOW - 31 * MINUTE },
        { "kind": "answered", "text": "Replied to the review thread on the Linux fallback", "at": NOW - 22 * MINUTE },
        { "kind": "left", "text": "Left a style nit for you to decide", "at": NOW - 12 * MINUTE },
    ])
}

fn question() -> Value {
    json!({
        "kind": "question",
        "requestId": "bq1",
        "questions": [{
            "id": "q1",
            "header": "Fallback",
            "question": "A reviewer asks for the fallback to log at warn level. Change it?",
            "multiSelect": false,
            "options": [
                { "label": "Change it", "description": "Log once per launch at warn level." },
                { "label": "Leave it", "description": "Keep debug and reply with why." },
            ],
        }],
    })
}

fn approval() -> Value {
    json!({ "kind": "approval", "requestId": "ba1", "title": "Run npm test -- --only test-onboarding", "detail": "npm test -- --only test-onboarding" })
}

/// The status of a watch in `state` on PR #1019.
pub fn status(state: &str) -> Value {
    let mut status = json!({
        "routineId": ROUTINE,
        "pr": { "number": 1019, "repo": "orbit/dashboard", "head": "8f3a2c1d" },
        "state": state,
        "paused": false,
        "runnerChatId": RUNNER,
        "since": NOW - 95 * MINUTE,
        "level": 3,
        "takeOver": "idle",
        "memory": true,
        "passes": 6,
        "quiet": [NOW - 80 * MINUTE, NOW - 66 * MINUTE, NOW - 5 * MINUTE],
        "items": items(),
        "latest": "Checked the branch after your last push",
    });
    match state {
        "needs-you" => status["attention"] = question(),
        "needs-you-approval" => {
            status["state"] = json!("needs-you");
            status["attention"] = approval();
        }
        "working" => {
            status["working"] = json!({ "title": "Fixing the lint failure", "summary": "Fixing the lint failure\nReading the check log" })
        }
        "ready" => {
            status["checks"] = json!({ "total": 6 });
            status["approved"] = json!(true);
        }
        "paused" => status["paused"] = json!(true),
        "merged" | "closed" | "ended" => {
            status["endedAt"] = json!(NOW - 2 * MINUTE);
            status["stopReason"] = json!("own-rule");
        }
        _ => {}
    }
    status
}

#[derive(Debug, Default)]
pub struct Host {
    watches: BTreeMap<String, Value>,
}

fn arg(args: &Value, i: usize) -> &str {
    args.get(i).and_then(Value::as_str).unwrap_or_default()
}

impl Host {
    fn set_state(&mut self, state: &str) {
        for watch in self.watches.values_mut() {
            watch["state"] = json!(state);
            watch["paused"] = json!(state == "paused");
            if state != "needs-you" {
                watch["attention"] = Value::Null;
            }
        }
    }

    fn act(&mut self, chat: &str, action: &str, input: &Value) -> anyhow::Result<Value> {
        let watch = self.watches.get_mut(chat).ok_or_else(|| anyhow!("Angelo isn't watching a PR for this Chat."))?;
        match action {
            "accept" | "resume" => watch["state"] = json!("waiting"),
            "hand-back" => watch["state"] = json!("held"),
            "decline" | "dismiss" => {
                self.watches.remove(chat);
            }
            "answer" => {
                watch["state"] = json!("waiting");
                watch["attention"] = Value::Null;
                let said =
                    input["answers"].as_object().and_then(|all| all.values().next()).and_then(Value::as_array).cloned().unwrap_or_default();
                let text = said.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(", ");
                if let Some(items) = watch["items"].as_array_mut() {
                    items.push(json!({ "kind": "answered", "text": format!("Answered: {text}"), "at": NOW }));
                }
            }
            "merge" => {
                watch["state"] = json!("merged");
                watch["endedAt"] = json!(NOW);
            }
            other => return Err(anyhow!("Angelo can't {other} here.")),
        }
        Ok(json!({ "ok": true }))
    }
}

impl Handler for Host {
    fn call(&mut self, _computer: &str, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        Some(match method {
            "fixture:babysit" => {
                match arg(args, 1) {
                    "none" => self.watches.remove(arg(args, 0)),
                    state => self.watches.insert(arg(args, 0).into(), status(state)),
                };
                Ok(Value::Null)
            }
            "babysit:status" => Ok(self.watches.get(arg(args, 0)).cloned().unwrap_or(Value::Null)),
            "babysit:act" => self.act(arg(args, 0), arg(args, 1), args.get(2).unwrap_or(&Value::Null)),
            "routines:update" if arg(args, 0) == ROUTINE => {
                let paused = args.get(1).and_then(|patch| patch["enabled"].as_bool()) == Some(false);
                self.set_state(if paused { "paused" } else { "waiting" });
                Ok(json!({ "ok": true }))
            }
            "routines:delete" if arg(args, 0) == ROUTINE => {
                self.watches.clear();
                Ok(json!({ "ok": true }))
            }
            "agent:respond-permission" if args.get(0).is_some_and(|request| request["chatId"] == RUNNER) => {
                self.set_state("working");
                Ok(json!({ "ok": true }))
            }
            _ => return None,
        })
    }
}
