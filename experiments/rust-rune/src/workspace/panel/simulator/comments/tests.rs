use rune::{Env, Runtime};

use super::scenes;
use super::view::{SEND, TEXT, TOGGLE};
use crate::app::{State, WINDOW_SIZE};
use crate::data::Action;
use crate::data::fixture::FixtureSource;
use crate::workspace::dock::PanelKind;

fn runtime(fixture: &FixtureSource, scene: fn(&mut State)) -> Runtime<State> {
    let mut state = State::on_fixture(fixture.clone());
    scene(&mut state);
    let mut rt = Runtime::new(state, crate::workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.poll = crate::app::spec().poll;
    rt.frame(0.0);
    rt.frame(0.016);
    rt
}

fn press(rt: &mut Runtime<State>, key: &str) {
    let (x, y) = rt.find(key).unwrap_or_else(|| panic!("{key} is not drawn"));
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(0.032);
}

#[test]
fn the_toggle_arms_a_layer_over_the_screen_and_escape_puts_it_away() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, crate::workspace::panel::simulator::scenes::docked);
    assert!(rt.state.dock.is_open(PanelKind::Simulator));
    assert!(rt.find("simulator/comment/layer").is_none());
    press(&mut rt, TOGGLE);
    assert!(rt.state.simulator.comments.commenting);
    assert!(rt.find("simulator/comment/layer").is_some());
    rt.update(|s, _| {
        s.sim_comments_escape();
    });
    rt.frame(0.1);
    assert!(rt.find("simulator/comment/layer").is_none());
}

#[test]
fn a_click_on_the_layer_pins_a_comment_and_captures_the_screen_around_it() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, crate::workspace::panel::simulator::scenes::docked);
    press(&mut rt, TOGGLE);
    press(&mut rt, "simulator/comment/layer");
    let comments = &rt.state.simulator.comments;
    assert_eq!(comments.drafts.len(), 1);
    let draft = &comments.drafts[0];
    assert!(!draft.drawn && comments.open.as_deref() == Some(draft.key.as_str()));
    assert!(draft.png.is_some() || draft.error.is_some() || draft.pending, "a capture was attempted");
    assert!(rt.find(TEXT).is_some(), "the bubble takes the comment");
}

#[test]
fn written_comments_go_to_the_agent_with_their_captures() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scenes::pins);
    assert!(rt.find(SEND).is_some(), "Send shows for the written comments");
    rt.update(|s, _| s.sim_comments_send());
    rt.frame(0.1);
    let comments = &rt.state.simulator.comments;
    assert!(comments.drafts.is_empty() && !comments.commenting && !comments.failed);
    let sent: Vec<_> = fixture
        .recorder()
        .actions()
        .into_iter()
        .filter_map(|action| if let Action::Send { message, .. } = action { Some(message) } else { None })
        .collect();
    assert_eq!(sent.len(), 1);
    assert!(sent[0].body.starts_with("2 comments on the simulator"), "{}", sent[0].body);
    assert_eq!(sent[0].images.len(), 2);
    assert!(sent[0].images[0].name.starts_with("simulator-comment-"));
}

#[test]
fn a_draft_without_text_or_capture_stays_behind() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scenes::pins);
    rt.update(|s, _| {
        s.simulator.comments.drafts[1].text.clear();
        s.simulator.comments.drafts[0].png = None;
    });
    rt.frame(0.1);
    assert!(rt.find(SEND).is_none());
    rt.update(|s, _| s.sim_comments_send());
    assert_eq!(rt.state.simulator.comments.drafts.len(), 2);
}

#[test]
fn a_pin_opens_its_bubble_and_remove_deletes_it() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scenes::pins);
    press(&mut rt, "simulator/pin/11112222");
    assert_eq!(rt.state.simulator.comments.open.as_deref(), Some("11112222"));
    press(&mut rt, "simulator/comment/remove");
    assert_eq!(rt.state.simulator.comments.drafts.len(), 1);
    assert!(rt.state.simulator.comments.open.is_none());
}
