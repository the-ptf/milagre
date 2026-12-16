use rune::{Key, KeyEvent, Mods, Runtime};

use crate::app::State;
use crate::logic::keybindings::{KEYBINDING_COMMANDS, KeybindingRule, WhenContext};
use crate::platform::commands::Command;
use crate::platform::keys::Keymap;
use crate::test_support::{app_window as runtime, cmd, shift_cmd};

#[cfg(target_os = "macos")]
fn ctrl(c: char) -> KeyEvent {
    KeyEvent { key: Key::Command(c), mods: Mods { ctrl: true, ..Mods::default() } }
}

fn plain(c: char) -> KeyEvent {
    KeyEvent { key: Key::Text(c.to_string()), mods: Mods::default() }
}

fn context(editable: bool) -> WhenContext {
    let mut context = WhenContext::new();
    context.set("isMac", cfg!(target_os = "macos"));
    context.set("editableFocus", editable);
    context
}

fn press(rt: &mut Runtime<State>, key: KeyEvent) {
    rt.key(key);
    rt.frame(1.0 / 60.0);
}

fn read<T>(rt: &mut Runtime<State>, f: impl FnOnce(&State) -> T) -> T {
    let mut out = None;
    rt.update(|s, _| out = Some(f(s)));
    out.expect("update ran")
}

#[test]
fn every_catalogue_command_is_an_app_command() {
    for command in KEYBINDING_COMMANDS {
        let app = Command::from_id(command.id).unwrap_or_else(|| panic!("{} has no app command", command.id));
        assert_eq!(app.id().as_deref(), Some(command.id));
    }
    for host in [Command::CheckForUpdates, Command::Minimize, Command::Zoom, Command::ToggleFullScreen, Command::Quit, Command::Help] {
        assert_eq!(host.id(), None);
    }
}

#[test]
fn default_keys_run_their_commands() {
    let keymap = Keymap::default();
    let typing = context(false);
    let cases = [
        (cmd('b'), Command::ToggleSidebar),
        (shift_cmd('m'), Command::ToggleTheme),
        (shift_cmd('t'), Command::ReopenBrowserTab),
        (shift_cmd('k'), Command::SearchMessages),
        (shift_cmd('p'), Command::OpenPullRequests),
        (shift_cmd('n'), Command::NewWorktree),
        (cmd('k'), Command::CommandPalette),
        (cmd('n'), Command::NewChat),
        (cmd(','), Command::OpenSettings),
        (cmd('['), Command::ParentChat),
        (cmd('1'), Command::JumpToChat(0)),
        (cmd('9'), Command::JumpToChat(8)),
        (shift_cmd('\''), Command::QuoteSelection),
        (shift_cmd('d'), Command::ToggleChanges),
        (cmd('j'), Command::ToggleTerminal),
        (cmd('t'), Command::NewTerminal),
    ];
    for (key, command) in cases {
        assert_eq!(keymap.command_for(&key, &typing), Some(command), "{key:?}");
    }
    assert_eq!(keymap.command_for(&cmd('q'), &typing), None);
}

#[cfg(target_os = "macos")]
#[test]
fn mod_rules_also_take_control_on_a_mac() {
    let keymap = Keymap::default();
    assert_eq!(keymap.command_for(&ctrl('b'), &context(false)), Some(Command::ToggleSidebar));
}

#[test]
fn a_rule_without_a_command_key_stays_off_while_typing() {
    let keymap = Keymap::new(&[KeybindingRule::new("j", "terminal.toggle")]);
    assert_eq!(keymap.command_for(&plain('j'), &context(false)), Some(Command::ToggleTerminal));
    assert_eq!(keymap.command_for(&plain('j'), &context(true)), None);
    let with_cmd = Keymap::new(&[KeybindingRule::new("mod+j", "terminal.toggle")]);
    assert_eq!(with_cmd.command_for(&cmd('j'), &context(true)), Some(Command::ToggleTerminal));
}

#[test]
fn the_last_rule_wins_and_a_rebound_key_moves() {
    let rules = [KeybindingRule::new("mod+b", "sidebar.toggle"), KeybindingRule::new("mod+b", "chat.find")];
    let keymap = Keymap::new(&rules);
    assert_eq!(keymap.command_for(&cmd('b'), &context(false)), Some(Command::FindInChat));
    assert_eq!(keymap.menu_chord(Command::FindInChat), Some(if cfg!(target_os = "macos") { "super+b" } else { "ctrl+b" }));
}

#[test]
fn menu_items_show_the_keymaps_chords() {
    let keymap = Keymap::default();
    for command in KEYBINDING_COMMANDS {
        let app = Command::from_id(command.id).expect("app command");
        assert!(keymap.menu_shortcut(app).is_some(), "{} shows no key", command.id);
    }
    assert!(keymap.menu_shortcut(Command::Help).is_none());
    let rebound = Keymap::new(&[KeybindingRule::new("mod+shift+k", "commandPalette.toggle")]);
    assert_eq!(rebound.menu_chord(Command::CommandPalette), Some(if cfg!(target_os = "macos") { "shift+super+k" } else { "ctrl+shift+k" }));
    assert_eq!(rebound.menu_chord(Command::NewChat), None);
}

#[test]
fn the_window_routes_keys_to_commands() {
    let mut rt = runtime();
    assert!(read(&mut rt, |s| *s.sidebar_open));
    press(&mut rt, cmd('b'));
    assert!(!read(&mut rt, |s| *s.sidebar_open));
    press(&mut rt, cmd('b'));
    assert!(read(&mut rt, |s| *s.sidebar_open));

    let before = read(&mut rt, |s| s.ap.mode);
    press(&mut rt, shift_cmd('m'));
    assert_ne!(read(&mut rt, |s| s.ap.mode), before);

    let second = read(&mut rt, |s| s.model.rows.get(1).map(|row| row.key.clone()));
    if let Some(second) = second {
        press(&mut rt, cmd('2'));
        assert_eq!(read(&mut rt, |s| (*s.open).clone()), Some(second));
    }

    press(&mut rt, cmd('k'));
    assert!(read(&mut rt, |s| s.palette.open));
    assert!(read(&mut rt, |s| s.host.pending.is_empty()));
}

#[test]
fn shift_cmd_k_toggles_message_search_and_shift_cmd_t_reopens_a_closed_browser_tab() {
    use crate::palette::Mode;
    let mut rt = runtime();
    press(&mut rt, shift_cmd('k'));
    assert!(read(&mut rt, |s| s.palette.open && s.palette.mode == Mode::Messages));
    press(&mut rt, shift_cmd('k'));
    assert!(read(&mut rt, |s| s.palette.mode == Mode::Commands), "pressed in the palette, it goes back to commands");
    press(&mut rt, KeyEvent { key: Key::Escape, mods: Mods::default() });
    rt.update(|s, _| s.open_in_browser_panel("http://localhost:3000/"));
    rt.frame(1.0);
    rt.update(|s, _| {
        let tab = s.browser_tab().map(|tab| tab.id.clone()).expect("a tab");
        s.browser_close_tab(&tab);
    });
    rt.frame(1.0);
    assert!(!read(&mut rt, |s| s.dock.is_open(crate::workspace::dock::PanelKind::Browser)));
    press(&mut rt, shift_cmd('t'));
    assert!(read(&mut rt, |s| s.dock.is_open(crate::workspace::dock::PanelKind::Browser)), "the closed tab came back");
}

#[test]
fn panel_keys_open_and_close_their_card() {
    use crate::workspace::dock::PanelKind;
    let mut rt = runtime();
    press(&mut rt, shift_cmd('a'));
    assert_eq!(read(&mut rt, |s| s.dock.open_panels()), vec![PanelKind::Artifacts]);
    press(&mut rt, shift_cmd('a'));
    assert!(read(&mut rt, |s| s.dock.open_panels()).is_empty());
    press(&mut rt, shift_cmd('d'));
    assert_eq!(read(&mut rt, |s| s.dock.open_panels()), vec![PanelKind::Changes]);
    let terminals =
        |rt: &mut Runtime<State>| read(rt, |s| s.terminals.chat(s.open.as_deref()).map(|entry| entry.ids.len()).unwrap_or_default());
    let shown = |rt: &mut Runtime<State>| read(rt, |s| crate::workspace::tabs::stage::terminal_stage(s).is_some());
    press(&mut rt, cmd('j'));
    assert!(shown(&mut rt), "⌘J brings a Terminal's tab forward");
    assert_eq!(terminals(&mut rt), 1);
    press(&mut rt, cmd('j'));
    assert!(shown(&mut rt), "again, it keeps that Terminal in front, as main's");
    assert_eq!(terminals(&mut rt), 1, "and starts no other");
}
