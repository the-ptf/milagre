//! Terminal scenes for `--snap`: the drawer with a shell that ran a few commands, a busy Terminal asking before it
//! closes, the context menu, the shell picker and the link question.

use super::open_new;
use super::view::{MENU, SHELL};
use crate::app::State;
use crate::theme::ColorMode;

fn typed(s: &mut State, data: &str) {
    let chat = (*s.open).clone();
    if let Some(session) = s.terminals.active_mut(chat.as_deref()) {
        session.send(data);
    }
}

fn started(s: &mut State) {
    *s.terminal_open = true;
    open_new(s, None, None);
}

pub fn commands(s: &mut State) {
    started(s);
    typed(s, "ls\recho Hello from the Rune port\rnpm\x03pwd\r");
}

pub fn light(s: &mut State) {
    commands(s);
    s.ap.mode = ColorMode::Light;
}

pub fn busy_close(s: &mut State) {
    started(s);
    open_new(s, Some("npm run dev".to_owned()), None);
    s.terminals.armed = s.terminals.chat(s.open.as_deref()).and_then(|entry| entry.active.clone());
}

pub fn menu(s: &mut State) {
    commands(s);
    s.surfaces.open_at(MENU, 640.0, 640.0);
}

pub fn shell(s: &mut State) {
    started(s);
    s.surfaces.toggle(SHELL);
}

pub fn link(s: &mut State) {
    started(s);
    s.terminals.confirm_link = Some("https://milagre.cloud/docs/terminals".to_owned());
}
