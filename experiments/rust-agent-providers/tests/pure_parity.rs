//! The pure ACP functions against what Node returned for the same inputs (`tests/acp/record-pure.cjs`, recorded in
//! `tests/fixtures/acp/pure.json`): the model lists of all three agents and each agent's config.
use milagre_agent_providers::acp::{
    models::{
        antigravity_families, family_slug, grok_models, grok_options_from, kiro_models,
        resolve_antigravity_model, split_model_name,
    },
    permission::{permission_request, pick_option},
    vendor::{antigravity_env, AgentError},
    Platform, Vendor,
};
use serde_json::{json, Map, Value};
use std::{path::Path, process::Command};

fn fixture_path() -> std::path::PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/acp/pure.json")
}

fn fixture() -> Value {
    serde_json::from_slice(&std::fs::read(fixture_path()).unwrap()).unwrap()
}

fn vendor(input: &Value) -> Vendor {
    match input["vendor"].as_str() {
        Some("antigravity") => Vendor::Antigravity,
        Some("kiro") => Vendor::Kiro,
        Some("grok") => Vendor::Grok,
        other => panic!("unknown vendor {other:?}"),
    }
}

fn platform(input: &Value) -> Platform {
    match input["platform"].as_str() {
        Some("linux") => Platform::Linux,
        Some("win32") => Platform::Win32,
        _ => Platform::Darwin,
    }
}

fn pairs(env: &Value) -> Vec<(String, String)> {
    env.as_object()
        .into_iter()
        .flatten()
        .map(|(key, value)| (key.clone(), value.as_str().unwrap_or_default().to_owned()))
        .collect()
}

fn object(pairs: Vec<(String, String)>) -> Value {
    Value::Object(
        pairs
            .into_iter()
            .map(|(key, value)| (key, json!(value)))
            .collect::<Map<_, _>>(),
    )
}

fn text<'a>(input: &'a Value, key: &str) -> Option<&'a str> {
    input[key].as_str()
}

fn rust(fn_name: &str, input: &Value, lists: &Value) -> Value {
    let list = |key: &str| lists[input[key].as_str().unwrap()].clone();
    match fn_name {
        "familySlug" => json!(family_slug(text(input, "name").unwrap())),
        "splitModelName" => {
            let (family, level) = split_model_name(text(input, "name").unwrap());
            json!({ "family": family, "level": level })
        }
        "antigravityFamilies" => json!(antigravity_families(
            &list("options"),
            text(input, "current")
        )),
        "resolveAntigravityModel" => json!(resolve_antigravity_model(
            &antigravity_families(&list("options"), None),
            text(input, "model"),
            text(input, "effort"),
        )),
        "kiroModels" => json!(kiro_models(&list("options"))),
        "grokOptionsFrom" => json!(grok_options_from(&list("available"))),
        "grokModels" => json!(grok_models(&list("options"))),
        "resolveModel" => json!(vendor(input).resolve_model(
            text(input, "model"),
            text(input, "effort"),
            &list("offered"),
        )),
        "resolveEffort" => json!(vendor(input).resolve_effort(
            text(input, "model"),
            text(input, "effort"),
            &list("offered"),
        )),
        "crashDetail" => json!(vendor(input).crash_detail(text(input, "stderr").unwrap())),
        "isLoginError" | "isSubscriptionError" | "isUsageLimit" => {
            let rpc = &input["error"];
            let error = AgentError {
                code: rpc["code"].as_i64().unwrap(),
                message: rpc["message"].as_str().unwrap(),
                data: rpc.get("data"),
            };
            let vendor = vendor(input);
            json!(match fn_name {
                "isLoginError" => vendor.is_login_error(&error),
                "isSubscriptionError" => vendor.is_subscription_error(&error),
                _ => vendor.is_usage_limit(&error),
            })
        }
        "normalizeCall" => Vendor::Grok.normalize_call(&input["call"]),
        "antigravityEnv" => object(antigravity_env(
            &pairs(&input["env"]),
            text(input, "command"),
            text(input, "harness"),
            text(input, "tmpdir"),
            platform(input),
        )),
        "spawn" => {
            let args: Option<Vec<String>> = input["args"].as_array().map(|args| {
                args.iter()
                    .map(|arg| arg.as_str().unwrap().to_owned())
                    .collect()
            });
            let launch = vendor(input).spawn(
                text(input, "command").unwrap(),
                args.as_deref(),
                text(input, "harness"),
                &pairs(&input["env"]),
                text(input, "tmpdir"),
                platform(input),
            );
            json!({ "command": launch.command, "args": launch.args, "env": object(launch.env) })
        }
        "pickOption" => {
            let options = input["options"].as_array().unwrap();
            json!(pick_option(
                options,
                text(input, "decision").unwrap(),
                input["once"] == true
            ))
        }
        "permissionRequest" => Value::Object(permission_request(
            text(input, "requestId").unwrap(),
            &input["call"],
            input["options"].as_array().unwrap(),
            &|command: &str| command.contains("git push"),
        )),
        other => panic!("no Rust port listed for {other}"),
    }
}

#[test]
fn the_rust_ports_return_what_node_does() {
    let fixture = fixture();
    let records = fixture["records"].as_array().unwrap();
    let differences: Vec<String> = records
        .iter()
        .filter_map(|record| {
            let fn_name = record["fn"].as_str().unwrap();
            let got = rust(fn_name, &record["input"], &fixture["lists"]);
            (got != record["output"]).then(|| {
                format!(
                    "{fn_name} {}\n  node: {}\n  rust: {got}",
                    record["input"], record["output"]
                )
            })
        })
        .collect();
    assert!(
        differences.is_empty(),
        "{} of {} cases differ:\n{}",
        differences.len(),
        records.len(),
        differences
            .iter()
            .take(12)
            .cloned()
            .collect::<Vec<_>>()
            .join("\n")
    );
}

#[test]
fn the_recording_matches_node_today() {
    let output = Command::new("node")
        .env_remove("ELECTRON_RUN_AS_NODE")
        .arg(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/acp/record-pure.cjs"))
        .output()
        .expect("the parity check needs node on PATH");
    assert!(
        output.status.success(),
        "record-pure.cjs failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    let now: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert!(
        now == fixture(),
        "tests/fixtures/acp/pure.json is stale: rerun tests/acp/record-pure.cjs"
    );
}
