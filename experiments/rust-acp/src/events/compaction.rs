//! ACP session compaction (agentclientprotocol.com/rfds/session-compaction): the gauge before it is the size compacted,
//! the one sent while it runs is the size left.
use super::AcpEventState;
use crate::events_js as js;
use serde_json::{json, Map, Value};

pub(super) fn compaction_events(update: &Value, state: &mut AcpEventState) -> Vec<Value> {
    let Some(id) = update["compactionId"].as_str().filter(|id| !id.is_empty()).map(str::to_owned) else { return vec![] };
    if state.get("compactions").is_none_or(Value::is_null) {
        state.put("compactions", json!([]));
    }
    let rows = state.fields.get_mut("compactions").and_then(Value::as_array_mut).expect("compactions are pairs");
    let at = rows.iter().position(|row| row[0] == id.as_str());
    let previous = at.map(|i| rows[i][1].clone());
    if previous.as_ref().is_some_and(|v| js::truthy(Some(v)) && v != "in_progress") {
        return vec![];
    }
    let status = update.get("status").cloned().unwrap_or(Value::Null);
    match at {
        Some(i) => rows[i][1] = status.clone(),
        None => rows.push(json!([id, status.clone()])),
    }
    state.put("compactionSeen", true.into());
    let used = state.get("contextUsed").cloned();
    if status == "in_progress" {
        if js::truthy(previous.as_ref()) {
            return vec![];
        }
        let mut compaction = Map::new();
        if let Some(before) = used {
            compaction.insert("before".into(), before);
        }
        state.put("compaction", Value::Object(compaction));
        return vec![json!({"type":"context-compacting"})];
    }
    let current = state.get("compaction").filter(|v| js::truthy(Some(v))).cloned().unwrap_or(json!({}));
    let before = current.get("before").cloned().or(used);
    let after = current.get("after").cloned();
    state.put("compaction", Value::Null);
    if status != "completed" {
        return vec![];
    }
    if let Some(after) = after.as_ref().filter(|v| v.is_number()) {
        state.put("contextUsed", after.clone());
    }
    let trigger = if js::truthy(state.get("compactRequested")) { "manual" } else { "auto" };
    vec![compacted(trigger, before.as_ref(), after.as_ref())]
}
fn compacted(trigger: &str, before: Option<&Value>, after: Option<&Value>) -> Value {
    let mut event = json!({"type":"context-compacted","trigger":trigger});
    if let Some(before) = before.filter(|v| v.is_number()) {
        event["before"] = before.clone();
    }
    if let Some(after) = after.filter(|v| v.is_number()) {
        event["after"] = after.clone();
    }
    event
}
/// `unreportedCompaction(state)`: a requested /compact the agent ran without reporting it, once its turn completed.
pub fn unreported_compaction(state: &AcpEventState) -> Vec<Value> {
    if !js::truthy(state.get("compactRequested")) || js::truthy(state.get("compactionSeen")) {
        return vec![];
    }
    let before = state.get("compactBefore");
    let used = state.get("contextUsed");
    let after = if used != before { used } else { None };
    vec![compacted("manual", before, after)]
}
