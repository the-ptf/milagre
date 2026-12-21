//! Exact comparison with `fixtures/instructions-node.json`, recorded from the actual Node
//! `events.cjs`, `bundled-skills.cjs` and `SessionManager` over explicit synthetic bundles.
use milagre_rust_runtime::instructions::{
    prompt_suggestions_enabled, session_workspace, Bundle, HostNetwork,
};
use serde_json::Value;

fn oracle() -> Value {
    serde_json::from_str(include_str!("../fixtures/instructions-node.json")).unwrap()
}

#[test]
fn instruction_texts_match_node_byte_for_byte() {
    let oracle = oracle();
    let texts = oracle["texts"].as_array().unwrap();
    let text = |index: &Value| texts[index.as_u64().unwrap() as usize].as_str().unwrap();
    let mut compared = 0;
    for bundle in oracle["bundles"].as_array().unwrap() {
        let b = Bundle::new(bundle["skillsDir"].as_str().unwrap()).unwrap();
        assert_eq!(
            b.subagent_context(false),
            bundle["subagentPlan"].as_str().unwrap()
        );
        assert_eq!(
            b.subagent_design_instructions(),
            bundle["subagentDesign"].as_str().unwrap()
        );
        for case in bundle["instructions"].as_array().unwrap() {
            let actual = b.milagre_instructions(
                case["workspace"].as_str(),
                case["sharedLink"].as_bool().unwrap(),
            );
            assert_eq!(actual, text(&case["text"]), "{case}");
            compared += 1;
        }
        for case in bundle["sessions"].as_array().unwrap() {
            let addresses: Vec<String> = case["host"]["addresses"]
                .as_array()
                .map(|a| a.iter().map(|v| v.as_str().unwrap().to_owned()).collect())
                .unwrap_or_default();
            let host = HostNetwork {
                name: case["host"]["name"].as_str().map(str::to_owned),
                addresses,
            };
            let host_text = host.instructions();
            assert_eq!(host_text, case["hostText"].as_str().unwrap());
            let composed = session_workspace(case["workspace"].as_str(), &host_text);
            assert_eq!(composed.as_deref(), case["composed"].as_str(), "{case}");
            assert_eq!(
                b.milagre_instructions(composed.as_deref(), false),
                text(&case["text"])
            );
            compared += 1;
        }
    }
    assert_eq!(compared, 21);
}

/// `promptSuggestionsEnabled` cases recorded through the actual ClaudeSession (ordinary trace), and
/// the system prompts for that trace's explicit bundle and host as today's `events.cjs` builds them
/// (`ordinaryTrace` in `instructions-node.json`). The trace's own prompts predate the current text.
#[test]
fn prompt_suggestions_and_ordinary_trace_prompts_match_node() {
    let trace: Value = serde_json::from_str(include_str!(
        "../../rust-claude/tests/fixtures/conformance/claude-ordinary.json"
    ))
    .unwrap();
    let cases = trace["promptSuggestions"].as_array().unwrap();
    assert_eq!(cases.len(), 40);
    for case in cases {
        let actual = prompt_suggestions_enabled(
            case["settings"].as_str().map(str::as_bytes),
            case["env"].as_str(),
        );
        assert_eq!(Value::Bool(actual), case["promptSuggestions"], "{case}");
    }
    let oracle = oracle();
    let fresh = &oracle["ordinaryTrace"];
    let b = &trace["bundle"];
    assert_eq!(fresh["host"], trace["host"]);
    let bundle = Bundle::new(b["skillsDir"].as_str().unwrap()).unwrap();
    let host = HostNetwork {
        name: trace["host"]["name"].as_str().map(str::to_owned),
        addresses: vec![trace["host"]["addresses"][0].as_str().unwrap().into()],
    };
    let workspace = session_workspace(None, &host.instructions());
    assert_eq!(
        bundle.milagre_instructions(workspace.as_deref(), false),
        fresh["text"].as_str().unwrap()
    );
    for query in trace["queries"].as_array().unwrap() {
        assert_eq!(
            bundle.subagent_context(false),
            query["subagentStart"]["hookSpecificOutput"]["additionalContext"]
                .as_str()
                .unwrap()
        );
    }
}

/// `localModelInstructions` (Pi's local models) against the live Node `events.cjs` over the repo's bundled skills.
#[test]
fn local_model_instructions_match_node() {
    let skills = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../packages/core/src/bundled-skills")
        .canonicalize()
        .unwrap();
    let events = skills.join("../agents/events.cjs");
    let bundle = Bundle::new(skills.to_str().unwrap()).unwrap();
    for workspace in ["", "Workspace: here."] {
        let output = std::process::Command::new("node")
            .arg("-e")
            .arg(format!(
                "process.stdout.write(require({:?}).localModelInstructions({workspace:?}))",
                events.to_str().unwrap()
            ))
            .output()
            .unwrap();
        assert!(output.status.success(), "{output:?}");
        let live = String::from_utf8(output.stdout).unwrap();
        assert_eq!(
            bundle.local_model_instructions(Some(workspace)),
            live,
            "workspace {workspace:?}"
        );
    }
}
