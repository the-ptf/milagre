//! The fixture's answers to Secrets' daemon methods (`secrets:*`), kept in memory. Values are taken and dropped at
//! once: the host keeps only what `secrets:list` returns (names, hints, scope), never a value.

use anyhow::anyhow;
use serde_json::{Map, Value, json};

use super::Handler;
use crate::data::fixture::{ATLAS, HARBOR, NOW};

const HOUR: i64 = 3_600_000;

#[derive(Debug)]
pub struct Host {
    secrets: Vec<Value>,
    sharing: Vec<Value>,
}

fn summary(name: &str, extra: Value) -> Value {
    let mut base = json!({
        "name": name, "kind": "text", "fileName": null, "hint": null, "projects": "all", "delivery": "on-demand",
        "askEachUse": false, "unattended": false, "note": null, "version": 1, "changedOn": crate::data::fixture::THIS_MAC,
        "updatedAt": NOW - 48 * HOUR, "lastUsedAt": null,
    });
    if let (Some(base), Value::Object(extra)) = (base.as_object_mut(), extra) {
        base.extend(extra);
    }
    base
}

impl Default for Host {
    fn default() -> Self {
        Host {
            secrets: vec![
                summary("NPM_TOKEN", json!({ "hint": "x7Qa", "delivery": "ambient", "lastUsedAt": NOW - 2 * HOUR })),
                summary(
                    "STRIPE_SECRET_KEY",
                    json!({ "hint": "m2Lp", "projects": ["github.com/acme/shop"], "askEachUse": true, "note": "Test mode key for checkout work.", "changedOn": "harbor" }),
                ),
                summary("VERCEL_TOKEN", json!({ "hint": "Kd04", "unattended": true, "lastUsedAt": NOW - 26 * HOUR })),
                summary(
                    "GCLOUD_KEY_FILE",
                    json!({ "kind": "file", "fileName": "service-account.json", "projects": ["github.com/acme/shop", "github.com/acme/api"] }),
                ),
                summary(
                    "LOGIN_GITHUB_COM_3F9A21",
                    json!({ "kind": "login", "login": { "origin": "https://github.com", "username": "work@example.com" }, "lastUsedAt": NOW - 5 * HOUR }),
                ),
            ],
            sharing: vec![
                json!({ "id": HARBOR, "name": "harbor", "shared": true, "online": true, "pendingRemoval": false }),
                json!({ "id": ATLAS, "name": "atlas", "shared": false, "online": false, "pendingRemoval": true }),
            ],
        }
    }
}

fn request(args: &Value) -> Map<String, Value> {
    args.get(0).and_then(Value::as_object).cloned().unwrap_or_default()
}

fn text(request: &Map<String, Value>, key: &str) -> String {
    request.get(key).and_then(Value::as_str).unwrap_or_default().to_string()
}

impl Host {
    fn set(&mut self, request: Map<String, Value>) -> anyhow::Result<Value> {
        let name = text(&request, "name");
        let kind = if request.contains_key("file") {
            "file".to_string()
        } else {
            request.get("kind").and_then(Value::as_str).unwrap_or("text").to_string()
        };
        let file_name = text(&request, "file").rsplit('/').next().map(str::to_string).filter(|n| !n.is_empty());
        let value_len = request.get("value").and_then(Value::as_str).map_or(0, str::len);
        let mut entry = summary(
            &name,
            json!({
                "kind": kind,
                "fileName": file_name.or_else(|| request.get("fileName").and_then(Value::as_str).map(str::to_string)),
                "hint": if kind == "login" || value_len < 12 { Value::Null } else { json!("••••") },
                "projects": request.get("projects").cloned().unwrap_or(json!("all")),
                "delivery": text(&request, "delivery"),
                "askEachUse": request.get("askEachUse").cloned().unwrap_or(json!(false)),
                "unattended": request.get("unattended").cloned().unwrap_or(json!(false)),
                "note": request.get("note").cloned().unwrap_or(Value::Null),
                "updatedAt": NOW,
            }),
        );
        if let Some(login) = request.get("login") {
            entry["login"] = login.clone();
        }
        match self.secrets.iter_mut().find(|s| s["name"] == name.as_str()) {
            Some(old) => *old = entry,
            None => self.secrets.push(entry),
        }
        Ok(json!({ "name": name }))
    }

    fn update(&mut self, request: Map<String, Value>) -> anyhow::Result<Value> {
        let name = text(&request, "name");
        let Some(found) = self.secrets.iter_mut().find(|s| s["name"] == name.as_str()) else {
            return Err(anyhow!("There's no secret named {name}."));
        };
        for key in ["projects", "delivery", "askEachUse", "unattended", "note"] {
            if let Some(value) = request.get(key) {
                found[key] = value.clone();
            }
        }
        Ok(found.clone())
    }
}

impl Handler for Host {
    fn call(&mut self, _computer: &str, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        let request = request(args);
        Some(match method {
            "secrets:status" => Ok(json!({ "unlocked": true })),
            "secrets:list" => Ok(Value::Array(self.secrets.clone())),
            "secrets:set" => self.set(request),
            "secrets:update" => self.update(request),
            "secrets:delete" => {
                let name = text(&request, "name");
                self.secrets.retain(|s| s["name"] != name.as_str());
                Ok(json!({ "deleted": true }))
            }
            "secrets:log" if text(&request, "name") == "NPM_TOKEN" => Ok(json!([
                { "at": NOW - 2 * HOUR, "names": ["NPM_TOKEN"], "chatId": "/fixture/milagre-ade#12", "computer": "harbor", "command": "npm publish --tag beta", "delivery": "on-demand" },
                { "at": NOW - 30 * HOUR, "names": ["NPM_TOKEN"], "chatId": "/fixture/milagre-ade#9", "computer": "harbor", "command": null, "delivery": "ambient" },
            ])),
            "secrets:log" => Ok(json!([])),
            "secrets:import" => Ok(json!({
                "imported": ["SENTRY_DSN", "POSTHOG_KEY"],
                "skipped": [{ "name": "PATH", "reason": "PATH is reserved: it changes how programs, Git or agents run." }],
            })),
            "secrets:import-logins" => Ok(json!({
                "imported": ["LOGIN_LINEAR_APP_0A11F2"],
                "skipped": [{ "name": "", "site": "ftp://files.example.com", "reason": "Use a full address that starts with https://, like https://github.com." }],
                "removed": request.get("remove").and_then(Value::as_bool).unwrap_or(false),
            })),
            "secrets:sharing" => Ok(Value::Array(self.sharing.clone())),
            "secrets:share" => {
                let computer = text(&request, "computer");
                let on = request.get("on").and_then(Value::as_bool).unwrap_or(false);
                if let Some(entry) = self.sharing.iter_mut().find(|c| c["id"] == computer.as_str()) {
                    entry["shared"] = json!(on);
                    entry["pendingRemoval"] = json!(!on && entry["online"] == false);
                }
                Ok(Value::Array(self.sharing.clone()))
            }
            _ => return None,
        })
    }
}
