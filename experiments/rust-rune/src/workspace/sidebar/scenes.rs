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
    s.sidebar_toggle_group(&format!("project:{}", super::list::CHATS_GROUP_ID));
}

pub fn scope_menu(s: &mut State) {
    group_project(s);
    s.sidebar_toggle_scope_menu("project:github.com/the-ptf/milagre-ade");
}

pub fn remove_project(s: &mut State) {
    group_project(s);
    s.sidebar.removing = Some(super::scope::Removing { scope: "/fixture/milagre-ade".into(), name: "milagre-ade".into() });
}

pub fn title_first(s: &mut State) {
    s.sidebar_set_style(RowStyle::TitleFirst);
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
    s.sidebar_set_computer_hidden("tianxu-mini", true);
}

pub fn filters(s: &mut State) {
    s.sidebar.filters = Some(Some("show"));
}

pub fn filters_projects(s: &mut State) {
    s.sidebar.filters = Some(Some("projects"));
}

pub fn filters_computers(s: &mut State) {
    s.sidebar.filters = Some(Some("computers"));
}

pub fn pin_zone(s: &mut State) {
    for key in ["/fixture/milagre-ade#62", "/fixture/milagre-ade#55"] {
        s.sidebar_pin_at(key, None);
    }
    s.sidebar_begin_drag(OTHER, false);
}
