//! Right-clicking the sidebar's empty space (`use-sidebar-menu.tsx`, `sidebar-menu.ts`): the Chat list layouts and
//! Chat orders of Settings › General, the current ones ticked, saved as those settings are. The settings also drive
//! the list: [`State::sidebar_follow_settings`] applies them.

use rune::{El, PointerPress};
use rune_kit::{Kit, MenuItem};

use super::list::Grouping;
use crate::app::State;
use crate::logic::lists::chat_display::{CHAT_LIST_MODES, CHAT_LIST_TITLE};
use crate::logic::lists::order::ChatOrder;
use crate::settings::general::CHAT_ORDERS;

pub const LAYOUT_MENU: &str = "sidebar/layout-menu";
pub const LAYOUT_LABEL: &str = "Sidebar";
pub const ORDER_TITLE: &str = "Chat order";

fn grouping_of(chat_list: &str) -> Grouping {
    if chat_list == "list" { Grouping::None } else { Grouping::Project }
}

fn order_of(chat_order: &str) -> ChatOrder {
    match chat_order {
        "recent" => ChatOrder::Recent,
        _ => ChatOrder::Created,
    }
}

impl State {
    /// Opens the layout and order menu at the pointer.
    pub fn sidebar_open_layout_menu(&mut self, at: PointerPress) {
        self.sidebar.layout_menu = Some(at);
    }

    pub fn sidebar_close_layout_menu(&mut self) {
        self.sidebar.layout_menu = None;
    }

    /// Draws the list as Settings › General says: its layout and order. Redraws only when one changed.
    pub fn sidebar_follow_settings(&mut self) {
        let store = &self.settings.store;
        let (grouping, order) = (grouping_of(&store.chat_list), order_of(&store.chat_order));
        let prefs = &mut self.sidebar.prefs;
        if prefs.grouping == grouping && prefs.order == order {
            return;
        }
        prefs.grouping = grouping;
        prefs.order = order;
        self.sidebar.rewind = true;
        self.sidebar.refresh();
    }
}

/// The open menu, for the window's overlay layer.
pub fn overlay(s: &State, kit: &Kit, layer: &mut Vec<El>) {
    let Some(at) = s.sidebar.layout_menu else { return };
    let store = &s.settings.store;
    let mut menu = rune_kit::context_menu(LAYOUT_MENU, rune::el().key("sidebar/layout-menu-anchor").size(0.0, 0.0), Some(at))
        .label(LAYOUT_LABEL)
        .on_close(|s: &mut State| s.sidebar_close_layout_menu())
        .group_label(CHAT_LIST_TITLE);
    for (mode, label, _) in CHAT_LIST_MODES {
        let id = mode.id();
        menu = menu.item(
            MenuItem::new(label).key(format!("layout/{id}")).checked(store.chat_list == id).on_select(move |s: &mut State| {
                s.sidebar_close_layout_menu();
                s.settings_change(|store| store.chat_list = id.into());
            }),
        );
    }
    menu = menu.separator().group_label(ORDER_TITLE);
    for (id, label) in CHAT_ORDERS {
        menu = menu.item(MenuItem::new(label).key(format!("order/{id}")).checked(store.chat_order == id).on_select(
            move |s: &mut State| {
                s.sidebar_close_layout_menu();
                s.settings_change(|store| store.chat_order = id.into());
            },
        ));
    }
    let anchor = menu.build(kit, layer);
    layer.push(anchor);
}
