use std::path::PathBuf;

use rune::{App, Env, Key, KeyEvent, Mods, Runtime};

use super::AddMode;
use crate::app::{State, WINDOW_SIZE, spec};
use crate::data::{Polled, poll_once};
use crate::platform::commands::Command;

fn runtime() -> Runtime<State> {
    let mut rt = App::new(spec()).headless_runtime(WINDOW_SIZE, Env::new(true, 2.0));
    rt.frame(0.0);
    rt
}

fn fixture_folder(s: &State) -> PathBuf {
    match poll_once(s.source.current_project()) {
        Polled::Ready(Ok(Some(open))) => PathBuf::from(open.project.path.as_ref()),
        _ => panic!("the fixture has a current Project"),
    }
}

#[test]
fn add_project_opens_from_the_menu_command_and_escape_closes_it() {
    let mut rt = runtime();
    rt.update(|s, tx| s.run_command(Command::AddProject, tx));
    rt.frame(1.0 / 60.0);
    let mut mode = None;
    rt.update(|s, _| mode = s.dialogs.add_project.as_ref().map(|d| d.mode));
    assert_eq!(mode, Some(AddMode::Open));
    rt.key(KeyEvent { key: Key::Escape, mods: Mods::default() });
    rt.frame(2.0 / 60.0);
    let mut open = true;
    rt.update(|s, _| open = s.dialogs.add_project.is_some());
    assert!(!open);
}

#[test]
fn a_folder_the_host_opens_closes_the_dialog() {
    let mut state = State::fixture();
    let folder = fixture_folder(&state);
    state.dialogs.open_add_project();
    state.dialogs_open_folder(folder.clone());
    assert!(state.dialogs.add_project.is_none());
    assert_eq!(state.host.project_folders, [folder]);
}

#[test]
fn a_folder_the_host_refuses_shows_why_and_stays_open() {
    let mut state = State::fixture();
    state.dialogs.open_add_project();
    state.dialogs_open_folder(PathBuf::from("/nowhere/at/all"));
    let error = state.dialogs.add_project.as_ref().and_then(|d| d.error.clone());
    assert!(error.is_some_and(|e| e.contains("/nowhere/at/all")));
    assert!(state.host.project_folders.is_empty());
}

#[test]
fn clone_waits_for_an_address_then_says_it_cant_clone_here() {
    let mut state = State::fixture();
    state.dialogs.open_add_project();
    state.dialogs_clone();
    assert!(state.dialogs.add_project.as_ref().is_some_and(|d| d.error.is_none()));
    if let Some(dialog) = state.dialogs.add_project.as_mut() {
        dialog.mode = AddMode::Clone;
        dialog.url = rune::TextEdit::new("https://github.com/owner/repository");
    }
    state.dialogs_clone();
    assert!(state.dialogs.add_project.as_ref().is_some_and(|d| d.error.is_some()));
}
