//! The macOS menu bar. Electron sets no menu of its own, so Milagre shows Electron's default one; Rune keeps
//! AppKit's app menu (About, Services, Hide, Hide Others, Show All, Quit) and its standard Edit and Window items, and
//! this adds the rest of Electron's (Window › Zoom, Help) plus Milagre's commands where a Mac app keeps them:
//! Settings and Check for Updates in the app menu, File for what makes something new, Edit for Find, Quote and Dictate, View
//! for the sidebar, the panels and the appearance, Go for Chats.
//!
//! Every item shows the key the keymap gives its command ([`super::keys::Keymap::menu_chord`]) and lets the window's
//! key router see that key first (`MenuItem::keys_first`), so a `when` or a focused field decides as it does for a
//! key with no menu item.

use rune::MenuItem;

use super::commands::Command;
use super::keys::Keymap;
use crate::app::State;

/// Where an item goes: the app menu, or a top-level menu by title, optionally after an AppKit item's action.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Place {
    App,
    Menu(&'static str),
    After(&'static str, &'static str),
}

/// One entry of the menu bar Milagre adds.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Entry {
    Item { place: Place, title: &'static str, command: Command },
    Separator(Place),
}

const fn item(place: Place, title: &'static str, command: Command) -> Entry {
    Entry::Item { place, title, command }
}

const FILE: Place = Place::Menu("File");
const EDIT: Place = Place::After("Edit", "selectAll:");
const VIEW: Place = Place::Menu("View");
const GO: Place = Place::Menu("Go");
const WINDOW: Place = Place::After("Window", "performMiniaturize:");
const HELP: Place = Place::Menu("Help");

/// Catalogue commands with no item: `chat.sendStay` belongs to the composer, and main opens the new-worktree box, the
/// Angelo page and the Pull requests page from their keys, the sidebar and the palette only.
pub const NOT_IN_MENU: &[Command] = &[Command::NewWorktree, Command::OpenOrchestrator, Command::OpenPullRequests, Command::SendStay];

/// The menu bar, in order within each menu.
pub const ENTRIES: &[Entry] = &[
    item(Place::App, "Check for Updates…", Command::CheckForUpdates),
    Entry::Separator(Place::App),
    item(Place::App, "Settings…", Command::OpenSettings),
    item(FILE, "New Chat", Command::NewChat),
    item(FILE, "New Terminal", Command::NewTerminal),
    Entry::Separator(FILE),
    item(FILE, "Add Project…", Command::AddProject),
    Entry::Separator(EDIT),
    item(EDIT, "Find in Chat", Command::FindInChat),
    item(EDIT, "Quote Selection", Command::QuoteSelection),
    item(EDIT, "Dictate", Command::Dictate),
    item(VIEW, "Show or Hide Sidebar", Command::ToggleSidebar),
    item(VIEW, "Canvas", Command::OpenCanvas),
    item(VIEW, "Search Commands, Chats and Projects…", Command::CommandPalette),
    item(VIEW, "Search Messages…", Command::SearchMessages),
    Entry::Separator(VIEW),
    item(VIEW, "Changes", Command::ToggleChanges),
    item(VIEW, "Terminals", Command::ToggleTerminal),
    item(VIEW, "Artifacts", Command::ToggleArtifacts),
    item(VIEW, "Browser", Command::ToggleBrowser),
    item(VIEW, "Reopen Closed Browser Tab", Command::ReopenBrowserTab),
    item(VIEW, "Simulator", Command::ToggleSimulator),
    item(VIEW, "Fill the Window with the Simulator", Command::FocusSimulator),
    Entry::Separator(VIEW),
    item(VIEW, "Token Usage", Command::OpenUsage),
    item(VIEW, "Switch Light and Dark", Command::ToggleTheme),
    Entry::Separator(VIEW),
    item(VIEW, "Toggle Full Screen", Command::ToggleFullScreen),
    item(GO, "Parent Chat", Command::ParentChat),
    Entry::Separator(GO),
    item(GO, "Chat 1", Command::JumpToChat(0)),
    item(GO, "Chat 2", Command::JumpToChat(1)),
    item(GO, "Chat 3", Command::JumpToChat(2)),
    item(GO, "Chat 4", Command::JumpToChat(3)),
    item(GO, "Chat 5", Command::JumpToChat(4)),
    item(GO, "Chat 6", Command::JumpToChat(5)),
    item(GO, "Chat 7", Command::JumpToChat(6)),
    item(GO, "Chat 8", Command::JumpToChat(7)),
    item(GO, "Chat 9", Command::JumpToChat(8)),
    item(WINDOW, "Zoom", Command::Zoom),
    item(HELP, "Milagre Help", Command::Help),
];

/// The key a host command shows without a keybinding rule: macOS's own.
fn fixed_shortcut(command: Command) -> Option<rune::Shortcut> {
    let chord = match command {
        Command::ToggleFullScreen => "ctrl+super+f",
        _ => return None,
    };
    rune::Shortcut::parse_on(chord, rune::KeyPlatform::Mac).ok()
}

fn place(item: MenuItem<State>, place: Place, index: usize) -> MenuItem<State> {
    match place {
        Place::App => item,
        Place::Menu(menu) => item.menu(menu),
        Place::After(menu, anchor) => {
            let item = item.menu(menu);
            if index == 0 { item.after(anchor) } else { item }
        }
    }
}

/// The items for `App::menu_item` or `AppHandle::set_menu`, with `keymap`'s keys.
pub fn items(keymap: &Keymap) -> Vec<MenuItem<State>> {
    let mut separators = 0;
    let mut placed_after: Vec<(&str, usize)> = Vec::new();
    ENTRIES
        .iter()
        .map(|entry| {
            let at = match entry {
                Entry::Item { place, .. } | Entry::Separator(place) => *place,
            };
            let index = match at {
                Place::After(menu, _) => {
                    let slot = placed_after.iter_mut().find(|(m, _)| *m == menu);
                    match slot {
                        Some((_, n)) => {
                            *n += 1;
                            *n
                        }
                        None => {
                            placed_after.push((menu, 0));
                            0
                        }
                    }
                }
                _ => 0,
            };
            let made = match *entry {
                Entry::Separator(_) => {
                    separators += 1;
                    MenuItem::separator().id(format!("separator-{separators}"))
                }
                Entry::Item { title, command, .. } => {
                    let id = command.id().unwrap_or_else(|| format!("{command:?}"));
                    let action = MenuItem::with_action(title, move |s: &mut State, tx| s.run_command(command, tx)).id(id);
                    match keymap.menu_shortcut(command).or_else(|| fixed_shortcut(command)) {
                        Some(shortcut) => action.key_equivalent(shortcut).keys_first(),
                        None => action,
                    }
                }
            };
            place(made, at, index)
        })
        .collect()
}
