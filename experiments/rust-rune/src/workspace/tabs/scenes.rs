//! Workspace tabs for the headless runs, on the fixture's "Migrate desktop to Rust PoC" family: the main Chat, two of
//! its Subchats opened as tabs and a page an agent opened, unread.

use super::set::Tab;
use super::sync;
use crate::app::State;
use crate::theme::ColorMode;
use crate::workspace::panel::browser::model::TabPatch;

/// The family's main Chat and the two Subchats the scenes open.
pub const MAIN: &str = "Migrate desktop to Rust PoC";
pub const PORT: &str = "Port the sidebar to GPUI";
pub const ALIGN: &str = "Align the data layer with the app";

/// The key of the fixture's Chat titled `title`.
pub fn key_of(s: &State, title: &str) -> String {
    s.sidebar
        .data
        .scopes
        .iter()
        .find_map(|scope| {
            let chat = scope.state.sessions.values().find(|chat| chat.display_title(&[]) == title)?;
            Some(scope.project.scope().chat_key(chat.id))
        })
        .unwrap_or_else(|| panic!("the fixture has no Chat titled {title}"))
}

fn show(s: &mut State, title: &str) {
    let key = key_of(s, title);
    s.open_chat(&key);
    sync::update(s, 0.0);
}

/// The tab id of the Chat titled `title`.
pub fn chat_tab(s: &State, title: &str) -> String {
    let key = key_of(s, title);
    let id = key.rsplit_once('#').and_then(|(_, id)| id.parse().ok()).unwrap_or_default();
    Tab::Chat { chat: id }.id()
}

/// The strip on the family: the main Chat in front, its Subchats after it, an agent's page unread.
pub fn family(s: &mut State) {
    s.settings.store.workspace_tabs = true;
    show(s, MAIN);
    show(s, PORT);
    show(s, ALIGN);
    let main = key_of(s, MAIN);
    let page = s.browser.tabs.open_tab(&main, "http://localhost:5173/", true, true);
    s.browser.tabs.patch(&page, TabPatch { title: Some("Rune preview".into()), loading: Some(false), ..TabPatch::default() });
    show(s, MAIN);
}

pub fn family_light(s: &mut State) {
    family(s);
    s.ap.mode = ColorMode::Light;
}

/// The Subchat tab's hover card, its shortcut in the header.
pub fn card(s: &mut State) {
    family(s);
    let id = chat_tab(s, PORT);
    s.surfaces.open(&format!("tabs/card/{id}"));
    s.tabs.hovered = Some(id);
}

/// The Subchat tab's right-click menu.
pub fn menu(s: &mut State) {
    family(s);
    let id = chat_tab(s, PORT);
    s.surfaces.open_at(&format!("tabs/menu/{id}"), 520.0, 36.0);
}

/// The agent's page in front, over the Chat.
pub fn page(s: &mut State) {
    family(s);
    let id = s.tabs.shown().and_then(|set| set.tabs.iter().find(|tab| matches!(tab.tab, Tab::Browser { .. }))).map(|tab| tab.id());
    if let Some(id) = id {
        s.tabs_select(&id);
        sync::update(s, 0.0);
    }
}

/// A New tab in front, its launches over the Chat.
pub fn new_tab(s: &mut State) {
    family(s);
    s.tabs_new_tab();
    sync::update(s, 0.0);
}

/// Closing the main Chat's tab asks first.
pub fn close_main(s: &mut State) {
    family(s);
    let id = chat_tab(s, MAIN);
    s.tabs_request_close(&id);
}

pub fn terminal(s: &mut State) {
    family(s);
    crate::workspace::panel::terminal::open_new(s, None, None);
    sync::update(s, 0.0);
}

pub fn paradise(s: &mut State) {
    family(s);
    s.tabs_open_designs(&crate::workspace::panel::designs::Page::Canvas);
    sync::update(s, 0.0);
}

pub fn worktree_chat(s: &mut State) {
    family(s);
    s.tabs_open_new_chat();
}

pub fn lone_chat(s: &mut State) {
    family(s);
    let key = key_of(s, ALIGN);
    s.sidebar.data.chat_mut(&key).unwrap().parent = None;
    sync::update(s, 0.0);
}

pub fn back_in_tab(s: &mut State) {
    lone_chat(s);
    s.tabs_request_close(&chat_tab(s, ALIGN));
    s.tabs_confirm_close();
    s.sidebar_undo();
    sync::update(s, 0.0);
}

pub fn overflow(s: &mut State) {
    family(s);
    for _ in 0..16 {
        s.tabs_new_tab();
    }
    let main = chat_tab(s, MAIN);
    s.tabs_select(&main);
}

pub fn link(s: &mut State) {
    s.settings.store.workspace_tabs = true;
    s.open_link_workspace(crate::data::canvas_fixture::CHECKOUT, Some(1));
    sync::update(s, 0.0);
}

pub fn folded(s: &mut State) {
    family(s);
    s.sidebar.prefs.workspace_tabs = true;
    s.sidebar.refresh();
    let port = chat_tab(s, PORT);
    s.tabs_select(&port);
    sync::update(s, 0.0);
}
