//! The sidebar's snapshot scenes (`snapshot::SCENES`): one per state the package draws.

use rune::{PointerPress, TextEdit};

use super::drag::{DragState, DropTarget};
use super::links::PickMode;
use super::list::Grouping;
use super::state::{OpenMenu, RowStyle};
use crate::app::State;
use crate::logic::lists::order::DropZone;

const PINNED: &str = "/fixture/milagre-ade#55";
const PLAIN: &str = "/fixture/milagre-ade#73";
const OTHER: &str = "/fixture/milagre-ade#72";
const MENU_AT: PointerPress = PointerPress { x: 180.0, y: 300.0 };

pub fn menu(s: &mut State) {
    s.sidebar.menu = Some(OpenMenu { key: PLAIN.into(), at: MENU_AT, submenu: None });
}

pub fn menu_open_in(s: &mut State) {
    s.sidebar.menu = Some(OpenMenu { key: PLAIN.into(), at: MENU_AT, submenu: Some("open-in") });
}

pub fn rename(s: &mut State) {
    let title = s.sidebar.row(PLAIN).map(|row| row.title.clone()).unwrap_or_default();
    s.sidebar.renaming = Some((PLAIN.into(), TextEdit::new(title)));
}

pub fn toast(s: &mut State) {
    s.sidebar_done(OTHER);
}

pub fn group_project(s: &mut State) {
    s.sidebar_set_grouping(Grouping::Project);
}

pub fn group_computer(s: &mut State) {
    s.sidebar_set_grouping(Grouping::Computer);
}

pub fn classic(s: &mut State) {
    s.sidebar_set_style(RowStyle::Classic);
}

fn search_for(s: &mut State, text: &str) {
    s.sidebar.search = TextEdit::new(text);
    s.sidebar_search_changed();
}

pub fn search(s: &mut State) {
    search_for(s, "port");
}

pub fn search_empty(s: &mut State) {
    search_for(s, "no such chat");
}

pub fn done_open(s: &mut State) {
    s.sidebar.done_open = true;
}

pub fn link_popover(s: &mut State) {
    s.sidebar_ask_link(PLAIN, OTHER, 300.0);
}

pub fn link_picker(s: &mut State) {
    s.sidebar_pick_link(PLAIN, PickMode::Link, 300.0);
}

pub fn drag(s: &mut State) {
    s.sidebar.drag = Some(DragState {
        key: PLAIN.into(),
        keyboard: false,
        target: Some(DropTarget { key: PINNED.into(), zone: DropZone::Before }),
        top: 0.0,
    });
}

pub fn drag_link(s: &mut State) {
    s.sidebar.drag = Some(DragState {
        key: PLAIN.into(),
        keyboard: false,
        target: Some(DropTarget { key: OTHER.into(), zone: DropZone::On }),
        top: 0.0,
    });
}

pub fn hidden(s: &mut State) {
    s.sidebar_toggle_show_hidden();
    s.sidebar_set_grouping(Grouping::Project);
    let folded: Vec<String> = s
        .sidebar
        .lists
        .entries
        .iter()
        .filter_map(|entry| match entry {
            super::list::Entry::Group { id, .. } if !id.contains("scratch") => Some(id.clone()),
            _ => None,
        })
        .collect();
    for id in folded {
        s.sidebar_toggle_group(&id);
    }
}

pub fn filters(s: &mut State) {
    s.sidebar.filters = Some(Some("group"));
}
