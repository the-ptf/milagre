//! `pi-events.cjs`: Pi's session events as Milagre's, the turn's local-model metrics, and the model's error.
use super::js::{finite, js_number, js_string, js_value, number_of, truthy};
use super::tools::{as_claude_tool, claude_step, claude_step_result, code, Skills};
use crate::messages::cap_text;
use serde_json::{json, Map, Value};
use std::time::Instant;

struct Thinking {
    id: String,
    text: String,
    started: Instant,
}

/// What the Node session keeps on `this.state` for mapping a turn's events.
pub struct TurnState {
    pub turn_id: String,
    pub cwd: String,
    has_text: bool,
    text_break: bool,
    thinking: Option<Thinking>,
    thinking_count: u64,
    calls: Vec<(String, String, Value)>,
    outputs: Vec<(String, String)>,
}

impl TurnState {
    pub fn new(cwd: String) -> TurnState {
        TurnState {
            turn_id: String::new(),
            cwd,
            has_text: false,
            text_break: false,
            thinking: None,
            thinking_count: 0,
            calls: Vec::new(),
            outputs: Vec::new(),
        }
    }

    /// A new turn's id, with no text shown yet.
    pub fn begin(&mut self, turn_id: String) {
        self.turn_id = turn_id;
        self.has_text = false;
        self.text_break = false;
    }

    /// `closeThinking(state)`.
    pub fn close_thinking(&mut self) -> Vec<Value> {
        let Some(thinking) = self.thinking.take() else {
            return vec![];
        };
        let duration = thinking.started.elapsed().as_millis() as f64;
        let seconds = (duration / 1000.0).round().max(1.0);
        let title = if seconds < 60.0 {
            format!("Thought for {seconds}s")
        } else {
            format!(
                "Thought for {}m {}s",
                (seconds / 60.0).floor(),
                seconds % 60.0
            )
        };
        let mut end = Map::new();
        end.insert("type".into(), json!("step-completed"));
        end.insert("id".into(), json!(thinking.id));
        end.insert("status".into(), json!("done"));
        end.insert("title".into(), json!(title));
        if !thinking.text.is_empty() {
            end.insert("detail".into(), json!(cap_text(&thinking.text)));
        }
        end.insert("durationMs".into(), js_number(duration));
        vec![Value::Object(end)]
    }

    /// The steps still open when the turn ends, failed, then nothing kept.
    pub fn end_calls(&mut self) -> Vec<Value> {
        let open = self
            .calls
            .drain(..)
            .map(|(id, _, _)| json!({ "type": "step-completed", "id": id, "status": "failed" }))
            .collect();
        self.outputs.clear();
        open
    }

    fn text_delta(&mut self, value: &str) -> Vec<Value> {
        let mut events = Vec::new();
        if self.has_text && self.text_break {
            events.push(json!({ "type": "text-delta", "messageId": self.turn_id, "text": "\n\n", "startsMessage": true }));
        }
        self.text_break = false;
        self.has_text = true;
        events.push(json!({ "type": "text-delta", "messageId": self.turn_id, "text": value }));
        events
    }

    fn assistant_update(&mut self, update: Option<&Value>) -> Vec<Value> {
        let kind = update
            .and_then(|update| update.get("type"))
            .and_then(Value::as_str);
        let text = |key| {
            update
                .and_then(|update| update.get(key))
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_owned()
        };
        match kind {
            Some("thinking_start") => {
                self.thinking_count += 1;
                let id = format!("thinking-{}", self.thinking_count);
                self.thinking = Some(Thinking {
                    id: id.clone(),
                    text: String::new(),
                    started: Instant::now(),
                });
                self.text_break = true;
                vec![
                    json!({ "type": "step-started", "step": { "id": id, "kind": "thinking", "title": "Thinking" } }),
                ]
            }
            Some("thinking_delta") => {
                let value = text("delta");
                match self.thinking.as_mut() {
                    Some(thinking) if !value.is_empty() => {
                        thinking.text.push_str(&value);
                        vec![json!({ "type": "step-output", "id": thinking.id, "text": value })]
                    }
                    _ => vec![],
                }
            }
            Some("thinking_end") => {
                if let (Some(thinking), Some(content)) = (
                    self.thinking.as_mut(),
                    update
                        .and_then(|update| update.get("content"))
                        .and_then(Value::as_str),
                ) {
                    thinking.text = content.to_owned();
                }
                self.close_thinking()
            }
            Some("text_delta") => {
                let value = text("delta");
                if value.is_empty() {
                    return vec![];
                }
                let mut events = self.close_thinking();
                events.extend(self.text_delta(&value));
                events
            }
            _ => vec![],
        }
    }

    /// `mapPiEvent(event, state)`.
    pub fn map(&mut self, event: &Value, skills: Option<&Skills>) -> Vec<Value> {
        let id = || js_string(event.get("toolCallId").filter(|id| !id.is_null()));
        let args = || {
            event
                .get("args")
                .filter(|args| !args.is_null())
                .cloned()
                .unwrap_or_else(|| json!({}))
        };
        match event.get("type").and_then(Value::as_str) {
            Some("message_update") => self.assistant_update(event.get("assistantMessageEvent")),
            Some("tool_execution_start") => {
                let id = id();
                if id.is_empty() {
                    return vec![];
                }
                let name = js_string(event.get("toolName"));
                let input = args();
                match self.calls.iter_mut().find(|(open, _, _)| *open == id) {
                    Some(call) => *call = (id.clone(), name.clone(), input.clone()),
                    None => self.calls.push((id.clone(), name.clone(), input.clone())),
                }
                self.text_break = true;
                let mut events = self.close_thinking();
                events.push(json!({ "type": "step-started", "step": pi_step(&id, &name, &input, &self.cwd, skills) }));
                events
            }
            Some("tool_execution_update") => {
                let id = id();
                if !self
                    .calls
                    .iter()
                    .any(|(open, name, _)| *open == id && name == "bash")
                {
                    return vec![];
                }
                let text: String = event
                    .get("partialResult")
                    .and_then(|result| result.get("content"))
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .map(|block| {
                        if block.get("type") == Some(&json!("text")) {
                            block.get("text").and_then(Value::as_str).unwrap_or("")
                        } else {
                            ""
                        }
                    })
                    .collect();
                let seen = self
                    .outputs
                    .iter()
                    .find(|(open, _)| *open == id)
                    .map(|(_, seen)| seen.clone())
                    .unwrap_or_default();
                if !text.starts_with(&seen) || text.len() == seen.len() {
                    return vec![];
                }
                let added = text[seen.len()..].to_owned();
                match self.outputs.iter_mut().find(|(open, _)| *open == id) {
                    Some(output) => output.1 = text,
                    None => self.outputs.push((id.clone(), text)),
                }
                vec![json!({ "type": "step-output", "id": id, "text": added })]
            }
            Some("tool_execution_end") => {
                let id = id();
                let (name, input) = match self.calls.iter().position(|(open, _, _)| *open == id) {
                    Some(index) => {
                        let (_, name, input) = self.calls.remove(index);
                        (name, input)
                    }
                    None => (js_string(event.get("toolName")), args()),
                };
                self.outputs.retain(|(open, _)| *open != id);
                let tool = as_claude_tool(&name, &input, &self.cwd);
                let content: Vec<Value> = event
                    .get("result")
                    .and_then(|result| result.get("content"))
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                let mut end = Map::new();
                end.insert("type".into(), json!("step-completed"));
                end.extend(claude_step_result(
                    &id,
                    &tool.name,
                    &tool.input,
                    truthy(event.get("isError")),
                    &content,
                ));
                if let Some(duration) = finite(event.get("durationMs")) {
                    end.insert("durationMs".into(), js_number(duration));
                }
                vec![Value::Object(end)]
            }
            Some("compaction_start") => vec![json!({ "type": "context-compacting" })],
            Some("compaction_end") => {
                let Some(result) = event.get("result").filter(|result| truthy(Some(result))) else {
                    return vec![];
                };
                let mut compacted = Map::new();
                compacted.insert("type".into(), json!("context-compacted"));
                let trigger = if event.get("reason") == Some(&json!("manual")) {
                    "manual"
                } else {
                    "auto"
                };
                compacted.insert("trigger".into(), json!(trigger));
                if let Some(before) = result
                    .get("tokensBefore")
                    .filter(|v| finite(Some(v)).is_some())
                {
                    compacted.insert("before".into(), js_value(before));
                }
                if let Some(after) = result
                    .get("estimatedTokensAfter")
                    .filter(|v| finite(Some(v)).is_some())
                {
                    compacted.insert("after".into(), js_value(after));
                }
                vec![Value::Object(compacted)]
            }
            _ => vec![],
        }
    }
}

fn pi_step(id: &str, name: &str, input: &Value, cwd: &str, skills: Option<&Skills>) -> Value {
    if name == "ls" {
        let path = input.get("path").filter(|path| truthy(Some(path)));
        let shown = path.map_or_else(|| ".".to_owned(), |path| js_string(Some(path)));
        return json!({ "id": id, "kind": "read", "title": format!("Listed {}", code(&shown)) });
    }
    if name == "tool_search" {
        let query = js_string(input.get("query").filter(|query| !query.is_null()));
        return json!({ "id": id, "kind": "search", "title": format!("Searched tools for {}", code(&query)) });
    }
    let tool = as_claude_tool(name, input, cwd);
    claude_step(id, &tool.name, &tool.input, skills)
}

/// `createTurnMetrics`: how the local model ran this turn, timed here since Pi reports no timings.
pub struct TurnMetrics {
    started: Instant,
    calls: u64,
    prefill_ms: f64,
    decode_ms: f64,
    prefill_tokens: f64,
    output_tokens: f64,
    input_tokens: f64,
    first_token: Option<Instant>,
    call_started: Instant,
    message_started: Option<Instant>,
}

fn millis(from: Instant, to: Instant) -> f64 {
    to.saturating_duration_since(from).as_millis() as f64
}

fn or_zero(value: f64) -> f64 {
    if value.is_nan() || value == 0.0 {
        0.0
    } else {
        value
    }
}

impl TurnMetrics {
    pub fn new() -> TurnMetrics {
        let now = Instant::now();
        TurnMetrics {
            started: now,
            calls: 0,
            prefill_ms: 0.0,
            decode_ms: 0.0,
            prefill_tokens: 0.0,
            output_tokens: 0.0,
            input_tokens: 0.0,
            first_token: None,
            call_started: now,
            message_started: None,
        }
    }

    pub fn event(&mut self, event: &Value) {
        let at = Instant::now();
        let kind = event.get("type").and_then(Value::as_str);
        if kind == Some("turn_start") {
            self.call_started = at;
        }
        let message = event.get("message");
        if message.and_then(|message| message.get("role")) != Some(&json!("assistant")) {
            return;
        }
        if kind == Some("message_start") {
            self.first_token.get_or_insert(at);
            self.message_started = Some(at);
            self.prefill_ms += millis(self.call_started, at);
        } else if kind == Some("message_end") {
            let Some(started) = self.message_started else {
                return;
            };
            let usage = message.and_then(|message| message.get("usage"));
            let part = |key| or_zero(number_of(usage.and_then(|usage| usage.get(key))));
            self.calls += 1;
            self.decode_ms += millis(started, at);
            self.prefill_tokens += part("input");
            self.output_tokens += part("output");
            self.input_tokens = part("input") + part("cacheRead");
            self.message_started = None;
        }
    }

    pub fn result(&self) -> Option<Value> {
        if self.calls == 0 {
            return None;
        }
        let rate = |tokens: f64, ms: f64| {
            (ms >= 100.0 && tokens > 0.0)
                .then(|| super::models::js_round(tokens / ms * 10_000.0) / 10.0)
        };
        let mut metrics = Map::new();
        if let Some(first) = self.first_token {
            metrics.insert("ttftMs".into(), js_number(millis(self.started, first)));
        }
        if let Some(rate) = rate(self.output_tokens, self.decode_ms) {
            metrics.insert("outputTps".into(), js_number(rate));
        }
        if let Some(rate) = rate(self.prefill_tokens, self.prefill_ms) {
            metrics.insert("prefillTps".into(), js_number(rate));
        }
        if self.input_tokens != 0.0 {
            metrics.insert("inputTokens".into(), js_number(self.input_tokens));
        }
        if self.output_tokens != 0.0 {
            metrics.insert("outputTokens".into(), js_number(self.output_tokens));
        }
        metrics.insert("calls".into(), json!(self.calls));
        metrics.insert(
            "durationMs".into(),
            js_number(millis(self.started, Instant::now())),
        );
        Some(Value::Object(metrics))
    }
}

/// `assistantError(messages)`: the error the turn's last assistant message ended with.
pub fn assistant_error(messages: &[Value]) -> Option<String> {
    let last = messages
        .iter()
        .rev()
        .find(|message| message.get("role") == Some(&json!("assistant")))?;
    (last.get("stopReason") == Some(&json!("error"))).then(|| {
        last.get("errorMessage")
            .and_then(Value::as_str)
            .filter(|message| !message.is_empty())
            .unwrap_or("The model stopped with an error.")
            .to_owned()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bash_output_streams_only_what_is_new() {
        let mut state = TurnState::new("/w".into());
        state.begin("t".into());
        let start = json!({ "type": "tool_execution_start", "toolCallId": "c", "toolName": "bash", "args": { "command": "ls" } });
        assert_eq!(state.map(&start, None)[0]["step"]["title"], "Ran `ls`");
        let update = |text: &str| json!({ "type": "tool_execution_update", "toolCallId": "c", "partialResult": { "content": [{ "type": "text", "text": text }] } });
        assert_eq!(state.map(&update("a\n"), None)[0]["text"], "a\n");
        assert!(state.map(&update("a\n"), None).is_empty());
        assert_eq!(state.map(&update("a\nb"), None)[0]["text"], "b");
        let end = json!({ "type": "tool_execution_end", "toolCallId": "c", "toolName": "bash", "result": { "content": [] }, "isError": false });
        assert_eq!(state.map(&end, None)[0]["detail"], "$ ls\n");
        assert_eq!(
            assistant_error(&[json!({ "role": "assistant", "stopReason": "error" })]).as_deref(),
            Some("The model stopped with an error.")
        );
    }
}
