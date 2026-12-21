use rune::{Key, KeyEvent, Mods, Runtime};

use super::editor::INPUT;
use crate::app::State;
use crate::data::{FixtureSource, Recorder};
use crate::test_support::window;

fn runtime() -> (Runtime<State>, Recorder) {
    let fixture = FixtureSource::new();
    let recorder = fixture.recorder().clone();
    let mut rt = window(State::on_fixture(fixture));
    focus(&mut rt);
    (rt, recorder)
}

fn focus(rt: &mut Runtime<State>) {
    rt.update(|_, tx| tx.focus(INPUT, true));
    rt.frame(0.0);
}

fn send(rt: &mut Runtime<State>, text: &str) {
    for c in text.chars() {
        rt.key(KeyEvent { key: Key::Text(c.to_string()), mods: Mods::default() });
        rt.frame(0.0);
    }
    rt.key(KeyEvent { key: Key::Enter, mods: Mods::default() });
    rt.frame(0.0);
}

fn another_chat(rt: &Runtime<State>) -> String {
    let open = rt.state.model.chat.key.clone();
    rt.state.model.rows.iter().map(|row| row.key.clone()).find(|key| *key != open).expect("another Chat")
}

#[test]
fn a_refused_send_says_why_under_the_prompt_and_puts_the_message_back() {
    let (mut rt, recorder) = runtime();
    recorder.refuse_sends(Some("Could not send the message: The agent is busy.".into()));
    send(&mut rt, "Fix it");
    let c = &rt.state.composer;
    assert_eq!(c.error.as_deref(), Some("Could not send the message: The agent is busy."));
    assert_eq!(c.edit.text, "Fix it", "the message comes back to the prompt");
    let key = c.chat.as_ref().expect("a Chat").key.clone();
    assert_eq!(recorder.draft(&key).as_deref(), Some("Fix it"), "and to the draft");
    recorder.refuse_sends(None);
    rt.key(KeyEvent { key: Key::Enter, mods: Mods::default() });
    rt.frame(0.0);
    assert_eq!(rt.state.composer.error, None);
    assert!(rt.state.composer.edit.text.is_empty());
}

#[test]
fn a_new_chat_opens_when_the_host_names_it() {
    let (mut rt, recorder) = runtime();
    let other = another_chat(&rt);
    recorder.answer_new_chats(Some(other.clone()));
    rt.update(|s, _| s.composer_open_new_chat());
    rt.frame(0.0);
    focus(&mut rt);
    send(&mut rt, "Start");
    assert_eq!(rt.state.model.chat.key, other);
    assert_eq!(rt.state.composer.chat.as_ref().map(|chat| chat.key.as_str()), Some(other.as_str()));
}

#[test]
fn a_new_chat_the_window_does_not_list_yet_opens_once_it_does() {
    let (mut rt, _) = runtime();
    let open = rt.state.model.chat.key.clone();
    rt.update(|s, _| {
        s.composer.opening = Some("/nowhere#1".into());
        assert!(!super::poll(s));
    });
    rt.frame(0.0);
    assert_eq!(rt.state.model.chat.key, open, "nothing opens before the window lists it");
    assert_eq!(rt.state.composer.opening.as_deref(), Some("/nowhere#1"));
    let other = another_chat(&rt);
    rt.update(|s, _| {
        s.composer.opening = Some(other.clone());
        assert!(super::poll(s));
    });
    rt.frame(0.0);
    assert_eq!(rt.state.model.chat.key, other);
    assert_eq!(rt.state.composer.opening, None);
}

#[test]
fn a_pasted_picture_goes_out_with_its_png_for_the_upload() {
    let (mut rt, recorder) = runtime();
    let image = rune::ClipboardImage::from_rgba(2, 2, &[200; 16]).expect("an image");
    rt.paste_content(rune::ClipboardContent::new("").with_image(image));
    rt.frame(0.0);
    send(&mut rt, "see");
    let images = recorder.actions().into_iter().find_map(|action| match action {
        crate::data::Action::Send { message, .. } => Some(message.images),
        _ => None,
    });
    let images = images.expect("a send");
    assert_eq!((images.len(), images[0].path.is_none()), (1, true));
    assert!(images[0].data.as_ref().is_some_and(|png| png.starts_with(b"\x89PNG")), "the PNG rides along");
}

#[test]
fn a_refused_new_chat_brings_the_tray_back() {
    let (mut rt, recorder) = runtime();
    recorder.refuse_sends(Some("Could not create the worktree: No base branch.".into()));
    rt.update(|s, _| s.composer_open_new_chat());
    rt.frame(0.0);
    focus(&mut rt);
    send(&mut rt, "Start");
    let c = &rt.state.composer;
    assert!(c.new_chat.is_some(), "the tray is back");
    assert_eq!(c.edit.text, "Start");
    assert_eq!(c.error.as_deref(), Some("Could not create the worktree: No base branch."));
}

#[test]
fn the_composer_follows_the_open_chat_and_keeps_the_draft() {
    let (mut rt, _) = runtime();
    rt.update(|s, _| {
        s.composer.unanswered = 1;
        s.composer.running = true;
        s.composer.queued.clear();
        s.model.edit_chat(|chat| chat.running = false);
        s.composer_follow();
        assert!(s.composer.running, "an unanswered send still shows its turn");
        s.composer.unanswered = 0;
        s.composer.edit.text = "Half a thought".into();
        s.composer_follow();
        assert!(!s.composer.running, "the turn ended");
        s.model.edit_chat(|chat| chat.running = true);
        s.composer_follow();
        assert!(s.composer.running, "a turn another device started");
        assert_eq!(s.composer.edit.text, "Half a thought");
    });
}

#[test]
fn a_turn_that_ends_before_its_send_is_answered_leaves_the_composer_ready() {
    let (mut rt, _) = runtime();
    rt.update(|s, _| {
        s.composer.running = true;
        s.composer.unanswered = 1;
        s.model.edit_chat(|chat| chat.running = false);
        s.composer_follow();
        assert!(s.composer.running);
        let chat = s.composer.chat.as_ref().map(|chat| chat.key.clone());
        s.composer_answered(super::sent::Unsent { chat, ..Default::default() }, Ok(None));
        assert!(!s.composer.running);
    });
}
