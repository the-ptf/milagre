use rune::{Key, KeyEvent, Mods};

use super::*;
use crate::data::canvas_fixture::PAIRING;
use crate::data::{Action, FixtureSource};
use crate::test_support::window;

fn linked() -> (rune::Runtime<State>, crate::data::Recorder) {
    let fixture = FixtureSource::new();
    let recorder = fixture.recorder().clone();
    let mut state = State::on_fixture(fixture);
    state.open_link_workspace(PAIRING, Some(1));
    state.link_pick(None);
    (window(state), recorder)
}

#[test]
fn a_links_new_chat_has_the_heading_ledge_and_tray_of_a_projects() {
    let (rt, _) = linked();
    let tray = rt.state.composer.new_chat.as_ref().expect("the tray");
    let link = tray.link.as_ref().expect("the Link");
    assert_eq!(link.id, PAIRING);
    for key in ["new-chat/heading", "new-chat/tray", "new-chat/chips", "new-chat/link-projects", "new-chat/project-value"] {
        assert!(rt.find(key).is_some(), "{key}");
    }
    assert!(rt.find("new-chat/isolation-chip").is_none() && rt.find("new-chat/branch-chip").is_none());
    let words: Vec<String> = rt.elements().into_iter().filter_map(|e| e.text).collect();
    assert!(words.iter().any(|w| w == "Start building in"));
    assert!(words.contains(&link.name));
    assert!(words.contains(&link.projects.join(", ")));
}

#[test]
fn sending_starts_the_chat_in_the_link() {
    let (mut rt, recorder) = linked();
    rt.update(|_, tx| tx.focus(INPUT, true));
    rt.frame(0.0);
    for c in "Pair on it".chars() {
        rt.key(KeyEvent { key: Key::Text(c.to_string()), mods: Mods::default() });
    }
    rt.key(KeyEvent { key: Key::Enter, mods: Mods::default() });
    rt.frame(0.0);
    let Some(Action::StartChat(request)) = recorder.actions().into_iter().find(|action| matches!(action, Action::StartChat(_))) else {
        panic!("no start")
    };
    assert_eq!(&*request.project, crate::data::link_scope(PAIRING));
    assert_eq!(&*request.message.body, "Pair on it");
}

#[test]
fn picking_a_project_in_the_heading_leaves_the_link_and_takes_the_text() {
    let (mut rt, _) = linked();
    rt.update(|s, _| {
        let (edit, known) = s.composer.edit_known();
        super::prompt::replace_all(edit, "keep me", known);
    });
    rt.update(|s, _| s.composer_new_chat_project(0));
    rt.frame(0.0);
    assert!(rt.state.link.open.is_none());
    let tray = rt.state.composer.new_chat.as_ref().expect("a Project's tray");
    assert!(tray.link.is_none());
    assert_eq!(rt.state.composer.edit.text, "keep me");
}

#[test]
fn picking_another_link_opens_its_new_chat() {
    let (mut rt, _) = linked();
    let (at, id) = {
        let tray = rt.state.composer.new_chat.as_ref().expect("the tray");
        let link = tray.link.as_ref().expect("the Link");
        let (at, (id, _, _)) = link.links.iter().enumerate().find(|(_, (id, _, _))| *id != link.id).expect("another Link");
        (tray.projects.len() + at, id.clone())
    };
    rt.update(move |s, _| s.composer_new_chat_project(at));
    rt.frame(0.0);
    let link = rt.state.composer.new_chat.as_ref().and_then(|tray| tray.link.as_ref()).expect("a Link's tray");
    assert_eq!(link.id, id);
}
