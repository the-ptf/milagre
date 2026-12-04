//! Kiro: Node's AcpSession against the Rust adapter.
#[path = "acp/harness.rs"]
mod harness;

use harness::{differential, has, kinds, received, start, wait, Scenario};
use milagre_agent_providers::acp::Vendor;
use serde_json::{json, Value};

fn run(fake: &'static str, steps: Vec<Value>) -> Vec<String> {
    kinds(&differential(Scenario::new(Vendor::Kiro, fake, steps)))
}

#[test]
fn plain_reply_with_credits() {
    let records = differential(Scenario::new(
        Vendor::Kiro,
        "reply",
        vec![start("hi"), wait("turn-completed", 1)],
    ));
    let done = records
        .iter()
        .find(|record| record["event"]["type"] == "turn-completed")
        .unwrap();
    assert!(done["event"]["credits"].is_number(), "{done}");
}

#[test]
fn model_and_effort_level() {
    let received = received(&differential(Scenario::new(
        Vendor::Kiro,
        "echo",
        vec![
            json!({ "start": { "prompt": "hi", "permissionMode": "ask", "model": "kiro:claude-opus-5.5", "effort": "high" } }),
            wait("turn-completed", 1),
        ],
    )));
    assert_eq!(received["model"], "claude-opus-5.5", "{received}");
    assert_eq!(received["effortLevel"], "high", "{received}");
    assert_eq!(received["opened"]["mcpServers"], json!([]), "{received}");
    assert!(
        received["prompt"][0]["text"]
            .as_str()
            .unwrap()
            .starts_with("<milagre_instructions>"),
        "{received}"
    );
    assert_eq!(received["prompt"][1]["text"], "hi", "{received}");
}

#[test]
fn permissions_for_an_edit_and_commands() {
    let kinds = run(
        "kiro-tools",
        vec![
            start("edit"),
            wait("permission-request", 1),
            json!({ "permission": "allow" }),
            wait("permission-request", 2),
            json!({ "permission": "allow-for-chat" }),
            wait("permission-request", 3),
            json!({ "permission": "deny" }),
            wait("turn-completed", 1),
        ],
    );
    assert_eq!(
        kinds
            .iter()
            .filter(|kind| *kind == "permission-request")
            .count(),
        3,
        "{kinds:?}"
    );
}

#[test]
fn auto_mode_runs_safe_commands_and_workspace_edits() {
    let kinds = run(
        "kiro-tools",
        vec![
            json!({ "start": { "prompt": "edit", "permissionMode": "auto" } }),
            wait("permission-request", 1),
            json!({ "permission": "deny" }),
            wait("turn-completed", 1),
        ],
    );
    assert_eq!(
        kinds
            .iter()
            .filter(|kind| *kind == "permission-request")
            .count(),
        1,
        "{kinds:?}"
    );
}

#[test]
fn interrupt() {
    run(
        "slow",
        vec![
            start("work"),
            wait("text-delta", 1),
            json!({ "interrupt": true }),
            wait("turn-cancelled", 1),
        ],
    );
}

#[test]
fn crash() {
    run("crash", vec![start("go"), wait("turn-failed", 1)]);
}

#[test]
fn usage_limit() {
    let records = differential(Scenario::new(
        Vendor::Kiro,
        "usage-limit",
        vec![start("hi"), wait("turn-failed", 1)],
    ));
    let failed = records
        .iter()
        .find(|record| record["event"]["type"] == "turn-failed")
        .unwrap();
    assert_eq!(failed["event"]["limit"]["provider"], "kiro", "{failed}");
    assert!(has(&kinds(&records), "turn-failed"));
}

#[test]
fn an_idle_session_closes_and_the_next_turn_opens_a_new_one() {
    let mut scenario = Scenario::new(
        Vendor::Kiro,
        "reply",
        vec![
            start("hi"),
            wait("turn-completed", 1),
            json!({ "released": true }),
            start("again"),
            wait("turn-completed", 2),
        ],
    );
    scenario.idle_ms = Some(300);
    let kinds = kinds(&differential(scenario));
    assert_eq!(
        kinds
            .iter()
            .filter(|kind| *kind == "session-started")
            .count(),
        2,
        "{kinds:?}"
    );
}

#[test]
fn a_new_turn_restarts_the_idle_time() {
    let mut scenario = Scenario::new(
        Vendor::Kiro,
        "reply",
        vec![
            start("hi"),
            wait("turn-completed", 1),
            json!({ "sleep": 350 }),
            start("again"),
            wait("turn-completed", 2),
            json!({ "sleep": 350 }),
        ],
    );
    scenario.idle_ms = Some(600);
    let kinds = kinds(&differential(scenario));
    assert_eq!(
        kinds
            .iter()
            .filter(|kind| *kind == "session-started")
            .count(),
        1,
        "{kinds:?}"
    );
}
