use serde_json::{Value, json};

use crate::live::held::{AgentStep, Finish, HeldEvent, HeldStates, Numbered, READ_TRIES, Step};

const SCOPE: &str = "/work/app";

fn numbered(version: u64, base: Option<u64>, patch: Value) -> Numbered {
    Numbered { patch: Some(patch), base, version, epoch: "e1".into(), resync: false, messages: None }
}

fn event(seq: u64) -> HeldEvent {
    HeldEvent { chat: format!("{SCOPE}#1"), event: json!({ "type": "text-delta", "text": "x" }), seq: Some(seq), with_state: false }
}

fn held_at(version: u64, state: Value) -> HeldStates {
    let mut held = HeldStates::default();
    assert_eq!(held.state_for(SCOPE, numbered(version, None, json!({ "v": {} }))), Step::Waiting { read: true });
    assert!(matches!(held.finish(SCOPE, Ok((state, version, "e1".into()))), Finish::Done { .. }));
    held
}

#[test]
fn numbered_fields_come_from_the_payload() {
    let payload =
        json!({ "path": SCOPE, "patch": { "v": 1 }, "base": 3, "version": 4, "epoch": "e1", "messages": { "changed": [], "removed": [] } });
    let n = Numbered::of(&payload).unwrap();
    assert_eq!((n.version, n.base, n.epoch.as_str(), n.resync), (4, Some(3), "e1", false));
    assert!(n.messages.is_some());
    assert!(Numbered::of(&json!({ "path": SCOPE, "state": {} })).is_none());
    assert!(Numbered::of(&json!({ "resync": true, "version": 9, "epoch": "e2" })).unwrap().resync);
}

#[test]
fn the_first_numbered_event_reads_the_scope() {
    let mut held = HeldStates::default();
    assert_eq!(held.state_for(SCOPE, numbered(5, Some(4), json!({ "v": 1 }))), Step::Waiting { read: true });
    assert!(held.is_reading(SCOPE));
    assert_eq!(held.state_for(SCOPE, numbered(6, Some(5), json!({ "v": 2 }))), Step::Waiting { read: false });
}

#[test]
fn a_patch_on_its_base_applies() {
    let mut held = held_at(4, json!({ "n": 1 }));
    let step = held.state_for(SCOPE, numbered(5, Some(4), json!({ "o": { "n": { "v": 2 } } })));
    assert_eq!(step, Step::Applied { state: json!({ "n": 2 }), messages: None });
    assert_eq!(held.version(SCOPE), Some(5));
}

#[test]
fn a_gap_an_epoch_or_a_resync_reads_again() {
    for payload in [
        numbered(7, Some(5), json!({ "v": 1 })),
        Numbered { epoch: "e2".into(), ..numbered(5, Some(4), json!({ "v": 1 })) },
        Numbered { resync: true, patch: None, base: None, ..numbered(5, None, Value::Null) },
    ] {
        let mut held = held_at(4, json!({ "n": 1 }));
        assert_eq!(held.state_for(SCOPE, payload), Step::Waiting { read: true });
    }
}

#[test]
fn queued_patches_above_the_read_apply_in_order() {
    let mut held = HeldStates::default();
    held.state_for(SCOPE, numbered(5, Some(4), json!({ "v": { "n": 5 } })));
    held.state_for(SCOPE, numbered(6, Some(5), json!({ "o": { "n": { "v": 6 } } })));
    held.state_for(SCOPE, numbered(7, Some(6), json!({ "o": { "n": { "v": 7 } } })));
    let finish = held.finish(SCOPE, Ok((json!({ "n": 6, "messagesInChats": true }), 6, "e1".into())));
    let Finish::Done { state, version, lean, .. } = finish else { panic!("{finish:?}") };
    assert_eq!(state["n"], 7);
    assert_eq!(version, 7);
    assert!(lean);
    assert!(!held.is_reading(SCOPE));
}

#[test]
fn a_queued_gap_reads_again_then_leaves_the_scope_behind() {
    let mut held = HeldStates::default();
    held.state_for(SCOPE, numbered(5, Some(4), json!({ "v": 1 })));
    held.state_for(SCOPE, numbered(9, Some(8), json!({ "v": 2 })));
    for _ in 1..READ_TRIES {
        assert_eq!(held.finish(SCOPE, Ok((json!({}), 5, "e1".into()))), Finish::Again);
        held.state_for(SCOPE, numbered(9, Some(8), json!({ "v": 2 })));
    }
    assert!(matches!(held.finish(SCOPE, Ok((json!({}), 5, "e1".into()))), Finish::Behind { .. }));
    assert!(held.is_behind(SCOPE));
    assert_eq!(held.version(SCOPE), None);
}

#[test]
fn agent_events_wait_behind_a_read_and_go_out_with_it() {
    let mut held = HeldStates::default();
    held.state_for(SCOPE, numbered(5, Some(4), json!({ "v": {} })));
    assert_eq!(held.agent(SCOPE, None, event(1)), AgentStep::Held { read: false });
    assert_eq!(held.agent(SCOPE, Some(numbered(6, Some(5), json!({ "v": { "k": 1 } }))), event(2)), AgentStep::Held { read: false });
    let Finish::Done { events, state, .. } = held.finish(SCOPE, Ok((json!({}), 5, "e1".into()))) else { panic!() };
    assert_eq!(state, json!({ "k": 1 }));
    assert_eq!(events.iter().map(|e| e.seq).collect::<Vec<_>>(), vec![Some(1), Some(2)]);
    assert!(matches!(held.agent(SCOPE, None, event(3)), AgentStep::Release { state: None, .. }));
}

#[test]
fn a_failed_read_releases_its_events_without_state() {
    let mut held = HeldStates::default();
    held.state_for(SCOPE, numbered(5, Some(4), json!({ "v": {} })));
    held.agent(SCOPE, Some(numbered(6, Some(5), json!({ "v": 1 }))), event(1));
    let Finish::Behind { events } = held.finish(SCOPE, Err("timed out".into())) else { panic!() };
    assert!(events.iter().all(|event| !event.with_state));
}

#[test]
fn a_snapshot_drops_reads_in_flight() {
    let mut held = HeldStates::default();
    held.state_for(SCOPE, numbered(5, Some(4), json!({ "v": {} })));
    held.agent(SCOPE, None, event(1));
    let released = held.restore(&[SCOPE.to_owned()]);
    assert_eq!(released.len(), 1);
    assert_eq!(held.finish(SCOPE, Ok((json!({}), 5, "e1".into()))), Finish::Stale);
}
