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

pub fn new_worktree(s: &mut State) {
    s.dialogs_show_new_worktree();
}

pub fn new_worktree_started(s: &mut State) {
    s.dialogs_show_new_worktree();
    if let Some(dialog) = s.dialogs.new_worktree.as_mut() {
        dialog.started = 2;
        dialog.text = rune::TextEdit::new("Add a share sheet to the journal");
    }
}

pub fn github_issues(s: &mut State) {
    s.dialogs_show_github_issues();
    s.dialogs_issues_read(false);
}

pub fn link_issue(s: &mut State) {
    let Some(key) = (*s.open).clone() else { return };
    s.dialogs_show_link_issue(&key);
    s.dialogs_issues_read(false);
}
