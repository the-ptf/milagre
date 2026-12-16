//! The sidebar footer's + (`NewMenuButton.tsx`): one menu of New Chat and Add Project…, each with its shortcut,
//! opening up from the + at its left edge, in the open sidebar and on the rail.

use rune::{El, Tx, el};
use rune_kit::{Menu, MenuItem, Placement};

use crate::app::State;
use crate::icons;
use crate::logic::copy::model_copy::UI_COPY;
use crate::platform::commands::Command;
use crate::theme::Look;
use crate::ui::button::{IconButton, IconSide};
use crate::ui::overlay::menu::icon_box;
use crate::ui::overlay::{MENU_MIN_WIDTH, overlay_kit};

pub const NEW_MENU: &str = "sidebar/new-menu";
pub const NEW_LABEL: &str = "New Chat or Project";
/// The gap between the + and its menu (`Popover`'s `GAP`).
pub const NEW_MENU_GAP: f32 = 6.0;

impl State {
    pub fn sidebar_toggle_new_menu(&mut self) {
        self.sidebar.new_menu = !self.sidebar.new_menu;
    }

    pub fn sidebar_close_new_menu(&mut self) {
        self.sidebar.new_menu = false;
    }
}

/// The +, `hover-2` with an ink glyph while its menu is open.
pub fn button(s: &State, look: Look) -> El {
    let button = IconButton::new("sidebar/new", &icons::ADD_01, NEW_LABEL)
        .size(IconSide::S32)
        .expanded(s.sidebar.new_menu)
        .on_press(|s: &mut State, _| s.sidebar_toggle_new_menu())
        .build(look);
    el().key(format!("{NEW_MENU}-trigger")).child(button)
}

fn row(s: &State, look: Look, id: &str, title: &str, icon: &'static rune::Icon, command: Command) -> MenuItem {
    let item =
        MenuItem::new(title).key(format!("{NEW_MENU}/{id}")).lead(icon_box(look, icon)).on_select_tx(move |s: &mut State, tx: &mut Tx| {
            s.sidebar_close_new_menu();
            s.run_command(command, tx);
        });
    match crate::workspace::shortcut(s, command) {
        Some(keys) => item.shortcut(keys),
        None => item,
    }
}

/// The open + menu, for the window's overlay layer.
pub fn overlay(s: &State, look: Look, layer: &mut Vec<El>) {
    if !s.sidebar.new_menu {
        return;
    }
    let menu = Menu::new(NEW_MENU)
        .open(true)
        .label(NEW_LABEL)
        .placement(Placement::TopStart)
        .gutter(NEW_MENU_GAP)
        .min_width(MENU_MIN_WIDTH)
        .on_close(|s: &mut State| s.sidebar_close_new_menu())
        .item(row(s, look, "chat", UI_COPY.new_chat, &icons::PENCIL_EDIT_02, Command::NewChat))
        .item(row(s, look, "project", UI_COPY.add_project, &icons::FOLDER_ADD, Command::AddProject));
    let _ = menu.build(&overlay_kit(look), layer);
}
