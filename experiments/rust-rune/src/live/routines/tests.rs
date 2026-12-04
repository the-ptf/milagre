use serde_json::json;

use super::*;
use crate::data::fixture::FixtureData;
use crate::data::routines::act::Act;
use crate::data::routines::*;

#[test]
fn a_listed_routine_decodes_with_its_trigger_target_runs_and_flow() {
    let answer = json!({ "routines": [{
        "id": "r1", "name": "Review queue", "prompt": "flow", "enabled": true, "runCount": 16, "createdAt": 1, "updatedAt": 2,
        "createdBy": { "kind": "user" },
        "trigger": { "kind": "linear", "workspace": "acme", "event": "label-added", "team": "FLD", "label": "agent" },
        "target": { "kind": "orchestrator" },
        "fallback": { "provider": "codex", "model": "gpt-6.1-sol", "effort": "high" },
        "flow": { "revision": 3, "publishedAt": 5, "steps": [{ "id": "ask", "name": "Ask", "kind": "ask", "message": "Go?", "expiresInHours": 24 }] },
        "runs": [{
            "id": "run-1", "routineId": "r1", "startedAt": 10, "status": "running",
            "event": { "kind": "linear", "key": "k", "change": "label-added", "issue": { "key": "FLD-1", "title": "A bug" } },
            "flow": { "revision": 3, "steps": [{ "id": "ask", "name": "Ask", "kind": "ask", "message": "Go?", "expiresInHours": 24 }], "status": "waiting", "state": {
                "ask": { "status": "waiting", "approval": { "askedAt": 10, "expiresAt": 20, "message": "Go?" } }
            } }
        }]
    }]});
    let routines = routines(&answer, "harbor");
    let routine = &routines[0];
    assert_eq!(routine.computer, "harbor");
    assert_eq!(routine.target, Target::Orchestrator);
    assert!(matches!(&routine.trigger, Trigger::Linear { label: Some(label), .. } if label == "agent"));
    assert_eq!(routine.fallback.as_ref().map(|fallback| fallback.provider), Some(crate::data::Provider::Codex));
    let info = routine.flow.as_ref().unwrap();
    assert_eq!((info.revision, info.waiting, info.def.steps.len()), (3, 1, 1));
    assert_eq!(routine.runs[0].issue.as_ref().map(|issue| issue.key.as_str()), Some("FLD-1"));
}

#[test]
fn flow_steps_round_trip_through_their_json() {
    let (def, _) = crate::data::routines::flow_fixture::review_flow();
    let encoded = encode::steps(&def.steps);
    let decoded: Vec<FlowStep> = encoded.as_array().unwrap().iter().map(decode::step).collect();
    assert_eq!(decoded, def.steps);
}

#[test]
fn calls_send_the_arguments_the_bridge_sends() {
    assert_eq!(encode::args(&RoutineCall::SetEnabled { id: "r1".into(), enabled: false }), json!(["r1", { "enabled": false }]));
    assert_eq!(encode::args(&RoutineCall::SaveDraft { id: "r1".into(), steps: None }), json!(["r1", { "flowDraft": null }]));
    assert_eq!(
        encode::args(&RoutineCall::FlowAct { routine: "r1".into(), run: "u".into(), act: Act::Reject { reason: Some("no".into()) } }),
        json!(["r1", "u", "reject", { "reason": "no" }])
    );
    assert_eq!(encode::args(&RoutineCall::FlowAct { routine: "r1".into(), run: "u".into(), act: Act::Pause }), json!(["r1", "u", "pause"]));
    let routines = crate::data::routines::fixture::routines(&FixtureData::default());
    assert!(!routines.is_empty());
}
