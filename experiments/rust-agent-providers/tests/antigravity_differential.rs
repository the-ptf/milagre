//! Antigravity: every differential scenario, Node's AcpSession against the Rust adapter.
#[path = "acp/harness.rs"]
mod harness;

use harness::{differential, has, kinds, received, start, wait, Scenario};
use milagre_agent_providers::acp::Vendor;
use serde_json::{json, Value};

fn run(fake: &'static str, steps: Vec<Value>) -> Vec<String> {
    kinds(&differential(Scenario::new(
        Vendor::Antigravity,
        fake,
        steps,
    )))
}

#[test]
fn plain_reply() {
    let kinds = run("reply", vec![start("hi"), wait("turn-completed", 1)]);
    assert!(
        has(&kinds, "session-started") && has(&kinds, "started"),
        "{kinds:?}"
    );
}

#[test]
fn streaming_thinking_and_tools() {
    let kinds = run("stream", vec![start("list"), wait("turn-completed", 1)]);
    assert!(
        has(&kinds, "step-started") && has(&kinds, "step-completed"),
        "{kinds:?}"
    );
}

#[test]
fn permission_allow() {
    let kinds = run(
        "permission",
        vec![
            start("clean"),
            wait("permission-request", 1),
            json!({ "permission": "allow" }),
            wait("turn-completed", 1),
        ],
    );
    assert!(
        has(&kinds, "permission-resolved") && has(&kinds, "answered"),
        "{kinds:?}"
    );
}

#[test]
fn permission_deny() {
    run(
        "permission",
        vec![
            start("clean"),
            wait("permission-request", 1),
            json!({ "permission": "deny" }),
            wait("turn-completed", 1),
        ],
    );
}

#[test]
fn permission_allow_for_chat() {
    run(
        "permission",
        vec![
            start("clean"),
            wait("permission-request", 1),
            json!({ "permission": "allow-for-chat" }),
            wait("turn-completed", 1),
            json!({ "permission": "allow" }),
        ],
    );
}

#[test]
fn question_answered() {
    let kinds = run(
        "question",
        vec![
            start("pick"),
            wait("question-request", 1),
            json!({ "answer": { "0": ["Green"] } }),
            wait("turn-completed", 1),
        ],
    );
    assert!(has(&kinds, "question-resolved"), "{kinds:?}");
}

#[test]
fn question_dismissed() {
    run(
        "question",
        vec![
            start("pick"),
            wait("question-request", 1),
            json!({ "answer": null }),
            wait("turn-completed", 1),
        ],
    );
}

#[test]
fn interrupt_the_agent_honours() {
    let kinds = run(
        "slow",
        vec![
            start("work"),
            wait("text-delta", 1),
            json!({ "interrupt": true }),
            wait("turn-cancelled", 1),
        ],
    );
    assert!(has(&kinds, "turn-cancelled"), "{kinds:?}");
}

#[test]
fn interrupt_past_the_grace_stops_the_process() {
    let mut scenario = Scenario::new(
        Vendor::Antigravity,
        "stubborn",
        vec![
            start("work"),
            wait("text-delta", 1),
            json!({ "interrupt": true }),
            wait("turn-cancelled", 1),
        ],
    );
    scenario.grace_ms = 300;
    differential(scenario);
}

#[test]
fn interrupt_cancels_a_queued_message() {
    let kinds = run(
        "slow",
        vec![
            start("work"),
            wait("text-delta", 1),
            start("next"),
            json!({ "interrupt": true }),
            wait("started", 2),
        ],
    );
    assert_eq!(
        kinds.iter().filter(|kind| *kind == "started").count(),
        2,
        "{kinds:?}"
    );
}

#[test]
fn crash() {
    let kinds = run("crash", vec![start("go"), wait("turn-failed", 1)]);
    assert!(has(&kinds, "turn-failed"), "{kinds:?}");
}

#[test]
fn a_message_sent_during_a_turn_waits_for_it() {
    run(
        "two-turns",
        vec![start("one"), start("two"), wait("turn-completed", 2)],
    );
}

#[test]
fn resume_an_earlier_session() {
    let mut scenario = Scenario::new(
        Vendor::Antigravity,
        "reply",
        vec![start("again"), wait("turn-completed", 1)],
    );
    scenario.resume_id = Some("sess-9");
    let kinds = kinds(&differential(scenario));
    assert!(!has(&kinds, "session-started"), "{kinds:?}");
}

#[test]
fn resume_by_loading_drops_the_replay() {
    let mut scenario = Scenario::new(
        Vendor::Antigravity,
        "no-resume",
        vec![start("again"), wait("turn-completed", 1)],
    );
    scenario.resume_id = Some("sess-9");
    differential(scenario);
}

#[test]
fn resume_failed() {
    let mut scenario = Scenario::new(
        Vendor::Antigravity,
        "reply",
        vec![start("again"), wait("turn-failed", 1)],
    );
    scenario.resume_id = Some("missing");
    let kinds = kinds(&differential(scenario));
    assert!(has(&kinds, "session-reset"), "{kinds:?}");
}

#[test]
fn signed_out_at_session_start() {
    run("logged-out", vec![start("hi"), wait("turn-failed", 1)]);
}

#[test]
fn signed_out_at_the_prompt() {
    run("prompt-login", vec![start("hi"), wait("turn-failed", 1)]);
}

#[test]
fn subscription_required() {
    run("subscription", vec![start("hi"), wait("turn-failed", 1)]);
}

#[test]
fn an_empty_agent_error() {
    run("prompt-error", vec![start("hi"), wait("turn-failed", 1)]);
}

#[test]
fn missing_cli() {
    let mut scenario = Scenario::new(
        Vendor::Antigravity,
        "reply",
        vec![start("hi"), wait("started", 1)],
    );
    scenario.missing_cli = true;
    differential(scenario);
}

#[test]
fn unknown_model() {
    run(
        "reply",
        vec![
            json!({ "start": { "prompt": "hi", "permissionMode": "ask", "model": "nope" } }),
            wait("turn-failed", 1),
        ],
    );
}

#[test]
fn auto_mode_falls_back_to_set_mode() {
    let received = received(&differential(Scenario::new(
        Vendor::Antigravity,
        "set-mode",
        vec![
            json!({ "start": { "prompt": "hi", "permissionMode": "auto" } }),
            wait("turn-completed", 1),
        ],
    )));
    assert_ne!(received["mode"], "default", "{received}");
    assert_eq!(received["opened"]["mcpServers"], json!([]), "{received}");
}

#[test]
fn a_second_turn_in_the_same_process_skips_the_instructions() {
    let records = differential(Scenario::new(
        Vendor::Antigravity,
        "two-turns",
        vec![
            start("one"),
            wait("turn-completed", 1),
            start("two"),
            wait("turn-completed", 2),
        ],
    ));
    let second = received(&records);
    assert_eq!(
        second["prompt"],
        json!([{ "type": "text", "text": "two" }]),
        "{second}"
    );
}
