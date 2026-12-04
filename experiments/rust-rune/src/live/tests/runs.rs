use serde_json::{Value, json};

use crate::data::{ChatRuns, StepStatus};
use crate::live::runs::{FoldError, LiveBounds, MAX_OUTPUT, RunEvent, cap_output, fold, js_trim_is_empty};

const CHAT: &str = "/work/app#1";

fn apply(runs: &mut ChatRuns, event: Value, seq: Option<u64>, bounds: LiveBounds) -> Result<bool, FoldError> {
    fold(runs, RunEvent { chat: CHAT, event: &event, seq, last_model: "opus", now: 1_000 }, bounds).map(|folded| folded.changed)
}

fn go(runs: &mut ChatRuns, event: Value) -> bool {
    apply(runs, event, None, LiveBounds::default()).unwrap()
}

#[test]
fn a_turn_starts_streams_and_ends() {
    let mut runs = ChatRuns::default();
    assert!(go(&mut runs, json!({ "type": "message-sent", "model": "sonnet", "permissionMode": "auto" })));
    assert_eq!(runs.runs[CHAT].model.as_ref(), "sonnet");
    assert_eq!(runs.runs[CHAT].started_at, Some(1_000));
    assert!(go(&mut runs, json!({ "type": "turn-started", "turnId": "t1" })));
    assert!(go(&mut runs, json!({ "type": "text-delta", "text": "Hello" })));
    assert!(go(&mut runs, json!({ "type": "text-delta", "text": " there" })));
    assert_eq!(runs.runs[CHAT].text.as_ref(), "Hello there");
    assert!(go(&mut runs, json!({ "type": "turn-completed" })));
    assert!(runs.runs.is_empty());
    assert!(!go(&mut runs, json!({ "type": "turn-failed" })));
}

#[test]
fn a_turn_this_window_did_not_see_start_takes_the_last_model() {
    let mut runs = ChatRuns::default();
    assert!(go(&mut runs, json!({ "type": "turn-started", "turnId": "t1" })));
    assert_eq!(runs.runs[CHAT].model.as_ref(), "opus");
    assert!(!go(&mut runs, json!({ "type": "turn-started", "turnId": "t1" })));
}

#[test]
fn events_at_or_below_the_runs_seq_are_skipped() {
    let mut runs = ChatRuns { seq: 5, ..ChatRuns::default() };
    let folded = fold(
        &mut runs,
        RunEvent { chat: CHAT, event: &json!({ "type": "message-sent" }), seq: Some(5), last_model: "", now: 0 },
        LiveBounds::default(),
    );
    assert!(folded.unwrap().already_in_runs);
    assert!(runs.runs.is_empty());
    assert!(apply(&mut runs, json!({ "type": "message-sent" }), Some(6), LiveBounds::default()).unwrap());
    assert_eq!(runs.seq, 6);
}

#[test]
fn steps_start_stream_and_complete() {
    let mut runs = ChatRuns::default();
    go(&mut runs, json!({ "type": "message-sent" }));
    go(&mut runs, json!({ "type": "text-delta", "text": "ab" }));
    assert!(go(&mut runs, json!({ "type": "step-started", "step": { "id": "s1", "kind": "shell", "title": "ls" } })));
    assert_eq!(runs.runs[CHAT].steps[0].status, StepStatus::Running);
    assert_eq!(runs.runs[CHAT].steps[0].offset, Some(2));
    assert!(go(&mut runs, json!({ "type": "step-output", "id": "s1", "text": "file" })));
    assert!(!go(&mut runs, json!({ "type": "step-output", "id": "missing", "text": "x" })));
    assert!(go(&mut runs, json!({ "type": "step-completed", "id": "s1", "status": "done", "detail": "file\n" })));
    let step = &runs.runs[CHAT].steps[0];
    assert_ne!(step.status, StepStatus::Running);
    assert_eq!(step.detail.as_deref(), Some("file\n"));
}

#[test]
fn approvals_come_and_go() {
    let mut runs = ChatRuns::default();
    go(&mut runs, json!({ "type": "message-sent" }));
    let request = json!({ "type": "permission-request", "requestId": "r1", "tool": "Bash", "title": "Run ls" });
    assert!(go(&mut runs, request.clone()));
    assert!(go(&mut runs, request));
    assert_eq!(runs.runs[CHAT].approvals.len(), 1);
    assert!(go(&mut runs, json!({ "type": "permission-resolved", "requestId": "r1" })));
    assert!(runs.runs[CHAT].approvals.is_empty());
}

#[test]
fn bounds_are_hard() {
    let tight = LiveBounds { runs: 1, run_text: 4, steps: 1, requests: 1 };
    let mut runs = ChatRuns::default();
    assert_eq!(apply(&mut runs, json!({ "type": "text-delta", "text": "x" }), None, tight), Ok(false));
    apply(&mut runs, json!({ "type": "message-sent" }), None, tight).unwrap();
    assert!(matches!(
        apply(&mut runs, json!({ "type": "text-delta", "text": "12345" }), None, tight),
        Err(FoldError::Bound { what: "run text bytes", .. })
    ));
    let other =
        fold(&mut runs, RunEvent { chat: "/b#2", event: &json!({ "type": "message-sent" }), seq: None, last_model: "", now: 0 }, tight);
    assert!(matches!(other, Err(FoldError::Bound { what: "runs", .. })));
    apply(&mut runs, json!({ "type": "step-started", "step": { "id": "a", "kind": "shell", "title": "a" } }), None, tight).unwrap();
    let second = apply(&mut runs, json!({ "type": "step-started", "step": { "id": "b", "kind": "shell", "title": "b" } }), None, tight);
    assert!(matches!(second, Err(FoldError::Bound { what: "steps", .. })));
}

#[test]
fn a_bad_event_is_invalid() {
    let mut runs = ChatRuns::default();
    assert!(matches!(apply(&mut runs, json!({ "no": "type" }), None, LiveBounds::default()), Err(FoldError::Invalid(_))));
    go(&mut runs, json!({ "type": "message-sent" }));
    assert!(matches!(
        apply(&mut runs, json!({ "type": "context-usage", "used": "a" }), None, LiveBounds::default()),
        Err(FoldError::Invalid(_))
    ));
}

#[test]
fn output_keeps_its_last_units() {
    let long = "x".repeat(MAX_OUTPUT + 10);
    let capped = cap_output(&long);
    assert_eq!(capped.strip_prefix("… truncated\n").map(|tail| tail.encode_utf16().count()), Some(MAX_OUTPUT));
    assert_eq!(cap_output(&format!("😀{}", "x".repeat(MAX_OUTPUT - 1))), format!("… truncated\n\u{fffd}{}", "x".repeat(MAX_OUTPUT - 1)));
    assert_eq!(cap_output("short"), "short");
    assert!(js_trim_is_empty(" \n\t\u{feff}\u{a0}"));
    assert!(!js_trim_is_empty(" a "));
}
