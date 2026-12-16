//! What the Settings tests share: a runtime drawing a State, and presses, focus, typing and the accessibility tree.

use rune::{Env, Key, KeyEvent, Runtime};

use super::nav::Section;
use crate::app::{State, WINDOW_SIZE};

/// A runtime that has drawn `state` once, polling the host as the app does when `poll`.
pub fn draw(state: State, poll: bool) -> Runtime<State> {
    let mut rt = Runtime::new(state, crate::workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    if poll {
        rt.poll = crate::app::spec().poll;
    }
    rt.frame(0.0);
    rt
}

/// `state` with Settings open on `section` and its search field unfocused.
pub fn open(mut state: State, section: Section) -> State {
    super::scenes::open(&mut state, section);
    state
}

pub fn press(rt: &mut Runtime<State>, key: &str) {
    assert!(rt.accessibility_action(key, rune::accesskit::Action::Click, None), "{key} takes a click");
    rt.frame(1.0);
}

pub fn focus(rt: &mut Runtime<State>, key: &str) {
    assert!(rt.accessibility_action(key, rune::accesskit::Action::Focus, None), "{key} takes focus");
    rt.frame(1.0);
}

/// Clicks the field `key` and types `words` into it.
pub fn type_into(rt: &mut Runtime<State>, key: &str, words: &str) {
    let (x, y) = rt.find(key).unwrap_or_else(|| panic!("{key} is drawn"));
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(1.0);
    rt.key(KeyEvent::from(Key::Text(words.into())));
    rt.frame(1.0);
}

pub fn redraw(rt: &mut Runtime<State>) {
    rt.invalidate();
    rt.frame(0.0);
}

pub fn tree(rt: &Runtime<State>) -> String {
    format!("{:?}", rt.accessibility_tree())
}
