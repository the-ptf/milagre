use serde_json::json;

use super::kept::{apply, encode};
use super::tests::PLAIN;
use crate::app::State;
use crate::data::{DataSource, FixtureSource};
use crate::logic::lists::chat_row::ChatRowField;

#[test]
fn the_sidebars_own_choices_come_back_in_the_next_window() {
    let fixture = FixtureSource::new();
    let mut first = State::on_fixture(fixture.clone());
    first.sidebar_pin(PLAIN);
    first.sidebar_set_computer_hidden("box", true);
    first.sidebar_toggle_group("project:/fixture/harbor");
    first.sidebar_toggle_done();
    first.sidebar_set_field(ChatRowField::Branch, true);
    let kept = fixture.sidebar_prefs();
    assert_eq!(kept["hiddenComputers"], json!(["box"]));
    assert_eq!(kept["doneOpen"], json!(true));
    let second = State::on_fixture(fixture);
    assert_eq!(second.sidebar.prefs.pins, first.sidebar.prefs.pins);
    assert!(second.sidebar.prefs.hidden_computers.contains("box"));
    assert!(second.sidebar.prefs.folded.contains("project:/fixture/harbor"));
    assert!(second.sidebar.done_open);
    assert!(second.sidebar.show.branch);
    assert_eq!(encode(&second.sidebar), kept);
}

#[test]
fn a_malformed_saved_choice_keeps_the_sidebars_own() {
    let mut state = State::fixture();
    let before = encode(&state.sidebar);
    apply(&mut state.sidebar, &json!({ "chatPins": "nope", "hiddenComputers": 3, "chatRowShow": { "branch": "yes" } }));
    assert_eq!(encode(&state.sidebar), before);
    apply(&mut state.sidebar, &json!("not an object"));
    assert_eq!(encode(&state.sidebar), before);
}
