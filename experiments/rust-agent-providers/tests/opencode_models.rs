//! OpenCode's model functions against what Node answered for the same inputs, recorded in
//! `tests/fixtures/opencode/models.json` by `tests/opencode/record-models.cjs`.
use milagre_agent_providers::opencode::models;
use serde_json::{json, Value};
use std::path::PathBuf;

fn fixture(name: &str) -> Value {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/opencode")
        .join(name);
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn strings(value: &Value) -> Vec<String> {
    value
        .as_array()
        .unwrap()
        .iter()
        .map(|item| item.as_str().unwrap().to_owned())
        .collect()
}

#[test]
fn models_match_node() {
    let inputs = fixture("model-inputs.json");
    let node = fixture("models.json");
    for (catalog, expected) in inputs["catalogs"]
        .as_array()
        .unwrap()
        .iter()
        .zip(node["catalogs"].as_array().unwrap())
    {
        let options = models::catalog_options(catalog);
        assert_eq!(
            Value::Array(options.clone()),
            expected["options"],
            "catalogOptions({catalog})"
        );
        let listed = models::list_from_catalog(catalog)
            .map(Value::Array)
            .unwrap_or(Value::Null);
        assert_eq!(listed, expected["models"], "openCodeModels for {catalog}");
        let helper = models::helper_model(catalog.as_array().unwrap()).unwrap_or(Value::Null);
        assert_eq!(helper, expected["helper"], "helperModel({catalog})");
    }
    for (options, expected) in inputs["options"]
        .as_array()
        .unwrap()
        .iter()
        .zip(node["options"].as_array().unwrap())
    {
        let listed = models::open_code_models(options.as_array().unwrap());
        assert_eq!(Value::Array(listed), *expected, "openCodeModels({options})");
    }
    for (values, expected) in inputs["helpers"]
        .as_array()
        .unwrap()
        .iter()
        .zip(node["helpers"].as_array().unwrap())
    {
        assert_eq!(
            json!(models::helper_slug(&strings(values))),
            *expected,
            "openCodeHelperModel({values})"
        );
    }
    for (variants, expected) in inputs["efforts"]
        .as_array()
        .unwrap()
        .iter()
        .zip(node["efforts"].as_array().unwrap())
    {
        assert_eq!(
            json!(models::efforts(&strings(variants))),
            *expected,
            "openCodeEfforts({variants})"
        );
    }
    for (model, expected) in inputs["resolved"]
        .as_array()
        .unwrap()
        .iter()
        .zip(node["resolved"].as_array().unwrap())
    {
        assert_eq!(
            json!(models::resolve_model(Some(model))),
            *expected,
            "resolveOpenCodeModel({model})"
        );
    }
}
