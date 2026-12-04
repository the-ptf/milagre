//! The fixture's answers to Models' daemon methods (`context:settings:*`), kept in memory.

use anyhow::anyhow;
use serde_json::{Map, Value, json};

use super::Handler;

/// The context settings this computer's host keeps, and the methods a test made fail.
#[derive(Debug)]
pub struct Host {
    context: Value,
    failing: Vec<String>,
}

impl Default for Host {
    fn default() -> Self {
        Host { context: normalize(&Value::Null), failing: Vec::new() }
    }
}

fn percent(value: Option<&Value>, fallback: i64, min: i64, max: i64) -> i64 {
    value.and_then(Value::as_f64).filter(|n| n.is_finite()).map_or(fallback, |n| n.round() as i64).clamp(min, max)
}

/// `normalizeContextSettings`, as the host saves them.
fn normalize(value: &Value) -> Value {
    let button = percent(value.get("buttonThreshold"), 70, 5, 90);
    let window = value
        .get("compactWindow")
        .and_then(Value::as_f64)
        .filter(|n| n.is_finite())
        .map(|n| ((n / 1000.0).round() * 1000.0).clamp(100_000.0, 1_000_000.0) as i64);
    json!({
        "buttonThreshold": button,
        "autoThreshold": percent(value.get("autoThreshold"), 85, button + 5, 95),
        "autoCompact": value.get("autoCompact") == Some(&Value::Bool(true)),
        "followUps": if value.get("followUps").and_then(Value::as_str) == Some("queue") { "queue" } else { "now" },
        "compactWindow": window,
    })
}

impl Handler for Host {
    fn call(&mut self, _computer: &str, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        if method == "fixture:fail" {
            let failed = args.get(0).and_then(Value::as_str).filter(|m| m.starts_with("context:settings"))?;
            self.failing.push(failed.into());
            return Some(Ok(Value::Null));
        }
        if !method.starts_with("context:settings:") {
            return None;
        }
        if self.failing.iter().any(|failing| failing == method) {
            return Some(Err(anyhow!("The host didn't answer.")));
        }
        Some(match method {
            "context:settings:read" => Ok(self.context.clone()),
            "context:settings:save" => {
                let mut merged: Map<String, Value> = self.context.as_object().cloned().unwrap_or_default();
                if let Some(patch) = args.get(0).and_then(Value::as_object) {
                    merged.extend(patch.clone());
                }
                self.context = normalize(&Value::Object(merged));
                Ok(self.context.clone())
            }
            _ => Err(anyhow!("This computer doesn't know {method}.")),
        })
    }
}
