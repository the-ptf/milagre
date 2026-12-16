//! Pi's tools as the Claude Code tools Milagre shows and asks about (`asClaudeTool` in `pi-events.cjs`), their steps
//! (`claudeStep`, `claudeStepResult` in `steps.cjs`), their permission cards (`claudeRequest` in `permissions.cjs`) and
//! the workspace checks around them.
use super::js::{
    basename, collapse_space, is_absolute, js_string, js_trim, relative, resolve, truthy, utf16_len,
};
use crate::messages::{cap_text, utf16_prefix};
use regex::Regex;
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};

const MAX_OUTPUT: usize = 20_000;
const INPUT_LIMIT: usize = 4000;
const PENDING_WORKTREE_MESSAGE: &str = "This Project has no Worktree in this Chat yet, and its main checkout is read-only. Call the milagre link_worktree_create tool with the Project's name, then make the change in the Worktree it returns.";

/// A tool call as Claude Code names it.
#[derive(Clone, Debug, PartialEq)]
pub struct Tool {
    pub name: String,
    pub input: Value,
}

fn str_of(value: Option<&Value>) -> Value {
    Value::String(value.and_then(Value::as_str).unwrap_or("").to_owned())
}

fn absolute(cwd: &str, file: Option<&Value>) -> Option<Value> {
    let file = file
        .and_then(Value::as_str)
        .filter(|file| !file.is_empty())?;
    Some(Value::String(if is_absolute(file) {
        file.to_owned()
    } else {
        resolve(cwd, file)
    }))
}

fn object(pairs: Vec<(&str, Option<Value>)>) -> Value {
    Value::Object(
        pairs
            .into_iter()
            .filter_map(|(key, value)| value.map(|value| (key.to_owned(), value)))
            .collect(),
    )
}

/// `asClaudeTool(name, input, cwd)`.
pub fn as_claude_tool(name: &str, input: &Value, cwd: &str) -> Tool {
    let file = absolute(cwd, input.get("path"));
    let (name, input) = match name {
        "bash" => (
            "Bash",
            object(vec![("command", Some(str_of(input.get("command"))))]),
        ),
        "read" => ("Read", object(vec![("file_path", file)])),
        "write" => (
            "Write",
            object(vec![
                ("file_path", file),
                ("content", Some(str_of(input.get("content")))),
            ]),
        ),
        "edit" => {
            let edits: Vec<Value> = match input.get("edits").and_then(Value::as_array) {
                Some(edits) => edits.clone(),
                None => vec![object(vec![
                    ("oldText", input.get("oldText").cloned()),
                    ("newText", input.get("newText").cloned()),
                ])],
            };
            let edits: Vec<Value> = edits
                .iter()
                .map(|edit| {
                    json!({ "old_string": str_of(edit.get("oldText")), "new_string": str_of(edit.get("newText")) })
                })
                .collect();
            (
                "MultiEdit",
                object(vec![
                    ("file_path", file),
                    ("edits", Some(Value::Array(edits))),
                ]),
            )
        }
        "grep" => (
            "Grep",
            object(vec![
                ("pattern", Some(str_of(input.get("pattern")))),
                ("path", input.get("path").cloned()),
            ]),
        ),
        "find" => (
            "Glob",
            object(vec![("pattern", Some(str_of(input.get("pattern"))))]),
        ),
        other => {
            return Tool {
                name: other.to_owned(),
                input: input.clone(),
            }
        }
    };
    Tool {
        name: name.to_owned(),
        input,
    }
}

/// `code(text, max)`: inline code, flattened and shortened.
pub fn code(text: &str) -> String {
    let flat = collapse_space(&js_trim(text).replace('`', "'"));
    if utf16_len(&flat) > 80 {
        format!("`{}…`", utf16_prefix(&flat, 79))
    } else {
        format!("`{flat}`")
    }
}

fn code_of(value: Option<&Value>) -> String {
    code(&js_string(value))
}

/// `capOutput`: the last 20,000 UTF-16 units.
pub fn cap_output(text: &str) -> String {
    if utf16_len(text) > MAX_OUTPUT {
        format!("… truncated\n{}", super::js::utf16_suffix(text, MAX_OUTPUT))
    } else {
        text.to_owned()
    }
}

fn file_name(file: Option<&Value>) -> String {
    if truthy(file) {
        code(basename(&js_string(file)))
    } else {
        "a file".into()
    }
}

fn file_path(file: Option<&Value>) -> Option<Value> {
    file.filter(|file| file.as_str().is_some_and(|file| !file.is_empty()))
        .cloned()
}

fn secret_key(key: &str) -> bool {
    let lower = key.to_ascii_lowercase();
    ["password", "secret", "token", "authorization", "credential"]
        .iter()
        .any(|word| lower.contains(word))
        || lower.contains("apikey")
        || lower.contains("api_key")
        || lower.contains("api-key")
}

fn redact(value: &Value) -> Value {
    match value {
        Value::Object(map) => Value::Object(
            map.iter()
                .map(|(key, value)| {
                    let value = if secret_key(key) {
                        json!("[redacted]")
                    } else {
                        redact(value)
                    };
                    (key.clone(), value)
                })
                .collect(),
        ),
        Value::Array(items) => Value::Array(items.iter().map(redact).collect()),
        other => other.clone(),
    }
}

/// `toolMetadata(server, name, input)` from `@milagre/shared/tool-activity`.
pub fn tool_metadata(server: &str, name: &str, input: Option<&Value>) -> Map<String, Value> {
    let mut source = Map::new();
    source.insert("name".into(), json!(utf16_prefix(name, 160)));
    if !server.is_empty() {
        source.insert("server".into(), json!(utf16_prefix(server, 160)));
    }
    let mut metadata = Map::new();
    metadata.insert("source".into(), Value::Object(source));
    let skip = [
        "design_show",
        "design_apply",
        "artifact_show",
        "html_render",
        "html_preview",
    ];
    if let Some(input) = input.filter(|input| !input.is_null() && !skip.contains(&name)) {
        let mut args = serde_json::to_string_pretty(&redact(input)).unwrap_or_default();
        if utf16_len(&args) > INPUT_LIMIT {
            args = format!("{}\n… input truncated", utf16_prefix(&args, INPUT_LIMIT));
        }
        if !args.is_empty() && args != "{}" {
            metadata.insert("input".into(), json!(args));
        }
    }
    metadata
}

/// Where Milagre's bundled skills live, to tell when an agent read one (`bundledSkillRead`).
#[derive(Clone, Debug)]
pub struct Skills {
    file: Regex,
}

impl Skills {
    pub fn new(directory: &Path) -> Option<Skills> {
        let escaped = regex::escape(&directory.to_string_lossy());
        let file = Regex::new(&format!(r"{escaped}[\\/]([\w-]+)[\\/]SKILL\.md")).ok()?;
        Some(Skills { file })
    }

    fn read(&self, file: Option<&Value>, command: Option<&Value>) -> Option<String> {
        let found = |text: &str| {
            self.file
                .captures(text)
                .and_then(|found| found.get(1))
                .map(|name| name.as_str().to_owned())
        };
        if let Some(file) = file {
            return file.as_str().and_then(found);
        }
        let command = command.and_then(Value::as_str)?;
        let reads = Regex::new(r"^\s*(?:cat|head|tail|less|bat|sed -n)\b").ok()?;
        reads.is_match(command).then(|| found(command)).flatten()
    }
}

fn skill_step(id: &str, name: &str, detail: Option<String>) -> Value {
    let mut step = Map::new();
    step.insert("id".into(), json!(id));
    step.insert("kind".into(), json!("other"));
    step.insert(
        "title".into(),
        json!(format!("Used {} from milagre", code("skill_read"))),
    );
    if let Some(detail) = detail {
        step.insert("detail".into(), json!(detail));
    }
    step.extend(tool_metadata(
        "milagre",
        "skill_read",
        Some(&json!({ "name": name })),
    ));
    Value::Object(step)
}

fn mcp_name(name: &str) -> Option<(String, String)> {
    let rest = name.strip_prefix("mcp__")?;
    let at = rest.find("__").filter(|at| *at > 0)?;
    let tool = &rest[at + 2..];
    (!tool.is_empty()).then(|| (rest[..at].to_owned(), tool.to_owned()))
}

/// `claudeStep(id, name, input)` for the tools Pi has.
pub fn claude_step(id: &str, name: &str, input: &Value, skills: Option<&Skills>) -> Value {
    let mcp = mcp_name(name);
    let metadata = mcp
        .as_ref()
        .map(|(server, tool)| tool_metadata(server, tool, Some(input)))
        .unwrap_or_default();
    let step = |kind: &str, title: String, detail: Option<String>, file: Option<&Value>| {
        let mut step = Map::new();
        step.insert("id".into(), json!(id));
        step.insert("kind".into(), json!(kind));
        step.insert("title".into(), json!(title));
        if let Some(detail) = detail {
            step.insert("detail".into(), json!(detail));
        }
        if let Some(file) = file_path(file) {
            step.insert("file".into(), file);
        }
        step.extend(metadata.clone());
        Value::Object(step)
    };
    let skill = match name {
        "Read" => skills
            .and_then(|skills| skills.read(input.get("file_path").or(Some(&Value::Null)), None)),
        "Bash" => skills.and_then(|skills| skills.read(None, input.get("command"))),
        _ => None,
    };
    if let Some(skill) = skill {
        let detail = (name == "Bash")
            .then(|| cap_output(&format!("$ {}\n", js_string(input.get("command")))));
        return skill_step(id, &skill, detail);
    }
    match name {
        "Bash" => step(
            "shell",
            format!("Ran {}", code_of(input.get("command"))),
            Some(cap_output(&format!(
                "$ {}\n",
                js_string(input.get("command"))
            ))),
            None,
        ),
        "Read" => step(
            "read",
            format!("Read {}", file_name(input.get("file_path"))),
            None,
            input.get("file_path"),
        ),
        "Edit" | "MultiEdit" => step(
            "edit",
            format!("Edited {}", file_name(input.get("file_path"))),
            None,
            input.get("file_path"),
        ),
        "Write" => step(
            "edit",
            format!("Wrote {}", file_name(input.get("file_path"))),
            None,
            input.get("file_path"),
        ),
        "Grep" => {
            let place = if truthy(input.get("path")) {
                format!(" in {}", code_of(input.get("path")))
            } else {
                String::new()
            };
            step(
                "search",
                format!("Searched for {}{place}", code_of(input.get("pattern"))),
                None,
                None,
            )
        }
        "Glob" => step(
            "search",
            format!("Found files matching {}", code_of(input.get("pattern"))),
            None,
            None,
        ),
        _ => match &mcp {
            Some((server, tool)) => step(
                "other",
                format!("Used {} from {server}", code(tool)),
                None,
                None,
            ),
            None => step("other", format!("Used {name}"), None, None),
        },
    }
}

fn blocks_text(content: &[Value]) -> String {
    content
        .iter()
        .map(|block| match block.get("type") {
            Some(kind) if kind == "text" => {
                let text = block.get("text");
                if truthy(text) {
                    js_string(text)
                } else {
                    String::new()
                }
            }
            kind if truthy(kind) => format!("[{}]", js_string(kind)),
            _ => String::new(),
        })
        .filter(|text| !text.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

fn prefix_lines(text: Option<&Value>, prefix: &str) -> String {
    js_string(text)
        .split('\n')
        .map(|line| format!("{prefix}{line}"))
        .collect::<Vec<_>>()
        .join("\n")
}

fn replaced(old: Option<&Value>, new: Option<&Value>) -> String {
    format!("{}\n{}", prefix_lines(old, "-"), prefix_lines(new, "+"))
}

/// `claudeEditDiff(name, input)`.
pub fn claude_edit_diff(name: &str, input: &Value) -> String {
    match name {
        "Edit" => cap_text(&replaced(input.get("old_string"), input.get("new_string"))),
        "MultiEdit" => cap_text(
            &input
                .get("edits")
                .and_then(Value::as_array)
                .map(|edits| {
                    edits
                        .iter()
                        .map(|edit| replaced(edit.get("old_string"), edit.get("new_string")))
                        .collect::<Vec<_>>()
                        .join("\n@@\n")
                })
                .unwrap_or_default(),
        ),
        "Write" => cap_text(&prefix_lines(input.get("content"), "+")),
        _ => cap_text(&prefix_lines(input.get("new_source"), "+")),
    }
}

/// `claudeStepResult(call, { is_error, content }, null)` for the tools Pi has.
pub fn claude_step_result(
    id: &str,
    name: &str,
    input: &Value,
    failed: bool,
    content: &[Value],
) -> Map<String, Value> {
    let text = blocks_text(content);
    let mut end = Map::new();
    end.insert("id".into(), json!(id));
    end.insert(
        "status".into(),
        json!(if failed { "failed" } else { "done" }),
    );
    let detail = if name == "Bash" {
        Some(cap_output(&format!(
            "$ {}\n{text}",
            js_string(input.get("command"))
        )))
    } else if failed {
        (!text.is_empty()).then(|| cap_text(&text))
    } else if name == "Read" {
        None
    } else if matches!(name, "Edit" | "MultiEdit" | "NotebookEdit" | "Write") {
        Some(claude_edit_diff(name, input))
    } else {
        (!text.is_empty()).then(|| cap_text(&text))
    };
    if let Some(detail) = detail {
        end.insert("detail".into(), json!(detail));
    }
    end
}

/// `claudeRequest(name, input, { requestId, toolUseID })`: the permission card's fields, in Node's order.
pub fn claude_request(
    name: &str,
    input: &Value,
    request_id: &str,
    tool_use: Option<&Value>,
) -> Map<String, Value> {
    let mut card = Map::new();
    card.insert("requestId".into(), json!(request_id));
    card.insert("tool".into(), json!(name));
    card.insert("allowForChat".into(), json!(false));
    if let Some(step) = tool_use.filter(|step| truthy(Some(step))) {
        card.insert("stepId".into(), step.clone());
    }
    if name == "Bash" {
        card.insert("kind".into(), json!("command"));
        card.insert("title".into(), json!("Run this command?"));
        card.insert("command".into(), json!(js_string(input.get("command"))));
    } else if matches!(name, "Edit" | "MultiEdit" | "Write" | "NotebookEdit") {
        let file = js_string(
            input
                .get("file_path")
                .or_else(|| input.get("notebook_path")),
        );
        let verb = if name == "Write" { "Write" } else { "Edit" };
        let shown = basename(&file);
        let shown = if shown.is_empty() { "a file" } else { shown };
        card.insert("kind".into(), json!("edit"));
        card.insert("title".into(), json!(format!("{verb} {shown}?")));
        card.insert(
            "files".into(),
            if file.is_empty() {
                json!([])
            } else {
                json!([file])
            },
        );
        card.insert("diff".into(), json!(claude_edit_diff(name, input)));
    } else {
        let shown = match mcp_name(name) {
            Some((server, tool)) => format!("{tool} from {server}"),
            None => name.to_owned(),
        };
        let detail = serde_json::to_string_pretty(input).unwrap_or_default();
        card.insert("kind".into(), json!("other"));
        card.insert("title".into(), json!(format!("Use {shown}?")));
        card.insert("detail".into(), json!(cap_text(&detail)));
    }
    card
}

/// `claudeAccessRequest`: a read's files, else the card's kind and files.
pub fn access_request(
    name: &str,
    input: &Value,
    card: &Map<String, Value>,
) -> (String, Vec<String>) {
    if matches!(name, "Read" | "Grep" | "Glob") {
        let file = input.get("file_path").or_else(|| input.get("path"));
        if let Some(file) = file.and_then(Value::as_str).filter(|file| !file.is_empty()) {
            return ("read".into(), vec![file.to_owned()]);
        }
    }
    (
        card.get("kind")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_owned(),
        files_of(card),
    )
}

/// The card's `files`.
pub fn files_of(card: &Map<String, Value>) -> Vec<String> {
    card.get("files")
        .and_then(Value::as_array)
        .map(|files| files.iter().map(|file| js_string(Some(file))).collect())
        .unwrap_or_default()
}

fn real(path: &Path) -> std::io::Result<PathBuf> {
    match std::fs::canonicalize(path) {
        Ok(real) => Ok(real),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            let parent = path
                .parent()
                .filter(|parent| *parent != path)
                .ok_or(error)?;
            let name = path.file_name().map(PathBuf::from).unwrap_or_default();
            Ok(real(parent)?.join(name))
        }
        Err(error) => Err(error),
    }
}

/// `insideWorkspace(roots, files, cwd)`: every file, resolved through links, strictly inside one of the roots.
pub fn inside_workspace(roots: &[String], files: &[String], cwd: &str) -> bool {
    let canonical: Option<Vec<PathBuf>> = roots
        .iter()
        .map(|root| std::fs::canonicalize(root).ok())
        .collect();
    let Some(canonical) = canonical else {
        return false;
    };
    !files.is_empty()
        && files.iter().all(|file| {
            let Ok(resolved) = real(Path::new(&resolve(cwd, file))) else {
                return false;
            };
            canonical.iter().any(|root| {
                let relative = relative(&root.to_string_lossy(), &resolved.to_string_lossy());
                !relative.is_empty() && relative != ".." && !relative.starts_with("../")
            })
        })
}

/// What `WorkspaceAccess.answer` decides without the user, if anything: `(decision, message)`.
pub fn access_answer(
    kind: &str,
    files: &[String],
    cwd: &str,
    skills: Option<&Path>,
    read_only_roots: &[String],
) -> Option<(&'static str, Option<&'static str>)> {
    if files.is_empty() {
        return None;
    }
    let inside = |roots: &[String]| {
        roots
            .iter()
            .any(|root| inside_workspace(std::slice::from_ref(root), files, cwd))
    };
    if kind == "read" {
        if let Some(skills) = skills {
            if inside(&[skills.to_string_lossy().into_owned()]) {
                return Some(("allow", None));
            }
        }
    }
    if inside(read_only_roots) {
        return match kind {
            "edit" => Some(("deny", Some(PENDING_WORKTREE_MESSAGE))),
            "read" => Some(("allow", None)),
            _ => None,
        };
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn steps_read_like_claude_code() {
        let tool = as_claude_tool(
            "edit",
            &json!({ "path": "notes.md", "edits": [{ "oldText": "a", "newText": "b" }] }),
            "/w",
        );
        assert_eq!(tool.name, "MultiEdit");
        let step = claude_step("c", &tool.name, &tool.input, None);
        assert_eq!(step["title"], "Edited `notes.md`");
        assert_eq!(step["file"], "/w/notes.md");
        let bash = as_claude_tool("bash", &json!({ "command": "ls" }), "/w");
        assert_eq!(
            claude_step("c", &bash.name, &bash.input, None)["title"],
            "Ran `ls`"
        );
        let card = claude_request("Bash", &bash.input, "1:ui-1", Some(&json!("call-1")));
        assert_eq!(
            card.keys().collect::<Vec<_>>(),
            [
                "requestId",
                "tool",
                "allowForChat",
                "stepId",
                "kind",
                "title",
                "command"
            ]
        );
        assert_eq!(code(&"x".repeat(100)).chars().count(), 82);
    }
}
