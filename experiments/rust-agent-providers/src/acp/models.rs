//! The model lists of the three ACP agents, as `packages/shared/src/{antigravity,kiro,grok}-models.mjs` compute
//! them from what an empty session reports.
use regex::Regex;
use serde_json::{json, Map, Value};
use std::sync::OnceLock;

/// `ANTIGRAVITY_AGENT_OPTIONS`: what Antigravity offers a personal account, for a computer that hasn't asked yet.
pub fn antigravity_agent_options() -> Value {
    json!([
        { "value": "gemini-4-argon-medium", "name": "Gemini 4 Argon (Medium)" },
        { "value": "gemini-4-argon-high", "name": "Gemini 4 Argon (High)" },
        { "value": "gemini-4-argon-low", "name": "Gemini 4 Argon (Low)" },
        { "value": "gemini-3.8-flash-high", "name": "Gemini 3.8 Flash (High)" },
        { "value": "gemini-3.8-flash-medium", "name": "Gemini 3.8 Flash (Medium)" },
        { "value": "gemini-3.8-flash-low", "name": "Gemini 3.8 Flash (Low)" },
    ])
}

/// `KIRO_AGENT_OPTIONS`.
pub fn kiro_agent_options() -> Value {
    let efforts = json!(["low", "medium", "high", "xhigh", "max"]);
    let gpt = json!(["none", "low", "medium", "high", "xhigh", "max"]);
    json!([
        { "value": "auto", "name": "Auto", "description": "Models chosen by task for optimal usage and consistent quality", "_meta": { "kiro": { "rateMultiplier": 1 } } },
        { "value": "claude-opus-5.5", "name": "Claude Opus 5.5", "description": "Claude Opus 5.5 model with 1M context window", "_meta": { "kiro": { "rateMultiplier": 2, "effortLevels": efforts, "defaultEffortLevel": "medium" } } },
        { "value": "claude-sonnet-5.5", "name": "Claude Sonnet 5.5", "description": "Claude Sonnet 5.5 model with 1M context window", "_meta": { "kiro": { "rateMultiplier": 1.3, "effortLevels": efforts, "defaultEffortLevel": "high" } } },
        { "value": "claude-haiku-4.5", "name": "Claude Haiku 4.5", "description": "The latest Claude Haiku model", "_meta": { "kiro": { "rateMultiplier": 0.4 } } },
        { "value": "gpt-5.6-sol", "name": "GPT 5.6 Sol", "description": "OpenAI GPT 5.6 Sol with 1M context window", "_meta": { "kiro": { "rateMultiplier": 4.4, "effortLevels": gpt, "defaultEffortLevel": "high" } } },
        { "value": "gpt-5.6-luna", "name": "GPT 5.6 Luna", "description": "OpenAI GPT 5.6 Luna with 1M context window", "_meta": { "kiro": { "rateMultiplier": 0.6, "effortLevels": gpt, "defaultEffortLevel": "high" } } },
    ])
}

const GROK_FULL: [&str; 4] = ["low", "medium", "high", "xhigh"];
const GROK_CONTEXT_WINDOW: i64 = 256_000;

/// `GROK_AGENT_OPTIONS`.
pub fn grok_agent_options() -> Value {
    let full = json!(GROK_FULL);
    json!([
        { "value": "grok-4.7", "name": "Grok 4.7", "description": "The latest frontier model", "efforts": full, "contextWindow": GROK_CONTEXT_WINDOW },
        { "value": "grok-4.7-build-fast", "name": "Grok 4.7 Fast", "description": "Fast variant at twice the price", "efforts": full, "contextWindow": GROK_CONTEXT_WINDOW },
        { "value": "grok-4.6", "name": "Grok 4.6", "description": "", "efforts": full, "contextWindow": GROK_CONTEXT_WINDOW },
        { "value": "grok-4.5", "name": "Grok 4.5", "description": "", "efforts": ["low", "medium", "high"], "contextWindow": GROK_CONTEXT_WINDOW },
    ])
}

fn split_name() -> &'static Regex {
    static SPLIT: OnceLock<Regex> = OnceLock::new();
    SPLIT.get_or_init(|| {
        Regex::new(r"^(.*\S)\s*\(\s*([A-Za-z][A-Za-z0-9_-]*)\s*\)$")
            .expect("the model name pattern compiles")
    })
}

/// `familySlug(name)`.
pub fn family_slug(name: &str) -> String {
    let lower = name.to_lowercase();
    let mut slug = String::new();
    let mut gap = false;
    for character in lower.chars() {
        if character.is_ascii_lowercase() || character.is_ascii_digit() || character == '.' {
            if gap {
                slug.push('-');
            }
            gap = false;
            slug.push(character);
        } else {
            gap = true;
        }
    }
    if gap && !slug.is_empty() {
        slug.push('-');
    }
    slug.trim_matches('-').to_owned()
}

/// `splitModelName(name)`: the family and its lowercase level, or the whole name and no level.
pub fn split_model_name(name: &str) -> (String, Option<String>) {
    let trimmed = name.trim();
    match split_name().captures(trimmed) {
        Some(found) if found[2].to_lowercase() != "thinking" => {
            (found[1].to_owned(), Some(found[2].to_lowercase()))
        }
        _ => (trimmed.to_owned(), None),
    }
}

fn level_rank(level: &str) -> usize {
    ["low", "medium", "high"]
        .iter()
        .position(|known| *known == level)
        .unwrap_or(3)
}

fn trimmed_name(option: &Value) -> Option<String> {
    option["name"]
        .as_str()
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .map(str::to_owned)
}

/// `antigravityFamilies(options, current)`: the agent's per-level models grouped into families, as JSON objects
/// `{ id, name, efforts, variants, options, defaultEffort? }`.
pub fn antigravity_families(options: &Value, current: Option<&str>) -> Vec<Value> {
    let mut families: Vec<Map<String, Value>> = Vec::new();
    let mut levels: Vec<(String, String)> = Vec::new();
    for option in options.as_array().into_iter().flatten() {
        let Some(value) = option["value"].as_str().filter(|value| !value.is_empty()) else {
            continue;
        };
        let (name, level) =
            split_model_name(&trimmed_name(option).unwrap_or_else(|| value.to_owned()));
        let slug = Some(family_slug(&name))
            .filter(|slug| !slug.is_empty())
            .unwrap_or_else(|| value.to_owned());
        let partner = ["claude", "gpt"]
            .iter()
            .any(|prefix| slug == *prefix || slug.starts_with(&format!("{prefix}-")));
        let id = if partner {
            format!("antigravity:{slug}")
        } else {
            slug
        };
        let at = match families
            .iter()
            .position(|family| family["id"] == id.as_str())
        {
            Some(at) => at,
            None => {
                let mut family = Map::new();
                family.insert("id".into(), json!(id));
                family.insert("name".into(), json!(name));
                family.insert("efforts".into(), json!([]));
                family.insert("variants".into(), json!({}));
                family.insert("options".into(), json!([]));
                families.push(family);
                families.len() - 1
            }
        };
        let family = &mut families[at];
        let key = level.clone().unwrap_or_default();
        // Node checks `key in family.variants`, which Object.prototype's `constructor` also passes.
        if family["variants"].get(&key).is_some() || key == "constructor" {
            continue;
        }
        family["variants"][&key] = json!(value);
        family["options"]
            .as_array_mut()
            .expect("options are an array")
            .push(option.clone());
        if let Some(level) = level {
            family["efforts"]
                .as_array_mut()
                .expect("efforts are an array")
                .push(json!(level));
            levels.push((value.to_owned(), level));
        }
    }
    for family in &mut families {
        let mut efforts: Vec<(usize, String)> = family["efforts"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .enumerate()
            .collect();
        efforts.sort_by(|a, b| level_rank(&a.1).cmp(&level_rank(&b.1)).then(a.0.cmp(&b.0)));
        let efforts: Vec<String> = efforts.into_iter().map(|(_, level)| level).collect();
        family.insert("efforts".into(), json!(efforts));
        if efforts.is_empty() {
            continue;
        }
        let own = |value: &str| {
            family["options"]
                .as_array()
                .is_some_and(|options| options.iter().any(|option| option["value"] == value))
        };
        let current_level = current
            .filter(|current| own(current))
            .and_then(|current| levels.iter().rev().find(|(value, _)| value == current))
            .map(|(_, level)| level.clone());
        let default = current_level.unwrap_or_else(|| {
            if efforts.iter().any(|level| level == "high") {
                "high".to_owned()
            } else {
                efforts.last().cloned().unwrap_or_default()
            }
        });
        family.insert("defaultEffort".into(), json!(default));
    }
    families.into_iter().map(Value::Object).collect()
}

/// `resolveAntigravityModel(families, model, effort)`.
pub fn resolve_antigravity_model(
    families: &[Value],
    model: Option<&str>,
    effort: Option<&str>,
) -> Option<String> {
    let model = model.filter(|model| !model.is_empty())?;
    let variants = |family: &Value| -> Vec<String> {
        family["variants"]
            .as_object()
            .into_iter()
            .flatten()
            .filter_map(|(_, value)| value.as_str().map(str::to_owned))
            .collect()
    };
    if families
        .iter()
        .any(|family| variants(family).iter().any(|value| value == model))
    {
        return Some(model.to_owned());
    }
    let prefixed = format!("antigravity:{model}");
    let family = families
        .iter()
        .find(|family| family["id"] == model || family["id"] == prefixed.as_str())?;
    let efforts: Vec<&str> = family["efforts"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    if efforts.is_empty() {
        return family["variants"][""]
            .as_str()
            .or_else(|| family["options"][0]["value"].as_str())
            .map(str::to_owned);
    }
    let level = match effort.filter(|effort| !effort.is_empty() && efforts.contains(effort)) {
        Some(effort) => effort.to_owned(),
        None => family["defaultEffort"]
            .as_str()
            .or(efforts.last().copied())
            .unwrap_or_default()
            .to_owned(),
    };
    family["variants"][&level].as_str().map(str::to_owned)
}

/// `resolveKiroModel` and `resolveGrokModel`: the agent's own id for Milagre's prefixed one.
pub fn strip_model_prefix(model: Option<&str>, prefix: &str) -> Option<String> {
    let model = model.filter(|model| !model.is_empty())?;
    Some(model.strip_prefix(prefix).unwrap_or(model).to_owned())
}

fn valid_options(options: &Value) -> Vec<Value> {
    options
        .as_array()
        .into_iter()
        .flatten()
        .filter(|option| {
            option["value"]
                .as_str()
                .is_some_and(|value| !value.is_empty())
        })
        .cloned()
        .collect()
}

fn description(option: &Value) -> String {
    option["description"]
        .as_str()
        .map(str::trim)
        .unwrap_or_default()
        .to_owned()
}

/// `kiroModels(options)`: Kiro's `model` options as Milagre's models, Auto recommended.
pub fn kiro_models(options: &Value) -> Vec<Value> {
    let mut valid = valid_options(options);
    if valid.is_empty() {
        valid = valid_options(&kiro_agent_options());
    }
    valid
        .iter()
        .map(|option| {
            let value = option["value"].as_str().unwrap_or_default();
            let meta = &option["_meta"]["kiro"];
            let efforts: Vec<&str> = meta["effortLevels"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .filter(|level| *level != "none")
                .collect();
            let mut model = Map::new();
            model.insert("id".into(), json!(format!("kiro:{value}")));
            model.insert(
                "name".into(),
                json!(trimmed_name(option).unwrap_or_else(|| value.to_owned())),
            );
            model.insert("description".into(), json!(description(option)));
            model.insert("recommended".into(), json!(value == "auto"));
            model.insert("efforts".into(), json!(efforts));
            if let Some(default) = meta["defaultEffortLevel"]
                .as_str()
                .filter(|level| efforts.contains(level))
            {
                model.insert("defaultEffort".into(), json!(default));
            }
            model.insert("ultracode".into(), json!(false));
            model.insert("fastMode".into(), json!(false));
            if meta["rateMultiplier"]
                .as_f64()
                .is_some_and(|rate| rate > 0.0)
            {
                model.insert("credits".into(), meta["rateMultiplier"].clone());
            }
            Value::Object(model)
        })
        .collect()
}

fn lightest_first(levels: &[Value]) -> Vec<&'static str> {
    GROK_FULL
        .iter()
        .copied()
        .filter(|level| levels.iter().any(|item| item == level))
        .collect()
}

/// JavaScript's `Number(value)` for the values an agent reports.
fn js_number(value: &Value) -> f64 {
    match value {
        Value::Number(number) => number.as_f64().unwrap_or(f64::NAN),
        Value::Bool(flag) => f64::from(u8::from(*flag)),
        Value::Null => 0.0,
        Value::String(text) if text.trim().is_empty() => 0.0,
        Value::String(text) => text.trim().parse().unwrap_or(f64::NAN),
        _ => f64::NAN,
    }
}

fn number_value(number: f64) -> Value {
    if number.fract() == 0.0 && number.abs() < 9_007_199_254_740_992.0 {
        json!(number as i64)
    } else {
        json!(number)
    }
}

/// `grokOptionsFrom(available)`: `session/new`'s `models.availableModels` as `grokModels` options.
pub fn grok_options_from(available: &Value) -> Vec<Value> {
    available
        .as_array()
        .into_iter()
        .flatten()
        .filter(|model| model["modelId"].as_str().is_some_and(|id| !id.is_empty()))
        .map(|model| {
            let meta = &model["_meta"];
            let reported: Vec<Value> = meta["reasoningEfforts"]
                .as_array()
                .cloned()
                .unwrap_or_default();
            let ids: Vec<Value> = reported.iter().map(|item| item["id"].clone()).collect();
            let efforts = lightest_first(&ids);
            let default = reported
                .iter()
                .find(|item| {
                    truthy(&item["default"])
                        && item["id"].as_str().is_some_and(|id| efforts.contains(&id))
                })
                .map(|item| item["id"].clone());
            let mut option = Map::new();
            option.insert("value".into(), model["modelId"].clone());
            if let Some(name) = model.get("name") {
                option.insert("name".into(), name.clone());
            }
            if let Some(description) = model.get("description") {
                option.insert("description".into(), description.clone());
            }
            let efforts = if meta["supportsReasoningEffort"] == false {
                Vec::new()
            } else {
                efforts
            };
            option.insert("efforts".into(), json!(efforts));
            let window = js_number(&meta["totalContextTokens"]);
            if window > 0.0 {
                option.insert("contextWindow".into(), number_value(window));
            }
            if let Some(default) = default {
                option.insert("defaultEffort".into(), default);
            }
            Value::Object(option)
        })
        .collect()
}

/// `grokModels(options)`: Grok's models as Milagre's, the first one recommended.
pub fn grok_models(options: &Value) -> Vec<Value> {
    let mut valid = valid_options(options);
    if valid.is_empty() {
        valid = valid_options(&grok_agent_options());
    }
    valid
        .iter()
        .enumerate()
        .map(|(index, option)| {
            let value = option["value"].as_str().unwrap_or_default();
            let mut model = Map::new();
            model.insert("id".into(), json!(format!("grok:{value}")));
            model.insert(
                "name".into(),
                json!(trimmed_name(option).unwrap_or_else(|| value.to_owned())),
            );
            model.insert("description".into(), json!(description(option)));
            model.insert("recommended".into(), json!(index == 0));
            let efforts = match option["efforts"].as_array() {
                Some(levels) => lightest_first(levels),
                None => GROK_FULL.to_vec(),
            };
            model.insert("efforts".into(), json!(efforts));
            if truthy(&option["defaultEffort"]) {
                model.insert("defaultEffort".into(), option["defaultEffort"].clone());
            }
            if js_number(&option["contextWindow"]) > 0.0 {
                model.insert("contextWindow".into(), option["contextWindow"].clone());
            }
            model.insert("ultracode".into(), json!(false));
            model.insert("fastMode".into(), json!(false));
            Value::Object(model)
        })
        .collect()
}

/// `ANTIGRAVITY_FAMILY_COPY`: Milagre's description of a family, and whether it is recommended.
const ANTIGRAVITY_FAMILY_COPY: [(&str, &str, bool); 5] = [
    ("gemini-4-argon", "For complex work", true),
    ("gemini-3.8-flash", "Fast", true),
    ("gemini-3.1-pro", "For complex work (Enterprise)", false),
    (
        "gemini-3.7-flash",
        "Previous generation fast model (Enterprise)",
        false,
    ),
    ("gemini-3.6-flash", "Older fast model (Enterprise)", false),
];

/// models.cjs `sentence(text)`: trimmed, without a final period.
pub fn sentence(text: &str) -> String {
    let text = text.trim();
    text.strip_suffix('.').unwrap_or(text).to_owned()
}

fn js_string(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(text) => text.clone(),
        Value::Bool(flag) => flag.to_string(),
        Value::Number(_) => milagre_owner_store::jsjson::to_string(value),
        Value::Array(items) => items.iter().map(js_string).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".to_owned(),
    }
}

/// models.cjs `antigravityModels(offered, current)`: the families Antigravity offers (its catalog when the session
/// offered none) as Milagre's models.
pub fn antigravity_models(offered: &Value, current: Option<&str>) -> Vec<Value> {
    let valid = valid_options(offered);
    let options = if valid.is_empty() {
        antigravity_agent_options()
    } else {
        Value::Array(valid)
    };
    antigravity_families(&options, current)
        .into_iter()
        .map(|family| {
            let id = family["id"].as_str().unwrap_or_default();
            let copy = ANTIGRAVITY_FAMILY_COPY
                .iter()
                .find(|(family, _, _)| *family == id);
            let efforts = family["efforts"].as_array().cloned().unwrap_or_default();
            let first = &family["options"][0];
            let own = if efforts.is_empty() {
                js_string(&first["description"]).trim().to_owned()
            } else {
                String::new()
            };
            let description = match copy {
                Some((_, text, _)) => (*text).to_owned(),
                None if !own.is_empty() && first["value"].as_str() != Some(own.as_str()) => own,
                None => String::new(),
            };
            let mut model = Map::new();
            model.insert("id".into(), json!(id));
            model.insert("name".into(), family["name"].clone());
            model.insert("description".into(), json!(sentence(&description)));
            model.insert(
                "recommended".into(),
                json!(copy.is_some_and(|(_, _, recommended)| *recommended)),
            );
            model.insert("efforts".into(), json!(efforts));
            if truthy(&family["defaultEffort"]) {
                model.insert("defaultEffort".into(), family["defaultEffort"].clone());
            }
            model.insert("ultracode".into(), json!(false));
            model.insert("fastMode".into(), json!(false));
            Value::Object(model)
        })
        .collect()
}

/// JavaScript truthiness.
pub(crate) fn truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(flag) => *flag,
        Value::Number(number) => number.as_f64().is_some_and(|n| n != 0.0 && !n.is_nan()),
        Value::String(text) => !text.is_empty(),
        _ => true,
    }
}
