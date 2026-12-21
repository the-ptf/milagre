//! The fixture's answers to Accounts' daemon methods (`accounts:*`, `limits:*`, `agent:cli-status`), kept in memory:
//! each computer's saved accounts, the Projects' and Links' choices, and the usage limit switches. Names and emails
//! are fixture ones.

use std::collections::BTreeMap;

use anyhow::anyhow;
use serde_json::{Value, json};

use super::Handler;
use crate::data::LOCAL;
use crate::data::fixture::HARBOR;

/// The sign-in link a Claude sign-in offers besides the browser.
pub const SIGN_IN_URL: &str = "https://example.com/oauth/authorize";

#[derive(Debug)]
pub struct Host {
    /// Each computer's `AccountsSnapshot`.
    computers: BTreeMap<String, Value>,
    /// `scopeKey` to provider to the chosen account id.
    assigned: BTreeMap<String, BTreeMap<String, String>>,
    auto_switch: bool,
    resume_at_reset: bool,
    antigravity: &'static str,
    added: usize,
    failing: Vec<String>,
    /// What `agent:provider-updates` answers (`fixture:cli-updates` sets it).
    cli_updates: Value,
    /// What `agent:cli-status` answers instead of the usual list (`fixture:cli-status` sets it).
    cli_status: Option<Value>,
}

fn account(id: &str, label: &str, email: Option<&str>, plan: Option<&str>, state: &str) -> Value {
    let mut account = json!({ "id": id, "label": label, "state": state });
    if let Some(email) = email {
        account["email"] = json!(email);
    }
    if let Some(plan) = plan {
        account["plan"] = json!(plan);
    }
    account
}

fn local_accounts() -> Value {
    json!({ "providers": [
        { "provider": "codex", "installed": true, "selectedId": "default", "accounts": [
            account("default", "Codex CLI", Some("work@example.com"), Some("business"), "ready"),
            account("personal", "Personal", Some("personal@example.com"), Some("plus"), "ready"),
        ] },
        { "provider": "claude", "installed": true, "selectedId": "default", "accounts": [
            account("default", "Claude Code", Some("work@example.com"), Some("team"), "ready"),
            account("side", "Side project", None, None, "signed-out"),
        ] },
        { "provider": "antigravity", "installed": true, "selectedId": "default", "accounts": [
            account("default", "Antigravity", Some("work@example.com"), None, "ready"),
        ] },
        { "provider": "kiro", "installed": true, "selectedId": "default", "accounts": [
            account("default", "kiro-cli", None, None, "unknown"),
        ] },
        { "provider": "pi", "installed": false, "selectedId": "default", "accounts": [] },
    ] })
}

fn remote_accounts() -> Value {
    json!({ "providers": [
        { "provider": "claude", "installed": true, "selectedId": "default", "accounts": [
            account("default", "Claude Code", Some("work@example.com"), Some("max"), "ready"),
        ] },
        { "provider": "antigravity", "installed": false, "selectedId": "default", "accounts": [
            account("default", "Antigravity", None, None, "unknown"),
        ] },
    ] })
}

/// The Projects and Links this computer keeps accounts for, as `accounts:scopes` lists them.
fn scopes() -> Value {
    json!([
        { "key": "/fixture/milagre-ade", "name": "milagre-ade", "kind": "project",
          "projects": [{ "id": "p1", "path": "/fixture/milagre-ade", "name": "milagre-ade" }] },
        { "key": "link:web", "name": "Web stack", "kind": "link",
          "projects": [
            { "id": "p2", "path": "/fixture/site", "name": "site" },
            { "id": "p3", "path": "/fixture/fieldnotes", "name": "fieldnotes" },
          ] },
        { "key": "/fixture/fieldnotes", "name": "fieldnotes", "kind": "project",
          "projects": [{ "id": "p3", "path": "/fixture/fieldnotes", "name": "fieldnotes" }] },
        { "key": "/fixture/chats", "name": "Chats", "kind": "project", "chatsHome": true,
          "projects": [{ "id": "p4", "path": "/fixture/chats", "name": "Chats" }] },
    ])
}

impl Default for Host {
    fn default() -> Self {
        let mut computers = BTreeMap::new();
        computers.insert(LOCAL.to_string(), local_accounts());
        computers.insert(HARBOR.to_string(), remote_accounts());
        let mut assigned = BTreeMap::new();
        assigned.insert("/fixture/fieldnotes".to_string(), BTreeMap::from([("codex".to_string(), "personal".to_string())]));
        Host {
            computers,
            assigned,
            auto_switch: false,
            resume_at_reset: false,
            antigravity: "outdated",
            added: 0,
            failing: Vec::new(),
            cli_updates: json!([]),
            cli_status: None,
        }
    }
}

fn arg(args: &Value, i: usize) -> &str {
    args.get(i).and_then(Value::as_str).unwrap_or_default()
}

impl Host {
    fn snapshot(&mut self, computer: &str) -> anyhow::Result<&mut Value> {
        self.computers.get_mut(computer).ok_or_else(|| anyhow!("Could not reach {computer}."))
    }

    fn group<'a>(snapshot: &'a mut Value, provider: &str) -> anyhow::Result<&'a mut Value> {
        snapshot["providers"]
            .as_array_mut()
            .and_then(|groups| groups.iter_mut().find(|group| group["provider"] == provider))
            .ok_or_else(|| anyhow!("{provider} isn't set up on this computer."))
    }

    fn account<'a>(group: &'a mut Value, id: &str) -> anyhow::Result<&'a mut Value> {
        group["accounts"]
            .as_array_mut()
            .and_then(|accounts| accounts.iter_mut().find(|account| account["id"] == id))
            .ok_or_else(|| anyhow!("That account isn't saved on this computer."))
    }

    fn act(&mut self, computer: &str, action: &str, args: &Value) -> anyhow::Result<Value> {
        let (provider, value) = (arg(args, 0), arg(args, 1));
        let added = self.added + 1;
        let snapshot = self.snapshot(computer)?;
        let group = Self::group(snapshot, provider)?;
        match action {
            "add" => {
                let label = value.trim();
                if label.is_empty() {
                    return Err(anyhow!("Name the account first."));
                }
                let mut new = account(&format!("added-{added}"), label, None, None, "signing-in");
                new["signInUrl"] = json!(SIGN_IN_URL);
                if let Some(accounts) = group["accounts"].as_array_mut() {
                    accounts.push(new);
                }
                self.added = added;
            }
            "select" => group["selectedId"] = json!(value),
            "login" => {
                let account = Self::account(group, value)?;
                account["state"] = json!("signing-in");
                account["signInUrl"] = json!(SIGN_IN_URL);
            }
            "cancel" => {
                let account = Self::account(group, value)?;
                account["state"] = json!("signed-out");
                if let Some(account) = account.as_object_mut() {
                    account.remove("signInUrl");
                }
            }
            "remove" => {
                if group["selectedId"] == value {
                    group["selectedId"] = json!("default");
                }
                if let Some(accounts) = group["accounts"].as_array_mut() {
                    accounts.retain(|account| account["id"] != value);
                }
            }
            _ => return Err(anyhow!("This computer doesn't know accounts:{action}.")),
        }
        Ok(self.snapshot(computer)?.clone())
    }

    fn code(&mut self, computer: &str, args: &Value) -> anyhow::Result<Value> {
        let (provider, id, code) = (arg(args, 0), arg(args, 1), arg(args, 2));
        if code.trim() == "wrong" {
            return Err(anyhow!("That code didn't work. Copy it again from the sign-in page."));
        }
        let snapshot = self.snapshot(computer)?;
        let account = Self::account(Self::group(snapshot, provider)?, id)?;
        account["state"] = json!("ready");
        account["email"] = json!("added@example.com");
        if let Some(account) = account.as_object_mut() {
            account.remove("signInUrl");
        }
        Ok(snapshot.clone())
    }

    fn scopes(&self) -> Value {
        let mut all = scopes();
        for scope in all.as_array_mut().into_iter().flatten() {
            if let Some(chosen) = scope["key"].as_str().and_then(|key| self.assigned.get(key)).filter(|chosen| !chosen.is_empty()) {
                scope["accounts"] = json!(chosen);
            }
        }
        all
    }

    fn rename(&mut self, computer: &str, args: &Value) -> anyhow::Result<Value> {
        let (provider, id, label) = (arg(args, 0), arg(args, 1), arg(args, 2).trim());
        let original = if computer == LOCAL { local_accounts() } else { remote_accounts() };
        let built_in = Self::group(&mut original.clone(), provider)
            .ok()
            .and_then(|group| Self::account(group, id).ok().and_then(|account| account["label"].as_str().map(str::to_owned)));
        let snapshot = self.snapshot(computer)?;
        let account = Self::account(Self::group(snapshot, provider)?, id)?;
        match (label.is_empty(), account.as_object_mut()) {
            (false, Some(account)) => {
                account.insert("label".into(), json!(label));
                if id == "default" {
                    account.insert("renamed".into(), json!(true));
                }
            }
            (true, Some(account)) => {
                account.remove("renamed");
                if let Some(built_in) = built_in {
                    account.insert("label".into(), json!(built_in));
                }
            }
            _ => {}
        }
        Ok(snapshot.clone())
    }

    fn scope(&self, key: &str) -> anyhow::Result<Value> {
        if !scopes().as_array().is_some_and(|all| all.iter().any(|scope| scope["key"] == key)) {
            return Err(anyhow!("No Project or Link has the key {key}."));
        }
        let local = self.computers.get(LOCAL).cloned().unwrap_or_default();
        let chosen = self.assigned.get(key);
        let providers: Vec<Value> = local["providers"]
            .as_array()
            .map(|groups| {
                groups
                    .iter()
                    .filter(|group| group["installed"] != false)
                    .map(|group| {
                        let provider = group["provider"].as_str().unwrap_or_default();
                        let default = group["selectedId"].clone();
                        let assigned = chosen.and_then(|chosen| chosen.get(provider)).cloned();
                        let mut accounts = group["accounts"].as_array().cloned().unwrap_or_default();
                        if let Some(id) = &assigned
                            && !accounts.iter().any(|account| account["id"] == id.as_str())
                        {
                            accounts.push(json!({ "id": id, "label": id, "state": "unknown", "missing": true }));
                        }
                        json!({
                            "provider": provider,
                            "accountId": assigned,
                            "effectiveId": assigned.map_or(default.clone(), Value::from),
                            "defaultId": default,
                            "accounts": accounts,
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();
        Ok(json!({ "scopeKey": key, "providers": providers }))
    }

    fn assign(&mut self, args: &Value) -> anyhow::Result<Value> {
        let (key, provider) = (arg(args, 0), arg(args, 1));
        let chosen = self.assigned.entry(key.into()).or_default();
        match args.get(2).and_then(Value::as_str) {
            Some(id) => chosen.insert(provider.into(), id.into()),
            None => chosen.remove(provider),
        };
        self.scope(key)
    }

    fn answer(&mut self, computer: &str, method: &str, args: &Value) -> anyhow::Result<Value> {
        if method.starts_with("limits:") {
            self.snapshot(computer)?;
        }
        match method {
            "accounts:list" => Ok(self.snapshot(computer)?.clone()),
            "accounts:code" => self.code(computer, args),
            "accounts:rename" => self.rename(computer, args),
            "accounts:scopes" => Ok(self.scopes()),
            "accounts:scope" => self.scope(arg(args, 0)),
            "accounts:assign" => self.assign(args),
            "limits:auto-switch:read" => Ok(json!({ "autoSwitch": self.auto_switch })),
            "limits:auto-switch:save" => {
                self.auto_switch = args.get(0) == Some(&Value::Bool(true));
                Ok(json!({ "autoSwitch": self.auto_switch }))
            }
            "limits:resume-at-reset:read" => Ok(json!({ "resumeAtReset": self.resume_at_reset })),
            "limits:resume-at-reset:save" => {
                self.resume_at_reset = args.get(0) == Some(&Value::Bool(true));
                Ok(json!({ "resumeAtReset": self.resume_at_reset }))
            }
            "agent:provider-updates" => Ok(self.cli_updates.clone()),
            "agent:install-offer" => {
                let provider = arg(args, 0);
                self.cli_updates.as_array_mut().into_iter().for_each(|list| list.retain(|item| item["provider"] != provider));
                Ok(json!({ "ok": true, "version": arg(args, 1) }))
            }
            "agent:update-cli" => {
                let provider = arg(args, 0);
                self.cli_updates.as_array_mut().into_iter().for_each(|list| list.retain(|item| item["provider"] != provider));
                if let Some(status) = self.cli_status.as_mut().and_then(|status| status.get_mut(provider)) {
                    *status = json!({ "state": "ready" });
                }
                Ok(json!({ "ok": true }))
            }
            "agent:cli-status" if self.cli_status.is_some() => Ok(self.cli_status.clone().unwrap_or_default()),
            "agent:cli-status" => Ok(json!({
                "claude": { "state": "ready" },
                "codex": { "state": "ready" },
                "antigravity": { "state": if computer == LOCAL { self.antigravity } else { "missing" } },
                "kiro": { "state": "ready" },
                "grok": { "state": "ready" },
                "opencode": { "state": "ready" },
                "pi": { "state": "ready" },
            })),
            _ => match method.strip_prefix("accounts:") {
                Some(action) => self.act(computer, action, args),
                None => Err(anyhow!("This computer doesn't know {method}.")),
            },
        }
    }
}

fn mine(method: &str) -> bool {
    method.starts_with("accounts:")
        || method.starts_with("limits:")
        || matches!(method, "agent:cli-status" | "agent:provider-updates" | "agent:update-cli" | "agent:install-offer")
}

impl Handler for Host {
    fn call(&mut self, computer: &str, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        if method == "fixture:cli-status" {
            self.cli_status = args.get(0).cloned();
            return Some(Ok(Value::Null));
        }
        if method == "fixture:cli-updates" {
            self.cli_updates = args.get(0).cloned().unwrap_or_else(|| json!([]));
            return Some(Ok(Value::Null));
        }
        if method == "fixture:fail" {
            let failed = args.get(0).and_then(Value::as_str).filter(|m| mine(m))?;
            self.failing.push(failed.into());
            return Some(Ok(Value::Null));
        }
        if !mine(method) {
            return None;
        }
        if self.failing.iter().any(|failing| failing == method) {
            return Some(Err(anyhow!("The host didn't answer.")));
        }
        Some(self.answer(computer, method, args))
    }
}
