use rune::{Key, KeyEvent, Mods};

use super::*;
use crate::workspace::chat::transcript::tests::{press, runtime_with};

use super::scenes::offer;

fn ready() -> rune::Runtime<State> {
    let (mut rt, _) = runtime_with(|s| {
        s.model.edit_chat(|chat| chat.thread.run = None);
    });
    rt.on_key = crate::app::spec().on_key;
    rt.update(|s, _| offer(s));
    for _ in 0..3 {
        rt.frame(0.016);
    }
    rt
}

fn settle(rt: &mut rune::Runtime<State>) {
    for _ in 0..6 {
        rt.frame(0.016);
    }
}

fn tree(rt: &rune::Runtime<State>) -> String {
    format!("{:?}", rt.accessibility_tree())
}

#[test]
fn a_suggestion_for_the_open_chat_shows_its_tray() {
    let rt = ready();
    assert!(rt.presented(view::TRAY).is_some());
    assert!(tree(&rt).contains("Separate task? Add the retry backoff"));
}

#[test]
fn nothing_shows_while_the_setting_is_off() {
    let mut rt = ready();
    rt.update(|s, _| s.angelo.snapshot.suggest_in_chats = false);
    settle(&mut rt);
    assert!(rt.presented(view::TRAY).is_none());
}

#[test]
fn accept_confirms_then_leaves_after_three_seconds_and_undo_takes_it_back() {
    let mut rt = ready();
    press(&mut rt, view::ACCEPT);
    settle(&mut rt);
    assert!(tree(&rt).contains("Accepted as a separate task."));
    assert!(rt.presented(view::UNDO).is_some() && rt.presented(view::OPEN).is_some());
    press(&mut rt, view::UNDO);
    settle(&mut rt);
    assert!(rt.presented(view::ACCEPT).is_some(), "the suggestion is pending again");
    press(&mut rt, view::ACCEPT);
    settle(&mut rt);
    assert!(rt.state.angelo.suggestion.hovered, "the pointer still rests on the tray, so it stays");
    rt.pointer_move(2.0, 2.0);
    settle(&mut rt);
    assert!(rt.state.timers.pending("composer/suggestion/hide"), "the hide timer is armed");
    rt.frame(3.5);
    rt.frame(0.016);
    rt.frame(0.016);
    assert!(rt.presented(view::TRAY).is_none(), "the confirmation left on its own");
}

#[test]
fn not_now_dismisses_and_the_keys_do_what_the_buttons_do() {
    let mut rt = ready();
    press(&mut rt, view::NOT_NOW);
    settle(&mut rt);
    assert!(rt.presented(view::TRAY).is_none());
    let mut rt = ready();
    rt.key(KeyEvent { key: Key::Enter, mods: Mods { cmd: true, ..Mods::default() } });
    settle(&mut rt);
    assert!(tree(&rt).contains("Accepted as a separate task."), "Cmd+Enter accepts");
    let mut rt = ready();
    rt.key(KeyEvent::from(Key::Escape));
    settle(&mut rt);
    assert!(rt.presented(view::TRAY).is_none(), "Escape dismisses");
}

#[test]
fn the_line_opens_the_brief() {
    let mut rt = ready();
    press(&mut rt, view::LINE);
    assert!(rt.presented(view::BRIEF).is_some());
    assert!(tree(&rt).contains("Permission mode: auto"));
}

#[test]
fn a_question_holds_the_tray_back() {
    let mut rt = ready();
    rt.update(|s, _| {
        s.model.edit_chat(|chat| {
            let question = crate::data::AgentQuestion {
                id: "q".into(),
                header: "Pick".into(),
                question: "Which?".into(),
                options: Vec::new(),
                multi_select: false,
                allow_other: true,
                secret: false,
            };
            let request = crate::data::QuestionRequest { request_id: "r".into(), questions: vec![question], ..Default::default() };
            chat.thread.run = Some(Default::default());
            chat.thread.run.as_mut().expect("run").questions.push(request);
        });
    });
    settle(&mut rt);
    assert!(rt.presented(view::TRAY).is_none());
}
