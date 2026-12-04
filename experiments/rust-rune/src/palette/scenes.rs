//! The palette's and Add Project's snapshot scenes.

use super::Mode;
use crate::app::State;
use crate::dialogs::AddMode;

pub fn palette(s: &mut State) {
    s.palette_show(Mode::Commands);
}

pub fn query(s: &mut State) {
    s.palette_show(Mode::Commands);
    s.palette_type("theme");
}

pub fn chats(s: &mut State) {
    s.palette_show(Mode::Commands);
    s.palette_type("chat");
}

pub fn empty(s: &mut State) {
    s.palette_show(Mode::Commands);
    s.palette_type("zzqx");
}

pub fn messages(s: &mut State) {
    s.palette_show(Mode::Messages);
    s.palette_type("the");
}

pub fn messages_short(s: &mut State) {
    s.palette_show(Mode::Messages);
}

pub fn add_project(s: &mut State) {
    s.dialogs.open_add_project();
}

pub fn add_project_clone(s: &mut State) {
    s.dialogs.open_add_project();
    if let Some(dialog) = s.dialogs.add_project.as_mut() {
        dialog.mode = AddMode::Clone;
    }
}
