//! ⌘1 to ⌘8 bring the strip's first eight tabs forward and ⌘9 its last, as in a browser. While the strip has no
//! tab for the digit, or a menu or dialog is open, the keys keep jumping to the sidebar's Chats. ⌘W stays the
//! window's.

use rune::{KeyEvent, Tx};

use super::sync::strip_shown;
use crate::app::State;

/// The digit of a bare ⌘1 to ⌘9.
pub fn digit(key: &KeyEvent) -> Option<u8> {
    if key.mods.shift || key.mods.alt || (key.mods.ctrl && cfg!(target_os = "macos")) {
        return None;
    }
    ('1'..='9').find(|c| key.is_command(*c)).and_then(|c| c.to_digit(10)).and_then(|d| u8::try_from(d).ok())
}

/// Takes ⌘1 to ⌘9 while the strip has a tab for the digit.
pub fn on_key(s: &mut State, key: &KeyEvent, _: &mut Tx) -> bool {
    let Some(digit) = digit(key) else { return false };
    if !strip_shown(s) || s.tabs.confirm.is_some() || crate::workspace::panel::browser::covered(s) {
        return false;
    }
    let Some(id) = s.tabs.shown().and_then(|set| set.for_digit(digit)).map(super::set::OpenTab::id) else { return false };
    s.tabs_select(&id);
    true
}
