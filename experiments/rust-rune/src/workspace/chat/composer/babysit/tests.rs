use rune::Runtime;
use serde_json::json;

use super::*;
use crate::app::State;
use crate::data::{FixtureSource, LOCAL};
use crate::test_support::window;

fn chat_id(s: &State) -> String {
    s.composer.babysit_chat_id().expect("an open Chat")
}

fn seed(s: &State, state: &str) {
    let id = chat_id(s);
    drop(s.source.settings_call(LOCAL.into(), "fixture:babysit".into(), json!([id, state])));
}

fn runtime(state: &str) -> (Runtime<State>, FixtureSource) {
    let fixture = FixtureSource::new();
    let mut s = State::on_fixture(fixture.clone());
    seed(&s, state);
    s.babysit_status_read();
    let mut rt = window(s);
    rt.frame(0.0);
    (rt, fixture)
}

fn click(rt: &mut Runtime<State>, key: &str) {
    let (x, y) = rt.find(key).unwrap_or_else(|| panic!("{key} is not drawn"));
    rt.pointer_move(x, y);
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(0.0);
}

fn calls(fixture: &FixtureSource, method: &str) -> Vec<serde_json::Value> {
    fixture.settings_host().calls_of(method).into_iter().map(|call| call.args).collect()
}

fn tree(rt: &Runtime<State>) -> String {
    format!("{:?}", rt.accessibility_tree())
}

#[test]
fn a_chat_with_no_watch_has_no_tray() {
    let (rt, _) = runtime("none");
    assert!(rt.find("composer/babysit/tray").is_none());
}

#[test]
fn a_watch_shows_one_row_that_opens_into_what_it_did() {
    let (mut rt, fixture) = runtime("waiting");
    assert_eq!(calls(&fixture, "babysit:status").len(), 1);
    assert!(rt.find("composer/babysit/tray").is_some());
    assert!(tree(&rt).contains("Babysitting #1019"));
    assert!(rt.find("composer/babysit/now").is_none(), "folded");
    click(&mut rt, "composer/babysit/toggle");
    assert!(rt.find("composer/babysit/now").is_some());
    let shown = tree(&rt);
    for words in
        ["Fixed and pushed", "Review threads answered", "Left alone", "Passes with nothing to do", "Fixed the failing onboarding check"]
    {
        assert!(shown.contains(words), "{words}");
    }
    assert!(!shown.contains("Replied to the review thread"), "a group other than fixes starts folded");
    click(&mut rt, "composer/babysit/group/answered");
    assert!(tree(&rt).contains("Replied to the review thread"));
    click(&mut rt, "composer/babysit/fold");
    assert!(rt.find("composer/babysit/now").is_none());
}

#[test]
fn asking_opens_itself_and_accepting_starts_the_watch() {
    let (mut rt, fixture) = runtime("asking");
    assert!(rt.state.composer.babysit.open, "a watch that asks opens at once");
    assert!(tree(&rt).contains("Babysit #1019 for you?"));
    click(&mut rt, "composer/babysit/accept");
    let id = chat_id(&rt.state);
    assert_eq!(calls(&fixture, "babysit:act"), [json!([id, "accept", { "routineId": "babysit-fixture" }])]);
    assert_eq!(rt.state.composer.babysit.status.as_ref().map(|status| status.state), Some(Phase::Waiting));
}

#[test]
fn a_question_takes_one_pick_each_and_sends_them() {
    let (mut rt, fixture) = runtime("needs-you");
    assert!(tree(&rt).contains("A reviewer asks for the fallback to log at warn level."));
    let send = |rt: &Runtime<State>| rt.state.composer.babysit.busy;
    assert!(!send(&rt));
    click(&mut rt, "composer/babysit/answer");
    assert!(calls(&fixture, "babysit:act").is_empty(), "Send answers waits for a pick");
    click(&mut rt, "composer/babysit/option/q1/0");
    click(&mut rt, "composer/babysit/answer");
    let id = chat_id(&rt.state);
    assert_eq!(
        calls(&fixture, "babysit:act"),
        [json!([id, "answer", { "routineId": "babysit-fixture", "requestId": "bq1", "answers": { "q1": ["Change it"] } }])]
    );
    assert_eq!(rt.state.composer.babysit.status.as_ref().map(|status| status.state), Some(Phase::Waiting));
}

#[test]
fn an_approval_is_allowed_or_denied_in_angelos_own_chat() {
    let (mut rt, fixture) = runtime("needs-you-approval");
    click(&mut rt, "composer/babysit/allow");
    assert_eq!(
        calls(&fixture, "agent:respond-permission"),
        [json!([{ "chatId": "/fixture/milagre-ade#900", "requestId": "ba1", "decision": "allow" }])]
    );
}

#[test]
fn merge_asks_twice_and_the_watch_ends() {
    let (mut rt, fixture) = runtime("ready");
    assert!(rt.find("composer/babysit/merge").is_some(), "the row offers Merge while folded");
    click(&mut rt, "composer/babysit/merge");
    assert!(calls(&fixture, "babysit:act").is_empty());
    assert!(tree(&rt).contains("Confirm merge"));
    click(&mut rt, "composer/babysit/merge");
    let acts = calls(&fixture, "babysit:act");
    assert_eq!(acts.len(), 1);
    assert_eq!(acts[0][1], "merge");
    assert_eq!(acts[0][2]["number"], 1019);
    assert_eq!(rt.state.composer.babysit.status.as_ref().map(|status| status.state), Some(Phase::Merged));
}

#[test]
fn pause_resume_and_stop_go_through_the_routine() {
    let (mut rt, fixture) = runtime("waiting");
    click(&mut rt, "composer/babysit/toggle");
    click(&mut rt, "composer/babysit/pause");
    assert_eq!(calls(&fixture, "routines:update"), [json!(["babysit-fixture", { "enabled": false }])]);
    assert!(tree(&rt).contains("Babysitting #1019 is paused"));
    click(&mut rt, "composer/babysit/resume");
    assert_eq!(calls(&fixture, "routines:update").last(), Some(&json!(["babysit-fixture", { "enabled": true }])));
    click(&mut rt, "composer/babysit/pause");
    click(&mut rt, "composer/babysit/stop");
    assert_eq!(calls(&fixture, "routines:delete"), [json!(["babysit-fixture"])]);
    assert!(rt.find("composer/babysit/tray").is_none(), "no watch, no tray");
}

#[test]
fn a_finished_watch_is_dismissed() {
    let (mut rt, fixture) = runtime("merged");
    click(&mut rt, "composer/babysit/dismiss");
    assert_eq!(calls(&fixture, "babysit:act").len(), 1);
    assert!(rt.find("composer/babysit/tray").is_none());
}

#[test]
fn a_push_reads_the_status_again_and_a_changed_state_unfolds_the_tray() {
    let (mut rt, fixture) = runtime("waiting");
    assert!(!rt.state.composer.babysit.open);
    seed(&rt.state, "needs-you");
    fixture.recorder().push_with(CHANGED, json!({ "chatId": chat_id(&rt.state) }));
    poll(&mut rt.state);
    rt.frame(0.0);
    assert!(rt.state.composer.babysit.open);
    poll(&mut rt.state);
    assert_eq!(calls(&fixture, "babysit:status").len(), 2, "nothing moved since, so nothing is asked");
}

#[test]
fn the_babysit_copy_is_mains() {
    let Ok(tsx) = std::fs::read_to_string(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps/desktop/app/src/components/composer/BabysitTray.tsx"),
    ) else {
        return;
    };
    for words in [
        "Angelo needs your answer",
        "Angelo runs a pass when its checks, reviews or branch change.",
        "Merging waits for you.",
        "Your stop rule was met.",
        "Angelo stopped babysitting it.",
        "Angelo holds its passes until your next turn here ends.",
        "Let Angelo go on",
        "Angelo will handle every pass for this PR in its own Chat and report here until you stop watching.",
        "Let Angelo babysit it",
        "Not now",
        "No passes run until you resume it.",
        "I'll do it in this Chat",
        "Using your memory",
        "Stop watching",
        "Confirm merge",
        "GitHub didn't do it.",
        "none of them wrote in this Chat",
    ] {
        assert!(tsx.contains(words), "{words}");
    }
}
