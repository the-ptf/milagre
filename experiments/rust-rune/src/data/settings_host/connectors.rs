//! The fixture's answers to Connectors' daemon methods (`connectors:*`, `email:*`, `linear:*`, `mcp:*`,
//! `local-mcp:*`), kept in memory. Like the daemon, summaries carry header and variable names, never their values.

use anyhow::anyhow;
use serde_json::{Value, json};

use super::Handler;

fn accounts() -> Value {
    json!([
        { "provider": "claude", "accountId": "acc-work", "label": "Work" },
        { "provider": "codex", "accountId": "acc-personal", "label": "Personal" },
    ])
}

fn connectors() -> Vec<Value> {
    vec![
        json!({
            "id": "linear", "name": "Linear", "kind": "linear", "url": "", "state": "connected", "tools": 24,
            "workspaces": ["Acme"], "workspaceAccess": [{ "id": "acme", "name": "Acme", "off": [] }], "off": [],
        }),
        json!({
            "id": "email", "name": "Email", "kind": "email", "url": "", "state": "connected", "tools": 3, "off": [],
            "mailboxes": [{ "address": "work@example.com", "host": "imap.example.com", "port": 993 }],
        }),
        json!({ "id": "github", "name": "GitHub", "kind": "url", "url": "https://api.githubcopilot.com/mcp/", "state": "connected", "tools": 41, "headers": ["Authorization"], "off": ["codex:acc-personal"] }),
        json!({ "id": "notion", "name": "Notion", "kind": "url", "url": "https://mcp.notion.com/mcp", "state": "needs-sign-in", "off": [] }),
        json!({ "id": "sentry", "name": "Sentry", "kind": "url", "url": "https://mcp.sentry.dev/mcp", "state": "failed", "problem": "Couldn't reach mcp.sentry.dev.", "off": [] }),
    ]
}

fn server(name: &str, transport: &str, scope: &str, state: &str, tools: u64, detail: &str) -> Value {
    json!({ "name": name, "transport": transport, "scope": scope, "state": state, "tools": tools, "detail": detail })
}

fn servers() -> Vec<Value> {
    vec![
        server("playwright", "command", "user", "connected", 21, "npx @playwright/mcp"),
        server("figma", "url", "user", "needs-sign-in", 0, "https://mcp.figma.com/mcp"),
        server("context7", "url", "project", "connected", 2, "https://mcp.context7.com/mcp"),
        server("plugin:engineering:datadog", "url", "plugin", "connected", 12, "https://mcp.datadoghq.com/mcp"),
    ]
}

fn local_status() -> Value {
    json!({
        "url": "http://127.0.0.1:47617/mcp",
        "clients": [
            {
                "id": "claude", "label": "Claude Code", "configPath": "~/.claude.json", "enabled": true, "state": "configured",
                "connection": {
                    "id": "conn-claude", "label": "Claude Code", "revision": 1, "createdAt": "2026-11-20T10:00:00Z", "clientId": "claude",
                    "grants": {
                        "projects": { "projectPaths": "*", "capabilities": ["read"] },
                        "worktrees": { "projectPaths": "*", "capabilities": ["read", "create"] },
                        "chats": { "projectPaths": "*", "capabilities": ["read", "create", "start"] },
                        "connectors": { "ids": "*", "capabilities": ["use"] },
                    },
                },
            },
            { "id": "codex", "label": "Codex", "configPath": "~/.codex/config.toml", "enabled": false, "state": "off" },
            { "id": "cursor", "label": "Cursor", "configPath": "~/.cursor/mcp.json", "enabled": false, "state": "unavailable", "problem": "Cursor isn't installed on this computer." },
        ],
        "connections": [
            {
                "id": "conn-raycast", "label": "Raycast", "revision": 2, "createdAt": "2026-11-21T09:00:00Z",
                "grants": { "projects": { "projectPaths": ["/Users/you/Code/milagre"], "capabilities": ["read"] }, "chats": { "projectPaths": ["/Users/you/Code/milagre"], "capabilities": ["read", "create", "start"] } },
            },
        ],
        "groups": [{ "id": "designs", "enabled": true }],
        "projects": [
            { "id": "p1", "name": "milagre", "path": "/Users/you/Code/milagre" },
            { "id": "p2", "name": "website", "path": "/Users/you/Code/website" },
        ],
    })
}

#[derive(Debug)]
pub struct Host {
    connectors: Vec<Value>,
    moved: Vec<String>,
    linear_enabled: bool,
    move_to_started: bool,
    linear_connected: bool,
    servers: Vec<(String, Vec<Value>)>,
    local: Value,
    next: u64,
}

impl Default for Host {
    fn default() -> Host {
        Host {
            connectors: connectors(),
            moved: vec!["playwright-cloud".into()],
            linear_enabled: true,
            move_to_started: true,
            linear_connected: true,
            servers: vec![("claude:acc-work".into(), servers()), ("codex:acc-personal".into(), servers())],
            local: local_status(),
            next: 0,
        }
    }
}

fn arg(args: &Value, i: usize) -> &str {
    args.get(i).and_then(Value::as_str).unwrap_or_default()
}

fn credential(connection: &Value, n: u64) -> Value {
    json!({ "connection": connection, "url": "http://127.0.0.1:47617/mcp", "token": format!("fixture-credential-{n:04}") })
}

impl Host {
    fn find(&mut self, id: &str) -> anyhow::Result<&mut Value> {
        self.connectors.iter_mut().find(|c| c["id"] == id).ok_or_else(|| anyhow!("No connector named {id}."))
    }

    fn set(&mut self, id: &str, key: &str, value: Value) -> anyhow::Result<Value> {
        self.find(id)?[key] = value;
        Ok(Value::Null)
    }

    fn access(&mut self, args: &Value) -> anyhow::Result<Value> {
        let key = format!("{}:{}", arg(args, 1), arg(args, 2));
        let on = args.get(3).and_then(Value::as_bool).unwrap_or(true);
        let workspace = args.get(4).and_then(Value::as_str).map(str::to_string);
        let connector = self.find(arg(args, 0))?;
        let off = match workspace {
            Some(w) => connector["workspaceAccess"]
                .as_array_mut()
                .and_then(|g| g.iter_mut().find(|g| g["id"] == w.as_str()))
                .map(|g| &mut g["off"]),
            None => Some(&mut connector["off"]),
        };
        let Some(off) = off else { return Err(anyhow!("No workspace by that id.")) };
        let mut list: Vec<Value> = off.as_array().cloned().unwrap_or_default();
        list.retain(|k| *k != key.as_str());
        if !on {
            list.push(json!(key));
        }
        *off = json!(list);
        Ok(Value::Null)
    }

    fn add(&mut self, input: &Value) -> anyhow::Result<Value> {
        let name = input["name"].as_str().unwrap_or_default().trim().to_string();
        if name.is_empty() {
            return Err(anyhow!("Give the connector a name."));
        }
        let id = name.to_lowercase().replace(' ', "-");
        if self.connectors.iter().any(|c| c["id"] == id.as_str()) {
            return Err(anyhow!("A connector named {name} already exists."));
        }
        let names =
            |key: &str| input.get(key).and_then(Value::as_object).map(|m| m.keys().cloned().collect::<Vec<_>>()).unwrap_or_default();
        let command = input.get("command").and_then(Value::as_str);
        let summary = json!({
            "id": id, "name": name, "kind": if command.is_some() { "command" } else { "url" },
            "url": input.get("url").and_then(Value::as_str).unwrap_or_default(), "command": command,
            "args": input.get("args").cloned().unwrap_or_else(|| json!([])), "headers": names("headers"), "env": names("env"),
            "clientId": input.get("clientId"), "off": [],
            "state": if command.is_some() || !names("headers").is_empty() { "connected" } else { "needs-sign-in" }, "tools": 0,
        });
        self.connectors.push(summary.clone());
        Ok(summary)
    }

    fn email(&mut self, input: &Value) -> anyhow::Result<Value> {
        let address = input["address"].as_str().unwrap_or_default().trim().to_string();
        if !address.contains('@') {
            return Err(anyhow!("Enter the mailbox's full address."));
        }
        if input["password"].as_str().unwrap_or_default().is_empty() {
            return Err(anyhow!("Enter the app password for {address}."));
        }
        let host = input
            .get("host")
            .and_then(Value::as_str)
            .map_or_else(|| format!("imap.{}", address.split('@').nth(1).unwrap_or_default()), str::to_string);
        let port = input.get("port").and_then(Value::as_u64).unwrap_or(993);
        let mailbox = json!({ "address": address, "host": host, "port": port });
        match self.connectors.iter_mut().find(|c| c["kind"] == "email") {
            Some(c) => {
                if let Some(list) = c["mailboxes"].as_array_mut() {
                    list.retain(|m| m["address"] != address.as_str());
                    list.push(mailbox);
                }
            }
            None => self.connectors.push(json!({ "id": "email", "name": "Email", "kind": "email", "url": "", "state": "connected", "tools": 3, "off": [], "mailboxes": [mailbox] })),
        }
        Ok(Value::Null)
    }

    fn mcp(&mut self, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        Some(match method {
            "mcp:accounts" => Ok(accounts()),
            "mcp:check" => {
                let key = format!("{}:{}", arg(args, 0), arg(args, 1));
                Ok(json!({ "servers": self.servers.iter().find(|(k, _)| *k == key).map(|(_, s)| s.clone()).unwrap_or_default() }))
            }
            "mcp:toggle" => {
                let key = format!("{}:{}", arg(args, 0), arg(args, 1));
                let on = args.get(3).and_then(Value::as_bool).unwrap_or(true);
                if let Some(s) = self
                    .servers
                    .iter_mut()
                    .find(|(k, _)| *k == key)
                    .and_then(|(_, list)| list.iter_mut().find(|s| s["name"] == arg(args, 2)))
                {
                    s["state"] = json!(if on { "connected" } else { "disabled" });
                }
                Ok(Value::Null)
            }
            "mcp:signIn" => {
                for (_, list) in &mut self.servers {
                    for s in list.iter_mut().filter(|s| s["name"] == arg(args, 0)) {
                        s["state"] = json!("connected");
                        s["tools"] = json!(8);
                    }
                }
                Ok(Value::Null)
            }
            "mcp:cancelSignIn" => Ok(Value::Null),
            _ => return None,
        })
    }

    fn linear(&mut self, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        Some(match method {
            "linear:enabled:read" => Ok(json!({ "enabled": self.linear_enabled, "moveToStarted": self.move_to_started })),
            "linear:enabled:save" => {
                self.linear_enabled = args.get(0).and_then(Value::as_bool).unwrap_or(false);
                Ok(Value::Null)
            }
            "linear:move-to-started:save" => {
                self.move_to_started = args.get(0).and_then(Value::as_bool).unwrap_or(true);
                Ok(Value::Null)
            }
            "linear:status" if self.linear_connected => Ok(json!({
                "connected": true,
                "workspaces": [{ "id": "acme", "organization": { "name": "Acme", "urlKey": "acme" }, "viewer": { "name": "Alex" }, "canWrite": true }],
            })),
            "linear:status" => Ok(json!({ "connected": false, "workspaces": [] })),
            "linear:connect" => {
                self.linear_connected = true;
                Ok(Value::Null)
            }
            "linear:disconnect" => {
                self.linear_connected = false;
                Ok(Value::Null)
            }
            _ => return None,
        })
    }

    fn local(&mut self, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        self.next += 1;
        let n = self.next;
        Some(match method {
            "local-mcp:status" => Ok(self.local.clone()),
            "local-mcp:create" => {
                let mut connection = args.get(0).cloned().unwrap_or_default();
                connection["id"] = json!(format!("conn-{n}"));
                connection["revision"] = json!(1);
                connection["createdAt"] = json!("2026-12-04T09:00:00Z");
                if let Some(list) = self.local["connections"].as_array_mut() {
                    list.push(connection.clone());
                }
                Ok(credential(&connection, n))
            }
            "local-mcp:rotate" => match self.local["connections"].as_array().and_then(|l| l.iter().find(|c| c["id"] == arg(args, 0))) {
                Some(c) => Ok(credential(c, n)),
                None => Err(anyhow!("No connection by that id.")),
            },
            "local-mcp:revoke" | "local-mcp:update" => {
                let Some(c) = self.local["connections"].as_array_mut().and_then(|l| l.iter_mut().find(|c| c["id"] == arg(args, 0))) else {
                    return Some(Err(anyhow!("No connection by that id.")));
                };
                if method == "local-mcp:revoke" {
                    c["revokedAt"] = json!("2026-12-04T09:00:00Z");
                } else {
                    c["grants"] = args[1]["grants"].clone();
                }
                Ok(c.clone())
            }
            "local-mcp:enableClient" | "local-mcp:disableClient" => {
                let enable = method == "local-mcp:enableClient";
                let Some(c) = self.local["clients"].as_array_mut().and_then(|l| l.iter_mut().find(|c| c["id"] == arg(args, 0))) else {
                    return Some(Err(anyhow!("No client by that id.")));
                };
                c["enabled"] = json!(enable);
                c["state"] = json!(if enable { "configured" } else { "off" });
                if enable {
                    let mut connection = args[1].clone();
                    connection["id"] = json!(format!("conn-{n}"));
                    connection["clientId"] = c["id"].clone();
                    c["connection"] = connection;
                }
                Ok(c.clone())
            }
            _ => return None,
        })
    }
}

impl Handler for Host {
    fn call(&mut self, _computer: &str, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        if method.starts_with("mcp:") {
            return self.mcp(method, args);
        }
        if method.starts_with("linear:") {
            return self.linear(method, args);
        }
        if method.starts_with("local-mcp:") {
            return self.local(method, args);
        }
        Some(match method {
            "connectors:list" => {
                for c in self.connectors.iter_mut().filter(|c| c["kind"] == "email") {
                    let addresses: Vec<Value> = c["mailboxes"].as_array().into_iter().flatten().map(|m| m["address"].clone()).collect();
                    c["workspaces"] = json!(addresses);
                }
                Ok(json!(self.connectors))
            }
            "connectors:movable" => Ok(json!([{ "name": "playwright", "url": "https://mcp.playwright.dev/mcp" }])),
            "connectors:moved" => Ok(json!(self.moved)),
            "connectors:dismiss-moved" => {
                self.moved.clear();
                Ok(Value::Null)
            }
            "connectors:add" => self.add(&args[0]),
            "connectors:update" => {
                let patch = args[1].clone();
                self.find(arg(args, 0)).map(|c| {
                    for key in ["name", "clientId", "command", "args"] {
                        if let Some(v) = patch.get(key) {
                            c[key] = v.clone();
                        }
                    }
                    c.clone()
                })
            }
            "connectors:remove" => {
                let id = arg(args, 0);
                if id == "email" {
                    self.connectors.retain(|c| c["kind"] != "email");
                } else {
                    self.connectors.retain(|c| c["id"] != id);
                }
                Ok(Value::Null)
            }
            "connectors:sign-in" | "connectors:check" => {
                let id = arg(args, 0).to_string();
                self.set(&id, "state", json!("connected")).and_then(|_| self.set(&id, "tools", json!(12)))
            }
            "connectors:sign-out" => self.set(arg(args, 0), "state", json!("needs-sign-in")),
            "connectors:cancel-sign-in" => Ok(Value::Null),
            "connectors:access" => self.access(args),
            "connectors:move" => {
                let name = arg(args, 0).to_string();
                self.add(&json!({ "name": name, "url": "https://mcp.playwright.dev/mcp", "headers": {} })).map(|_| Value::Null)
            }
            "email:connect" => self.email(&args[0]),
            "email:disconnect" => {
                let address = arg(args, 0).to_string();
                if let Some(c) = self.connectors.iter_mut().find(|c| c["kind"] == "email")
                    && let Some(list) = c["mailboxes"].as_array_mut()
                {
                    list.retain(|m| m["address"] != address.as_str());
                }
                Ok(Value::Null)
            }
            _ => return None,
        })
    }
}
