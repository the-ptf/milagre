use rune::{Env, Runtime, WindowPlacement};

use super::TempDir;
use crate::app::{State, WINDOW_SIZE};
use crate::logic::marks::chat_mark::ChatMark;
use crate::platform::commands::{Command, HELP_URL};
use crate::platform::deep_link::{ChatLink, chat_link};
use crate::platform::notify::MemorySink;
use crate::platform::window_state::WindowStateFile;

fn runtime() -> Runtime<State> {
    let mut rt = Runtime::new(State::fixture(), crate::workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.frame(0.0);
    rt
}

fn link_for(key: &str) -> String {
    let (scope, id) = key.rsplit_once('#').expect("row key");
    let path = scope.rsplit_once('|').map_or(scope, |(_, path)| path);
    chat_link(&ChatLink { project_path: path.into(), session_id: id.parse().expect("chat number"), computer: None })
}

#[test]
fn a_link_opens_its_chat_or_says_why_not() {
    let mut state = State::fixture();
    let target = state.model.rows.iter().rev().find(|row| Some(&row.key) != state.open.as_ref()).map(|row| row.key.clone());
    let Some(target) = target else { return };
    state.open_link(&link_for(&target));
    assert_eq!(state.open.as_deref(), Some(target.as_str()));
    assert_eq!(state.host.link_error, None);

    state.open_link("milagre://chat?project=%2Fnowhere&id=999");
    assert_eq!(state.host.link_error.as_deref(), Some("Milagre couldn't find this Chat."));
    assert_eq!(state.open.as_deref(), Some(target.as_str()));
    state.open_link("milagre://chat?project=%2Fa&id=x");
    assert_eq!(state.host.link_error.as_deref(), Some("This Chat link has no Chat number."));
    state.open_link("https://example.com");
    assert_eq!(state.host.link_error, None);
}

#[test]
fn help_opens_the_docs_and_window_commands_go_to_the_window() {
    let mut rt = runtime();
    rt.update(|s, tx| s.run_command(Command::Help, tx));
    assert_eq!(rt.take_url_requests(), [HELP_URL.to_string()]);
    rt.update(|s, tx| {
        s.run_command(Command::Zoom, tx);
        s.run_command(Command::Minimize, tx);
    });
    let mut pending = None;
    rt.update(|s, _| pending = Some(s.host.take_pending()));
    assert_eq!(pending, Some(Vec::new()));
}

#[test]
fn surfaces_not_drawn_yet_wait_in_pending() {
    let mut state = State::fixture();
    let mut rt = Runtime::new(State::fixture(), crate::workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    for command in [Command::OpenSettings, Command::ToggleTerminal, Command::ToggleBrowser] {
        rt.update(|s, tx| s.run_command(command, tx));
    }
    rt.update(|s, _| std::mem::swap(&mut state.host.pending, &mut s.host.pending));
    assert_eq!(state.host.take_pending(), [Command::OpenSettings, Command::ToggleTerminal, Command::ToggleBrowser]);
    assert!(state.host.pending.is_empty());
}

#[test]
fn the_frame_and_the_sidebar_are_saved() {
    let dir = TempDir::new("placed");
    let file = WindowStateFile::new(dir.path().join("window-state.json"));
    let mut rt = runtime();
    let path = file.clone();
    rt.update(move |s, _| {
        s.host.window_file = Some(path);
        s.placed(WindowPlacement { position: (10, 20), content_size: (2880, 1800), scale: 2.0, ..WindowPlacement::default() });
    });
    let saved = file.load().expect("saved");
    assert_eq!((saved.position, saved.size, saved.sidebar_collapsed), ((10, 20), (2880, 1800), false));
    rt.update(|s, tx| s.run_command(Command::ToggleSidebar, tx));
    assert!(file.load().expect("saved").sidebar_collapsed);
}

#[test]
fn nothing_is_saved_without_a_file() {
    let mut state = State::fixture();
    state.placed(WindowPlacement { position: (1, 2), content_size: (2000, 1400), scale: 2.0, ..WindowPlacement::default() });
    assert!(state.host.placement.is_some());
    assert!(state.host.window_file.is_none());
}

#[test]
fn the_badge_counts_the_rows_that_need_the_person() {
    let mut state = State::fixture();
    let expected =
        state.model.rows.iter().filter(|row| matches!(row.mark, ChatMark::Unread | ChatMark::Question | ChatMark::Waiting)).count();
    let mut sink = MemorySink::default();
    state.sync_attention(&mut sink);
    assert_eq!(state.host.notifier.badge_count() as usize, expected);
}
