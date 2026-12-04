//! The permission side of `acp-session.cjs` and the parts of `permissions.cjs` it uses: the card for a
//! `session/request_permission`, the option a decision picks, and where a file sits.
use super::models::truthy;
use crate::messages::cap_text;
use milagre_acp::events::{acp_diff_text, command_of, creates_file, cwd_of, diffs_of, file_of};
use regex::Regex;
use serde_json::{json, Map, Value};
use std::{
    path::{Component, Path, PathBuf},
    sync::OnceLock,
};

/// The milagre tools that never get a card of their own (`PLAN_TOOLS`): the plan tools, routine_list, the
/// self-gated ones and those that only write the Chat's own canvas, page or Negotiation.
pub const PLAN_TOOLS: [&str; 29] = [
    "tasks_set",
    "task_update",
    "tasks_read",
    "phase_set",
    "routine_list",
    "request_secret",
    "report_milagre_bug",
    "project_add",
    "import_run",
    "worktree_link",
    "worktree_remove",
    "chat_set_mode",
    "chat_respond",
    "delegate",
    "desktop_act",
    "desktop_press",
    "desktop_launch",
    "design_show",
    "design_apply",
    "artifact_show",
    "html_render",
    "artifact_resolve_comment",
    "artifact_reply_comment",
    "browser_open",
    "browser_close",
    "browser_resolve_comment",
    "conclude_negotiation",
    "flow_step_output",
    "task_blocked",
];

/// `isAcpPlanToolPermission(params)` for the normalized tool call.
pub fn is_plan_tool_call(tool_call: &Value) -> bool {
    let mcp = &tool_call["_meta"]["mcp"];
    mcp["server"] == "milagre"
        && mcp["tool"]
            .as_str()
            .is_some_and(|tool| PLAN_TOOLS.contains(&tool))
}

/// `unwrapShell(command)`: the script of `/bin/sh -lc '…'`.
pub fn unwrap_shell(command: &str) -> String {
    static SHELL: OnceLock<Regex> = OnceLock::new();
    let shell = SHELL.get_or_init(|| {
        Regex::new(r"^/(?:usr/)?bin/(?:ba|z)?sh -lc (?:'((?:[^']|'\\'')*)'|([^ ]+))$")
            .expect("the shell pattern compiles")
    });
    match shell.captures(command) {
        Some(found) => match (found.get(1), found.get(2)) {
            (Some(quoted), _) => quoted.as_str().replace("'\\''", "'"),
            (None, Some(unquoted)) => unquoted.as_str().to_owned(),
            _ => command.to_owned(),
        },
        None => command.to_owned(),
    }
}

pub(super) fn str_trim(value: &Value) -> String {
    value
        .as_str()
        .map(|text| text.trim().to_owned())
        .unwrap_or_default()
}

/// `toolName(call)` in acp-session.cjs: the name in "Running x" / "Run x?", the title, or "a tool".
pub fn tool_name(call: &Value) -> String {
    static NAME: OnceLock<Regex> = OnceLock::new();
    let title = str_trim(&call["title"]);
    let name = NAME.get_or_init(|| {
        Regex::new(r"^(?:Running|Run)\s+([A-Za-z0-9_.:-]+)\??$")
            .expect("the tool name pattern compiles")
    });
    match name.captures(&title) {
        Some(found) => found[1].to_owned(),
        None if title.is_empty() => "a tool".into(),
        None => title,
    }
}

fn basename(file: &str) -> String {
    let trimmed = file.trim_end_matches('/');
    trimmed.rsplit('/').next().unwrap_or(trimmed).to_owned()
}

fn string_of(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Null => "null".into(),
        other => other.to_string(),
    }
}

/// `acpPermissionRequest(requestId, call, options)`: the card. `writes_remote` is permissions.cjs `writesRemote`.
pub fn permission_request(
    request_id: &str,
    call: &Value,
    options: &[Value],
    writes_remote: &dyn Fn(&str) -> bool,
) -> Map<String, Value> {
    let allow_always = options
        .iter()
        .any(|option| option["kind"] == "allow_always");
    let mut card = Map::new();
    card.insert("requestId".into(), json!(request_id));
    card.insert("allowForChat".into(), json!(allow_always));
    if truthy(&call["toolCallId"]) {
        card.insert("stepId".into(), json!(string_of(&call["toolCallId"])));
    }
    let kind = call["kind"].as_str().unwrap_or_default();
    if kind == "execute" {
        let command = unwrap_shell(&command_of(call));
        card.insert(
            "allowForChat".into(),
            json!(allow_always && !writes_remote(&command)),
        );
        card.insert("kind".into(), json!("command"));
        card.insert("tool".into(), json!("Shell"));
        card.insert("title".into(), json!("Run this command?"));
        card.insert("command".into(), json!(command));
        if let Some(cwd) = cwd_of(call) {
            card.insert("cwd".into(), json!(cwd));
        }
        return card;
    }
    if ["edit", "delete", "move"].contains(&kind) {
        let diffs = diffs_of(call);
        let mut files: Vec<Value> = Vec::new();
        let locations = call["locations"].as_array().cloned().unwrap_or_default();
        let paths = diffs.iter().map(|diff| diff["path"].clone()).chain(
            locations
                .iter()
                .map(|location| location["path"].clone())
                .filter(truthy),
        );
        for path in paths {
            if !files.contains(&path) {
                files.push(path);
            }
        }
        let file = files.first().map(string_of).or_else(|| file_of(call));
        let verb = match kind {
            "delete" => "Delete",
            "move" => "Move",
            _ if creates_file(diffs.first()) => "Create",
            _ => "Edit",
        };
        let title = if files.len() > 1 {
            format!(
                "{} {} files?",
                if verb == "Create" { "Edit" } else { verb },
                files.len()
            )
        } else {
            let name = file
                .as_deref()
                .filter(|file| !file.is_empty())
                .map(basename);
            format!("{verb} {}?", name.unwrap_or_else(|| "a file".into()))
        };
        card.insert("kind".into(), json!("edit"));
        card.insert("tool".into(), json!("Edit files"));
        card.insert("title".into(), json!(title));
        let listed = if !files.is_empty() {
            files
        } else {
            file.filter(|file| !file.is_empty())
                .map(|file| vec![json!(file)])
                .unwrap_or_default()
        };
        card.insert("files".into(), Value::Array(listed));
        if let Some(diff) = acp_diff_text(&diffs) {
            card.insert("diff".into(), json!(diff));
        }
        return card;
    }
    let name = tool_name(call);
    let title = str_trim(&call["title"]);
    let title = if title.ends_with('?') {
        title
    } else {
        format!("Use {name}?")
    };
    card.insert("kind".into(), json!("other"));
    card.insert("tool".into(), json!(name));
    card.insert("title".into(), json!(title));
    if let Some(input) = call.get("rawInput") {
        let text = serde_json::to_string_pretty(input).unwrap_or_default();
        card.insert("detail".into(), json!(cap_text(&text)));
    }
    card
}

/// `pickOption(options, decision, { once })`: the option a decision answers with.
pub fn pick_option<'a>(options: &'a [Value], decision: &str, once: bool) -> Option<&'a Value> {
    let of = |kind: &str| options.iter().find(|option| option["kind"] == kind);
    if once && (decision == "allow" || decision == "allow-for-chat") {
        return of("allow_once");
    }
    match decision {
        "allow" => of("allow_once").or_else(|| of("allow_always")),
        "allow-for-chat" => of("allow_always").or_else(|| of("allow_once")),
        "deny" => of("reject_once").or_else(|| of("reject_always")),
        _ => None,
    }
}

/// `outcome(option)`: the answer to a `session/request_permission`.
pub fn outcome(option: Option<&Value>) -> Value {
    match option {
        Some(option) => {
            let mut selected = Map::new();
            selected.insert("outcome".into(), json!("selected"));
            if let Some(id) = option.get("optionId") {
                selected.insert("optionId".into(), id.clone());
            }
            json!({ "outcome": Value::Object(selected) })
        }
        None => json!({ "outcome": { "outcome": "cancelled" } }),
    }
}

/// `workspaceNote(cwd, roots)`: where the agent works, in the first prompt.
pub fn workspace_note(cwd: &str, roots: &[String]) -> String {
    let others: Vec<&str> = roots
        .iter()
        .map(String::as_str)
        .filter(|root| *root != cwd)
        .collect();
    let mut note = format!(
        "Your working directory is {cwd}. Run commands there unless the user names another folder."
    );
    if !others.is_empty() {
        note.push_str(&format!(" You may also work in: {}.", others.join(", ")));
    }
    note
}

fn lexical(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for component in path.components() {
        match component {
            Component::ParentDir => {
                if !out.pop() {
                    out.push("..");
                }
            }
            Component::CurDir => {}
            other => out.push(other.as_os_str()),
        }
    }
    out
}

fn resolve(path: &Path) -> std::io::Result<PathBuf> {
    match std::fs::canonicalize(path) {
        Ok(real) => Ok(real),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            let parent = path.parent().ok_or(error)?;
            let name = path.file_name().map(PathBuf::from).unwrap_or_default();
            Ok(resolve(parent)?.join(name))
        }
        Err(error) => Err(error),
    }
}

/// `insideWorkspace(roots, files, cwd)`: every file, resolved through symlinks, inside one of the roots.
pub fn inside_workspace(roots: &[String], files: &[Value], cwd: &str) -> bool {
    let canonical: Result<Vec<PathBuf>, _> = roots.iter().map(std::fs::canonicalize).collect();
    let Ok(canonical) = canonical else {
        return false;
    };
    if files.is_empty() {
        return false;
    }
    files.iter().all(|file| {
        let file = string_of(file);
        let Ok(resolved) = resolve(&lexical(&Path::new(cwd).join(file))) else {
            return false;
        };
        canonical
            .iter()
            .any(|root| resolved != *root && resolved.starts_with(root))
    })
}

/// `WorkspaceAccess.answer(request, mode)` for an ACP card: an edit inside a read-only root is denied.
pub fn read_only_denies(card: &Map<String, Value>, read_only: &[String], cwd: &str) -> bool {
    let files = card
        .get("files")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    card.get("kind").is_some_and(|kind| kind == "edit")
        && !files.is_empty()
        && read_only
            .iter()
            .any(|root| inside_workspace(std::slice::from_ref(root), &files, cwd))
}
