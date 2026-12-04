//! Settings › a Project: its reads and writes driven through the real view on the fixture's in-memory host, and the
//! branch, sync and file lines as main writes them.

use rune::{Env, Key, KeyEvent, Runtime};
use serde_json::json;

use super::branch_policy::{Policy, branch_slug, check, format_policy_branch, insert_token, valid_branch_name};
use super::files::preview_sentence;
use super::general::{icon_data_url, sync_line};
use super::validation::normalize;
use super::{scene, scene_repository};
use crate::app::{State, WINDOW_SIZE};
use crate::data::FixtureSource;
use crate::data::fixture::NOW;
use crate::settings::rows::row_key;

fn runtime(fixture: &FixtureSource, setup: fn(&mut State)) -> Runtime<State> {
    let mut state = State::on_fixture(fixture.clone());
    setup(&mut state);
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

fn type_in(rt: &mut Runtime<State>, key: &str, words: &str) {
    focus(rt, key);
    rt.key(KeyEvent::from(Key::Text(words.into())));
    rt.frame(1.0);
}

fn tree(rt: &Runtime<State>) -> String {
    format!("{:?}", rt.accessibility_tree())
}

#[test]
fn the_page_reads_every_group_for_its_project() {
    let fixture = FixtureSource::new();
    let rt = runtime(&fixture, scene);
    let page = &rt.state.settings.pages.projects;
    assert_eq!(page.path, "/fixture/milagre-ade");
    assert_eq!(page.hidden, Some(false));
    assert_eq!(page.branches.template.text, "{username}/{ticket?}-{slug}");
    assert_eq!(page.validation.commands.len(), 3);
    let text = tree(&rt);
    for words in ["Appearance", "Show in sidebar", "Synced main 3 h ago (4f2c9e1)", "Default (On)", "Remove Project", "Choose image"] {
        assert!(text.contains(words), "{words} shows: {text}");
    }
    for method in ["project-git:read", "files-to-copy:read", "worktree-setup:read", "project-validation:read", "main-sync:read"] {
        assert_eq!(
            fixture.settings_host().calls_of(method).last().map(|c| c.args.clone()),
            Some(json!(["/fixture/milagre-ade"])),
            "{method}"
        );
    }
}

#[test]
fn the_sync_choice_and_sidebar_toggle_save() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scene);
    rt.state.project_sync_choice(2);
    assert_eq!(
        fixture.settings_host().calls_of("main-sync:save").last().map(|c| c.args.clone()),
        Some(json!(["/fixture/milagre-ade", false]))
    );
    press(&mut rt, &row_key("Show in sidebar"));
    assert_eq!(rt.state.settings.pages.projects.hidden, Some(true));
    rt.state.settings_load();
    let page = &rt.state.settings.pages.projects;
    assert_eq!(page.hidden, Some(true), "the host kept it hidden");
    assert_eq!(page.sync.as_ref().map(|s| s["override"].clone()), Some(json!(false)));
}

#[test]
fn branches_save_valid_drafts_and_reset() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scene);
    assert!(tree(&rt).contains("river/eng-123-fix-login"), "the example shows");
    rt.state.settings.pages.projects.branches.template.focus = 0;
    press(&mut rt, "settings/project/branch-token/suffix");
    assert_eq!(rt.state.settings.pages.projects.branches.template.text, "{suffix}{username}/{ticket?}-{slug}");
    assert!(fixture.settings_host().calls_of("project-git:save").is_empty(), "a token waits for typing to pause");
    rt.frame(super::SAVE_AFTER);
    let saves = fixture.settings_host().calls_of("project-git:save");
    assert_eq!(saves.len(), 1);
    rt.update(|s, _| s.settings.pages.projects.branches.template = rune::TextEdit::new("{username}/{ticket}"));
    rt.frame(5.0);
    let text = tree(&rt);
    assert!(text.contains("A branch template must include {slug}"), "an invalid template says why: {text}");
    rt.state.branches_commit();
    assert_eq!(fixture.settings_host().calls_of("project-git:save").len(), 1, "an invalid draft isn't saved");
    press(&mut rt, "settings/project/branch-reset");
    let branches = &rt.state.settings.pages.projects.branches;
    assert_eq!(branches.template.text, "");
    assert_eq!(fixture.settings_host().calls_of("project-git:save").last().map(|c| c.args[1].clone()), Some(json!({})));
    assert!(rt.find("settings/project/branch-reset").is_none(), "nothing left to reset");
    press(&mut rt, &row_key("Dashes only"));
    assert_eq!(fixture.settings_host().calls_of("project-git:save").last().map(|c| c.args[1].clone()), Some(json!({ "dashesOnly": true })));
}

#[test]
fn typing_previews_after_a_short_pause_and_saves_after_a_longer_one_without_leaving_the_field() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scene);
    let calls = |method: &str| fixture.settings_host().calls_of(method).len();
    type_in(&mut rt, "settings/project/files", "x");
    assert_eq!((calls("files-to-copy:preview"), calls("files-to-copy:save")), (0, 0));
    rt.frame(super::PREVIEW_AFTER);
    assert_eq!((calls("files-to-copy:preview"), calls("files-to-copy:save")), (1, 0), "the preview runs at 300 ms");
    rt.frame(super::SAVE_AFTER - super::PREVIEW_AFTER + 0.01);
    assert_eq!(calls("files-to-copy:save"), 1, "the patterns save at 600 ms");
    let typed = super::files::parse_patterns(&rt.state.settings.pages.projects.files.text.text);
    assert_eq!(fixture.settings_host().calls_of("files-to-copy:save")[0].args[1], json!(typed));
    type_in(&mut rt, "settings/project/setup", " -q");
    type_in(&mut rt, "settings/project/validation/command/0", " -q");
    rt.frame(super::SAVE_AFTER);
    assert_eq!(fixture.settings_host().calls_of("worktree-setup:save").last().map(|c| c.args[1].clone()), Some(json!("npm ci -q")));
    assert_eq!(calls("project-validation:save"), 1);
}

#[test]
fn the_sync_line_counts_on_while_the_page_shows() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scene);
    assert!(tree(&rt).contains("Synced main 3 h ago"));
    rt.state.settings.clock = Some(NOW + 60 * 60_000);
    rt.frame(super::NOW_EVERY - 0.1);
    assert!(tree(&rt).contains("Synced main 3 h ago"));
    rt.frame(0.2);
    assert!(tree(&rt).contains("Synced main 4 h ago"));
}

#[test]
fn repository_fields_show_read_only() {
    let fixture = FixtureSource::new();
    let rt = runtime(&fixture, scene_repository);
    let text = tree(&rt);
    for words in [
        "Set in .milagre/worktree.json",
        ".worktreeinclude in the repo wins. Edit that file to change what is copied.",
        "Matches 4 files: .env.local, apps/desktop/.env.local, apps/mobile/.env.local, config/local.json",
        ".milagre/worktree.json in the repo wins.",
        "Example",
    ] {
        assert!(text.contains(words), "{words} shows: {text}");
    }
}

#[test]
fn files_setup_and_validation_save_when_a_field_is_left() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scene);
    rt.state.settings.pages.projects.files.text = rune::TextEdit::new("*.pem");
    rt.state.files_commit();
    assert_eq!(fixture.settings_host().calls_of("files-to-copy:save").last().map(|c| c.args[1].clone()), Some(json!(["*.pem"])));
    rt.frame(1.0);
    assert!(tree(&rt).contains("Matches 2 files: certs/dev.pem, certs/dev-key.pem"));
    type_in(&mut rt, "settings/project/setup", " --silent");
    rt.key(KeyEvent::from(Key::Enter));
    rt.frame(1.0);
    assert_eq!(fixture.settings_host().calls_of("worktree-setup:save").last().map(|c| c.args[1].clone()), Some(json!("npm ci --silent")));
    press(&mut rt, "settings/project/validation/remove/0");
    let saved = fixture.settings_host().calls_of("project-validation:save");
    assert_eq!(saved.last().map(|c| c.args[1]["commands"].as_array().map(Vec::len)), Some(Some(2)));
    press(&mut rt, "settings/project/validation/add");
    press(&mut rt, &row_key("Run after each task that changes files"));
    rt.state.settings_load();
    let validation = &rt.state.settings.pages.projects.validation;
    assert_eq!(validation.commands.len(), 2, "the empty row isn't kept");
    assert!(!validation.after_task);
    rt.update(|s, _| {
        s.settings.pages.projects.validation.commands[0].cwd = rune::TextEdit::new("../out");
        s.validation_commit();
    });
    rt.frame(9.0);
    let text = tree(&rt);
    assert!(text.contains("Couldn't save: A folder must be inside the Worktree, like packages/core."), "{text}");
}

#[test]
fn remove_project_asks_then_forgets_and_closes_settings() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, scene);
    press(&mut rt, "settings/project/remove");
    let text = tree(&rt);
    assert!(text.contains("Remove milagre-ade?") && text.contains("Running Chats keep running."), "{text}");
    press(&mut rt, "settings/project/remove-cancel");
    assert!(rt.state.settings.pages.projects.removing.is_none());
    press(&mut rt, "settings/project/remove");
    press(&mut rt, "settings/project/remove-confirm");
    assert_eq!(fixture.settings_host().calls_of("project:forget").len(), 1);
    assert!(!rt.state.settings.open);
}

#[test]
fn reads_and_removal_wait_off_the_ui_thread() {
    let fixture = FixtureSource::new();
    fixture.settings_host().hold("files-to-copy:read");
    let mut rt = runtime(&fixture, scene);
    assert!(tree(&rt).contains("Checking…"), "Files to copy waits for its read");
    fixture.settings_host().release("files-to-copy:read");
    rt.frame(1.0);
    assert!(!tree(&rt).contains("Checking…"));
    assert!(rt.state.settings.pages.projects.files.found.is_some());
    press(&mut rt, "settings/project/remove");
    fixture.settings_host().hold("project:forget");
    press(&mut rt, "settings/project/remove-confirm");
    assert!(tree(&rt).contains("Removing…"));
    assert!(rt.state.settings.open, "Settings stays open while the host forgets the Project");
    rt.state.project_remove_open(false);
    assert!(rt.state.settings.pages.projects.removing.is_some(), "the dialog can't close while it removes");
    fixture.settings_host().release("project:forget");
    rt.frame(1.0);
    assert!(!rt.state.settings.open);
}

#[test]
fn a_project_the_host_doesnt_know_shows_each_read_error() {
    let fixture = FixtureSource::new();
    let rt = runtime(&fixture, |s| {
        scene(s);
        s.settings_go(crate::settings::nav::Section::Project, crate::settings::Target::Project("/fixture/gone".into()));
    });
    let text = tree(&rt);
    for words in [
        "Couldn't read branch settings:",
        "Couldn't read this project's files:",
        "Couldn't read the setup command:",
        "Couldn't read validation commands:",
    ] {
        assert!(text.contains(words), "{words} shows: {text}");
    }
}

#[test]
fn the_lines_read_as_main_writes_them() {
    assert_eq!(branch_slug("Fix the Login — São Paulo flow now please"), "fix-the-login-sao-paulo");
    assert!(valid_branch_name("milagre/fix-login") && !valid_branch_name("a..b") && !valid_branch_name("x.lock"));
    let dashes = Policy { dashes_only: true, ..Policy::default() };
    assert_eq!(format_policy_branch(&dashes, "fix-login", "", "ab12", false), Ok("fix-login-ab12".into()));
    let ticket = Policy { template: "{ticket}/{slug}".into(), ..Policy::default() };
    assert_eq!(format_policy_branch(&ticket, "ENG-9 fix login", "ENG-9", "", false), Ok("eng-9/fix-login".into()));
    let needs = Policy { template: "{username}-{slug}".into(), ..Policy::default() };
    assert_eq!(check(&needs).preview, "username-fix-login");
    assert!(
        check(&Policy { template: "{username}/{ticket}".into(), ..Policy::default() })
            .template
            .starts_with("A branch template must include")
    );
    assert_eq!(
        format_policy_branch(&needs, "x", "", "", false),
        Err("The branch template needs a username. Choose one before creating a Worktree, or use {username?}.".into())
    );
    assert_eq!(check(&Policy { base_branch: "a b".into(), ..Policy::default() }).base_branch, "Not a valid branch name.");
    assert_eq!(insert_token("milagre", "slug", 7), ("milagre-{slug}".into(), 14));
    assert_eq!(insert_token("milagre/", "slug", 8), ("milagre/{slug}".into(), 14));
    assert_eq!(sync_line(&json!(null), NOW), "Not synced yet");
    assert_eq!(
        sync_line(&json!({ "at": NOW - 90_000, "outcome": "failed", "branch": "main" }), NOW),
        "Couldn't sync 1 min ago: unknown error"
    );
    assert_eq!(preview_sentence(&[]), "Matches no files.");
    let many: Vec<String> = (1..=8).map(|i| format!("f{i}")).collect();
    assert_eq!(preview_sentence(&many), "Matches 8 files: f1, f2, f3, f4, f5, f6 and 2 more");
    assert_eq!(
        normalize(&json!({ "commands": [{ "name": "", "command": " npm test ", "cwd": "./pkg/" }] })).ok(),
        Some(json!({ "commands": [{ "name": "npm", "command": "npm test", "cwd": "pkg" }], "afterTask": true }))
    );
    assert_eq!(icon_data_url(b"GIF89a"), Ok("data:image/gif;base64,R0lGODlh".into()));
    assert!(icon_data_url(b"hello").is_err());
}
