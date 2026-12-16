//! `opencode-events.cjs`: OpenCode's server events as Milagre's agent events, its tools as Claude Code's, and its
//! errors as notices.
use super::js::{self, given, num, number, str_of, string};
use super::steps::{self, Skills};
use crate::messages::cap_text;
use regex::Regex;
use serde_json::{json, Map, Value};
use std::{
    collections::{HashMap, HashSet},
    sync::OnceLock,
};

const BUILT_IN: [&str; 22] = [
    "shell",
    "bash",
    "read",
    "write",
    "edit",
    "multiedit",
    "patch",
    "apply_patch",
    "grep",
    "glob",
    "list",
    "lsp",
    "codesearch",
    "webfetch",
    "websearch",
    "todowrite",
    "todoread",
    "question",
    "subagent",
    "task",
    "skill",
    "execute",
];

/// One tool call the turn saw: its OpenCode name and input.
#[derive(Clone, Debug)]
pub struct Call {
    pub name: String,
    pub input: Value,
}

#[derive(Clone, Debug)]
pub struct Thinking {
    pub id: String,
    pub text: String,
    pub started_at: i64,
}

#[derive(Clone, Debug)]
pub struct Subagent {
    pub step_id: String,
    pub text: String,
}

/// The turn's state `mapOpenCodeEvent` reads and writes.
#[derive(Debug, Default)]
pub struct State {
    pub session_id: Option<String>,
    pub turn_id: Option<String>,
    pub has_text: bool,
    pub text_break: bool,
    pub calls: Vec<(String, Call)>,
    pub names: HashMap<String, String>,
    pub subagents: Vec<(String, Subagent)>,
    pub servers: Map<String, Value>,
    pub cwd: String,
    pub thinking: Option<Thinking>,
    pub thinking_count: u64,
    pub last_tokens: Option<Value>,
    pub cost: f64,
    pub compacting: bool,
    pub skills: Skills,
}

impl State {
    pub fn call(&self, id: &str) -> Option<&Call> {
        self.calls
            .iter()
            .find(|(key, _)| key == id)
            .map(|(_, call)| call)
    }

    pub fn remove_call(&mut self, id: &str) -> Option<Call> {
        let index = self.calls.iter().position(|(key, _)| key == id)?;
        Some(self.calls.remove(index).1)
    }

    pub fn subagent(&self, session: &str) -> Option<&Subagent> {
        self.subagents
            .iter()
            .find(|(key, _)| key == session)
            .map(|(_, subagent)| subagent)
    }

    pub fn subagent_mut(&mut self, session: &str) -> Option<&mut Subagent> {
        self.subagents
            .iter_mut()
            .find(|(key, _)| key == session)
            .map(|(_, subagent)| subagent)
    }

    pub fn remove_subagent(&mut self, session: &str) -> Option<Subagent> {
        let index = self.subagents.iter().position(|(key, _)| key == session)?;
        Some(self.subagents.remove(index).1)
    }

    fn turn(&self) -> Value {
        self.turn_id.clone().map_or(Value::Null, Value::String)
    }
}

/// `{ server, tool }` for an MCP tool's name; `servers` maps registered names to shown ones.
pub fn mcp_tool(name: &str, servers: &Map<String, Value>) -> Option<(String, String)> {
    if BUILT_IN.contains(&name) || !name.contains('_') {
        return None;
    }
    let mut registered: Vec<&String> = servers.keys().collect();
    registered.sort_by_key(|server| std::cmp::Reverse(js::length(server)));
    if let Some(server) = registered
        .into_iter()
        .find(|server| name.starts_with(&format!("{server}_")))
    {
        return Some((
            string(servers.get(server)),
            name[server.len() + 1..].to_owned(),
        ));
    }
    let cut = name.find('_')?;
    Some((name[..cut].to_owned(), name[cut + 1..].to_owned()))
}

fn absolute(cwd: &str, file: Option<&Value>) -> Option<Value> {
    let file = file
        .and_then(Value::as_str)
        .filter(|file| !file.is_empty())?;
    Some(json!(js::resolve(cwd, file)))
}

fn either<'a>(input: &'a Value, a: &str, b: &str) -> Option<&'a Value> {
    given(input.get(a)).or_else(|| input.get(b))
}

/// `asClaudeTool(name, input, cwd, servers)`: `(name, input)` with `undefined` fields left out.
pub fn as_claude_tool(
    name: &str,
    input: &Value,
    cwd: &str,
    servers: &Map<String, Value>,
) -> (String, Value) {
    let s = |key: &str| json!(str_of(input.get(key)));
    let object = |entries: Vec<(&str, Option<Value>)>| js::object(entries);
    match name {
        "shell" | "bash" => {
            let description = input
                .get("description")
                .filter(|value| js::truthy(Some(value)))
                .cloned();
            (
                "Bash".into(),
                object(vec![
                    ("command", Some(s("command"))),
                    ("description", description),
                ]),
            )
        }
        "read" => (
            "Read".into(),
            object(vec![(
                "file_path",
                absolute(cwd, either(input, "path", "filePath")),
            )]),
        ),
        "write" => (
            "Write".into(),
            object(vec![
                (
                    "file_path",
                    absolute(cwd, either(input, "path", "filePath")),
                ),
                ("content", Some(s("content"))),
            ]),
        ),
        "edit" => (
            "Edit".into(),
            object(vec![
                (
                    "file_path",
                    absolute(cwd, either(input, "path", "filePath")),
                ),
                ("old_string", Some(s("oldString"))),
                ("new_string", Some(s("newString"))),
            ]),
        ),
        "grep" => (
            "Grep".into(),
            object(vec![
                ("pattern", Some(s("pattern"))),
                ("path", input.get("path").cloned()),
            ]),
        ),
        "glob" => ("Glob".into(), json!({ "pattern": s("pattern") })),
        "webfetch" => ("WebFetch".into(), json!({ "url": s("url") })),
        "websearch" => ("WebSearch".into(), json!({ "query": s("query") })),
        "todowrite" => {
            let todos = input
                .get("todos")
                .filter(|todos| todos.is_array())
                .cloned()
                .unwrap_or_else(|| json!([]));
            ("TodoWrite".into(), json!({ "todos": todos }))
        }
        "subagent" | "task" => (
            "Task".into(),
            object(vec![
                ("description", Some(s("description"))),
                ("prompt", Some(s("prompt"))),
                (
                    "subagent_type",
                    given(input.get("agent"))
                        .or_else(|| input.get("subagent_type"))
                        .cloned(),
                ),
            ]),
        ),
        _ => match mcp_tool(name, servers) {
            Some((server, tool)) => (format!("mcp__{server}__{tool}"), input.clone()),
            None => (name.to_owned(), input.clone()),
        },
    }
}

fn patch_detail(metadata: Option<&Value>) -> Option<String> {
    let patches: Vec<&str> = metadata?
        .get("files")?
        .as_array()?
        .iter()
        .filter(|file| file.is_object())
        .map(|file| str_of(file.get("patch")))
        .filter(|patch| !patch.is_empty())
        .collect();
    (!patches.is_empty()).then(|| cap_text(&patches.join("\n")))
}

fn open_code_step(id: &str, name: &str, input: &Value, state: &State) -> Value {
    let truthy_or = |key: &str, fallback: &str| match input.get(key) {
        Some(value) if js::truthy(Some(value)) => string(Some(value)),
        _ => fallback.to_owned(),
    };
    match name {
        "list" => {
            json!({ "id": id, "kind": "read", "title": format!("Listed {}", steps::code(&truthy_or("path", "."), 80)) })
        }
        "apply_patch" | "patch" => json!({ "id": id, "kind": "edit", "title": "Edited files" }),
        "execute" => {
            let code = cap_text(str_of(input.get("code")));
            js::object(vec![
                ("id", Some(json!(id))),
                ("kind", Some(json!("other"))),
                ("title", Some(json!("Ran code"))),
                ("detail", (!code.is_empty()).then(|| json!(code))),
            ])
        }
        "skill" => {
            let skill = given(input.get("name"))
                .map(|name| string(Some(name)))
                .unwrap_or_else(|| "a".into());
            json!({ "id": id, "kind": "other", "title": format!("Used the {} skill", steps::code(&skill, 80)) })
        }
        _ => {
            let (tool, input) = as_claude_tool(name, input, &state.cwd, &state.servers);
            steps::claude_step(id, &tool, &input, &state.skills)
        }
    }
}

/// The text a tool's result carries, or its error's message.
pub fn result_text(data: &Value) -> String {
    let text: String = data
        .get("content")
        .and_then(Value::as_array)
        .map(|blocks| {
            blocks
                .iter()
                .map(|block| {
                    if block.get("type").and_then(Value::as_str) == Some("text") {
                        str_of(block.get("text"))
                    } else {
                        ""
                    }
                })
                .collect()
        })
        .unwrap_or_default();
    if text.is_empty() {
        str_of(data.get("error").and_then(|error| error.get("message"))).to_owned()
    } else {
        text
    }
}

fn step_result(id: &str, call: &Call, data: &Value, failed: bool, state: &State) -> Value {
    let detail = patch_detail(data.get("metadata"));
    if let Some(detail) = detail.filter(|_| !failed) {
        return json!({ "id": id, "status": "done", "detail": detail });
    }
    if matches!(
        call.name.as_str(),
        "apply_patch" | "patch" | "execute" | "list" | "skill"
    ) {
        let text = result_text(data);
        return js::object(vec![
            ("id", Some(json!(id))),
            (
                "status",
                Some(json!(if failed { "failed" } else { "done" })),
            ),
            ("detail", (!text.is_empty()).then(|| json!(cap_text(&text)))),
        ]);
    }
    let (tool, input) = as_claude_tool(&call.name, &call.input, &state.cwd, &state.servers);
    steps::claude_step_result(id, &tool, &input, failed, &result_text(data))
}

/// `closeThinking(state)`.
pub fn close_thinking(state: &mut State, now: i64) -> Vec<Value> {
    let Some(thinking) = state.thinking.take() else {
        return Vec::new();
    };
    let mut end = steps::thinking_end(&thinking.id, now - thinking.started_at, &thinking.text);
    end.as_object_mut()
        .expect("a step end is an object")
        .insert("type".into(), json!("step-completed"));
    vec![with_type_first(end)]
}

fn with_type_first(value: Value) -> Value {
    let Value::Object(map) = value else {
        return value;
    };
    let mut out = Map::new();
    if let Some(kind) = map.get("type") {
        out.insert("type".into(), kind.clone());
    }
    for (key, value) in map {
        if key != "type" {
            out.insert(key, value);
        }
    }
    Value::Object(out)
}

fn text_delta(state: &mut State, value: &str) -> Vec<Value> {
    let mut events = Vec::new();
    if state.has_text && state.text_break {
        events.push(json!({ "type": "text-delta", "messageId": state.turn(), "text": "\n\n", "startsMessage": true }));
    }
    state.text_break = false;
    state.has_text = true;
    events.push(json!({ "type": "text-delta", "messageId": state.turn(), "text": value }));
    events
}

fn tool_called(data: &Value, state: &mut State, now: i64) -> Vec<Value> {
    let id = str_of(data.get("id")).to_owned();
    if id.is_empty() || state.call(&id).is_some() {
        return Vec::new();
    }
    let name = Some(str_of(data.get("name")))
        .filter(|name| !name.is_empty())
        .map(str::to_owned)
        .or_else(|| state.names.get(&id).cloned())
        .unwrap_or_else(|| "tool".into());
    let input = data
        .get("input")
        .filter(|input| input.is_object() || input.is_array())
        .cloned()
        .unwrap_or_else(|| json!({}));
    state.calls.push((
        id.clone(),
        Call {
            name: name.clone(),
            input: input.clone(),
        },
    ));
    state.text_break = true;
    let mut events = close_thinking(state, now);
    if name != "question" {
        events.push(
            json!({ "type": "step-started", "step": open_code_step(&id, &name, &input, state) }),
        );
    }
    events
}

fn child_session(data: &Value) -> Option<String> {
    static SESSION: OnceLock<Regex> = OnceLock::new();
    if let Some(child) = given(
        data.get("metadata")
            .and_then(|metadata| metadata.get("sessionID")),
    ) {
        return child.as_str().map(str::to_owned);
    }
    let pattern = SESSION.get_or_init(|| {
        Regex::new(r"sessionID:\s*(ses_\w+)").expect("the session pattern compiles")
    });
    pattern
        .captures(&result_text(data))
        .map(|captures| captures[1].to_owned())
}

fn tool_ended(data: &Value, state: &mut State, failed: bool) -> Vec<Value> {
    let id = str_of(data.get("id")).to_owned();
    let Some(call) = state.call(&id).cloned() else {
        return Vec::new();
    };
    if call.name == "subagent" || call.name == "task" {
        if let Some(child) = child_session(data).filter(|_| !failed) {
            match state.subagent_mut(&child) {
                Some(subagent) => {
                    *subagent = Subagent {
                        step_id: id,
                        text: String::new(),
                    }
                }
                None => state.subagents.push((
                    child,
                    Subagent {
                        step_id: id,
                        text: String::new(),
                    },
                )),
            }
            return Vec::new();
        }
    }
    state.remove_call(&id);
    if call.name == "question" {
        return Vec::new();
    }
    let mut end = step_result(&id, &call, data, failed, state);
    end.as_object_mut()
        .expect("a step end is an object")
        .insert("type".into(), json!("step-completed"));
    vec![with_type_first(end)]
}

/// `mapOpenCodeEvent(event, state)`: Milagre events for one event in the turn's own session.
pub fn map_event(event: &Value, state: &mut State, now: i64) -> Vec<Value> {
    let empty = json!({});
    let data = given(event.get("data")).unwrap_or(&empty);
    match str_of(event.get("type")) {
        "session.step.started" => {
            if state.has_text {
                state.text_break = true;
            }
            Vec::new()
        }
        "session.reasoning.started" => {
            state.thinking_count += 1;
            let id = format!(
                "thinking-{}-{}",
                state.turn_id.as_deref().unwrap_or("null"),
                state.thinking_count
            );
            state.thinking = Some(Thinking {
                id: id.clone(),
                text: String::new(),
                started_at: now,
            });
            state.text_break = true;
            vec![json!({ "type": "step-started", "step": steps::thinking_step(&id) })]
        }
        "session.reasoning.delta" => {
            let value = str_of(data.get("delta"));
            match state.thinking.as_mut() {
                Some(thinking) if !value.is_empty() => {
                    thinking.text.push_str(value);
                    vec![json!({ "type": "step-output", "id": thinking.id, "text": value })]
                }
                _ => Vec::new(),
            }
        }
        "session.reasoning.ended" => {
            if let (Some(thinking), Some(text)) = (
                state.thinking.as_mut(),
                data.get("text").and_then(Value::as_str),
            ) {
                thinking.text = text.to_owned();
            }
            close_thinking(state, now)
        }
        "session.text.delta" => {
            let value = str_of(data.get("delta"));
            if value.is_empty() {
                return Vec::new();
            }
            let mut events = close_thinking(state, now);
            events.extend(text_delta(state, value));
            events
        }
        "session.tool.input.started" => {
            if js::truthy(data.get("id")) && js::truthy(data.get("name")) {
                state
                    .names
                    .insert(string(data.get("id")), string(data.get("name")));
            }
            Vec::new()
        }
        "session.tool.called" => tool_called(data, state, now),
        "session.tool.success" => tool_ended(data, state, false),
        "session.tool.failed" => tool_ended(data, state, true),
        "session.step.ended" | "session.step.failed" => {
            if js::truthy(data.get("tokens")) {
                state.last_tokens = data.get("tokens").cloned();
            }
            let cost = number(data.get("cost"));
            if cost > 0.0 {
                state.cost += cost;
            }
            Vec::new()
        }
        "session.compaction.started" => vec![json!({ "type": "context-compacting" })],
        "session.compaction.ended" => {
            let trigger = if data.get("reason").and_then(Value::as_str) == Some("manual") {
                "manual"
            } else {
                "auto"
            };
            vec![json!({ "type": "context-compacted", "trigger": trigger })]
        }
        _ => Vec::new(),
    }
}

/// `contextUsage(state, size)`.
pub fn context_usage(state: &State, size: f64) -> Option<Value> {
    let tokens = state.last_tokens.as_ref()?;
    if size.is_nan() || size <= 0.0 {
        return None;
    }
    let cache = tokens.get("cache");
    let used: f64 = [
        tokens.get("input"),
        tokens.get("output"),
        cache.and_then(|cache| cache.get("read")),
        cache.and_then(|cache| cache.get("write")),
    ]
    .into_iter()
    .map(|value| {
        let value = number(value);
        if value.is_nan() {
            0.0
        } else {
            value
        }
    })
    .sum();
    if used.is_nan() || used <= 0.0 {
        return None;
    }
    let mut usage = json!({ "type": "context-usage", "used": num(used), "size": num(size) });
    if state.cost > 0.0 {
        usage["cost"] = num(state.cost);
    }
    Some(usage)
}

const LIMIT_TYPES: [&str; 6] = [
    "provider.rate-limit",
    "provider.go-limit",
    "provider.free-limit",
    "provider.budget-limit",
    "provider.model-budget-limit",
    "provider.chatgpt-limit",
];

fn body_of(error: Option<&Value>) -> Option<Value> {
    let body = error?.get("response")?.get("body");
    match body {
        None | Some(Value::Null) => None,
        Some(Value::String(text)) => serde_json::from_str(text).ok(),
        Some(Value::Number(number)) => serde_json::from_str(&number.to_string()).ok(),
        Some(Value::Bool(flag)) => Some(json!(flag)),
        Some(_) => None,
    }
}

/// `limitReset(error, clock)`: when a usage limit resets, as an ISO time.
pub fn limit_reset(error: Option<&Value>, now: i64) -> Option<String> {
    let body = body_of(error);
    let reset = body.as_ref().and_then(|body| {
        given(body.get("resetsAt"))
            .or_else(|| given(body.get("error").and_then(|error| error.get("resetsAt"))))
    });
    match reset {
        Some(Value::Number(number)) => {
            let value = number.as_f64().unwrap_or(0.0);
            if value > 0.0 {
                let ms = if value < 1e12 { value * 1000.0 } else { value };
                return js::iso(ms as i64);
            }
        }
        Some(Value::String(text)) => {
            if let Some(ms) = js::parse_date(text) {
                return js::iso(ms);
            }
        }
        _ => {}
    }
    let retry = number(error.and_then(|error| error.get("retryAfterMs")));
    if retry > 0.0 {
        return js::iso(now + retry as i64);
    }
    None
}

/// A Go window, Zen's free tier or a budget that ran out; an empty Zen balance (402) never resets.
pub fn is_usage_limit(error: Option<&Value>) -> bool {
    let kind = error
        .and_then(|error| error.get("type"))
        .and_then(Value::as_str);
    kind.is_some_and(|kind| LIMIT_TYPES.contains(&kind))
        || (kind == Some("provider.quota")
            && error.and_then(|error| error.get("status")) != Some(&json!(402)))
}

pub fn is_login_error(error: Option<&Value>) -> bool {
    let error = error.filter(|error| !error.is_null());
    error
        .and_then(|error| error.get("type"))
        .and_then(Value::as_str)
        == Some("provider.auth")
        || error.and_then(|error| error.get("status")) == Some(&json!(401))
}

/// `errorText(error)`: OpenCode's error as one line.
pub fn error_text(error: Option<&Value>) -> String {
    let message = str_of(error.and_then(|error| error.get("message"))).trim();
    if !message.is_empty() && message != "<none>" {
        return message.to_owned();
    }
    let body = body_of(error);
    let title = body.as_ref().and_then(|body| {
        given(body.get("error").and_then(|error| error.get("message")))
            .or_else(|| given(body.get("message")))
            .or_else(|| given(body.get("title")))
    });
    let title = str_of(title).trim();
    if !title.is_empty() {
        return title.to_owned();
    }
    match error.and_then(|error| error.get("status")) {
        Some(status) if js::truthy(Some(status)) => format!("HTTP {}", string(Some(status))),
        _ => "OpenCode stopped with an error.".into(),
    }
}

/// The ids of the tool calls still open, as `[...state.calls.keys()]`.
pub fn open_calls(state: &State) -> Vec<String> {
    state.calls.iter().map(|(id, _)| id.clone()).collect()
}

/// Child sessions a subagent call started: `this.children`.
pub type Children = HashSet<String>;

#[cfg(test)]
mod tests {
    use super::*;

    fn state() -> State {
        State {
            turn_id: Some("t".into()),
            cwd: "/w".into(),
            ..State::default()
        }
    }

    #[test]
    fn maps_text_thinking_and_tools() {
        let mut state = state();
        let event = |kind: &str, data: Value| json!({ "type": kind, "data": data });
        assert_eq!(
            map_event(
                &event("session.text.delta", json!({ "delta": "Hi" })),
                &mut state,
                0
            )
            .len(),
            1
        );
        let started = map_event(
            &event("session.reasoning.started", json!({})),
            &mut state,
            0,
        );
        assert_eq!(started[0]["step"]["id"], "thinking-t-1");
        let called = map_event(
            &event(
                "session.tool.called",
                json!({ "id": "c", "name": "read", "input": { "path": "a.ts" } }),
            ),
            &mut state,
            2000,
        );
        assert_eq!(called[0]["title"], "Thought for 2s");
        assert_eq!(called[1]["step"]["file"], "/w/a.ts");
        let ended = map_event(
            &event("session.tool.success", json!({ "id": "c", "content": [] })),
            &mut state,
            0,
        );
        assert_eq!(
            ended,
            vec![json!({ "type": "step-completed", "id": "c", "status": "done" })]
        );
        let text = map_event(
            &event("session.text.delta", json!({ "delta": "more" })),
            &mut state,
            0,
        );
        assert_eq!(text[0]["startsMessage"], true);
    }

    #[test]
    fn errors_and_limits() {
        let error = json!({ "type": "provider.go-limit", "message": "<none>", "response": { "body": "{\"resetsAt\":1800000000}" } });
        assert!(is_usage_limit(Some(&error)));
        assert_eq!(
            limit_reset(Some(&error), 0).unwrap(),
            "2027-01-15T08:00:00.000Z"
        );
        assert_eq!(error_text(Some(&error)), "OpenCode stopped with an error.");
        assert_eq!(error_text(Some(&json!({ "status": 500 }))), "HTTP 500");
        assert!(!is_usage_limit(Some(
            &json!({ "type": "provider.quota", "status": 402 })
        )));
        assert!(is_login_error(Some(&json!({ "status": 401 }))));
        let mut state = state();
        state.last_tokens = Some(json!({ "input": 900, "output": 100, "cache": { "read": 0 } }));
        state.cost = 0.01;
        assert_eq!(
            context_usage(&state, 200_000.0),
            Some(json!({ "type": "context-usage", "used": 1000, "size": 200000, "cost": 0.01 }))
        );
    }
}
