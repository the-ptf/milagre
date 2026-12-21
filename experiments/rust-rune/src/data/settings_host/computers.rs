//! The fixture's answers to This Mac's and the computer pages' daemon methods, kept in memory: `computers:*`,
//! `computer:resources:read`, `computer-use:*`, `linked:remote-enabled:*`, and on a paired computer `daemon:status`,
//! `project:recent` and `app-update:*`. harbor answers; atlas is offline and answers nothing.
//! `fixture:fail-computers [method]` makes the next call of `method` fail, for the error states.

use std::collections::HashSet;

use anyhow::anyhow;
use serde_json::{Value, json};

use super::Handler;
use crate::data::LOCAL;
use crate::data::fixture::{ATLAS, HARBOR, NOW};

const HOUR: i64 = 3_600_000;
const GIB: i64 = 1 << 30;
const GB: i64 = 1_000_000_000;

const LOCAL_METHODS: [&str; 10] = [
    "computers:list",
    "computers:redial",
    "computers:rename",
    "computers:remove",
    "computers:set-enabled",
    "linked:remote-enabled:read",
    "linked:remote-enabled:save",
    "computer-use:status",
    "computer-use:settings:save",
    "computer-use:guide",
];

const REMOTE_METHODS: [&str; 8] = [
    "daemon:status",
    "project:recent",
    "app-update:state",
    "app-update:check",
    "app-update:install",
    "app-update:install-version",
    "app-update:auto:read",
    "app-update:auto:save",
];

#[derive(Debug)]
struct Paired {
    id: &'static str,
    name: String,
}

#[derive(Debug)]
pub struct Host {
    computers: Vec<Paired>,
    enabled: bool,
    delegation: bool,
    computer_use: bool,
    cursor: bool,
    screen_recording: bool,
    harbor_update: &'static str,
    harbor_auto: bool,
    fail: HashSet<String>,
}

impl Default for Host {
    fn default() -> Self {
        Host {
            computers: vec![Paired { id: ATLAS, name: "atlas".into() }, Paired { id: HARBOR, name: "harbor".into() }],
            enabled: true,
            delegation: true,
            computer_use: true,
            cursor: true,
            screen_recording: false,
            harbor_update: "downloaded",
            harbor_auto: false,
            fail: HashSet::new(),
        }
    }
}

fn view(paired: &Paired) -> Value {
    if paired.id == HARBOR {
        return json!({
            "id": paired.id, "name": paired.name, "hostId": "fixture-host-harbor", "relayHost": "relay.example.com",
            "state": "online", "route": "lan", "address": "192.168.1.31", "lastSeen": NOW, "addedAt": NOW - 40 * 24 * HOUR,
            "message": null, "lan": true, "lanRoutes": ["192.168.1.31:8797"],
        });
    }
    json!({
        "id": paired.id, "name": paired.name, "hostId": "fixture-host-atlas", "relayHost": "relay.example.com",
        "state": "offline", "route": null, "address": null, "lastSeen": NOW - 2 * HOUR, "addedAt": NOW - 90 * 24 * HOUR,
        "message": null, "lan": false, "lanRoutes": [],
    })
}

fn part(kind: &str, bytes: i64, count: u32) -> Value {
    json!({ "kind": kind, "bytes": bytes, "count": count })
}

fn resources(computer: &str) -> Option<Value> {
    if computer == LOCAL {
        return Some(json!({
            "platform": "darwin",
            "memory": { "total": 48 * GIB, "available": 17 * GIB, "milagre": 9 * GIB, "parts": [
                part("claude", 4 * GIB, 3), part("codex", 2 * GIB, 1), part("app", 3 * GIB / 2, 0), part("terminals", GIB, 4), part("browser", GIB / 2, 0),
            ] },
            "disk": { "total": 1000 * GB, "available": 312 * GB, "milagre": 148 * GB, "measuredAt": NOW - 60_000, "measuring": false, "parts": [
                part("worktrees", 96 * GB, 41), part("checkpoints", 21 * GB, 0), part("chats", 12 * GB, 0), part("caches", 9 * GB, 0),
                part("speech", 6 * GB, 0), part("agents", 4 * GB, 0),
            ] },
        }));
    }
    (computer == HARBOR).then(|| {
        json!({
            "platform": "darwin",
            "memory": { "total": 64 * GIB, "available": 5 * GIB, "milagre": 21 * GIB, "parts": [
                part("claude", 12 * GIB, 6), part("opencode", 5 * GIB, 2), part("app", 2 * GIB, 0), part("terminals", 2 * GIB, 3),
            ] },
            "disk": { "total": 2000 * GB, "available": 1460 * GB, "milagre": null, "measuredAt": null, "measuring": true, "parts": null },
        })
    })
}

impl Host {
    fn list(&self) -> Value {
        json!({ "thisMac": crate::data::fixture::THIS_MAC, "computers": self.computers.iter().map(view).collect::<Vec<_>>(), "enabled": self.enabled })
    }

    fn computer_use(&self) -> Value {
        let screen = if self.screen_recording { "granted" } else { "denied" };
        json!({
            "enabled": self.computer_use, "cursor": self.cursor, "supported": true, "version": "0.3.1", "platform": "darwin",
            "blockedApps": ["Keychain Access", "System Settings", "Terminal", "1Password"],
            "permissions": { "accessibility": "granted", "screenRecording": screen },
        })
    }

    fn update(&self) -> Value {
        let (version, progress) = match self.harbor_update {
            "up-to-date" | "checking" => (Value::Null, 0),
            _ => (json!("0.262.0"), 100),
        };
        json!({ "status": self.harbor_update, "version": version, "progress": progress, "auto": self.harbor_auto, "current": "0.261.3" })
    }

    fn local(&mut self, method: &str, args: &Value) -> anyhow::Result<Value> {
        let arg = |i: usize| args.get(i).cloned().unwrap_or(Value::Null);
        Ok(match method {
            "computers:list" => self.list(),
            "computers:rename" => {
                let (id, name) = (arg(0), arg(1));
                let paired = self.computers.iter_mut().find(|c| Some(c.id) == id.as_str()).ok_or_else(|| anyhow!("No such computer."))?;
                paired.name = name.as_str().unwrap_or_default().to_owned();
                self.list()
            }
            "computers:remove" => {
                let id = arg(0);
                self.computers.retain(|c| Some(c.id) != id.as_str());
                self.list()
            }
            "computers:redial" => self.list(),
            "computers:set-enabled" => {
                self.enabled = arg(0) == Value::Bool(true);
                self.list()
            }
            "linked:remote-enabled:read" => json!({ "enabled": self.delegation }),
            "linked:remote-enabled:save" => {
                self.delegation = arg(0) == Value::Bool(true);
                json!({ "enabled": self.delegation })
            }
            "computer-use:status" => self.computer_use(),
            "computer-use:settings:save" => {
                let patch = arg(0);
                if let Some(on) = patch.get("enabled").and_then(Value::as_bool) {
                    self.computer_use = on;
                }
                if let Some(on) = patch.get("cursor").and_then(Value::as_bool) {
                    self.cursor = on;
                }
                json!({ "enabled": self.computer_use, "cursor": self.cursor })
            }
            "computer-use:guide" => {
                self.screen_recording = true;
                Value::Null
            }
            _ => unreachable!(),
        })
    }

    fn remote(&mut self, method: &str, args: &Value) -> anyhow::Result<Value> {
        Ok(match method {
            "daemon:status" => json!({ "version": "0.261.3" }),
            "project:recent" => json!([
                { "name": "orbit", "path": "/fixture/harbor/orbit", "hidden": false },
                { "name": "notes", "path": "/fixture/harbor/notes", "hidden": false },
                { "name": "old-site", "path": "/fixture/harbor/old-site", "hidden": true },
            ]),
            "app-update:state" => self.update(),
            "app-update:check" => {
                self.harbor_update = "up-to-date";
                self.update()
            }
            "app-update:install" | "app-update:install-version" => {
                self.harbor_update = "installing";
                self.update()
            }
            "app-update:auto:read" => json!({ "autoUpdate": self.harbor_auto }),
            "app-update:auto:save" => {
                self.harbor_auto = args.get(0) == Some(&Value::Bool(true));
                json!({ "autoUpdate": self.harbor_auto })
            }
            _ => unreachable!(),
        })
    }
}

impl Handler for Host {
    fn call(&mut self, computer: &str, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        if method == "fixture:fail-computers" {
            self.fail.extend(args.get(0).and_then(Value::as_str).map(str::to_owned));
            return Some(Ok(Value::Null));
        }
        let local = computer == LOCAL && LOCAL_METHODS.contains(&method);
        let remote = computer != LOCAL && REMOTE_METHODS.contains(&method);
        let resources_read = method == "computer:resources:read";
        if !local && !remote && !resources_read {
            return None;
        }
        if self.fail.remove(method) {
            return Some(Err(anyhow!("The fixture refused {method}.")));
        }
        if computer != LOCAL && computer != HARBOR {
            return Some(Err(anyhow!("{computer} is offline.")));
        }
        Some(if resources_read {
            resources(computer).ok_or_else(|| anyhow!("This computer doesn't know {method}."))
        } else if local {
            self.local(method, args)
        } else {
            self.remote(method, args)
        })
    }
}
