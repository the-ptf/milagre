//! What the headless tests share: the window on a state, presses, rects and the scheme looks.

use rune::accesskit::Action;
use rune::{App, Env, Key, KeyEvent, Mods, Runtime};

use crate::app::{State, WINDOW_SIZE, spec};
use crate::theme::{Appearance, ColorMode, Look};

/// The window drawn once on `state`, dark at 2x.
pub fn window(state: State) -> Runtime<State> {
    let mut rt = Runtime::new(state, crate::workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.frame(0.0);
    rt
}

/// The window on the fixture after `scene` changed it.
pub fn scene_window(scene: fn(&mut State)) -> Runtime<State> {
    let mut state = State::fixture();
    scene(&mut state);
    window(state)
}

/// The app as `main` starts it, drawn once.
pub fn app_window() -> Runtime<State> {
    let mut rt = App::new(spec()).headless_runtime(WINDOW_SIZE, Env::new(true, 2.0));
    rt.frame(0.0);
    rt
}

/// Clicks `key` the way assistive technology does, then draws.
pub fn click(rt: &mut Runtime<State>, key: &str) {
    assert!(rt.accessibility_action(key, Action::Click, None), "{key} takes a click");
    rt.frame(1.0);
}

/// Where `key` is drawn.
pub fn rect(rt: &Runtime<State>, key: &str) -> [f32; 4] {
    rt.presented(key).unwrap_or_else(|| panic!("{key} is not drawn")).0
}

/// The accessibility tree as text.
pub fn tree(rt: &Runtime<State>) -> String {
    format!("{:?}", rt.accessibility_tree())
}

/// ⌘ and `c`.
pub fn cmd(c: char) -> KeyEvent {
    KeyEvent { key: Key::Command(c), mods: Mods { cmd: true, ..Mods::default() } }
}

/// ⇧⌘ and `c`.
pub fn shift_cmd(c: char) -> KeyEvent {
    KeyEvent { key: Key::Command(c), mods: Mods { cmd: true, shift: true, ..Mods::default() } }
}

/// The dark scheme as a retina window sees it.
pub fn dark_look() -> Look {
    Look::new(Appearance { mode: ColorMode::Dark, ..Appearance::default() }, true)
}

/// The light scheme.
pub fn light_look() -> Look {
    Look::new(Appearance { mode: ColorMode::Light, ..Appearance::default() }, false)
}
