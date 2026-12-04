use std::cell::RefCell;
use std::rc::Rc;

use serde_json::{Value, json};

use crate::app::State;
use crate::data::{FixtureSource, LOCAL};

fn state() -> (State, FixtureSource) {
    let fixture = FixtureSource::new();
    (State::on_fixture(fixture.clone()), fixture)
}

#[test]
fn a_call_the_source_answers_at_once_lands_before_the_request_returns() {
    let (mut s, _) = state();
    let got = Rc::new(RefCell::new(None));
    let seen = got.clone();
    s.settings_request("t/read", LOCAL, "context:settings:read", json!([]), move |_, answer| *seen.borrow_mut() = Some(answer.is_ok()));
    assert_eq!(*got.borrow(), Some(true));
    assert!(!s.settings_loading("t/read") && s.settings_calls.is_empty());
}

#[test]
fn a_held_call_waits_and_lands_on_the_poll_after_it_answers() {
    let (mut s, fixture) = state();
    fixture.settings_host().hold("context:settings:read");
    let got: Rc<RefCell<Option<Value>>> = Rc::default();
    let seen = got.clone();
    s.settings_request("t/read", LOCAL, "context:settings:read", json!([]), move |_, answer| *seen.borrow_mut() = answer.ok());
    assert!(s.settings_loading("t/read"));
    assert!(!super::land(&mut s), "nothing landed yet");
    assert!(got.borrow().is_none());
    fixture.settings_host().release("context:settings:read");
    assert!(super::land(&mut s));
    assert!(got.borrow().is_some());
    assert!(!s.settings_loading("t/read") && s.settings_calls.is_empty());
}

#[test]
fn a_newer_call_in_the_same_slot_drops_the_older_answer_but_lets_it_finish() {
    let (mut s, fixture) = state();
    fixture.settings_host().hold("context:settings:read");
    let got: Rc<RefCell<Vec<&str>>> = Rc::default();
    let (first, second) = (got.clone(), got.clone());
    s.settings_request("t/read", LOCAL, "context:settings:read", json!([]), move |_, _| first.borrow_mut().push("first"));
    s.settings_request("t/read", LOCAL, "context:settings:read", json!([]), move |_, _| second.borrow_mut().push("second"));
    assert_eq!(s.settings_calls.len(), 2, "the older call keeps running");
    fixture.settings_host().release("context:settings:read");
    super::land(&mut s);
    assert_eq!(*got.borrow(), vec!["second"]);
    assert_eq!(fixture.settings_host().calls_of("context:settings:read").len(), 2, "both reached the host");
    assert!(s.settings_calls.is_empty());
}
