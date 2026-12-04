//! OpenCode's models for the picker: `catalogOptions` (`opencode-model-list.cjs`), `helperModel`
//! (`opencode-text.cjs`) and `@milagre/shared/opencode-models`.
use super::js::{self, number, string};
use serde_json::{json, Map, Value};

const PREFIX: &str = "opencode:";
const LEVELS: [&str; 6] = ["minimal", "low", "medium", "high", "xhigh", "max"];
const RECOMMENDED: &str = "opencode-go/glm-5.3";
const FALLBACK: &str = "opencode/big-pickle";
/// `OPENCODE_GROUPS`, in order.
pub const GROUPS: [(&str, &str); 2] =
    [("opencode-go", "OpenCode Go"), ("opencode", "OpenCode Zen")];

fn group(provider: &str) -> Option<&'static str> {
    GROUPS
        .iter()
        .find(|(id, _)| *id == provider)
        .map(|(_, name)| *name)
}

fn group_index(provider: &str) -> usize {
    GROUPS
        .iter()
        .position(|(id, _)| *id == provider)
        .unwrap_or(usize::MAX)
}

/// `value.slice(0, value.indexOf("/"))`; JavaScript's `slice(0, -1)` when there is no slash.
fn provider_of(value: &str) -> &str {
    match value.find('/') {
        Some(cut) => &value[..cut],
        None => value
            .char_indices()
            .last()
            .map_or("", |(index, _)| &value[..index]),
    }
}

/// `resolveOpenCodeModel(model)`: OpenCode's `<provider>/<model>` for Milagre's `opencode:` id.
pub fn resolve_model(model: Option<&Value>) -> Option<String> {
    let model = model
        .and_then(Value::as_str)
        .filter(|model| !model.is_empty())?;
    Some(model.strip_prefix(PREFIX).unwrap_or(model).to_owned())
}

/// `openCodeEfforts(variants)`.
pub fn efforts(variants: &[String]) -> Vec<String> {
    LEVELS
        .iter()
        .filter(|level| variants.iter().any(|variant| variant == *level))
        .map(|level| (*level).to_owned())
        .collect()
}

/// `openCodeHelperModel(values)`.
pub fn helper_slug(values: &[String]) -> Option<String> {
    let offered: Vec<&String> = values
        .iter()
        .filter(|value| group(provider_of(value)).is_some())
        .collect();
    let flash = offered
        .iter()
        .find(|value| value.starts_with("opencode-go/") && value.to_lowercase().contains("flash"));
    flash
        .or_else(|| offered.iter().find(|value| value.as_str() == FALLBACK))
        .or_else(|| {
            offered
                .iter()
                .find(|value| value.starts_with("opencode-go/"))
        })
        .or_else(|| offered.first())
        .map(|value| (*value).clone())
}

/// `helperModel(catalog)`: the catalog entry a helper turn runs on, at its lowest effort.
pub fn helper_model(catalog: &[Value]) -> Option<Value> {
    let mut slugs: Vec<String> = Vec::new();
    let mut entries: Vec<&Value> = Vec::new();
    for model in catalog {
        let slug = format!(
            "{}/{}",
            string(model.get("providerID")),
            string(model.get("id"))
        );
        match slugs.iter().position(|known| *known == slug) {
            Some(index) => entries[index] = model,
            None => {
                slugs.push(slug);
                entries.push(model);
            }
        }
    }
    let slug = helper_slug(&slugs)?;
    let entry = entries[slugs.iter().position(|known| *known == slug)?];
    let variants = variant_ids(entry.get("variants"));
    let variant = ["low", "minimal", "none"]
        .into_iter()
        .find(|id| variants.iter().any(|variant| variant == id));
    let mut model = Map::new();
    model.insert(
        "providerID".into(),
        entry.get("providerID").cloned().unwrap_or(Value::Null),
    );
    model.insert("id".into(), entry.get("id").cloned().unwrap_or(Value::Null));
    if let Some(variant) = variant {
        model.insert("variant".into(), json!(variant));
    }
    Some(Value::Object(model))
}

fn variant_ids(variants: Option<&Value>) -> Vec<String> {
    variants
        .and_then(Value::as_array)
        .map(|variants| {
            variants
                .iter()
                .filter_map(|variant| variant.get("id").and_then(Value::as_str))
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default()
}

/// `catalogOptions(models)`: the Go and Zen models that call tools and aren't retired.
pub fn catalog_options(models: &Value) -> Vec<Value> {
    models
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .filter(|model| {
            let provider = model.get("providerID").and_then(Value::as_str);
            provider.is_some_and(|provider| group(provider).is_some()) && model.get("id").is_some_and(Value::is_string)
        })
        .filter(|model| {
            model.get("capabilities").and_then(|caps| caps.get("tools")) != Some(&Value::Bool(false))
                && model.get("status") != Some(&json!("deprecated"))
                && model.get("enabled") != Some(&Value::Bool(false))
        })
        .map(|model| {
            let slug = format!("{}/{}", string(model.get("providerID")), string(model.get("id")));
            let context = number(model.get("limit").and_then(|limit| limit.get("context")));
            let name = model
                .get("name")
                .and_then(Value::as_str)
                .map_or_else(|| slug.clone(), str::to_owned);
            let mut option = json!({ "value": slug, "name": name, "efforts": variant_ids(model.get("variants")) });
            if context > 0.0 {
                option["contextWindow"] = js::num(context);
            }
            option
        })
        .collect()
}

/// `OPENCODE_AGENT_OPTIONS`: Zen's free models, for a computer where `opencode` hasn't answered yet.
pub fn agent_options() -> Vec<Value> {
    vec![
        json!({ "value": "opencode/big-pickle", "name": "Big Pickle", "efforts": [], "contextWindow": 200_000 }),
        json!({ "value": "opencode/deepseek-v4.1-flash-free", "name": "DeepSeek V4.1 Flash Free", "efforts": ["low", "high", "max"], "contextWindow": 200_000 }),
    ]
}

/// `openCodeModels(options)`: Milagre's models, Go first, each under its provider's heading.
pub fn open_code_models(options: &[Value]) -> Vec<Value> {
    let valid: Vec<Value> = options
        .iter()
        .filter(|option| {
            option
                .get("value")
                .and_then(Value::as_str)
                .is_some_and(|value| group(provider_of(value)).is_some())
        })
        .cloned()
        .collect();
    let mut sorted = if valid.is_empty() {
        agent_options()
    } else {
        valid
    };
    let value_of = |option: &Value| js::str_of(option.get("value")).to_owned();
    sorted.sort_by_key(|option| group_index(provider_of(&value_of(option))));
    let recommended = sorted
        .iter()
        .position(|option| value_of(option) == RECOMMENDED)
        .or_else(|| {
            sorted
                .iter()
                .position(|option| value_of(option).starts_with("opencode-go/"))
        })
        .or(if sorted.is_empty() { None } else { Some(0) });
    sorted
        .iter()
        .enumerate()
        .map(|(index, option)| {
            let value = value_of(option);
            let name = option
                .get("name")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|name| !name.is_empty())
                .map_or_else(|| value.clone(), str::to_owned);
            let description = option
                .get("description")
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or("");
            let variants: Vec<String> = option
                .get("efforts")
                .and_then(Value::as_array)
                .map(|efforts| {
                    efforts
                        .iter()
                        .filter_map(Value::as_str)
                        .map(str::to_owned)
                        .collect()
                })
                .unwrap_or_default();
            let mut model = json!({
                "id": format!("{PREFIX}{value}"),
                "name": name,
                "description": description,
                "recommended": Some(index) == recommended,
                "efforts": efforts(&variants),
            });
            let context = number(option.get("contextWindow"));
            if context > 0.0 {
                model["contextWindow"] = js::num(context);
            }
            model["group"] = json!(group(provider_of(&value)));
            model["ultracode"] = json!(false);
            model["fastMode"] = json!(false);
            model
        })
        .collect()
}

/// `listOpenCodeModels`'s answer for a catalog: `null` when it lists no Go or Zen model.
pub fn list_from_catalog(catalog: &Value) -> Option<Vec<Value>> {
    let options = catalog_options(catalog);
    (!options.is_empty()).then(|| open_code_models(&options))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_like_node() {
        assert_eq!(
            resolve_model(Some(&json!("opencode:opencode-go/x"))).as_deref(),
            Some("opencode-go/x")
        );
        assert_eq!(
            efforts(&["high".into(), "none".into(), "low".into()]),
            vec!["low", "high"]
        );
        let catalog = json!([
            { "providerID": "opencode", "id": "big-pickle", "variants": [] },
            { "providerID": "opencode-go", "id": "glm-5.3-flash", "variants": [{ "id": "high" }, { "id": "low" }] },
        ]);
        assert_eq!(
            helper_model(catalog.as_array().unwrap()),
            Some(json!({ "providerID": "opencode-go", "id": "glm-5.3-flash", "variant": "low" }))
        );
        let models = open_code_models(&[]);
        assert_eq!(models[0]["id"], "opencode:opencode/big-pickle");
        assert_eq!(models[0]["recommended"], true);
    }
}
