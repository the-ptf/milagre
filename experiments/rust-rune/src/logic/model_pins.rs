//! Starred models and the picker's effort rules (`packages/shared/src/model-pins.ts`).

use serde_json::Value;

use crate::workspace::chat::composer::catalog::{ModelOption, effort_for};

/// `modelPinKey`: `provider:id`.
pub fn pin_key(model: &ModelOption) -> String {
    format!("{}:{}", model.provider, model.id)
}

/// `parseModelPins`: the saved keys that look like `provider:id`, once each.
pub fn parse_pins(raw: &Value) -> Vec<String> {
    let mut keys: Vec<String> = Vec::new();
    for key in raw.as_array().into_iter().flatten().filter_map(Value::as_str) {
        let valid = key
            .split_once(':')
            .is_some_and(|(provider, id)| !provider.is_empty() && provider.bytes().all(|byte| byte.is_ascii_lowercase()) && !id.is_empty());
        if valid && !keys.iter().any(|kept| kept == key) {
            keys.push(key.to_owned());
        }
    }
    keys
}

/// `toggleModelPin`: unstars a starred model, else stars it last.
pub fn toggle_pin(pins: &[String], model: &ModelOption) -> Vec<String> {
    let key = pin_key(model);
    if pins.contains(&key) {
        pins.iter().filter(|kept| **kept != key).cloned().collect()
    } else {
        pins.iter().cloned().chain(std::iter::once(key)).collect()
    }
}

/// `pinnedFirst`: the starred models in the order they were starred, then the rest.
pub fn pinned_first(models: &[ModelOption], pins: &[String]) -> (Vec<ModelOption>, Vec<ModelOption>) {
    let pinned: Vec<ModelOption> = pins.iter().flat_map(|key| models.iter().filter(move |model| pin_key(model) == *key)).copied().collect();
    let rest = models.iter().filter(|model| !pinned.contains(model)).copied().collect();
    (pinned, rest)
}

/// `pickerEfforts`: the model's levels, then Ultra where the model runs Ultracode.
pub fn picker_efforts(model: &ModelOption, ultracode_offered: bool) -> Vec<&'static str> {
    let mut levels = model.efforts.to_vec();
    if model.ultracode && ultracode_offered && !levels.contains(&"ultra") {
        levels.push("ultra");
    }
    levels
}

/// `pickerEffort`: Ultra while Ultracode is on, else the effort the model takes.
pub fn picker_effort(model: &ModelOption, ultracode_offered: bool, effort: Option<&str>, ultracode: bool) -> Option<&'static str> {
    if model.ultracode && ultracode_offered && ultracode && !model.efforts.contains(&"ultra") {
        return Some("ultra");
    }
    effort_for(model, effort)
}

/// `effortPick`: Ultra is Ultracode on the model's highest effort; any other level turns Ultracode off.
pub fn effort_pick(model: &ModelOption, ultracode_offered: bool, level: &'static str) -> (&'static str, bool) {
    if level == "ultra" && model.ultracode && ultracode_offered && !model.efforts.contains(&"ultra") {
        return (model.efforts.last().copied().unwrap_or(level), true);
    }
    (level, false)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::workspace::chat::composer::catalog::CATALOG;

    fn model(id: &str) -> ModelOption {
        *CATALOG.iter().find(|model| model.id == id).unwrap()
    }

    #[test]
    fn pins_parse_toggle_and_lead_in_the_order_they_were_starred() {
        assert_eq!(
            parse_pins(&json!(["claude:a", "claude:a", 4, "Bad:x", "nocolon", "pi:ollama/x:7b", "codex:"])),
            ["claude:a", "pi:ollama/x:7b"]
        );
        assert!(parse_pins(&json!("claude:a")).is_empty());
        let (opus, sonnet) = (model("claude-opus-5-5"), model("claude-sonnet-5-5"));
        let pins = toggle_pin(&toggle_pin(&[], &sonnet), &opus);
        assert_eq!(pins, ["claude:claude-sonnet-5-5", "claude:claude-opus-5-5"]);
        assert_eq!(toggle_pin(&pins, &sonnet), ["claude:claude-opus-5-5"]);
        let all = [opus, sonnet, model("claude-haiku-4-5")];
        let (pinned, rest) = pinned_first(&all, &pins);
        assert_eq!(pinned.iter().map(|m| m.id).collect::<Vec<_>>(), ["claude-sonnet-5-5", "claude-opus-5-5"]);
        assert_eq!(rest.iter().map(|m| m.id).collect::<Vec<_>>(), ["claude-haiku-4-5"]);
    }

    #[test]
    fn ultra_is_ultracode_on_the_highest_effort() {
        let opus = model("claude-opus-5-5");
        assert_eq!(picker_efforts(&opus, true).last(), Some(&"ultra"));
        assert_eq!(picker_efforts(&opus, false).last(), Some(&"max"));
        assert_eq!(picker_effort(&opus, true, Some("high"), true), Some("ultra"));
        assert_eq!(picker_effort(&opus, true, Some("high"), false), Some("high"));
        assert_eq!(effort_pick(&opus, true, "ultra"), ("max", true));
        assert_eq!(effort_pick(&opus, true, "low"), ("low", false));
        assert_eq!(picker_efforts(&model("gpt-6-sol"), true), ["low", "medium", "high"]);
    }
}
