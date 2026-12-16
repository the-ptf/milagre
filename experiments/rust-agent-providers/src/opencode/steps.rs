//! The Claude Code steps OpenCode's tools show as: `claudeStep`, `claudeStepResult`, `thinkingStep`, `thinkingEnd`
//! and `code` from `steps.cjs`, `toolMetadata` from `@milagre/shared/tool-activity`, `capOutput` and
//! `claudeEditDiff`. Only what an OpenCode tool reaches: no structured results, which OpenCode never sends.
use super::js::{self, given, object, str_of, string, truthy};
use crate::messages::cap_text;
use regex::Regex;
use serde_json::{json, Map, Value};

const MAX_OUTPUT: usize = 20_000;
const INPUT_LIMIT: usize = 4000;
const ARTIFACT_TOOLS: [&str; 4] = [
    "design_show",
    "design_apply",
    "artifact_show",
    "html_render",
];
const ROUTINE_TOOLS: [&str; 6] = [
    "routine_list",
    "heartbeat_create",
    "routine_create",
    "routine_update",
    "routine_delete",
    "routine_run_now",
];

/// `capOutput`: the last 20,000 UTF-16 units, after a truncation line.
pub fn cap_output(text: &str) -> String {
    if js::length(text) > MAX_OUTPUT {
        format!("… truncated\n{}", js::tail(text, MAX_OUTPUT))
    } else {
        text.to_owned()
    }
}

/// `` `text` `` on one line, at most `max` units.
pub fn code(text: &str, max: usize) -> String {
    let flat = text
        .trim()
        .replace('`', "'")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if js::length(&flat) > max {
        format!("`{}…`", js::head(&flat, max - 1))
    } else {
        format!("`{flat}`")
    }
}

fn code_of(value: Option<&Value>) -> String {
    code(
        &given(value)
            .map(|value| string(Some(value)))
            .unwrap_or_default(),
        80,
    )
}

fn file_name(value: Option<&Value>) -> String {
    match given(value) {
        Some(file) if truthy(Some(file)) => code(js::basename(&string(Some(file))), 80),
        _ => "a file".into(),
    }
}

fn file_path(value: Option<&Value>) -> Option<Value> {
    value
        .and_then(Value::as_str)
        .filter(|file| !file.is_empty())
        .map(|file| json!(file))
}

fn is_secret(key: &str) -> bool {
    let lower = key.to_lowercase();
    ["password", "secret", "token", "authorization", "credential"]
        .iter()
        .any(|word| lower.contains(word))
        || ["apikey", "api_key", "api-key"]
            .iter()
            .any(|word| lower.contains(word))
}

/// `toolMetadata(server, name, input)`.
pub fn tool_metadata(server: &str, name: &str, input: Option<&Value>) -> Map<String, Value> {
    let mut source = Map::new();
    source.insert("name".into(), json!(js::head(name, 160)));
    if !server.is_empty() {
        source.insert("server".into(), json!(js::head(server, 160)));
    }
    let mut out = Map::new();
    out.insert("source".into(), Value::Object(source));
    let skipped = ARTIFACT_TOOLS.contains(&name) || name == "html_preview";
    if let Some(input) = given(input).filter(|_| !skipped) {
        let mut args = js::pretty(input, &is_secret);
        if js::length(&args) > INPUT_LIMIT {
            args = format!("{}\n… input truncated", js::head(&args, INPUT_LIMIT));
        }
        if args != "{}" {
            out.insert("input".into(), json!(args));
        }
    }
    out
}

/// `/^mcp__(.+?)__(.+)$/`.
pub fn mcp_name(name: &str) -> Option<(&str, &str)> {
    let rest = name.strip_prefix("mcp__")?;
    let first = rest.chars().next()?.len_utf8();
    let mut from = first;
    while let Some(found) = rest.get(from..).and_then(|tail| tail.find("__")) {
        let index = from + found;
        if index + 2 < rest.len() {
            return Some((&rest[..index], &rest[index + 2..]));
        }
        from = index + 1;
    }
    None
}

/// Where Milagre's bundled skills live, to show a read of one's `SKILL.md` as `skill_read`.
#[derive(Clone, Debug, Default)]
pub struct Skills {
    file: Option<Regex>,
}

impl Skills {
    pub fn new(directory: Option<&str>) -> Self {
        Skills {
            file: directory.filter(|dir| !dir.is_empty()).map(|dir| {
                Regex::new(&format!(
                    r"{}[\\/]([\w-]+)[\\/]SKILL\.md",
                    regex::escape(dir)
                ))
                .expect("the skill path pattern compiles")
            }),
        }
    }

    /// `bundledSkillRead({ file, command })`.
    fn read(&self, file: Option<&str>, command: Option<&str>) -> Option<String> {
        let pattern = self.file.as_ref()?;
        let reads = |command: &str| {
            let trimmed = command.trim_start();
            ["cat", "head", "tail", "less", "bat", "sed -n"]
                .iter()
                .any(|word| {
                    trimmed.strip_prefix(word).is_some_and(|rest| {
                        rest.chars()
                            .next()
                            .is_none_or(|next| !(next.is_alphanumeric() || next == '_'))
                    })
                })
        };
        let text = match (file, command) {
            (Some(file), _) => file,
            (None, Some(command)) if reads(command) => command,
            _ => return None,
        };
        pattern
            .captures(text)
            .map(|captures| captures[1].to_owned())
    }
}

fn skill_step(id: &str, name: &str, detail: Option<String>) -> Value {
    let mut step = object(vec![
        ("id", Some(json!(id))),
        ("kind", Some(json!("other"))),
        (
            "title",
            Some(json!(format!(
                "Used {} from milagre",
                code("skill_read", 80)
            ))),
        ),
        ("detail", detail.map(Value::String)),
    ]);
    let metadata = tool_metadata("milagre", "skill_read", Some(&json!({ "name": name })));
    step.as_object_mut()
        .expect("a step is an object")
        .extend(metadata);
    step
}

pub fn thinking_step(id: &str) -> Value {
    json!({ "id": id, "kind": "thinking", "title": "Thinking" })
}

fn format_duration(ms: i64) -> String {
    let seconds = ((ms as f64 / 1000.0) + 0.5).floor().max(1.0) as i64;
    if seconds < 60 {
        format!("{seconds}s")
    } else {
        format!("{}m {}s", seconds / 60, seconds % 60)
    }
}

/// `thinkingEnd(id, durationMs, text)`.
pub fn thinking_end(id: &str, duration_ms: i64, text: &str) -> Value {
    object(vec![
        ("id", Some(json!(id))),
        ("status", Some(json!("done"))),
        (
            "title",
            Some(json!(format!(
                "Thought for {}",
                format_duration(duration_ms)
            ))),
        ),
        ("detail", (!text.is_empty()).then(|| json!(cap_text(text)))),
        ("durationMs", Some(json!(duration_ms))),
    ])
}

fn routine_title(server: &str, tool: &str, input: &Value) -> Option<String> {
    if server != "milagre" || !ROUTINE_TOOLS.contains(&tool) {
        return None;
    }
    let name = input
        .get("name")
        .and_then(Value::as_str)
        .filter(|name| !name.is_empty());
    Some(match (tool, name) {
        ("heartbeat_create", Some(name)) => format!("Set Heartbeat \"{name}\""),
        ("heartbeat_create", None) => "Set a Heartbeat".into(),
        ("routine_create", Some(name)) => format!("Set Routine \"{name}\""),
        ("routine_create", None) => "Set a Routine".into(),
        ("routine_delete", _) => "Stopped a Routine".into(),
        _ => "Checked Routines".into(),
    })
}

fn comment_title(tool: &str) -> Option<&'static str> {
    match tool {
        "artifact_resolve_comment" => Some("Resolved a design comment"),
        "artifact_reply_comment" => Some("Replied to a design comment"),
        "browser_resolve_comment" => Some("Resolved a page comment"),
        _ => None,
    }
}

fn comment_detail(input: &Value) -> Option<Value> {
    given(input.get("note"))
        .or_else(|| given(input.get("text")))
        .cloned()
}

fn artifact_title(title: Option<&Value>, tool: &str) -> String {
    let fallback = if tool == "artifact_show" {
        "an artifact"
    } else {
        "a design"
    };
    let shown = match title {
        Some(title) if truthy(Some(title)) => string(Some(title)),
        _ => fallback.to_owned(),
    };
    let verb = if tool == "design_apply" {
        "Edited"
    } else {
        "Showed"
    };
    format!("{verb} {}", code(&shown, 80))
}

fn description(input: &Value) -> String {
    match input.get("description") {
        Some(value) if truthy(Some(value)) => string(Some(value)),
        _ => "a subtask".into(),
    }
}

/// `claudeStep(id, name, input)`.
pub fn claude_step(id: &str, name: &str, input: &Value, skills: &Skills) -> Value {
    let empty = json!({});
    let input = if input.is_object() { input } else { &empty };
    let mcp = mcp_name(name);
    let metadata = mcp
        .map(|(server, tool)| tool_metadata(server, tool, Some(input)))
        .unwrap_or_default();
    let step = |kind: &str, title: String, detail: Option<Value>, file: Option<Value>| {
        let mut value = object(vec![
            ("id", Some(json!(id))),
            ("kind", Some(json!(kind))),
            ("title", Some(json!(title))),
            ("detail", detail),
            ("file", file),
        ]);
        value
            .as_object_mut()
            .expect("a step is an object")
            .extend(metadata.clone());
        value
    };
    let get = |key: &str| input.get(key);
    let command = string(given(get("command")).or(Some(&json!(""))));
    let skill = match name {
        "Read" => skills.read(get("file_path").and_then(Value::as_str), None),
        "Bash" => skills.read(None, get("command").and_then(Value::as_str)),
        _ => None,
    };
    if let Some(skill) = skill {
        let detail =
            (name == "Bash").then(|| cap_output(&format!("$ {}\n", string(get("command")))));
        return skill_step(id, &skill, detail);
    }
    match name {
        "Bash" => {
            let described = get("description")
                .and_then(Value::as_str)
                .map(|text| {
                    js::head(&text.split_whitespace().collect::<Vec<_>>().join(" "), 200).to_owned()
                })
                .unwrap_or_default();
            let mut value = step(
                "shell",
                format!("Ran {}", code_of(get("command"))),
                Some(json!(cap_output(&format!("$ {command}\n")))),
                None,
            );
            if !described.is_empty() {
                value["description"] = json!(described);
            }
            value
        }
        "Read" => step(
            "read",
            format!("Read {}", file_name(get("file_path"))),
            None,
            file_path(get("file_path")),
        ),
        "Edit" | "MultiEdit" | "NotebookEdit" => {
            let file = given(get("file_path")).or_else(|| given(get("notebook_path")));
            step(
                "edit",
                format!("Edited {}", file_name(file)),
                None,
                file_path(file),
            )
        }
        "Write" => step(
            "edit",
            format!("Wrote {}", file_name(get("file_path"))),
            None,
            file_path(get("file_path")),
        ),
        "Grep" => {
            let scope = match get("path") {
                Some(path) if truthy(Some(path)) => format!(" in {}", code_of(Some(path))),
                _ => String::new(),
            };
            step(
                "search",
                format!("Searched for {}{scope}", code_of(get("pattern"))),
                None,
                None,
            )
        }
        "Glob" => step(
            "search",
            format!("Found files matching {}", code_of(get("pattern"))),
            None,
            None,
        ),
        "WebSearch" => step(
            "search",
            format!("Searched the web for {}", code_of(get("query"))),
            None,
            None,
        ),
        "WebFetch" => step(
            "other",
            format!("Fetched {}", code_of(get("url"))),
            None,
            None,
        ),
        "Agent" | "Task" => step(
            "other",
            format!("Ran an agent: {}", description(input)),
            None,
            None,
        ),
        "TodoWrite" => step("other", "Updated the to-do list".into(), None, None),
        _ => match mcp {
            Some(("milagre", tool)) if ARTIFACT_TOOLS.contains(&tool) => {
                let mut value = step("artifact", artifact_title(get("title"), tool), None, None);
                value["tool"] = json!(tool);
                value
            }
            Some(("milagre", tool)) if comment_title(tool).is_some() => step(
                "other",
                comment_title(tool).unwrap_or_default().into(),
                comment_detail(input),
                None,
            ),
            Some((server, tool)) => match routine_title(server, tool, input) {
                Some(title) => step("other", title, None, None),
                None => step(
                    "other",
                    format!("Used {} from {server}", code(tool, 80)),
                    None,
                    None,
                ),
            },
            None => step("other", format!("Used {name}"), None, None),
        },
    }
}

fn prefix_lines(text: Option<&Value>, prefix: &str) -> String {
    let text = given(text)
        .map(|text| string(Some(text)))
        .unwrap_or_default();
    text.split('\n')
        .map(|line| format!("{prefix}{line}"))
        .collect::<Vec<_>>()
        .join("\n")
}

/// `claudeEditDiff(toolName, input)`.
pub fn claude_edit_diff(name: &str, input: &Value) -> String {
    let replaced = |edit: &Value| {
        format!(
            "{}\n{}",
            prefix_lines(edit.get("old_string"), "-"),
            prefix_lines(edit.get("new_string"), "+")
        )
    };
    cap_text(&match name {
        "Edit" => replaced(input),
        "MultiEdit" => input
            .get("edits")
            .and_then(Value::as_array)
            .map(|edits| {
                edits
                    .iter()
                    .map(replaced)
                    .collect::<Vec<_>>()
                    .join("\n@@\n")
            })
            .unwrap_or_default(),
        "Write" => prefix_lines(input.get("content"), "+"),
        _ => prefix_lines(input.get("new_source"), "+"),
    })
}

/// `claudeStepResult({ id, name, input }, { is_error, content: [{ type: "text", text }] }, null)`.
pub fn claude_step_result(id: &str, name: &str, input: &Value, failed: bool, text: &str) -> Value {
    let empty = json!({});
    let input = if input.is_object() { input } else { &empty };
    let end = |extra: Vec<(&str, Option<Value>)>| {
        let mut entries = vec![
            ("id", Some(json!(id))),
            (
                "status",
                Some(json!(if failed { "failed" } else { "done" })),
            ),
        ];
        entries.extend(extra);
        object(entries)
    };
    let detail = || (!text.is_empty()).then(|| json!(cap_text(text)));
    if name == "Bash" {
        let command = given(input.get("command"))
            .map(|command| string(Some(command)))
            .unwrap_or_default();
        return end(vec![(
            "detail",
            Some(json!(cap_output(&format!("$ {command}\n{text}")))),
        )]);
    }
    if failed {
        return end(vec![("detail", detail())]);
    }
    if name == "Read" {
        return end(vec![]);
    }
    if let Some(("milagre", tool)) = mcp_name(name) {
        if ARTIFACT_TOOLS.contains(&tool) {
            let artifact = artifact_ref(text);
            let title = artifact
                .as_ref()
                .map(|artifact| json!(artifact_title(artifact.get("title"), tool)));
            return end(vec![("artifact", artifact), ("title", title)]);
        }
        if comment_title(tool).is_some() {
            return end(vec![("detail", comment_detail(input))]);
        }
        if tool == "heartbeat_create" {
            if let Some((routine, detail)) = routine_ref(text) {
                return end(vec![
                    ("routine", Some(routine)),
                    ("detail", detail.map(|detail| json!(cap_text(&detail)))),
                ]);
            }
        }
    }
    if matches!(name, "Edit" | "MultiEdit" | "NotebookEdit" | "Write") {
        return end(vec![("detail", Some(json!(claude_edit_diff(name, input))))]);
    }
    if name == "TodoWrite" {
        if let Some(todos) = input.get("todos").and_then(Value::as_array) {
            let lines: Vec<String> = todos
                .iter()
                .map(|todo| {
                    let mark = match todo.get("status").and_then(Value::as_str) {
                        Some("completed") => "[x]",
                        Some("in_progress") => "[~]",
                        _ => "[ ]",
                    };
                    format!("{mark} {}", string(todo.get("content")))
                })
                .collect();
            return end(vec![("detail", Some(json!(lines.join("\n"))))]);
        }
    }
    end(vec![("detail", detail())])
}

fn is_integer(value: Option<&Value>) -> bool {
    value
        .and_then(Value::as_f64)
        .is_some_and(|number| number.fract() == 0.0)
}

fn artifact_ref(text: &str) -> Option<Value> {
    let parsed: Value = serde_json::from_str(text.split('\n').next().unwrap_or("")).ok()?;
    let id = parsed.get("id")?.as_str()?;
    let title = parsed.get("title")?.as_str()?;
    if !is_integer(parsed.get("version")) {
        return None;
    }
    let inline = parsed.get("inline") == Some(&Value::Bool(true));
    let height = parsed
        .get("height")
        .filter(|height| is_integer(Some(height)))
        .filter(|height| {
            height
                .as_f64()
                .is_some_and(|h| (24.0..=2000.0).contains(&h))
        });
    let format = parsed
        .get("format")
        .and_then(Value::as_str)
        .filter(|format| *format == "design" || *format == "html");
    let group = parsed
        .get("group")
        .and_then(Value::as_str)
        .filter(|group| !group.is_empty());
    Some(object(vec![
        ("id", Some(json!(id))),
        ("version", parsed.get("version").cloned()),
        ("title", Some(json!(title))),
        ("inline", inline.then_some(json!(true))),
        ("height", height.filter(|_| inline).cloned()),
        ("format", format.map(|format| json!(format))),
        ("group", group.map(|group| json!(group))),
    ]))
}

fn routine_ref(text: &str) -> Option<(Value, Option<String>)> {
    let mut lines = text.split('\n');
    let parsed: Value = serde_json::from_str(lines.next().unwrap_or("")).ok()?;
    let routine = parsed.get("routine")?;
    let id = routine.get("id")?.as_str().filter(|id| !id.is_empty())?;
    let name = routine.get("name")?.as_str()?;
    let rest = lines.collect::<Vec<_>>().join("\n");
    let detail = rest.trim();
    Some((
        json!({ "id": id, "name": name }),
        (!detail.is_empty()).then(|| detail.to_owned()),
    ))
}

/// The text of a tool's result content: `str(x)`.
pub fn text_of(value: Option<&Value>) -> String {
    str_of(value).to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn steps_match_node() {
        let skills = Skills::new(Some("/app/bundled-skills"));
        assert_eq!(
            claude_step(
                "1",
                "Bash",
                &json!({ "command": "npm  test", "description": " Run\n tests " }),
                &skills
            ),
            json!({ "id": "1", "kind": "shell", "title": "Ran `npm test`", "detail": "$ npm  test\n", "description": "Run tests" })
        );
        assert_eq!(
            claude_step(
                "2",
                "Read",
                &json!({ "file_path": "/app/bundled-skills/design/SKILL.md" }),
                &skills
            )["title"],
            "Used `skill_read` from milagre"
        );
        assert_eq!(
            claude_step(
                "3",
                "mcp__linear__get_issue",
                &json!({ "id": "A-1" }),
                &skills
            ),
            json!({ "id": "3", "kind": "other", "title": "Used `get_issue` from linear", "source": { "name": "get_issue", "server": "linear" }, "input": "{\n  \"id\": \"A-1\"\n}" })
        );
        assert_eq!(
            claude_step_result(
                "4",
                "Edit",
                &json!({ "old_string": "a", "new_string": "b" }),
                false,
                ""
            ),
            json!({ "id": "4", "status": "done", "detail": "-a\n+b" })
        );
        assert_eq!(
            thinking_end("t", 1500, "hm"),
            json!({ "id": "t", "status": "done", "title": "Thought for 2s", "detail": "hm", "durationMs": 1500 })
        );
        assert_eq!(code(&"x".repeat(100), 80).chars().count(), 82);
        assert_eq!(mcp_name("mcp__a__b__c"), Some(("a", "b__c")));
    }
}
