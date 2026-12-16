//! The Pi model functions against Node's answers for the same inputs: recorded in
//! `tests/fixtures/pi/model-outputs.json` by `tests/pi/models-node.cjs`, which this test also runs to check the
//! recording is current.
use milagre_agent_providers::pi::models::{
    format_context, hidden_providers, models_config_text, ollama_entries, ollama_provider,
    pi_models, pi_provider_label, reported_models, resolve_pi_model, text_model, unlisted_pi_model,
    PiModel,
};
use serde_json::{json, Value};
use std::{path::PathBuf, process::Command};

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn read(name: &str) -> Value {
    let text = std::fs::read_to_string(root().join("tests/fixtures/pi").join(name)).unwrap();
    serde_json::from_str(&text).unwrap()
}

fn model(model: Option<PiModel>) -> Value {
    model.map_or(
        Value::Null,
        |model| json!({ "provider": model.provider, "id": model.id }),
    )
}

fn list(value: &Value) -> &[Value] {
    value.as_array().unwrap()
}

fn rust_outputs(inputs: &Value) -> Value {
    let ollama = &inputs["ollama"];
    let show = |name: &str| {
        ollama["show"]
            .get(name)
            .filter(|shown| !shown.is_null())
            .cloned()
    };
    let entries = ollama_entries(&ollama["tags"], Some(&ollama["ps"]), show);
    let without_ps = ollama_entries(&ollama["tags"], None, show);
    let reported = list(&inputs["reported"]);
    let hosts: Vec<Option<&str>> = list(&inputs["ollamaHosts"])
        .iter()
        .map(Value::as_str)
        .collect();
    let mut configs = Vec::new();
    for user_models in list(&inputs["userModels"]) {
        for host in &hosts {
            for local in [Some(entries.as_slice()), None, Some(&[][..])] {
                let user = (!user_models.is_null()).then_some(user_models);
                configs.push(json!(models_config_text(user, local, *host)));
            }
        }
    }
    let mut hidden = Vec::new();
    let mut lists = Vec::new();
    for auth in list(&inputs["auth"]) {
        let providers = hidden_providers((!auth.is_null()).then_some(auth));
        let kept = reported_models(reported, &providers);
        lists.push(json!({
            "local": entries,
            "reported": kept,
            "models": pi_models(Some(&entries), Some(&kept)),
            "hidden": providers,
        }));
        hidden.push(json!(providers));
    }
    json!({
        "resolve": list(&inputs["resolve"]).iter().map(|value| model(resolve_pi_model(value.as_str()))).collect::<Vec<_>>(),
        "labels": list(&inputs["labels"]).iter().map(|value| pi_provider_label(value.as_str().unwrap())).collect::<Vec<_>>(),
        "contexts": list(&inputs["contexts"]).iter().map(|value| format_context(value.as_f64().unwrap())).collect::<Vec<_>>(),
        "unlisted": list(&inputs["unlisted"]).iter().map(|value| unlisted_pi_model(value.as_str()).unwrap_or(Value::Null)).collect::<Vec<_>>(),
        "hosts": list(&inputs["hosts"]).iter().map(|value| milagre_agent_providers::pi::models::ollama_url(value.as_str())).collect::<Vec<_>>(),
        "entries": entries,
        "entriesWithoutPs": without_ps,
        "providers": hosts.iter().map(|host| ollama_provider(&entries, *host)).collect::<Vec<_>>(),
        "models": [
            pi_models(Some(&entries), Some(reported)),
            pi_models(None, Some(reported)),
            pi_models(Some(&[]), Some(&reported[1..2])),
            pi_models(Some(&entries), None),
            pi_models(None, None),
        ],
        "hidden": hidden,
        "lists": lists,
        "configs": configs,
        "text": list(&inputs["text"]).iter().map(|case| {
            let reported = if case["noReported"] == true { &[][..] } else { reported };
            model(text_model(
                Some(&entries),
                Some(reported),
                case["hostedOnly"] == true,
                case["preferred"].as_str(),
            ))
        }).collect::<Vec<_>>(),
    })
}

fn pretty(value: &Value) -> String {
    serde_json::to_string_pretty(value).unwrap()
}

#[test]
fn model_functions_match_the_recorded_node_answers() {
    let recorded = read("model-outputs.json");
    let rust = rust_outputs(&read("model-inputs.json"));
    for (key, expected) in recorded.as_object().unwrap() {
        assert_eq!(
            pretty(&rust[key]),
            pretty(expected),
            "{key} differs from Node"
        );
    }
    assert_eq!(
        rust.as_object().unwrap().len(),
        recorded.as_object().unwrap().len()
    );
}

#[test]
fn the_recording_is_current() {
    let output = Command::new("node")
        .arg(root().join("tests/pi/models-node.cjs"))
        .env_remove("ELECTRON_RUN_AS_NODE")
        .output()
        .expect("node must be installed to check the Pi model recording");
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let live: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(
        pretty(&live),
        pretty(&read("model-outputs.json")),
        "rerun tests/pi/models-node.cjs > tests/fixtures/pi/model-outputs.json"
    );
}
