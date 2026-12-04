//! Settings › Worktrees: the page's reads and writes, Babysit PRs, Clean up worktrees and Import, driven through the
//! real view on the fixture's in-memory host.

use rune::{Env, Key, KeyEvent, Runtime};
use serde_json::json;

use super::babysit::toggle_wake;
use super::cleanup::{Idle, format_disk, selection_line};
use super::import::{Selection, import_label, import_summary};
use super::{MAIN_SYNC_TITLE, scene};
use crate::app::{State, WINDOW_SIZE};
use crate::data::FixtureSource;
use crate::settings::rows::row_key;

fn runtime(fixture: &FixtureSource, change: impl FnOnce(&mut State)) -> Runtime<State> {
    let mut state = State::on_fixture(fixture.clone());
    scene(&mut state);
    change(&mut state);
    let mut rt = Runtime::new(state, crate::workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.poll = crate::app::spec().poll;
    rt.frame(0.0);
    rt
}

fn press(rt: &mut Runtime<State>, key: &str) {
    assert!(rt.accessibility_action(key, rune::accesskit::Action::Click, None), "{key} takes a click");
    rt.frame(1.0);
}

fn focus(rt: &mut Runtime<State>, key: &str) {
    assert!(rt.accessibility_action(key, rune::accesskit::Action::Focus, None), "{key} takes focus");
    rt.frame(1.0);
}

fn tree(rt: &Runtime<State>) -> String {
    format!("{:?}", rt.accessibility_tree())
}

#[test]
fn the_page_reads_its_settings_and_saves_a_toggle() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, |_| {});
    assert!(rt.state.settings.pages.worktrees.sync_main && rt.state.settings.pages.worktrees.detect);
    let text = tree(&rt);
    for words in ["Main branch", "Add Project", "Import from another app", "Clean up worktrees", "Babysit PRs", "Off"] {
        assert!(text.contains(words), "{words} shows: {text}");
    }
    press(&mut rt, &row_key(MAIN_SYNC_TITLE));
    assert!(!rt.state.settings.pages.worktrees.sync_main);
    let saves = fixture.settings_host().calls_of("main-sync:default:save");
    assert_eq!(saves.last().map(|c| c.args.clone()), Some(json!([false])));
    press(&mut rt, &row_key("Detect repositories in a folder"));
    assert_eq!(fixture.settings_host().calls_of("folder-repos:detect:save").len(), 1);
    rt.state.settings_load();
    assert!(!rt.state.settings.pages.worktrees.sync_main && !rt.state.settings.pages.worktrees.detect, "the host kept both");
}

#[test]
fn babysit_prs_opens_its_page_and_saves_each_change() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, |_| {});
    press(&mut rt, &row_key("Babysit PRs"));
    assert!(rt.find("settings/babysit").is_some(), "the sub-page shows");
    press(&mut rt, "settings/babysit/level/5");
    press(&mut rt, "settings/babysit/wake/behind");
    press(&mut rt, &row_key("Babysit new PRs"));
    let settings = rt.state.settings.pages.worktrees.babysit.settings.clone().expect("read");
    assert_eq!(settings["level"], 5);
    assert_eq!(settings["wake"], json!(["comments", "checks", "conflicts", "behind"]));
    assert_eq!(settings["enabled"], true);
    press(&mut rt, &row_key("Your own rule"));
    focus(&mut rt, "settings/babysit/own-rule");
    rt.key(KeyEvent::from(Key::Text("Approved twice".into())));
    rt.key(KeyEvent::from(Key::Enter));
    rt.frame(1.0);
    assert_eq!(
        rt.state.settings.pages.worktrees.babysit.settings.as_ref().map(|s| s["ownRuleText"].clone()),
        Some(json!("Approved twice"))
    );
    press(&mut rt, "settings/babysit/reset");
    assert_eq!(rt.state.settings.pages.worktrees.babysit.settings.as_ref().map(|s| s["level"].clone()), Some(json!(3)));
    press(&mut rt, "settings/babysit/back");
    assert!(tree(&rt).contains("On") || tree(&rt).contains("Off"));
    assert!(rt.find("settings/babysit").is_none());
}

#[test]
fn a_failed_babysit_save_says_so_and_keeps_what_was_shown() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, |s| s.babysit_open(true));
    let before = rt.state.settings.pages.worktrees.babysit.settings.clone();
    rt.state.babysit_change(json!({ "unknown": 1 }));
    rt.frame(1.0);
    assert_eq!(rt.state.settings.pages.worktrees.babysit.settings, before);
    assert!(tree(&rt).contains("Could not change this setting."));
}

#[test]
fn clean_up_counts_removals_and_stop_keeps_the_rest() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, |_| {});
    fixture.settings_host().hold("storage:worktrees");
    press(&mut rt, "settings/worktrees/cleanup");
    assert!(tree(&rt).contains("Checking worktrees…"));
    fixture.settings_host().release("storage:worktrees");
    rt.frame(1.0);
    assert!(tree(&rt).contains("Remove 4 worktrees"));
    fixture.settings_host().hold("storage:remove-worktree");
    press(&mut rt, "settings/cleanup/remove");
    let shown = tree(&rt);
    assert!(shown.contains("0 of 4 removed…") && shown.contains("Removing…"), "{shown}");
    press(&mut rt, "settings/cleanup/stop");
    assert!(tree(&rt).contains("Stopping…"));
    fixture.settings_host().release("storage:remove-worktree");
    rt.frame(1.0);
    assert!(rt.state.settings.pages.worktrees.cleanup.is_none());
    assert_eq!(rt.state.settings.pages.worktrees.notice.as_deref(), Some("Removed 1 worktree. Stopped before the rest."));
    assert_eq!(fixture.settings_host().calls_of("storage:remove-worktree").len(), 1);
}

#[test]
fn clean_up_picks_saved_work_and_reports_what_was_kept() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, |_| {});
    press(&mut rt, "settings/worktrees/cleanup");
    let text = tree(&rt);
    assert!(text.contains("4 worktrees selected · 2.3 GB. 7 Chats on them are deleted too."), "{text}");
    assert!(text.contains("Remove 4 worktrees"));
    press(&mut rt, "settings/cleanup/unsaved");
    assert!(tree(&rt).contains("Unsaved work in 2 worktrees is lost."));
    press(&mut rt, "settings/cleanup/remove");
    assert!(rt.state.settings.pages.worktrees.cleanup.is_none());
    let notice = rt.state.settings.pages.worktrees.notice.clone().unwrap_or_default();
    assert_eq!(notice, "Removed 5 worktrees. One was kept: Try a scroll fade: A Terminal in it is still running.");
    let removals = fixture.settings_host().calls_of("storage:remove-worktree");
    assert_eq!(removals.len(), 6);
    assert!(removals.iter().any(|c| c.args[0]["force"] == true), "unsaved work goes forced");
    press(&mut rt, "settings/worktrees/cleanup");
    press(&mut rt, "settings/cleanup/days/2");
    assert!(rt.find("settings/cleanup/empty").is_some());
    assert!(tree(&rt).contains("No worktree has gone unused for 90 days."));
}

#[test]
fn import_preselects_new_work_and_shows_what_came_over() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, |_| {});
    press(&mut rt, "settings/worktrees/import");
    assert!(tree(&rt).contains("Bring Projects and ongoing Chats from T3 Code and Paseo."));
    assert!(tree(&rt).contains("Import 3 Chats"));
    press(&mut rt, "settings/import/thread/Fix flaky cart test");
    assert!(tree(&rt).contains("Import 2 Chats"));
    press(&mut rt, "settings/import/run");
    let text = tree(&rt);
    assert!(text.contains("Imported 2 Chats into 2 Projects."), "{text}");
    assert!(text.contains("Didn't come over") && text.contains("notes-api") && text.contains("Cursor refactor notes"));
    press(&mut rt, "settings/import/done");
    assert!(rt.state.settings.pages.worktrees.import.is_none());
    press(&mut rt, "settings/worktrees/import");
    assert!(tree(&rt).contains("Import 1 Chat"), "imported threads stay imported");
}

#[test]
fn the_shared_lines_read_as_main_writes_them() {
    assert_eq!(format_disk(1_240_000_000), "1.2 GB");
    assert_eq!(format_disk(412_000_000), "412 MB");
    assert_eq!(format_disk(999_960_000), "1 GB");
    assert_eq!(selection_line(&[]), "Choose the worktrees to remove.");
    let one = Idle::of(&json!({ "title": "x", "chats": 1, "bytes": null, "status": { "removable": true } }));
    assert_eq!(selection_line(&[one]), "1 worktree selected. 1 Chat on it is deleted too.");
    assert_eq!(toggle_wake(&["checks".into()], "comments"), vec!["comments".to_string(), "checks".to_string()]);
    assert_eq!(import_label(&Selection { projects: vec!["a".into()], threads: vec![] }), "Import 1 Project");
    let result =
        json!({ "projects": [{ "path": "/a", "name": "a", "added": false }], "chats": 0, "skipped": [{ "reason": "already-imported" }] });
    assert_eq!(import_summary(&result), "Nothing new to import. 1 Chat already in Milagre.");
}
