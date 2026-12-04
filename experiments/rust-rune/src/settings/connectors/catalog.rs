//! The Add connector catalog (`connector-catalog.ts`, generated into `catalog.json`) and the words a connector's row
//! and drawer use (`connectors.ts`). Brand marks are `assets/logos/connector-<id>.svg`, from simple-icons (CC0).

use std::sync::OnceLock;

use serde_json::{Map, Value, json};

use super::{Account, Connector};
use crate::workspace::chat::composer::catalog::provider_name;

/// A command preset's environment variable.
#[derive(Clone, Debug)]
pub struct EnvField {
    pub name: String,
    pub label: String,
    pub placeholder: Option<String>,
    pub secret: bool,
}

/// What a command preset runs.
#[derive(Clone, Debug)]
pub struct Command {
    pub command: String,
    pub args: Vec<String>,
    pub env: Vec<EnvField>,
    pub fixed_env: Map<String, Value>,
    pub note: String,
}

/// A regional address.
#[derive(Clone, Debug)]
pub struct Region {
    pub label: String,
    pub url: String,
}

/// A catalog service (`ConnectorPreset`).
#[derive(Clone, Debug)]
pub struct Preset {
    pub id: String,
    pub name: String,
    pub description: String,
    pub url: String,
    pub auth: String,
    pub category: String,
    pub icon: bool,
    pub token_url: Option<String>,
    pub app_url: Option<String>,
    pub app_steps: Option<String>,
    pub app_link: Option<String>,
    pub app_redirect: Option<bool>,
    pub regions: Vec<Region>,
    pub command: Option<Command>,
}

/// A gallery section.
#[derive(Clone, Debug)]
pub struct Category {
    pub id: String,
    pub label: String,
}

#[derive(Debug)]
struct Catalog {
    categories: Vec<Category>,
    callback: String,
    presets: Vec<Preset>,
}

fn catalog() -> &'static Catalog {
    static CATALOG: OnceLock<Catalog> = OnceLock::new();
    CATALOG.get_or_init(|| parse(&serde_json::from_str(include_str!("catalog.json")).expect("catalog.json parses")))
}

fn text_of(v: &Value, key: &str) -> String {
    v.get(key).and_then(Value::as_str).unwrap_or_default().to_string()
}

fn maybe(v: &Value, key: &str) -> Option<String> {
    v.get(key).and_then(Value::as_str).map(str::to_string)
}

fn items(v: &Value, key: &str) -> Vec<Value> {
    v.get(key).and_then(Value::as_array).cloned().unwrap_or_default()
}

fn command_of(v: &Value) -> Command {
    Command {
        command: text_of(v, "command"),
        args: items(v, "args").iter().filter_map(Value::as_str).map(str::to_string).collect(),
        env: items(v, "env")
            .iter()
            .map(|e| EnvField {
                name: text_of(e, "name"),
                label: text_of(e, "label"),
                placeholder: maybe(e, "placeholder"),
                secret: e.get("secret").and_then(Value::as_bool).unwrap_or(false),
            })
            .collect(),
        fixed_env: v.get("fixedEnv").and_then(Value::as_object).cloned().unwrap_or_default(),
        note: text_of(v, "note"),
    }
}

fn parse(v: &Value) -> Catalog {
    Catalog {
        categories: items(v, "categories").iter().map(|c| Category { id: text_of(c, "id"), label: text_of(c, "label") }).collect(),
        callback: text_of(v, "callback"),
        presets: items(v, "presets")
            .iter()
            .map(|p| Preset {
                id: text_of(p, "id"),
                name: text_of(p, "name"),
                description: text_of(p, "description"),
                url: text_of(p, "url"),
                auth: text_of(p, "auth"),
                category: text_of(p, "category"),
                icon: p.get("icon").and_then(Value::as_bool).unwrap_or(false),
                token_url: maybe(p, "tokenUrl"),
                app_url: maybe(p, "appUrl"),
                app_steps: maybe(p, "appSteps"),
                app_link: maybe(p, "appLink"),
                app_redirect: p.get("appRedirect").and_then(Value::as_bool),
                regions: items(p, "regions").iter().map(|r| Region { label: text_of(r, "label"), url: text_of(r, "url") }).collect(),
                command: p.get("command").filter(|c| c.is_object()).map(command_of),
            })
            .collect(),
    }
}

pub fn categories() -> &'static [Category] {
    &catalog().categories
}

pub fn presets() -> &'static [Preset] {
    &catalog().presets
}

/// `CONNECTOR_CALLBACK_URL`.
pub fn callback_url() -> &'static str {
    &catalog().callback
}

pub fn preset(id: &str) -> Option<&'static Preset> {
    presets().iter().find(|p| p.id == id)
}

/// `searchConnectorPresets`: every word in the name or description, within `category`.
pub fn search(query: &str, category: Option<&str>) -> Vec<&'static Preset> {
    let words: Vec<String> = query.split_whitespace().map(str::to_lowercase).collect();
    presets()
        .iter()
        .filter(|p| category.is_none_or(|c| p.category == c))
        .filter(|p| {
            let hay = format!("{} {}", p.name, p.description).to_lowercase();
            words.iter().all(|w| hay.contains(w.as_str()))
        })
        .collect()
}

/// A preset's brand mark, when the catalog has one.
pub fn icon(id: &str) -> Option<&'static rune::Icon> {
    crate::icons::by_name(&format!("logos/connector-{}", id.replace('_', "-")))
}

fn same_url(a: &str, b: &str) -> bool {
    a.trim_end_matches('/') == b.trim_end_matches('/')
}

/// `connectorPreset`: the preset a saved connector came from, by address or by the package its command runs.
pub fn preset_of(connector: &Connector) -> Option<&'static Preset> {
    if connector.command.is_some() {
        return presets()
            .iter()
            .find(|p| p.command.is_some() && connector.args.iter().any(|a| Some(a.as_str()) == p.url.strip_prefix("command:")));
    }
    if connector.url.is_empty() {
        return None;
    }
    presets()
        .iter()
        .find(|p| p.command.is_none() && (same_url(&p.url, &connector.url) || p.regions.iter().any(|r| same_url(&r.url, &connector.url))))
}

/// `connectorIcon`: the Linear mark for the built-in Linear, else its preset's.
pub fn connector_icon(connector: &Connector) -> Option<&'static rune::Icon> {
    if connector.kind == "linear" { icon("linear") } else { preset_of(connector).filter(|p| p.icon).and_then(|p| icon(&p.id)) }
}

/// `addedPresets`: the preset ids already on this computer.
pub fn added(connectors: &[Connector]) -> Vec<String> {
    connectors
        .iter()
        .filter_map(|c| match c.kind.as_str() {
            "linear" => Some("linear".to_string()),
            "email" => Some("email".to_string()),
            _ => preset_of(c).map(|p| p.id.clone()),
        })
        .collect()
}

/// `toolPrefix`.
pub fn tool_prefix(connector: &Connector) -> String {
    match connector.kind.as_str() {
        "linear" => "linear_".into(),
        "email" => "email_".into(),
        _ => format!("{}__", connector.id),
    }
}

/// `connectorSignInLabel`.
pub fn sign_in_label(auth: &str) -> &'static str {
    match auth {
        "token" => "Access token",
        "app" => "Your own app",
        "email" => "App password",
        "command" => "Runs on your computer",
        _ => "Sign in with browser",
    }
}

fn host(url: &str) -> Option<&str> {
    let rest = url.split_once("://")?.1;
    let host = rest.split(['/', '?', '#']).next()?;
    (!host.is_empty()).then_some(host)
}

/// `connectorSubtitle`: the address's host, the command, or the built-in's workspaces or mailboxes.
pub fn subtitle(connector: &Connector) -> String {
    match connector.kind.as_str() {
        "command" => std::iter::once(connector.command.clone().unwrap_or_default())
            .chain(connector.args.iter().cloned())
            .collect::<Vec<_>>()
            .join(" "),
        "linear" => {
            format!("Built in · {}", if connector.workspaces.is_empty() { "Linear".into() } else { connector.workspaces.join(", ") })
        }
        "email" => {
            format!("Built in · {}", if connector.workspaces.is_empty() { "No mailboxes".into() } else { connector.workspaces.join(", ") })
        }
        _ => host(&connector.url).map_or_else(|| connector.url.clone(), str::to_string),
    }
}

/// `connectorMovedNote`.
pub fn moved_note(names: &[String]) -> String {
    let list = match names {
        [] => String::new(),
        [one] => one.clone(),
        [a, b] => format!("{a} and {b}"),
        [rest @ .., last] => format!("{} and {last}", rest.join(", ")),
    };
    format!("{list} moved here from Everywhere. Each runs once on the computer for every Chat; sign in once where asked.")
}

/// `connectorStateLine`.
pub fn state_line(connector: &Connector) -> String {
    match connector.state.as_str() {
        "connected" => match connector.tools.unwrap_or(0) {
            1 => "1 tool".into(),
            n => format!("{n} tools"),
        },
        "signed-in" => "Signed in".into(),
        "needs-sign-in" => "Needs sign-in".into(),
        "needs-app" => "Needs its own app".into(),
        _ => connector.problem.as_ref().map_or_else(|| "Failed".into(), |p| format!("Failed: {p}")),
    }
}

/// `connectorReach`: "All accounts", "2 of 3 accounts", "No accounts", or by workspace or mailbox.
pub fn reach(connector: &Connector, accounts: &[Account]) -> String {
    let split = connector
        .workspace_access
        .iter()
        .any(|w| accounts.iter().any(|a| Connector::allows(&connector.off, &a.key()) && !Connector::allows(&w.off, &a.key())));
    if split {
        return if connector.kind == "email" { "By mailbox".into() } else { "By workspace".into() };
    }
    let on = accounts.iter().filter(|a| Connector::allows(&connector.off, &a.key())).count();
    if accounts.is_empty() || on == accounts.len() {
        "All accounts".into()
    } else if on > 0 {
        format!("{on} of {} accounts", accounts.len())
    } else {
        "No accounts".into()
    }
}

/// `connectorAccountName`: "Claude · Work", or the provider alone.
pub fn account_name(account: &Account) -> String {
    let provider = provider_name(&account.provider);
    if account.label.is_empty() || account.label == provider { provider.into() } else { format!("{provider} · {}", account.label) }
}

/// The values a preset's form holds, as `connectorPresetInput` reads them.
pub struct Values<'a> {
    pub name: &'a str,
    pub token: &'a str,
    pub client_id: &'a str,
    pub client_secret: &'a str,
    pub region: Option<&'a str>,
    pub env: &'a [(String, String)],
}

/// `connectorPresetInput`: what a preset sends to `connectors:add`, or the problem with the form.
pub fn preset_input(preset: &Preset, v: &Values) -> Result<Value, String> {
    let url = v.region.and_then(|r| preset.regions.iter().find(|x| x.label == r)).map_or(preset.url.as_str(), |r| r.url.as_str());
    if let Some(command) = &preset.command {
        let mut env = Map::new();
        for field in &command.env {
            let value = v.env.iter().find(|(k, _)| *k == field.name).map(|(_, x)| x.trim()).unwrap_or_default();
            if value.is_empty() {
                return Err(format!("Enter the {}.", field.label.to_lowercase()));
            }
            env.insert(field.name.clone(), json!(value));
        }
        env.extend(command.fixed_env.clone());
        return Ok(json!({ "name": v.name, "command": command.command, "args": command.args, "env": env }));
    }
    match preset.auth.as_str() {
        "token" => {
            let trimmed = v.token.trim();
            let value = trimmed.strip_prefix("Bearer").map_or(trimmed, str::trim_start);
            if value.is_empty() || value.chars().any(char::is_whitespace) {
                return Err("Enter a valid access token.".into());
            }
            Ok(json!({ "name": v.name, "url": url, "headers": { "Authorization": format!("Bearer {value}") } }))
        }
        "app" => {
            if v.client_id.trim().is_empty() {
                return Err(format!("Paste the Client ID of your {} app.", preset.name));
            }
            let mut input = json!({ "name": v.name, "url": url, "clientId": v.client_id.trim() });
            if !v.client_secret.trim().is_empty() {
                input["clientSecret"] = json!(v.client_secret.trim());
            }
            Ok(input)
        }
        _ => Ok(json!({ "name": v.name, "url": url })),
    }
}
