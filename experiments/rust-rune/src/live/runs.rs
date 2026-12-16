//! The runs reducer: an `agent:event`'s `event` folded into its Chat's run as `applyRunEvent` in
//! `packages/shared/src/agent-runs.mjs` does (the GPUI crate's `daemon-check/src/live.rs`), unless its `seq` is at or
//! below the runs' `seq` (already in the runs `chat:runs` or the snapshot answered).
//!
//! `message-sent` and `turn-started` start a run, `turn-completed`, `turn-cancelled` and `turn-failed` end it; the
//! other types change a run that exists. Every collection a run grows has a bound ([`LiveBounds`]); crossing one is
//! [`FoldError::Bound`].

use std::sync::Arc;

use serde_json::Value;

use super::map;
use crate::data::{AgentRun, ChatRuns, ChatStep, ContextUsage, PermissionMode, StepKind, StepStatus};

/// `MAX_OUTPUT` in `agent-runs.mjs`: a step's detail keeps its last 20,000 UTF-16 units.
pub const MAX_OUTPUT: usize = 20_000;

/// The bounds of the live runs, all hard: 0 admits nothing.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LiveBounds {
    /// Chats with a run at once.
    pub runs: usize,
    /// Bytes of one run's streamed text.
    pub run_text: usize,
    /// Steps in one run.
    pub steps: usize,
    /// Open approvals, and open questions, in one run.
    pub requests: usize,
}

impl Default for LiveBounds {
    fn default() -> Self {
        Self { runs: 256, run_text: 4 * 1024 * 1024, steps: 1024, requests: 64 }
    }
}

/// Why an event could not be folded.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FoldError {
    /// A known event type whose payload does not have the shape the daemon sends.
    Invalid(String),
    /// The runs would cross one of their bounds.
    Bound { what: &'static str, limit: usize },
}

impl std::fmt::Display for FoldError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            FoldError::Invalid(message) => write!(f, "agent:event: {message}"),
            FoldError::Bound { what, limit } => write!(f, "the live runs crossed their bound of {limit} {what}"),
        }
    }
}

impl std::error::Error for FoldError {}

/// What folding one event did.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Folded {
    /// The run started, grew or ended.
    pub changed: bool,
    /// The event's `seq` was at or below the runs' `seq`: skipped.
    pub already_in_runs: bool,
}

/// One event for one Chat, with what the fold reads besides the runs.
pub struct RunEvent<'a> {
    /// The Chat key `<scope>#<id>`.
    pub chat: &'a str,
    pub event: &'a Value,
    pub seq: Option<u64>,
    /// `lastUserModel`: the Chat summary's `lastModel` (a lean state holds no messages), for a turn this window did
    /// not see start.
    pub last_model: &'a str,
    /// `Date.now()` for a run's `startedAt`.
    pub now: i64,
}

fn invalid(message: impl Into<String>) -> FoldError {
    FoldError::Invalid(message.into())
}

/// `applyRunEvent` behind the runs' `seq`.
pub fn fold(runs: &mut ChatRuns, input: RunEvent<'_>, bounds: LiveBounds) -> Result<Folded, FoldError> {
    if input.seq.is_some_and(|seq| seq <= runs.seq) {
        return Ok(Folded { changed: false, already_in_runs: true });
    }
    let kind = input.event["type"].as_str().ok_or_else(|| invalid("event.type: expected a string"))?;
    let changed = run_event(runs, &input, kind, bounds)?;
    if let Some(seq) = input.seq {
        runs.seq = runs.seq.max(seq);
    }
    Ok(Folded { changed, already_in_runs: false })
}

fn start(
    runs: &mut ChatRuns,
    chat: &str,
    model: &str,
    mode: Option<PermissionMode>,
    now: i64,
    bounds: LiveBounds,
) -> Result<(), FoldError> {
    if runs.runs.len() >= bounds.runs {
        return Err(FoldError::Bound { what: "runs", limit: bounds.runs });
    }
    let run = AgentRun { model: model.into(), permission_mode: mode, started_at: Some(now), ..AgentRun::default() };
    runs.runs.insert(chat.to_owned(), run);
    Ok(())
}

fn run_event(runs: &mut ChatRuns, input: &RunEvent<'_>, kind: &str, bounds: LiveBounds) -> Result<bool, FoldError> {
    let (chat, event) = (input.chat, input.event);
    match kind {
        "message-sent" => {
            let Some(run) = runs.runs.get_mut(chat) else {
                let mode = event["permissionMode"].as_str().and_then(map::permission_mode);
                start(runs, chat, event["model"].as_str().unwrap_or_default(), mode, input.now, bounds)?;
                return Ok(true);
            };
            Ok(split(run))
        }
        "turn-started" => {
            let started = !runs.runs.contains_key(chat);
            if started {
                start(runs, chat, input.last_model, None, input.now, bounds)?;
            }
            let Some(run) = runs.runs.get_mut(chat) else { return Ok(started) };
            match event["turnId"].as_str() {
                Some(turn) if run.turn_id.as_deref() != Some(turn) => {
                    run.turn_id = Some(turn.into());
                    Ok(true)
                }
                _ => Ok(started),
            }
        }
        "turn-completed" | "turn-cancelled" | "turn-failed" => Ok(runs.runs.remove(chat).is_some()),
        _ => match runs.runs.get_mut(chat) {
            Some(run) => change(run, kind, event, bounds),
            None => Ok(false),
        },
    }
}

fn change(run: &mut AgentRun, kind: &str, event: &Value, bounds: LiveBounds) -> Result<bool, FoldError> {
    let decode = |what: &str, error: anyhow::Error| invalid(format!("{kind} {what}: {error:#}"));
    match kind {
        "permission-request" => {
            let request = map::permission_request(event, "event").map_err(|e| decode("request", e))?;
            run.approvals.retain(|item| item.request_id != request.request_id);
            if run.approvals.len() >= bounds.requests {
                return Err(FoldError::Bound { what: "approvals", limit: bounds.requests });
            }
            run.approvals.push(request);
            Ok(true)
        }
        "question-request" => {
            let request = map::question_request(event, "event").map_err(|e| decode("request", e))?;
            run.questions.retain(|item| item.request_id != request.request_id);
            if run.questions.len() >= bounds.requests {
                return Err(FoldError::Bound { what: "questions", limit: bounds.requests });
            }
            run.questions.push(request);
            Ok(true)
        }
        "permission-resolved" | "question-resolved" => {
            let id = event["requestId"].as_str().unwrap_or_default();
            let before = run.approvals.len() + run.questions.len();
            if kind == "permission-resolved" {
                run.approvals.retain(|item| item.request_id.as_ref() != id);
            } else {
                run.questions.retain(|item| item.request_id.as_ref() != id);
            }
            let answered = run.answered.remove(id).is_some();
            Ok(answered || before != run.approvals.len() + run.questions.len())
        }
        "subagents-waiting" => {
            run.waiting_for_subagents = event["waiting"].as_bool().unwrap_or(false);
            Ok(true)
        }
        "context-usage" => {
            let (Some(used), Some(size)) = (event["used"].as_f64(), event["size"].as_f64()) else {
                return Err(invalid("context-usage: used and size must be numbers"));
            };
            run.context_usage = Some(ContextUsage { used, size });
            Ok(true)
        }
        "answers-sent" => {
            if !split(run) {
                run.split = true;
            }
            Ok(true)
        }
        "text-delta" => {
            let text = event["text"].as_str().ok_or_else(|| invalid("text-delta: text must be a string"))?;
            if run.text.len() + text.len() > bounds.run_text {
                return Err(FoldError::Bound { what: "run text bytes", limit: bounds.run_text });
            }
            run.text = format!("{}{text}", run.text).into();
            run.waiting_for_subagents = false;
            Ok(true)
        }
        "step-started" => {
            let mut step = map::step(&event["step"], "event.step").map_err(|e| decode("step", e))?;
            step.detail = step.detail.map(|detail| cap_output(&detail).into());
            step.status = StepStatus::Running;
            step.offset = Some(run.text.encode_utf16().count());
            run.steps.retain(|item| item.id != step.id);
            if run.steps.len() >= bounds.steps {
                return Err(FoldError::Bound { what: "steps", limit: bounds.steps });
            }
            run.steps.push(step);
            Ok(true)
        }
        "step-output" => {
            let id = event["id"].as_str().unwrap_or_default();
            let text = event["text"].as_str().unwrap_or_default();
            let Some(step) = run.steps.iter_mut().find(|step| step.id.as_ref() == id && step.status == StepStatus::Running) else {
                return Ok(false);
            };
            step.detail = Some(cap_output(&format!("{}{text}", step.detail.as_deref().unwrap_or_default())).into());
            Ok(true)
        }
        "step-completed" => {
            let id = event["id"].as_str().unwrap_or_default();
            let Some(step) = run.steps.iter_mut().find(|step| step.id.as_ref() == id) else { return Ok(false) };
            complete(step, event).map_err(|e| decode("end", e))?;
            Ok(true)
        }
        _ => Ok(false),
    }
}

fn complete(step: &mut ChatStep, event: &Value) -> anyhow::Result<()> {
    let end = map::step(&with_step_fields(event, step), "event")?;
    let streamed = step.detail.take();
    step.status = end.status;
    step.title = end.title;
    let text = |key: &str| event[key].as_str().map(Arc::from);
    if event.get("note").is_some() {
        step.note = text("note");
    }
    step.detail = text("detail").or(if step.kind == Some(StepKind::Thinking) { streamed } else { None });
    if event.get("durationMs").is_some() {
        step.duration_ms = end.duration_ms;
    }
    if event.get("endedAt").is_some() {
        step.ended_at = end.ended_at;
    }
    if event.get("summary").is_some() {
        step.summary = end.summary;
    }
    if event.get("error").is_some() {
        step.error = end.error;
    }
    if event.get("file").is_some() {
        step.file = end.file;
    }
    if event.get("artifact").is_some() {
        step.artifact = end.artifact;
    }
    Ok(())
}

fn with_step_fields(event: &Value, step: &ChatStep) -> Value {
    let mut end = event.clone();
    end["id"] = Value::String(step.id.to_string());
    if end.get("title").is_none_or(Value::is_null) {
        end["title"] = Value::String(step.title.to_string());
    }
    if let Some(kind) = step.kind {
        end["kind"] = Value::String(map::step_kind_id(kind).into());
    }
    end
}

/// `splitRun`: a steering message saves the text and finished steps above it; running steps carry on at offset 0.
/// False when there is nothing to save yet (the run is left as it is).
pub fn split(run: &mut AgentRun) -> bool {
    let finished = run.steps.iter().any(|step| step.status != StepStatus::Running);
    if js_trim_is_empty(&run.text) && !finished {
        return false;
    }
    run.steps.retain(|step| step.status == StepStatus::Running);
    for step in &mut run.steps {
        step.offset = Some(0);
    }
    run.text = "".into();
    run.split = true;
    true
}

/// Whether JavaScript's `String.prototype.trim` leaves nothing: every char is ECMAScript WhiteSpace or
/// LineTerminator. Rust's `trim` differs (it keeps U+FEFF and removes U+0085).
pub fn js_trim_is_empty(text: &str) -> bool {
    text.chars().all(|ch| {
        matches!(
            ch,
            '\t' | '\u{b}' | '\u{c}' | ' ' | '\u{a0}' | '\u{feff}' | '\n' | '\r' | '\u{2028}' | '\u{2029}' | '\u{1680}' | '\u{2000}'
                ..='\u{200a}' | '\u{202f}' | '\u{205f}' | '\u{3000}'
        )
    })
}

/// `capOutput`: when longer than [`MAX_OUTPUT`] UTF-16 units, `"… truncated\n"` and the last [`MAX_OUTPUT`] units. A
/// cut through an astral character keeps U+FFFD where JavaScript keeps a lone surrogate.
pub fn cap_output(text: &str) -> String {
    if text.encode_utf16().count() <= MAX_OUTPUT {
        return text.to_owned();
    }
    let mut units = 0;
    let mut start = text.len();
    let mut lone = false;
    for (at, ch) in text.char_indices().rev() {
        if units + ch.len_utf16() > MAX_OUTPUT {
            lone = units < MAX_OUTPUT;
            break;
        }
        units += ch.len_utf16();
        start = at;
    }
    format!("… truncated\n{}{}", if lone { "\u{fffd}" } else { "" }, &text[start..])
}

/// Checks a whole run map against `bounds` (a snapshot's or a read's runs before they are held).
pub fn check_runs(runs: &ChatRuns, bounds: LiveBounds) -> Result<(), FoldError> {
    let over = |what, limit| Err(FoldError::Bound { what, limit });
    if runs.runs.len() > bounds.runs {
        return over("runs", bounds.runs);
    }
    for run in runs.runs.values() {
        if run.text.len() > bounds.run_text {
            return over("run text bytes", bounds.run_text);
        }
        if run.steps.len() > bounds.steps {
            return over("steps", bounds.steps);
        }
        if run.approvals.len() > bounds.requests {
            return over("approvals", bounds.requests);
        }
        if run.questions.len() > bounds.requests {
            return over("questions", bounds.requests);
        }
    }
    Ok(())
}
