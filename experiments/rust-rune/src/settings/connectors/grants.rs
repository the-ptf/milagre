//! Milagre MCP's grants (`local-mcp.ts`): a connection's grants as the editor's draft and back, and the words its
//! rows use.

use rune::TextEdit;
use serde_json::{Value, json};

use super::local::{Client, Connection, Draft, Kind};
use super::{str_of, strings};

fn paths(scope: &Value) -> Option<Vec<String>> {
    match scope.get("projectPaths")? {
        Value::String(_) => Some(Vec::new()),
        v => Some(v.as_array()?.iter().filter_map(Value::as_str).map(str::to_string).collect()),
    }
}

fn caps(scope: &Value) -> Vec<String> {
    strings(scope, "capabilities")
}

/// `localMcpDraftFor`, without the mixed-scope base grants main keeps.
pub fn draft_for(label: &str, grants: &Value) -> Draft {
    let designs = grants.get("designs");
    let scopes: Vec<&Value> = ["projects", "worktrees", "chats"].iter().filter_map(|k| grants.get(*k)).collect();
    let all = designs.is_none() && !scopes.is_empty() && scopes.iter().all(|s| s["projectPaths"] == "*");
    let connectors = grants.get("connectors");
    let mut project_paths: Vec<String> = Vec::new();
    for p in scopes.iter().filter_map(|s| paths(s)).flatten() {
        if !project_paths.contains(&p) {
            project_paths.push(p);
        }
    }
    Draft {
        label: TextEdit::new(label),
        kind: if designs.is_some() {
            Kind::Designs
        } else if all {
            Kind::AllProjects
        } else {
            Kind::Projects
        },
        project_paths,
        chat_id: TextEdit::new(designs.map(|d| str_of(d, "chatId")).unwrap_or_default()),
        design_ids: TextEdit::new(match designs.and_then(|d| d.get("designIds")) {
            Some(Value::Array(ids)) => ids.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(", "),
            _ => "*".into(),
        }),
        write: scopes.iter().copied().chain(designs).any(|s| caps(s).iter().any(|c| c != "read")),
        connectors: match connectors.map(|c| &c["ids"]) {
            None => 0,
            Some(Value::String(_)) => 1,
            Some(_) => 2,
        },
        connector_ids: connectors.map(|c| strings(c, "ids")).unwrap_or_default(),
    }
}

fn connector_grant(d: &Draft) -> Option<Value> {
    match d.connectors {
        1 => Some(json!({ "ids": "*", "capabilities": ["use"] })),
        2 if !d.connector_ids.is_empty() => Some(json!({ "ids": d.connector_ids, "capabilities": ["use"] })),
        _ => None,
    }
}

/// `localMcpDraftValid`.
pub fn valid(d: &Draft) -> bool {
    if d.label.text.trim().is_empty() {
        return false;
    }
    match d.kind {
        Kind::Designs => !d.chat_id.text.trim().is_empty(),
        Kind::AllProjects => true,
        Kind::Projects => connector_grant(d).is_some() || !d.project_paths.is_empty(),
    }
}

/// `localMcpConfiguration`.
pub fn configuration(d: &Draft) -> Value {
    let mut grants = serde_json::Map::new();
    let read_write = |more: &[&str]| -> Vec<String> {
        std::iter::once("read").chain(if d.write { more.to_vec() } else { Vec::new() }).map(str::to_string).collect()
    };
    if d.kind == Kind::Designs {
        let ids = d.design_ids.text.trim();
        let ids = if ids == "*" { json!("*") } else { json!(ids.split(',').map(str::trim).filter(|i| !i.is_empty()).collect::<Vec<_>>()) };
        grants
            .insert("designs".into(), json!({ "chatId": d.chat_id.text.trim(), "designIds": ids, "capabilities": read_write(&["write"]) }));
    } else {
        let paths = if d.kind == Kind::AllProjects { json!("*") } else { json!(d.project_paths) };
        if d.kind == Kind::AllProjects || !d.project_paths.is_empty() {
            grants.insert("projects".into(), json!({ "projectPaths": paths, "capabilities": ["read"] }));
            grants.insert("worktrees".into(), json!({ "projectPaths": paths, "capabilities": read_write(&["create"]) }));
            grants.insert("chats".into(), json!({ "projectPaths": paths, "capabilities": read_write(&["create", "start"]) }));
        }
    }
    if let Some(c) = connector_grant(d) {
        grants.insert("connectors".into(), c);
    }
    json!({ "label": d.label.text, "grants": grants })
}

/// `localMcpClientDetail`.
pub fn client_detail(c: &Client) -> String {
    if let Some(p) = &c.problem {
        return p.clone();
    }
    if c.state == "missing" {
        return "Configuration missing. Open setup to reconnect.".into();
    }
    let Some(conn) = c.connection.as_ref().filter(|_| c.enabled) else { return String::new() };
    let d = draft_for(&c.label, &conn["grants"]);
    let plural = |n: usize, one: &str, many: &str| format!("{n} {}", if n == 1 { one } else { many });
    let scope = match d.kind {
        Kind::Designs => format!("Designs in {}", d.chat_id.text),
        Kind::AllProjects => "All Projects".into(),
        Kind::Projects if d.project_paths.is_empty() => String::new(),
        Kind::Projects => plural(d.project_paths.len(), "Project", "Projects"),
    };
    let connectors = match d.connectors {
        1 => "All connectors".to_string(),
        2 => plural(d.connector_ids.len(), "connector", "connectors"),
        _ => String::new(),
    };
    let scope = if scope.is_empty() { scope } else { format!("{scope} · {}", if d.write { "Read and write" } else { "Read only" }) };
    [scope, connectors].into_iter().filter(|p| !p.is_empty()).collect::<Vec<_>>().join(" · ")
}

/// `localMcpDescription`.
pub fn description(c: &Connection) -> String {
    let Some(grants) = c.grants.as_object() else { return String::new() };
    grants
        .iter()
        .map(|(group, g)| {
            let scope = if let Some(p) = g.get("projectPaths") {
                if p == "*" { "all Projects".into() } else { strings(g, "projectPaths").join(", ") }
            } else if let Some(ids) = g.get("ids") {
                if ids == "*" { "all connectors".into() } else { strings(g, "ids").join(", ") }
            } else {
                let ids = match g.get("designIds") {
                    Some(Value::String(_)) => "all designs".to_string(),
                    _ => Some(strings(g, "designIds").join(", ")).filter(|s| !s.is_empty()).unwrap_or_else(|| "no designs".into()),
                };
                format!("{}; {ids}", str_of(g, "chatId"))
            };
            format!("{group}: {} ({scope})", caps(g).join(", "))
        })
        .collect::<Vec<_>>()
        .join("; ")
}

/// `localMcpWritable`.
pub fn writable(c: &Connection) -> bool {
    let all: Vec<Vec<String>> = c.grants.as_object().into_iter().flatten().map(|(_, g)| caps(g)).collect();
    all.iter().any(|c| c.iter().any(|x| x != "read")) && all.iter().any(|c| c.iter().any(|x| x == "read"))
}

/// `localMcpReadOnly`.
pub fn read_only(c: &Connection) -> Value {
    let grants: serde_json::Map<String, Value> = c
        .grants
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(_, g)| caps(g).iter().any(|x| x == "read"))
        .map(|(k, g)| {
            let mut g = g.clone();
            g["capabilities"] = json!(["read"]);
            (k.clone(), g)
        })
        .collect();
    let mut out = json!({ "label": c.label, "grants": grants });
    if let Some(at) = &c.expires_at {
        out["expiresAt"] = json!(at);
    }
    out
}
