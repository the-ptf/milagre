//! The fixture's answers to Fleet's daemon methods (`fleet:setting`, `fleet:command`, `fleet:connect`), kept in
//! memory: Fleet off and no fleet until a scene or a call changes that. Every key, invitation and code here is
//! obviously fake. `fixture:fleet [name]` seeds a state for the scenes (`member`, `requests`, `pending`,
//! `unavailable`, `none`) and `fixture:fail-fleet [op]` makes the next command with that `op` fail.

use std::collections::HashSet;

use anyhow::anyhow;
use serde_json::{Map, Value, json};

use super::Handler;
use crate::data::fixture::{HARBOR, NOW};

const MINUTE: i64 = 60_000;
const HOUR: i64 = 60 * MINUTE;
const ME: &str = "fixture-member-mac";
const FLEET: &str = "fixture-fleet-id";
const JOIN_CODE: &str = "123456";

const METHODS: [&str; 6] = ["fleet:setting", "fleet:command", "fleet:connect", "devices:pending", "devices:allow", "devices:deny"];

fn identity(id: &str, name: &str, kind: &str, key: &str, host: Option<&str>, last_seen: Option<i64>) -> Map<String, Value> {
    let mut member = Map::new();
    member.insert("id".into(), json!(id));
    member.insert("name".into(), json!(name));
    member.insert("kind".into(), json!(kind));
    member.insert("key".into(), json!(key));
    member.insert(
        "host".into(),
        host.map_or(Value::Null, |host| json!({ "hostId": host, "url": "wss://relay.example.com", "key": "fixture-relay-key" })),
    );
    if let Some(at) = last_seen {
        member.insert("lastSeen".into(), json!(at));
    }
    member
}

fn permission(mut member: Map<String, Value>, role: &str, access: &str, scope: Value) -> Value {
    member.insert("role".into(), json!(role));
    member.insert("access".into(), json!(access));
    member.insert("scope".into(), scope);
    Value::Object(member)
}

fn me() -> Value {
    permission(
        identity(ME, crate::data::fixture::THIS_MAC, "computer", "fixture-key-mac", Some("fixture-host-local"), Some(NOW)),
        "admin",
        "full",
        json!("all"),
    )
}

fn members() -> Vec<Value> {
    vec![
        me(),
        permission(
            identity("fixture-member-harbor", "harbor", "computer", "fixture-key-harbor", Some("fixture-host-harbor"), Some(NOW)),
            "member",
            "full",
            json!("all"),
        ),
        permission(
            identity("fixture-member-atlas", "atlas", "computer", "fixture-key-atlas", Some("fixture-host-atlas"), Some(NOW - 2 * HOUR)),
            "member",
            "full",
            json!("all"),
        ),
        permission(
            identity("fixture-member-iphone", "Fixture iPhone", "phone", "fixture-iphone", None, Some(NOW - MINUTE)),
            "member",
            "chats",
            json!([ME]),
        ),
        permission(
            identity("fixture-member-ipad", "Test iPad", "phone", "test-ipad", None, Some(NOW - 3 * HOUR)),
            "approver",
            "chats",
            json!(["fixture-member-harbor"]),
        ),
    ]
}

fn requests() -> Vec<Value> {
    let phone = identity("fixture-request-pad", "Marlo's iPad", "phone", "fixture-key-pad", None, None);
    let laptop = identity("fixture-request-laptop", "Juniper laptop", "computer", "fixture-key-laptop", Some("fixture-host-juniper"), None);
    vec![
        json!({ "member": Value::Object(phone), "code": JOIN_CODE, "until": NOW + 9 * MINUTE }),
        json!({ "member": Value::Object(laptop), "code": "654321", "until": NOW + 4 * MINUTE }),
    ]
}

fn pending_devices(which: &str) -> Vec<Value> {
    let phone = json!({ "key": "fixture-pending-phone", "name": "Test phone", "kind": "phone", "code": "246810", "at": NOW });
    let laptop = json!({ "key": "fixture-pending-laptop", "name": "Test laptop", "kind": "computer", "code": "135790", "at": NOW });
    match which {
        "none" => vec![],
        "phone" => vec![phone],
        "computer" => vec![laptop],
        _ => vec![phone, laptop],
    }
}

#[derive(Debug, Default)]
pub struct Host {
    enabled: bool,
    fleet: bool,
    snapshot: Value,
    checked: i64,
    excluded: Vec<String>,
    migrated: Vec<String>,
    invites: u32,
    pending: Vec<Value>,
    fail: HashSet<String>,
}

impl Host {
    fn snapshot(members: Vec<Value>, requests: Vec<Value>) -> Value {
        json!({ "me": ME, "revision": 4, "members": members, "requests": requests })
    }

    fn view(&self, extra: Option<(String, i64)>) -> Value {
        let mut state = json!({
            "fleet": self.fleet.then_some(FLEET),
            "snapshot": if self.fleet { self.snapshot.clone() } else { Value::Null },
            "checked": self.checked,
            "excluded": self.excluded,
            "migrated": self.migrated,
        });
        if let Some((link, until)) = extra {
            state["link"] = json!(link);
            state["until"] = json!(until);
        }
        state
    }

    fn seed(&mut self, name: &str) {
        self.enabled = true;
        self.checked = NOW;
        self.fleet = name != "none";
        self.snapshot = match name {
            "member" => Host::snapshot(members(), vec![]),
            "requests" => Host::snapshot(members(), requests()),
            "pending" => json!({ "pending": true, "code": JOIN_CODE, "until": NOW + 8 * MINUTE }),
            "unavailable" => Value::Null,
            _ => Value::Null,
        };
    }

    fn list_mut(&mut self, key: &str) -> Option<&mut Vec<Value>> {
        self.snapshot.get_mut(key).and_then(Value::as_array_mut)
    }

    fn command(&mut self, action: &Value) -> anyhow::Result<Value> {
        let op = action.get("op").and_then(Value::as_str).unwrap_or_default().to_owned();
        if self.fail.remove(&op) {
            return Err(anyhow!("The fixture refused {op}."));
        }
        let text = |key: &str| action.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
        match op.as_str() {
            "local" | "read" => {}
            "create" => {
                if self.fleet {
                    return Err(anyhow!("Leave your current fleet first."));
                }
                self.fleet = true;
                self.snapshot = Host::snapshot(vec![me()], vec![]);
                self.checked = NOW;
            }
            "join" => {
                let link = text("link");
                if !link.starts_with("milagre://fleet?id=") || !link.contains("&invite=") {
                    return Err(anyhow!("Paste a Fleet invitation from Milagre."));
                }
                if self.fleet {
                    return Err(anyhow!("Leave your current fleet first."));
                }
                self.fleet = true;
                self.snapshot = json!({ "pending": true, "code": JOIN_CODE, "until": NOW + 10 * MINUTE });
                self.checked = NOW;
            }
            "invite" => {
                self.invites += 1;
                let link = format!("milagre://fleet?id={FLEET}&invite=fixture-invite-{}", self.invites);
                return Ok(self.view(Some((link, NOW + 10 * MINUTE))));
            }
            "allow" | "deny" => self.answer(action, op == "allow")?,
            "edit" => self.edit(action)?,
            "remove" => {
                let id = text("id");
                if let Some(members) = self.list_mut("members") {
                    members.retain(|member| member["id"] != id.as_str());
                }
            }
            "leave" | "forget" => {
                self.fleet = false;
                self.snapshot = Value::Null;
            }
            "exclude" => self.excluded = strings(action.get("excluded")),
            "migrate" => {
                let keys = action.get("keys").map(|keys| strings(Some(keys))).unwrap_or_default();
                self.migrated.extend(keys);
            }
            other => return Err(anyhow!("The fixture doesn't know the Fleet command {other}.")),
        }
        Ok(self.view(None))
    }

    fn answer(&mut self, action: &Value, allow: bool) -> anyhow::Result<()> {
        let id = action["id"].as_str().unwrap_or_default().to_owned();
        let requests = self.list_mut("requests").ok_or_else(|| anyhow!("Join a fleet first."))?;
        let at = requests.iter().position(|request| request["member"]["id"] == id.as_str() && request["code"] == action["code"]);
        let Some(at) = at else { return Err(anyhow!("That request is gone.")) };
        let request = requests.remove(at);
        if allow {
            let granted = permission(
                request["member"].as_object().cloned().unwrap_or_default(),
                action["role"].as_str().unwrap_or("member"),
                action["access"].as_str().unwrap_or("chats"),
                action["scope"].clone(),
            );
            if let Some(members) = self.list_mut("members") {
                members.push(granted);
            }
        }
        Ok(())
    }

    fn edit(&mut self, action: &Value) -> anyhow::Result<()> {
        let id = action["id"].as_str().unwrap_or_default().to_owned();
        if action["revision"] != self.snapshot["revision"] {
            return Err(anyhow!("The fleet changed. Review the new access and save again."));
        }
        let members = self.list_mut("members").ok_or_else(|| anyhow!("Join a fleet first."))?;
        let Some(member) = members.iter_mut().find(|member| member["id"] == id.as_str()) else {
            return Err(anyhow!("That device left the fleet."));
        };
        for key in ["access", "scope", "role"] {
            member[key] = action[key].clone();
        }
        Ok(())
    }
}

fn strings(value: Option<&Value>) -> Vec<String> {
    value.and_then(Value::as_array).map(|list| list.iter().filter_map(Value::as_str).map(str::to_owned).collect()).unwrap_or_default()
}

impl Handler for Host {
    fn call(&mut self, _computer: &str, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        match method {
            "fixture:fleet" => {
                self.seed(args.get(0).and_then(Value::as_str).unwrap_or("member"));
                Some(Ok(Value::Null))
            }
            "fixture:devices-pending" => {
                self.pending = pending_devices(args.get(0).and_then(Value::as_str).unwrap_or("both"));
                Some(Ok(Value::Null))
            }
            "fixture:fail-fleet" => {
                self.fail.extend(args.get(0).and_then(Value::as_str).map(str::to_owned));
                Some(Ok(Value::Null))
            }
            _ if !METHODS.contains(&method) => None,
            "fleet:setting" => {
                if let Some(enabled) = args.get(0).and_then(Value::as_bool) {
                    self.enabled = enabled;
                }
                Some(Ok(json!(self.enabled)))
            }
            "devices:pending" => Some(Ok(Value::Array(self.pending.clone()))),
            "devices:allow" | "devices:deny" => {
                let key = args.get(0).and_then(Value::as_str).unwrap_or_default();
                self.pending.retain(|device| device["key"] != key);
                Some(Ok(Value::Array(self.pending.clone())))
            }
            "fleet:connect" => Some(if args.get(0).and_then(Value::as_str) == Some("fixture-member-atlas") {
                Err(anyhow!("atlas isn't reachable right now."))
            } else {
                Ok(json!({ "id": HARBOR }))
            }),
            _ => Some(self.command(args.get(0).unwrap_or(&Value::Null))),
        }
    }
}
