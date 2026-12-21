//! The dictation shortcut (`dictation-shortcut.ts`): `dictation.toggle` (⌥Space by default) starts a take in the
//! composer from anywhere in the window, before the focused field sees the key, unless a dialog, the palette or a
//! keybinding being recorded has the keyboard. In Hold mode letting go of the key, or of a modifier held with it,
//! stops the take; in Toggle mode pressing it again does. Its repeats while held do nothing, and the window losing
//! focus lets go. Escape cancels a take still preparing or downloading.

use rune::{Key, KeyEvent, Mods, Tx};

use super::Held;
use crate::app::State;
use crate::logic::dictation::{Phase, ShortcutMode};
use crate::platform::keys;

/// The key as its press and release both name it: Option turns Space into a no-break space, Shift letters upper.
fn named(key: &Key) -> Key {
    match key {
        Key::Text(text) if !text.is_empty() && text.chars().all(char::is_whitespace) => Key::Text(" ".into()),
        Key::Text(text) => Key::Text(text.to_lowercase()),
        other => other.clone(),
    }
}

/// Whether something else has the keyboard: a dialog, the palette, Settings or a keybinding being recorded.
fn elsewhere(s: &State) -> bool {
    s.palette.open
        || s.dialogs.any_open()
        || s.settings.open
        || s.settings.keys.recording.is_some()
        || s.routines.open
        || s.onboarding.active
}

/// Whether `key` is the dictation shortcut in the window's context.
fn is_toggle(s: &State, key: &KeyEvent, tx: &Tx) -> bool {
    let context = keys::context(s, tx.text_focused());
    s.host.keymap.command_id(&context, |chord| chord.matches_tx(key, tx)) == Some("dictation.toggle")
}

/// A key on its way to the focused element: `true` when dictation took it.
pub fn key_down(s: &mut State, key: &KeyEvent, tx: &mut Tx) -> bool {
    if key.key == Key::Escape && matches!(s.dictation.phase(), Phase::Preparing | Phase::Downloading) && !elsewhere(s) {
        s.dictation_discard();
        return true;
    }
    if !s.dictation_shown() || elsewhere(s) || !is_toggle(s, key, tx) {
        s.dictation.down = None;
        return false;
    }
    let name = named(&key.key);
    if s.dictation.held.is_some() || s.dictation.down.as_ref() == Some(&name) {
        return true;
    }
    s.dictation.down = Some(name.clone());
    if s.dictation.dictating() {
        s.dictation_finish();
        return true;
    }
    s.dictation_start();
    if ShortcutMode::parse(&s.settings.store.dictation_shortcut_mode) == ShortcutMode::Hold && s.dictation.dictating() {
        s.dictation.held = Some(Held { key: name, mods: key.mods });
    }
    true
}

/// A key let go anywhere in the window.
pub fn key_up(s: &mut State, key: &KeyEvent, _: &mut Tx) -> bool {
    let name = named(&key.key);
    if s.dictation.down.as_ref() == Some(&name) {
        s.dictation.down = None;
    }
    if s.dictation.held.as_ref().is_some_and(|held| held.key == name) {
        release(s);
        return true;
    }
    false
}

/// The modifiers held changed: letting go of one held with the shortcut lets go of it.
pub fn modifiers(s: &mut State, mods: Mods, _: &mut Tx) {
    let Some(held) = &s.dictation.held else { return };
    let was = held.mods;
    let let_go = (was.alt && !mods.alt) || (was.cmd && !mods.cmd) || (was.ctrl && !mods.ctrl) || (was.shift && !mods.shift);
    if let_go {
        s.dictation.down = None;
        release(s);
    }
}

/// The window lost or got focus: losing it lets go of the shortcut.
pub fn focus(s: &mut State, focused: bool, _: &mut Tx) {
    if !focused {
        s.dictation.down = None;
        release(s);
    }
}

/// The Dictate menu item: starts a take, or stops the one under way, where the shortcut would.
pub fn toggle(s: &mut State) {
    if !s.dictation_shown() || elsewhere(s) {
        return;
    }
    if s.dictation.dictating() { s.dictation_finish() } else { s.dictation_start() }
}

fn release(s: &mut State) {
    if s.dictation.held.take().is_some() {
        s.dictation_finish();
    }
}

/// The window's key capture: the Simulator viewer's Escape, then the dictation shortcut.
pub fn capture(s: &mut State, key: &KeyEvent, tx: &mut Tx) -> bool {
    crate::workspace::panel::simulator::capture(s, key, tx) || key_down(s, key, tx)
}
