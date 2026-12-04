//! The fixture's answers to Phone & sharing's daemon methods (`phone:*`, `devices:*`, `simlock:*`, `baguette:*`),
//! kept in memory: phone access on through the relay with a pairing window open, two phones and a computer paired,
//! Baguette installed and Simlock off. The pairing links carry a fake token. `fixture:fail-phone [method]` makes the
//! next call of `method` fail, for the error states.

use std::collections::HashSet;

use anyhow::anyhow;
use serde_json::{Map, Value, json};

use super::Handler;
use crate::data::fixture::NOW;

const MINUTE: i64 = 60_000;
/// How long the pairing window stays open (`PAIRING_WINDOW_MS`).
const PAIRING_WINDOW: i64 = 10 * MINUTE;

/// The link the fixture's code carries: a fake host and token, never a real one.
pub fn pairing_link(generation: u32) -> String {
    format!("milagre://pair?relay=wss%3A%2F%2Frelay.example.com&host=fixture-host&token=fixture-token-{generation}")
}

fn private_link(generation: u32) -> String {
    format!("milagre://pair?relay=ws%3A%2F%2F192.168.1.20%3A8797&host=fixture-host&token=fixture-token-{generation}")
}

const METHODS: [&str; 12] = [
    "phone:status",
    "phone:set-enabled",
    "phone:set-lan",
    "phone:open-pairing",
    "phone:reset",
    "devices:list",
    "devices:remove",
    "devices:acknowledge",
    "baguette:status",
    "simlock:settings:read",
    "simlock:settings:save",
    "simlock:identity",
];

#[derive(Debug)]
struct Device {
    key: &'static str,
    kind: &'static str,
    name: &'static str,
    last_seen: Option<i64>,
    is_new: bool,
    route: Option<&'static str>,
}

#[derive(Debug)]
pub struct Host {
    enabled: bool,
    lan: bool,
    pairing_until: i64,
    generation: u32,
    devices: Vec<Device>,
    simlock: Map<String, Value>,
    fail: HashSet<String>,
}

impl Default for Host {
    fn default() -> Self {
        let simlock = json!({
            "enabled": false,
            "gatewayUrl": "",
            "savedGatewayUrl": "",
            "hasToken": false,
            "tokenSource": null,
            "detected": null,
            "maxLeases": 2,
            "maxLeaseMinutes": 60,
        });
        Host {
            enabled: true,
            lan: true,
            pairing_until: NOW + 7 * MINUTE,
            generation: 1,
            devices: vec![
                Device {
                    key: "fixture-iphone",
                    kind: "phone",
                    name: "Fixture iPhone",
                    last_seen: Some(NOW - MINUTE),
                    is_new: true,
                    route: Some("relay"),
                },
                Device {
                    key: "test-ipad",
                    kind: "phone",
                    name: "Test iPad",
                    last_seen: Some(NOW - 3 * 60 * MINUTE),
                    is_new: false,
                    route: None,
                },
                Device {
                    key: "deer-studio",
                    kind: "computer",
                    name: "deer-studio",
                    last_seen: Some(NOW),
                    is_new: false,
                    route: Some("lan"),
                },
            ],
            simlock: simlock.as_object().cloned().unwrap_or_default(),
            fail: HashSet::new(),
        }
    }
}

impl Host {
    fn status(&self) -> Value {
        if !self.enabled {
            return json!({ "enabled": false, "state": "off", "remote": "relay", "relay": "connecting", "pairingUntil": self.pairing_until, "lan": { "enabled": self.lan, "addresses": [] } });
        }
        let link = pairing_link(self.generation);
        json!({
            "enabled": true,
            "state": "on",
            "remote": "relay",
            "relay": "online",
            "pairingUntil": self.pairing_until,
            "pairedPhones": self.devices.iter().filter(|d| d.kind == "phone").count(),
            "lan": { "enabled": self.lan, "addresses": if self.lan { json!(["192.168.1.20"]) } else { json!([]) } },
            "localUrl": "http://127.0.0.1:8797",
            "pairingLink": link,
            "computerLink": link,
            "qrSvg": "<svg xmlns=\"http://www.w3.org/2000/svg\"/>",
            "pairingOptions": [
                { "id": "automatic", "label": "Automatic", "link": link },
                { "id": "private", "label": "LAN or Tailscale only", "link": private_link(self.generation), "qrSvg": "<svg xmlns=\"http://www.w3.org/2000/svg\"/>" },
            ],
        })
    }

    fn devices(&self) -> Value {
        Value::Array(
            self.devices
                .iter()
                .map(|d| json!({ "key": d.key, "kind": d.kind, "name": d.name, "lastSeen": d.last_seen, "isNew": d.is_new, "route": d.route }))
                .collect(),
        )
    }

    fn simlock_save(&mut self, patch: &Value) -> Value {
        for key in ["enabled", "maxLeases", "maxLeaseMinutes"] {
            if let Some(value) = patch.get(key) {
                self.simlock.insert(key.into(), value.clone());
            }
        }
        if let Some(url) = patch.get("gatewayUrl").and_then(Value::as_str) {
            self.simlock.insert("savedGatewayUrl".into(), json!(url));
            self.simlock.insert("gatewayUrl".into(), json!(url));
        }
        if let Some(token) = patch.get("agentToken").and_then(Value::as_str) {
            let saved = !token.is_empty();
            self.simlock.insert("hasToken".into(), json!(saved));
            self.simlock.insert("tokenSource".into(), if saved { json!("settings") } else { Value::Null });
        }
        Value::Object(self.simlock.clone())
    }

    fn answer(&mut self, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        let arg = |i: usize| args.get(i).cloned().unwrap_or(Value::Null);
        let answer = match method {
            "phone:status" => self.status(),
            "phone:set-enabled" => {
                self.enabled = arg(0) == Value::Bool(true);
                self.status()
            }
            "phone:set-lan" => {
                self.lan = arg(0) == Value::Bool(true);
                self.status()
            }
            "phone:open-pairing" => {
                self.pairing_until = NOW + PAIRING_WINDOW;
                self.status()
            }
            "phone:reset" => {
                self.generation += 1;
                self.devices.clear();
                self.status()
            }
            "devices:list" => self.devices(),
            "devices:remove" => {
                let key = arg(0);
                self.devices.retain(|d| Some(d.key) != key.as_str());
                self.devices()
            }
            "devices:acknowledge" => {
                let keys: Vec<String> = arg(0).as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned).collect();
                for device in &mut self.devices {
                    if keys.iter().any(|key| key == device.key) {
                        device.is_new = false;
                    }
                }
                Value::Null
            }
            "baguette:status" => {
                json!({ "found": true, "path": "/opt/homebrew/bin/baguette", "version": "0.4.2", "supported": true, "minVersion": "0.4.0", "serving": false })
            }
            "simlock:settings:read" => Value::Object(self.simlock.clone()),
            "simlock:settings:save" => self.simlock_save(&arg(0)),
            "simlock:identity" => {
                let url = arg(0).get("gatewayUrl").and_then(Value::as_str).map(str::to_owned);
                let url = url.unwrap_or_else(|| self.simlock.get("gatewayUrl").and_then(Value::as_str).unwrap_or_default().to_owned());
                if url.is_empty() {
                    return Some(Err(anyhow!("No Simlock gateway found. Enter its address.")));
                }
                json!({ "name": "fixture-agent", "role": "agent", "gatewayUrl": url })
            }
            _ => return None,
        };
        Some(Ok(answer))
    }
}

impl Handler for Host {
    fn call(&mut self, computer: &str, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        let _ = computer;
        if method == "fixture:fail-phone" {
            self.fail.extend(args.get(0).and_then(Value::as_str).map(str::to_owned));
            return Some(Ok(Value::Null));
        }
        if !METHODS.contains(&method) {
            return None;
        }
        if self.fail.remove(method) {
            return Some(Err(anyhow!("The fixture refused {method}.")));
        }
        self.answer(method, args)
    }
}
