//! The fixture's answers to Worktrees's daemon methods (`babysit:settings:*`, `main-sync:default:*`, a Project's
//! `main-sync:read` and `main-sync:save`, `folder-repos:detect:*`, `storage:worktrees`, `storage:remove-worktree`, `import:scan`, `import:run`), kept in
//! memory in the daemon's shapes, so a write shows on the next read.

use std::collections::BTreeMap;

use anyhow::anyhow;
use serde_json::{Map, Value, json};

use super::Handler;
use crate::data::fixture::NOW;

const DAY: i64 = 24 * 60 * 60_000;

/// `BABYSIT_DEFAULTS`.
pub fn babysit_defaults() -> Value {
    json!({
        "enabled": false,
        "intervalMinutes": 1,
        "wake": ["comments", "checks", "conflicts"],
        "level": 3,
        "resolveThreads": true,
        "stopWhenGreen": true,
        "stopAfterDays": { "on": true, "days": 7 },
        "stopAfterFailures": { "on": false, "times": 3 },
        "ownRule": false,
        "ownRuleText": "",
        "instructions": "",
    })
}

#[allow(clippy::too_many_arguments)]
fn idle(project: &str, name: &str, title: &str, days: i64, bytes: Option<u64>, chats: u32, uncommitted: u32, unpushed: u32) -> Value {
    let project_path = if project == "No project" { "/fixture/chats".to_string() } else { format!("/fixture/{project}") };
    let slug: String = title.to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    let last_at = NOW - days * DAY;
    json!({
        "projectPath": project_path,
        "projectName": project,
        "path": format!("/fixture/worktrees/{name}/{slug}"),
        "branch": format!("milagre/{slug}"),
        "title": title,
        "chats": chats,
        "lastAt": last_at,
        "idleBefore": last_at + DAY,
        "activity": { "worktreeId": days, "chats": [{ "id": days, "lastAt": last_at, "lastId": 1, "count": 4 }] },
        "bytes": bytes,
        "status": {
            "uncommitted": uncommitted,
            "unpushed": unpushed,
            "branch": format!("milagre/{slug}"),
            "head": "4f1c2ab",
            "removable": uncommitted == 0 && unpushed == 0,
        },
    })
}

fn idle_worktrees() -> Vec<Value> {
    vec![
        idle("No project", "chats", "Draft release notes", 120, Some(24_000_000), 1, 0, 0),
        idle("milagre-ade", "milagre-ade", "Sidebar search row polish", 95, Some(412_000_000), 2, 0, 0),
        idle("happiergym", "happiergym", "Cardio summary card", 74, Some(1_240_000_000), 1, 0, 0),
        idle("site", "site", "Landing hero copy", 62, Some(186_000_000), 1, 3, 0),
        idle("milagre-ade", "milagre-ade", "Relay reconnect backoff", 41, Some(655_000_000), 3, 0, 0),
        idle("milagre-ade", "milagre-ade", "Try a scroll fade", 33, None, 1, 0, 2),
        idle("happiergym", "happiergym", "Watch sync retry", 5, Some(98_000_000), 1, 0, 0),
    ]
}

fn thread(id: &str, title: &str, provider: &str, branch: Option<&str>, days: i64, archived: bool, unsupported: Option<&str>) -> Value {
    let mut t = json!({
        "id": id,
        "title": title,
        "provider": if provider == "cursor" { Value::Null } else { json!(provider) },
        "sourceProvider": provider,
        "nativeId": format!("native-{id}"),
        "cwd": Value::Null,
        "branch": branch,
        "archived": archived,
        "updatedAt": NOW - days * DAY,
        "imported": false,
    });
    if let Some(why) = unsupported {
        t["unsupported"] = json!(why);
    }
    t
}

fn import_sources() -> Value {
    json!([
        {
            "id": "t3code",
            "label": "T3 Code",
            "found": true,
            "location": "/fixture/apps/t3code",
            "projects": [
                {
                    "name": "acme-web",
                    "path": "/fixture/clients/acme-web",
                    "exists": true,
                    "registered": false,
                    "threads": [
                        thread("t3-1", "Checkout page redesign", "claude", Some("feat/checkout"), 2, false, None),
                        thread("t3-2", "Fix flaky cart test", "codex", Some("fix/cart-test"), 6, false, None),
                        thread("t3-3", "Old landing experiment", "claude", None, 40, true, None),
                    ],
                },
                {
                    "name": "milagre-ade",
                    "path": "/fixture/milagre-ade",
                    "exists": true,
                    "registered": true,
                    "threads": [
                        thread("t3-4", "Relay health check", "codex", Some("main"), 9, false, None),
                        thread("t3-5", "Cursor refactor notes", "cursor", None, 12, false, Some("unsupported")),
                    ],
                },
            ],
        },
        {
            "id": "paseo",
            "label": "Paseo",
            "found": true,
            "location": "/fixture/apps/paseo",
            "projects": [
                {
                    "name": "notes-api",
                    "path": "/fixture/clients/notes-api",
                    "exists": false,
                    "registered": false,
                    "threads": [thread("pa-1", "Add search endpoint", "claude", None, 30, false, None)],
                },
            ],
        },
        { "id": "orca", "label": "Orca", "found": false, "location": Value::Null, "projects": [] },
    ])
}

/// Worktrees's settings and data on the fixture's computers.
#[derive(Debug)]
pub struct Host {
    babysit: Value,
    sync_main: bool,
    detect: bool,
    idle: Vec<Value>,
    sources: Value,
    /// Each Project's override of `sync_main`, by path; absent follows the default.
    overrides: BTreeMap<String, bool>,
}

impl Default for Host {
    fn default() -> Host {
        Host {
            babysit: babysit_defaults(),
            sync_main: true,
            detect: true,
            idle: idle_worktrees(),
            sources: import_sources(),
            overrides: BTreeMap::from([("/fixture/happiergym".to_string(), false)]),
        }
    }
}

/// The last sync each fixture Project ran (`MainSyncResult`).
fn last_sync(path: &str) -> Value {
    match path {
        "/fixture/milagre-ade" => json!({ "at": NOW - 3 * 3_600_000, "outcome": "updated", "branch": "main", "commit": "4f2c9e1" }),
        "/fixture/happiergym" => {
            json!({ "at": NOW - 2 * DAY, "outcome": "skipped", "branch": "main", "message": "main has commits that aren't pushed" })
        }
        "/fixture/site" => json!({ "at": NOW - 25 * 60_000, "outcome": "up-to-date", "branch": "main" }),
        _ => Value::Null,
    }
}

fn first(args: &Value) -> &Value {
    args.get(0).unwrap_or(&Value::Null)
}

impl Host {
    fn save_babysit(&mut self, patch: &Value) -> anyhow::Result<Value> {
        let Some(patch) = patch.as_object() else { return Err(anyhow!("Invalid Babysit PRs settings.")) };
        let Some(current) = self.babysit.as_object_mut() else { return Err(anyhow!("Invalid Babysit PRs settings.")) };
        for (key, value) in patch {
            if !current.contains_key(key) {
                return Err(anyhow!("Unknown Babysit PRs setting {key}."));
            }
            current.insert(key.clone(), value.clone());
        }
        Ok(self.babysit.clone())
    }

    fn remove(&mut self, request: &Value) -> anyhow::Result<Value> {
        let path = request.get("path").and_then(Value::as_str).unwrap_or_default();
        let Some(at) = self.idle.iter().position(|item| item["path"] == path) else {
            return Err(anyhow!("That worktree is already gone."));
        };
        if path.ends_with("try-a-scroll-fade") {
            return Err(anyhow!("A Terminal in it is still running."));
        }
        let removable = self.idle[at]["status"]["removable"].as_bool().unwrap_or(false);
        if !removable && request.get("force") != Some(&Value::Bool(true)) {
            return Err(anyhow!("It has unsaved work."));
        }
        self.idle.remove(at);
        Ok(json!({ "removed": true }))
    }

    fn projects_mut(&mut self) -> impl Iterator<Item = (String, &mut Map<String, Value>)> {
        self.sources.as_array_mut().into_iter().flatten().flat_map(|source| {
            let id = source["id"].as_str().unwrap_or_default().to_string();
            source["projects"].as_array_mut().into_iter().flatten().filter_map(move |p| p.as_object_mut().map(|p| (id.clone(), p)))
        })
    }

    fn run_import(&mut self, request: &Value) -> anyhow::Result<Value> {
        let keys: Vec<String> =
            request["projects"].as_array().into_iter().flatten().filter_map(|k| k.as_str().map(str::to_string)).collect();
        let ids: Vec<String> = request["threads"].as_array().into_iter().flatten().filter_map(|k| k.as_str().map(str::to_string)).collect();
        let (mut projects, mut chats, mut skipped) = (Vec::new(), 0, Vec::new());
        for (source, project) in self.projects_mut() {
            let path = project["path"].as_str().unwrap_or_default().to_string();
            let name = project["name"].as_str().unwrap_or_default().to_string();
            let mut touched = keys.contains(&format!("{source}:{path}"));
            for t in project.get_mut("threads").and_then(Value::as_array_mut).into_iter().flatten() {
                let id = t["id"].as_str().unwrap_or_default().to_string();
                if !ids.contains(&id) {
                    continue;
                }
                touched = true;
                if t["imported"] == true {
                    skipped.push(json!({ "title": t["title"], "reason": "already-imported", "message": "Already in Milagre" }));
                } else {
                    t["imported"] = Value::Bool(true);
                    chats += 1;
                }
            }
            if touched {
                let added = project.get("registered") != Some(&Value::Bool(true));
                project.insert("registered".into(), Value::Bool(true));
                projects.push(json!({ "path": path, "name": name, "source": source, "added": added }));
            }
        }
        Ok(json!({ "projects": projects, "chats": chats, "skipped": skipped }))
    }

    /// `MainSyncSettings` for a Project.
    fn main_sync(&self, path: &str) -> Value {
        let override_ = self.overrides.get(path).copied();
        json!({
            "branch": "main",
            "override": override_,
            "defaultValue": self.sync_main,
            "enabled": override_.unwrap_or(self.sync_main),
            "last": last_sync(path),
        })
    }

    fn save_main_sync(&mut self, args: &Value) -> anyhow::Result<Value> {
        let path = first(args).as_str().unwrap_or_default().to_string();
        match args.get(1) {
            Some(Value::Bool(on)) => self.overrides.insert(path.clone(), *on),
            Some(Value::Null) => self.overrides.remove(&path),
            _ => return Err(anyhow!("The override must be true, false or null.")),
        };
        Ok(self.main_sync(&path))
    }
}

impl Handler for Host {
    fn call(&mut self, _computer: &str, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        Some(match method {
            "babysit:settings:read" => Ok(self.babysit.clone()),
            "babysit:settings:save" => self.save_babysit(first(args)),
            "main-sync:default:read" => Ok(json!({ "syncMain": self.sync_main })),
            "main-sync:default:save" => {
                self.sync_main = first(args).as_bool().unwrap_or(self.sync_main);
                Ok(json!({ "syncMain": self.sync_main }))
            }
            "main-sync:read" => Ok(self.main_sync(first(args).as_str().unwrap_or_default())),
            "main-sync:save" => self.save_main_sync(args),
            "folder-repos:detect:read" => Ok(json!({ "detectRepositories": self.detect })),
            "folder-repos:detect:save" => {
                self.detect = first(args).as_bool().unwrap_or(self.detect);
                Ok(json!({ "detectRepositories": self.detect }))
            }
            "storage:worktrees" => Ok(json!({ "worktrees": self.idle, "measuredAt": NOW - 3_600_000 })),
            "storage:remove-worktree" => self.remove(first(args)),
            "import:scan" => Ok(json!({ "sources": self.sources })),
            "import:run" => self.run_import(first(args)),
            _ => return None,
        })
    }
}
