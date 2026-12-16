//! `applyStatePatch` (`packages/shared/src/state-patch.mjs`): a numbered state event's `patch` applied to the state
//! held for its scope. `{ v }` is a whole value, `{ a, s }` an array of length `a` with its changed indices, `{ o, d }`
//! an object with its changed keys and the keys removed. An absent patch leaves the state as it is.

use serde_json::{Map, Value};

/// The state `patch` makes of `previous`.
pub fn apply_state_patch(previous: &Value, patch: Option<&Value>) -> Value {
    let Some(patch) = patch.filter(|patch| !patch.is_null()) else { return previous.clone() };
    let Some(fields) = patch.as_object() else { return previous.clone() };
    if let Some(whole) = fields.get("v") {
        return whole.clone();
    }
    if let Some(length) = fields.get("a") {
        let base: &[Value] = previous.as_array().map_or(&[], Vec::as_slice);
        let length = length.as_u64().unwrap_or(0) as usize;
        let mut next: Vec<Value> = base.iter().take(length).cloned().collect();
        next.resize(length, Value::Null);
        for (index, item) in fields.get("s").and_then(Value::as_object).into_iter().flatten() {
            let Ok(index) = index.parse::<usize>() else { continue };
            if index < next.len() {
                next[index] = apply_state_patch(base.get(index).unwrap_or(&Value::Null), Some(item));
            }
        }
        return Value::Array(next);
    }
    let mut next: Map<String, Value> = previous.as_object().cloned().unwrap_or_default();
    for (key, item) in fields.get("o").and_then(Value::as_object).into_iter().flatten() {
        let value = apply_state_patch(next.get(key).unwrap_or(&Value::Null), Some(item));
        next.insert(key.clone(), value);
    }
    for key in fields.get("d").and_then(Value::as_array).into_iter().flatten() {
        if let Some(key) = key.as_str() {
            next.remove(key);
        }
    }
    Value::Object(next)
}
