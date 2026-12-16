use std::collections::HashSet;

use crate::logic::keybindings::KEYBINDING_COMMANDS;
use crate::platform::commands::Command;
use crate::platform::keys::Keymap;
use crate::platform::menu::{ENTRIES, Entry, NOT_IN_MENU, Place, items};

fn menu_of(place: Place) -> &'static str {
    match place {
        Place::App => "App",
        Place::Menu(menu) | Place::After(menu, _) => menu,
    }
}

fn commands() -> Vec<Command> {
    ENTRIES
        .iter()
        .filter_map(|entry| match entry {
            Entry::Item { command, .. } => Some(*command),
            Entry::Separator(_) => None,
        })
        .collect()
}

#[test]
fn every_catalogue_command_has_a_menu_item() {
    let commands = commands();
    for command in KEYBINDING_COMMANDS {
        let app = Command::from_id(command.id).expect("app command");
        assert!(commands.contains(&app) != NOT_IN_MENU.contains(&app), "{} has no menu item, or one it shouldn't", command.id);
    }
}

#[test]
fn each_command_has_one_item() {
    let commands = commands();
    let unique: HashSet<_> = commands.iter().collect();
    assert_eq!(unique.len(), commands.len());
}

#[test]
fn separators_only_divide_items() {
    let mut menus: Vec<(&str, Vec<&Entry>)> = Vec::new();
    for entry in ENTRIES {
        let place = match entry {
            Entry::Item { place, .. } | Entry::Separator(place) => *place,
        };
        let name = menu_of(place);
        match menus.iter_mut().find(|(menu, _)| *menu == name) {
            Some((_, entries)) => entries.push(entry),
            None => menus.push((name, vec![entry])),
        }
    }
    for (menu, entries) in menus {
        let after_anchor = matches!(entries.first(), Some(Entry::Separator(Place::After(..))));
        if !after_anchor {
            assert!(!matches!(entries.first(), Some(Entry::Separator(_))), "{menu} starts with a separator");
        }
        assert!(!matches!(entries.last(), Some(Entry::Separator(_))), "{menu} ends with a separator");
        for pair in entries.windows(2) {
            assert!(!matches!(pair, [Entry::Separator(_), Entry::Separator(_)]), "{menu} has two separators in a row");
        }
    }
}

#[test]
fn the_menus_are_where_a_mac_app_keeps_them() {
    let menu_for = |wanted: Command| {
        ENTRIES.iter().find_map(|entry| match entry {
            Entry::Item { place, command, .. } if *command == wanted => Some(menu_of(*place)),
            _ => None,
        })
    };
    assert_eq!(menu_for(Command::OpenSettings), Some("App"));
    assert_eq!(menu_for(Command::CheckForUpdates), Some("App"));
    assert_eq!(menu_for(Command::NewChat), Some("File"));
    assert_eq!(menu_for(Command::FindInChat), Some("Edit"));
    assert_eq!(menu_for(Command::ToggleSidebar), Some("View"));
    assert_eq!(menu_for(Command::JumpToChat(0)), Some("Go"));
    assert_eq!(menu_for(Command::Zoom), Some("Window"));
    assert_eq!(menu_for(Command::Help), Some("Help"));
}

#[test]
fn every_entry_becomes_a_native_item() {
    assert_eq!(items(&Keymap::default()).len(), ENTRIES.len());
    assert_eq!(items(&Keymap::new(&[])).len(), ENTRIES.len());
}
