use rune::{Env, Key, KeyEvent, Runtime};

use super::copy::*;
use super::*;
use crate::app::WINDOW_SIZE;
use crate::data::FixtureSource;
use crate::settings::rows::row_key;

fn runtime(fixture: &FixtureSource) -> Runtime<State> {
    let mut state = State::on_fixture(fixture.clone());
    state.open_settings(Some(Section::Mcp));
    state.settings.query.focused = false;
    let mut rt = Runtime::new(state, crate::workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.poll = crate::app::spec().poll;
    rt.frame(0.0);
    rt
}

fn press(rt: &mut Runtime<State>, key: &str) {
    assert!(rt.accessibility_action(key, rune::accesskit::Action::Click, None), "{key} takes a click");
    rt.frame(1.0);
}

fn type_into(rt: &mut Runtime<State>, key: &str, words: &str) {
    let (x, y) = rt.find(key).unwrap_or_else(|| panic!("{key} is drawn"));
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(1.0);
    rt.key(KeyEvent::from(Key::Text(words.into())));
    rt.frame(1.0);
}

fn tree(rt: &Runtime<State>) -> String {
    format!("{:?}", rt.accessibility_tree())
}

#[test]
fn the_list_reads_once_and_shows_each_connector_with_its_reach_and_state() {
    let fixture = FixtureSource::new();
    let rt = runtime(&fixture);
    for method in ["connectors:list", "mcp:accounts", "connectors:movable", "connectors:moved", "linear:status"] {
        assert_eq!(fixture.settings_host().calls_of(method).len(), 1, "{method} is read once");
    }
    let tree = tree(&rt);
    for words in [TITLE, ADD, "Linear", "Email", "GitHub", "Notion", "Sentry", "Connected · 5", "Review"] {
        assert!(tree.contains(words), "{words} shows");
    }
    assert!(rt.find("settings/connectors/row/github").is_some());
}

#[test]
fn the_drawer_turns_an_account_off_and_remove_asks_first() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, "settings/connectors/row/github");
    assert!(rt.find("settings/connectors/drawer/github").is_some());
    press(&mut rt, "settings/connectors/access/github:claude:acc-work");
    let calls = fixture.settings_host().calls_of("connectors:access");
    assert_eq!(calls.last().map(|c| c.args.clone()), Some(serde_json::json!(["github", "claude", "acc-work", false])));
    press(&mut rt, "settings/connectors/remove/github");
    assert!(rt.find("settings/connectors/remove-question").is_some());
    assert!(fixture.settings_host().calls_of("connectors:remove").is_empty());
    press(&mut rt, "settings/connectors/remove-confirm");
    assert_eq!(fixture.settings_host().calls_of("connectors:remove").len(), 1);
    assert!(rt.find("settings/connectors/row/github").is_none());
}

#[test]
fn a_token_preset_adds_through_connectors_add_and_never_shows_the_token() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.state.connectors_add(None);
    rt.invalidate();
    rt.frame(1.0);
    type_into(&mut rt, "settings/connectors/search", "hugging");
    assert!(rt.find("settings/connectors/service/huggingface").is_some());
    assert!(rt.find("settings/connectors/service/slack").is_none());
    rt.state.connectors_setup(Some("huggingface".into()));
    rt.state.settings.pages.connectors.setup.token = TextEdit::new("fixture-token-0000").secure();
    rt.invalidate();
    rt.frame(1.0);
    assert!(!tree(&rt).contains("fixture-token-0000"), "the token stays masked");
    assert!(!format!("{:?}", rt.state.settings.pages.connectors.setup).contains("fixture-token-0000"));
    rt.state.connectors_submit();
    rt.invalidate();
    rt.frame(1.0);
    let added = fixture.settings_host().calls_of("connectors:add");
    assert_eq!(added.len(), 1);
    assert!(rt.state.settings.pages.connectors.sheet.is_none());
    assert!(rt.find("settings/connectors/row/hugging-face").is_some());
}

#[test]
fn adding_waits_in_the_sheet_until_the_host_answers() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.state.connectors_setup(Some("huggingface".into()));
    rt.state.settings.pages.connectors.setup.token = TextEdit::new("fixture-token-0000").secure();
    rt.invalidate();
    rt.frame(1.0);
    fixture.settings_host().hold("connectors:add");
    press(&mut rt, "settings/connectors/submit");
    assert!(tree(&rt).contains("Adding…"));
    assert!(!rt.accessibility_action("settings/connectors/submit", rune::accesskit::Action::Click, None), "one add at a time");
    fixture.settings_host().release("connectors:add");
    rt.frame(1.0);
    assert!(rt.state.settings.pages.connectors.sheet.is_none());
    assert!(rt.find("settings/connectors/row/hugging-face").is_some());
    assert_eq!(fixture.settings_host().calls_of("connectors:add").len(), 1, "one add at a time");
}

#[test]
fn the_servers_tab_checks_each_account_as_it_answers() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    fixture.settings_host().hold("mcp:check");
    rt.state.connectors_tab(Tab::Mcp);
    rt.frame(1.0);
    assert!(tree(&rt).contains("Checking…"));
    fixture.settings_host().release("mcp:check");
    rt.frame(1.0);
    let model = &rt.state.settings.pages.connectors.mcp;
    assert!(model.checking.is_empty() && model.checked_at.is_some());
    assert!(!tree(&rt).contains("Checking…"));
}

#[test]
fn email_connect_shows_the_daemons_error_in_the_sheet() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.state.connectors_setup(Some("email".into()));
    rt.state.settings.pages.connectors.setup.address = TextEdit::new("new@example.com");
    rt.state.connectors_submit();
    assert_eq!(rt.state.settings.pages.connectors.setup.error.as_deref(), Some("Enter the app password for new@example.com."));
    rt.state.settings.pages.connectors.setup.password = TextEdit::new("app-password").secure();
    rt.state.connectors_submit();
    assert!(rt.state.settings.pages.connectors.sheet.is_none());
    let mailboxes = &rt.state.settings.pages.connectors.find("email").map(|c| c.mailboxes.len());
    assert_eq!(*mailboxes, Some(2));
}

#[test]
fn search_for_a_linear_row_opens_its_drawer_and_toggles_save() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.state.settings.highlight = Some("Move issues to In Progress".into());
    rt.invalidate();
    rt.frame(1.0);
    assert!(rt.find("settings/connectors/drawer/linear").is_some());
    assert!(rt.find(&row_key("Move issues to In Progress")).is_some());
    rt.state.linear_set_move_to_started(false);
    assert_eq!(
        fixture.settings_host().calls_of("linear:move-to-started:save").last().map(|c| c.args.clone()),
        Some(serde_json::json!([false]))
    );
    press(&mut rt, "settings/connectors/drawer/close");
    assert!(rt.find("settings/connectors/drawer/linear").is_none());
}

#[test]
fn the_mcp_tab_groups_servers_and_toggles_one_account() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.state.connectors_tab(Tab::Mcp);
    rt.invalidate();
    rt.frame(1.0);
    assert_eq!(fixture.settings_host().calls_of("mcp:check").len(), 2);
    assert_eq!(fixture.settings_host().calls_of("local-mcp:status").len(), 1);
    let tree = tree(&rt);
    for words in ["Needs sign-in · 1", "Your servers · 2", "Set up outside Milagre · 2", MILAGRE_MCP, "Claude Code", CUSTOM_MCP] {
        assert!(tree.contains(words), "{words} shows");
    }
    press(&mut rt, "settings/mcp/server/playwright");
    press(&mut rt, "settings/mcp/toggle/playwright/claude:acc-work");
    let toggled = fixture.settings_host().calls_of("mcp:toggle");
    assert_eq!(toggled.last().map(|c| c.args.clone()), Some(serde_json::json!(["claude", "acc-work", "playwright", false])));
    assert!(tree_after(&mut rt).contains("1 of 2 on"));
}

#[test]
fn the_mcp_tab_counts_the_seconds_since_its_check() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.state.connectors_tab(Tab::Mcp);
    rt.frame(0.0);
    assert!(tree(&rt).contains("Checked 1 s ago."), "a fresh check reads one second");
    rt.frame(mcp::CHECKED_EVERY - 0.1);
    assert!(tree(&rt).contains("Checked 1 s ago."));
    rt.frame(0.2);
    assert!(tree(&rt).contains("Checked 5 s ago."), "it counts on every five seconds");
    rt.frame(mcp::CHECKED_EVERY);
    assert!(tree(&rt).contains("Checked 10 s ago."));
}

fn tree_after(rt: &mut Runtime<State>) -> String {
    rt.invalidate();
    rt.frame(1.0);
    tree(rt)
}

#[test]
fn search_for_custom_mcp_lands_on_the_mcp_tab_and_a_new_config_copies_once() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.state.settings.highlight = Some(CUSTOM_MCP.into());
    super::load(&mut rt.state);
    rt.invalidate();
    rt.frame(1.0);
    assert!(rt.find(&row_key(CUSTOM_MCP)).is_some());
    rt.state.local_mcp_open(None);
    rt.state.settings.pages.connectors.local.custom_open = true;
    rt.state.settings.pages.connectors.local.draft.label = TextEdit::new("Raycast 2");
    rt.state.settings.pages.connectors.local.draft.kind = local::Kind::AllProjects;
    rt.state.local_mcp_submit();
    let tree = tree_after(&mut rt);
    assert_eq!(fixture.settings_host().calls_of("local-mcp:create").len(), 1);
    assert!(tree.contains("Copy MCP config"));
    assert!(!tree.contains("fixture-credential"), "the credential is never drawn");
    assert!(!format!("{:?}", rt.state.settings.pages.connectors.local).contains("fixture-credential"));
}

#[test]
fn enabling_a_local_client_sends_its_scope() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.state.connectors_tab(Tab::Mcp);
    let _ = tree_after(&mut rt);
    press(&mut rt, "settings/local-mcp/enable/codex");
    assert!(rt.find("settings/local-mcp/editor").is_some());
    press(&mut rt, "settings/local-mcp/project//Users/you/Code/milagre");
    press(&mut rt, "settings/local-mcp/submit");
    let calls = fixture.settings_host().calls_of("local-mcp:enableClient");
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0].args[1]["grants"]["projects"]["projectPaths"], serde_json::json!(["/Users/you/Code/milagre"]));
    assert!(tree_after(&mut rt).contains("1 Project · Read only"));
}

#[test]
fn the_local_editors_radio_groups_run_across_as_mains_horizontal_ones() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.state.connectors_tab(Tab::Mcp);
    let _ = tree_after(&mut rt);
    press(&mut rt, "settings/local-mcp/enable/codex");
    for group in ["settings/local-mcp/kind", "settings/local-mcp/connectors"] {
        let at = |i: usize| rt.find(&format!("{group}/{i}")).unwrap_or_else(|| panic!("{group}/{i} is drawn"));
        let (first, second, third) = (at(0), at(1), at(2));
        assert!((first.1 - second.1).abs() < 1.0 && (second.1 - third.1).abs() < 1.0, "{group} on one line");
        assert!(first.0 < second.0 && second.0 < third.0, "{group} left to right");
    }
}

#[test]
fn the_add_sheet_keeps_inside_a_narrow_window() {
    assert_eq!(super::sheet::size([1240.0, 820.0]), (860.0, 620.0));
    let fixture = FixtureSource::new();
    let mut state = State::on_fixture(fixture.clone());
    state.open_settings(Some(Section::Mcp));
    state.settings.query.focused = false;
    let mut rt = Runtime::new(state, crate::workspace::view, (700.0, 600.0), Env::new(true, 2.0));
    rt.poll = crate::app::spec().poll;
    rt.frame(0.0);
    rt.state.connectors_add(None);
    rt.frame(1.0);
    rt.frame(1.0);
    let sheet = rt.elements().into_iter().find(|e| e.key.as_deref() == Some("settings/connectors/sheet")).expect("the sheet");
    assert!((sheet.rect[2] - 668.0).abs() < 1.0 && (sheet.rect[3] - 536.0).abs() < 1.0, "{:?}", sheet.rect);
    let close = rt.elements().into_iter().find(|e| e.key.as_deref() == Some("settings/connectors/sheet/close")).expect("Close");
    assert!((sheet.rect[0] + sheet.rect[2] - (close.rect[0] + close.rect[2]) - 16.0).abs() < 1.0, "Close keeps 16 from the right edge");
}
