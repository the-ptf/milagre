//! Grok: Node's AcpSession against the Rust adapter.
#[path = "acp/harness.rs"]
mod harness;

use harness::{differential, has, kinds, received, start, wait, Scenario};
use milagre_agent_providers::acp::Vendor;
use serde_json::{json, Value};

fn run(fake: &'static str, steps: Vec<Value>) -> Vec<String> {
    kinds(&differential(Scenario::new(Vendor::Grok, fake, steps)))
}

#[test]
fn plain_reply() {
    let kinds = run("reply", vec![start("hi"), wait("turn-completed", 1)]);
    assert!(has(&kinds, "turn-completed"), "{kinds:?}");
}

#[test]
fn model_and_reasoning_effort() {
    let received = received(&differential(Scenario::new(
        Vendor::Grok,
        "echo",
        vec![
            json!({ "start": { "prompt": "hi", "permissionMode": "ask", "model": "grok:grok-4", "effort": "high" } }),
            wait("turn-completed", 1),
        ],
    )));
    assert_eq!(received["model"], "grok-4", "{received}");
    assert_eq!(received["reasoningEffort"], "high", "{received}");
    assert_eq!(received["opened"]["mcpServers"], json!([]), "{received}");
}

#[test]
fn permissions_through_hooks_and_use_tool() {
    let records = differential(Scenario::new(
        Vendor::Grok,
        "grok-tools",
        vec![
            start("ship"),
            wait("permission-request", 1),
            json!({ "permission": "allow" }),
            wait("permission-request", 2),
            json!({ "permission": "deny" }),
            wait("turn-completed", 1),
        ],
    ));
    let cards: Vec<&Value> = records
        .iter()
        .filter(|record| record["event"]["type"] == "permission-request")
        .collect();
    assert_eq!(cards[0]["event"]["allowForChat"], false, "{cards:?}");
    assert_eq!(cards[1]["event"]["tool"], "create_issue", "{cards:?}");
}

#[test]
fn auto_mode_asks_before_a_risky_command() {
    let records = differential(Scenario::new(
        Vendor::Grok,
        "grok-tools",
        vec![
            json!({ "start": { "prompt": "ship", "permissionMode": "auto" } }),
            wait("permission-request", 1),
            json!({ "permission": "allow" }),
            wait("permission-request", 2),
            json!({ "permission": "allow" }),
            wait("turn-completed", 1),
        ],
    ));
    let card = records
        .iter()
        .find(|record| record["event"]["type"] == "permission-request")
        .unwrap();
    assert_eq!(card["event"]["reason"], "Writes to GitHub.", "{card}");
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
    let records = differential(Scenario::new(
        Vendor::Grok,
        "crash",
        vec![start("go"), wait("turn-failed", 1)],
    ));
    let failed = records
        .iter()
        .find(|record| record["event"]["type"] == "turn-failed")
        .unwrap();
    assert!(
        failed["event"]["message"]
            .as_str()
            .unwrap()
            .contains("model stream closed"),
        "{failed}"
    );
}
