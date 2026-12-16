//! Settings › Accounts: the list and a detail per account, adding, signing in, renaming, the Computer menu, the
//! usage limit rule and the Projects an account serves.

use rune::{Runtime, TextEdit};
use serde_json::json;

use super::list::row_key as account_key;
use super::model::AccountState;
use super::{Pick, code_key};
use crate::app::State;
use crate::data::fixture::{ATLAS, HARBOR};
use crate::data::{FixtureSource, LOCAL};
use crate::settings::nav::Section;
use crate::settings::rows::row_key;
use crate::settings::testing::*;

fn runtime(fixture: &FixtureSource) -> Runtime<State> {
    draw(open(State::on_fixture(fixture.clone()), Section::Accounts), true)
}

fn args(fixture: &FixtureSource, method: &str) -> Vec<serde_json::Value> {
    fixture.settings_host().calls_of(method).into_iter().map(|call| call.args).collect()
}

fn state_of(rt: &Runtime<State>, provider: &str, id: &str) -> Option<AccountState> {
    let snapshot = rt.state.settings.pages.accounts.snapshot.as_ref()?;
    let group = snapshot.providers.iter().find(|group| group.provider == provider)?;
    group.accounts.iter().find(|account| account.id == id).map(|account| account.state)
}

fn row(provider: &str, id: &str) -> String {
    format!("settings/accounts/row/{}", account_key(provider, id))
}

fn pick(rt: &mut Runtime<State>, provider: &str, id: &str) {
    press(rt, &row(provider, id));
}

#[test]
fn the_list_names_every_managed_account_and_the_terminal_providers() {
    let fixture = FixtureSource::new();
    let rt = runtime(&fixture);
    assert_eq!(args(&fixture, "accounts:list"), vec![json!([false]), json!(["terminal"])], "the saved list, then the terminal rechecked");
    for key in ["codex:default", "codex:personal", "claude:default", "claude:side", "antigravity:default"] {
        let (provider, id) = key.split_once(':').unwrap_or_default();
        assert!(rt.find(&row(provider, id)).is_some(), "{key} is listed");
    }
    assert!(rt.find("settings/accounts/terminal/kiro").is_some(), "a signed-in terminal provider is listed");
    assert!(rt.find("settings/accounts/terminal/pi").is_none(), "a provider that is neither installed nor signed in is hidden");
    assert!(rt.find("settings/accounts/add-row").is_some());
    assert!(rt.find("settings/accounts/limits-row").is_some());
    let shown = tree(&rt);
    for words in
        ["Codex · Terminal", "CLI login · Business", "Signed in · Plus", "Codex · Personal", "Not signed in", "Auto-switch off", "Rules"]
    {
        assert!(shown.contains(words), "{words}: {shown}");
    }
}

#[test]
fn the_default_account_is_picked_first_and_a_press_picks_another() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    assert_eq!(rt.state.settings.pages.accounts.shown(), Some(Pick::Account(account_key("codex", "default"))));
    assert!(rt.find("settings/accounts/codex/default/account").is_some());
    pick(&mut rt, "claude", "side");
    assert!(rt.find("settings/accounts/claude/side/login").is_some(), "{}", tree(&rt));
    assert!(tree(&rt).contains("Sign in"));
    pick(&mut rt, "codex", "personal");
    let shown = tree(&rt);
    assert!(shown.contains("New Projects on"), "{shown}");
    assert!(rt.find("settings/accounts/codex/personal/make-default").is_some());
    assert!(rt.find("settings/accounts/codex/personal/remove").is_some());
    assert!(rt.find("settings/accounts/codex/default/remove").is_none());
}

#[test]
fn make_default_selects_the_account() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    pick(&mut rt, "codex", "personal");
    press(&mut rt, "settings/accounts/codex/personal/make-default");
    assert_eq!(args(&fixture, "accounts:select"), vec![json!(["codex", "personal"])]);
    let snapshot = rt.state.settings.pages.accounts.snapshot.clone().unwrap_or_default();
    assert_eq!(snapshot.providers[0].selected_id, "personal");
    assert!(rt.find("settings/accounts/codex/personal/make-default").is_none(), "the default shows the chip instead");
}

#[test]
fn the_detail_shows_plan_usage_for_a_signed_in_account() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    assert_eq!(args(&fixture, "usage:accounts:read").len(), 1);
    pick(&mut rt, "codex", "personal");
    let shown = tree(&rt);
    assert!(shown.contains("Plan usage"), "{shown}");
    assert!(shown.contains("Plus plan"), "{shown}");
}

#[test]
fn adding_an_account_picks_it_and_signs_it_in_with_a_code() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, "settings/accounts/add-row");
    assert_eq!(rt.state.settings.pages.accounts.dialog.as_ref().map(|add| add.provider.as_str()), Some("codex"));
    let shown = tree(&rt);
    assert!(shown.contains("Milagre makes a separate profile on"), "{shown}");
    assert!(shown.contains("Sign-in opens in your browser. Choose the account you want to add."));
    assert!(rt.find("settings/accounts/add/continue").is_some());
    if let Some(add) = rt.state.settings.pages.accounts.dialog.as_mut() {
        add.label = TextEdit::new("Personal");
    }
    redraw(&mut rt);
    press(&mut rt, "settings/accounts/add/continue");
    assert_eq!(args(&fixture, "accounts:add"), vec![json!(["codex", "Personal"])]);
    assert!(rt.state.settings.pages.accounts.dialog.is_none());
    assert_eq!(state_of(&rt, "codex", "added-1"), Some(AccountState::SigningIn));
    assert_eq!(rt.state.settings.pages.accounts.shown(), Some(Pick::Account(account_key("codex", "added-1"))));

    let key = code_key("codex", "added-1");
    rt.state.settings.pages.accounts.codes.insert(key.clone(), TextEdit::new("wrong"));
    redraw(&mut rt);
    press(&mut rt, &format!("settings/accounts/{key}/code-send"));
    assert!(tree(&rt).contains("That code didn't work."));
    rt.state.settings.pages.accounts.codes.insert(key.clone(), TextEdit::new("123456"));
    redraw(&mut rt);
    press(&mut rt, &format!("settings/accounts/{key}/code-send"));
    assert_eq!(state_of(&rt, "codex", "added-1"), Some(AccountState::Ready));
    assert!(rt.state.settings.pages.accounts.code_errors.is_empty());
}

#[test]
fn the_add_dialog_explains_a_terminal_provider_and_waits_for_a_name() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, "settings/accounts/add-row");
    press(&mut rt, "settings/accounts/add-provider/kiro");
    let shown = tree(&rt);
    assert!(shown.contains("Milagre can't add Kiro accounts. It uses the one its CLI is signed in to on"), "{shown}");
    assert!(shown.contains("kiro-cli login"), "{shown}");
    if let Some(add) = rt.state.settings.pages.accounts.dialog.as_mut() {
        add.label = TextEdit::new("Work");
    }
    redraw(&mut rt);
    rt.state.accounts_submit_add();
    assert!(args(&fixture, "accounts:add").is_empty(), "a terminal provider takes no account");
    press(&mut rt, "settings/accounts/add/cancel");
    assert!(rt.state.settings.pages.accounts.dialog.is_none());
}

#[test]
fn signing_in_cancels_and_removing_drops_the_account() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    pick(&mut rt, "claude", "side");
    press(&mut rt, "settings/accounts/claude/side/login");
    assert_eq!(state_of(&rt, "claude", "side"), Some(AccountState::SigningIn));
    assert!(rt.find("settings/accounts/claude/side/login").is_none());
    assert!(tree(&rt).contains("Finish signing in in"));
    let lists = || fixture.settings_host().calls_of("accounts:list").len();
    let before = lists();
    rt.frame(super::SIGN_IN_POLL);
    assert_eq!(lists(), before + 1, "an account signing in is read again every 1.5 seconds");
    press(&mut rt, "settings/accounts/claude/side/cancel");
    assert_eq!(state_of(&rt, "claude", "side"), Some(AccountState::SignedOut));
    rt.frame(super::SIGN_IN_POLL);
    let settled = lists();
    rt.frame(super::SIGN_IN_POLL);
    assert_eq!(lists(), settled, "nothing signing in, nothing read");
    press(&mut rt, "settings/accounts/claude/side/remove");
    assert_eq!(args(&fixture, "accounts:remove"), vec![json!(["claude", "side"])]);
    assert_eq!(state_of(&rt, "claude", "side"), None);
}

#[test]
fn renaming_an_account_sends_the_new_name_and_skips_an_unchanged_one() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    pick(&mut rt, "codex", "personal");
    press(&mut rt, "settings/accounts/name");
    assert!(rt.state.settings.pages.accounts.renaming.is_some());
    rt.state.accounts_commit_rename();
    assert!(args(&fixture, "accounts:rename").is_empty(), "the same name sends nothing");

    rt.state.settings.pages.accounts.renaming = Some(TextEdit::new("  Side hustle "));
    rt.state.accounts_commit_rename();
    redraw(&mut rt);
    assert_eq!(args(&fixture, "accounts:rename"), vec![json!(["codex", "personal", "Side hustle"])]);
    assert!(tree(&rt).contains("Side hustle"));
    assert!(rt.state.settings.pages.accounts.renaming.is_none());
}

#[test]
fn renaming_the_cli_login_keeps_the_name_and_an_empty_one_takes_the_built_in_back() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.state.settings.pages.accounts.renaming = Some(TextEdit::new("Office"));
    rt.state.accounts_commit_rename();
    redraw(&mut rt);
    assert_eq!(args(&fixture, "accounts:rename"), vec![json!(["codex", "default", "Office"])]);
    assert!(tree(&rt).contains("Codex · Office"));
    rt.state.settings.pages.accounts.renaming = Some(TextEdit::new(""));
    rt.state.accounts_commit_rename();
    redraw(&mut rt);
    assert_eq!(args(&fixture, "accounts:rename").last(), Some(&json!(["codex", "default", ""])));
    assert!(tree(&rt).contains("Codex · Terminal"));
}

#[test]
fn a_terminal_provider_shows_its_command_with_copy_and_check_again() {
    let clipboard = rune::clipboard::memory();
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.use_clipboard(&clipboard);
    press(&mut rt, "settings/accounts/terminal/kiro");
    let shown = tree(&rt);
    assert!(shown.contains("Signed in from a terminal"), "{shown}");
    assert!(shown.contains("kiro-cli login"), "{shown}");
    press(&mut rt, "settings/accounts/terminal/kiro/copy");
    rt.frame(0.0);
    assert_eq!(clipboard.content().map(|content| content.text().to_owned()).as_deref(), Some("kiro-cli login"));
    assert!(tree(&rt).contains("Copied"));
    press(&mut rt, "settings/accounts/terminal/kiro/check");
    assert_eq!(args(&fixture, "accounts:list").last(), Some(&json!([true])));
}

#[test]
fn the_computer_menu_shows_a_paired_computers_accounts() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.state.accounts_choose_computer(HARBOR);
    redraw(&mut rt);
    assert_eq!(fixture.settings_host().calls_of("accounts:list").last().map(|call| call.computer.clone()), Some(HARBOR.to_string()));
    assert!(rt.find(&row("claude", "default")).is_some());
    assert!(rt.find(&row("codex", "personal")).is_none());
    assert!(rt.find(&row("antigravity", "default")).is_some(), "Milagre installs Antigravity, so it lists even when missing");
    pick(&mut rt, "antigravity", "default");
    let shown = tree(&rt);
    assert!(shown.contains("Not installed"), "{shown}");
    assert!(shown.contains("Milagre downloads Antigravity on"), "{shown}");

    rt.state.accounts_choose_computer(ATLAS);
    redraw(&mut rt);
    assert!(fixture.settings_host().calls_of("accounts:list").iter().all(|call| call.computer != ATLAS), "offline isn't asked");
    assert!(tree(&rt).contains("Checking accounts…"));
    assert_eq!(rt.state.settings.pages.accounts.auto_switch, Some(false));
    assert_eq!(rt.state.settings.pages.accounts.resume, None);
}

#[test]
fn a_failed_read_says_what_to_do() {
    let fixture = FixtureSource::new();
    fixture.settings_host().call(LOCAL, "fixture:fail", json!(["accounts:list"])).unwrap();
    let rt = runtime(&fixture);
    assert!(tree(&rt).contains("Could not load accounts. Check the computer connection, then refresh."));
}

#[test]
fn coming_back_to_the_window_reads_the_list_and_rechecks_the_terminal() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    let before = args(&fixture, "accounts:list").len();
    rt.state.window_focused();
    redraw(&mut rt);
    assert_eq!(args(&fixture, "accounts:list").len(), before + 2);
    assert_eq!(args(&fixture, "accounts:list").last(), Some(&json!(["terminal"])));
}

#[test]
fn the_usage_limits_rule_saves_and_confirms_the_risky_switch() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    assert_eq!(rt.state.settings.pages.accounts.auto_switch, Some(false));
    press(&mut rt, "settings/accounts/limits-row");
    press(&mut rt, "settings/accounts/limits/resume-box");
    assert_eq!(args(&fixture, "limits:resume-at-reset:save"), vec![json!([true])]);
    assert_eq!(rt.state.settings.pages.accounts.resume, Some(true));

    press(&mut rt, "settings/accounts/limits/switch-box");
    assert!(args(&fixture, "limits:auto-switch:save").is_empty(), "turning it on asks first");
    assert!(tree(&rt).contains("This can get your accounts suspended or banned"));
    press(&mut rt, "settings/accounts/ban-keep");
    assert!(rt.state.settings.pages.accounts.auto_switch == Some(false) && !rt.state.settings.pages.accounts.confirming);
    press(&mut rt, "settings/accounts/limits/switch-box");
    press(&mut rt, "settings/accounts/ban-confirm");
    assert_eq!(args(&fixture, "limits:auto-switch:save"), vec![json!([true])]);
    assert_eq!(rt.state.settings.pages.accounts.auto_switch, Some(true));
    let shown = tree(&rt);
    assert!(shown.contains("Switch order"), "{shown}");
    assert!(shown.contains("Terminal → Personal"), "{shown}");
    assert!(shown.contains("Auto-switch on"));

    fixture.settings_host().call(LOCAL, "fixture:fail", json!(["limits:auto-switch:save"])).unwrap();
    press(&mut rt, "settings/accounts/limits/switch-box");
    assert_eq!(rt.state.settings.pages.accounts.auto_switch, Some(true), "a failed save changes nothing");
    press(&mut rt, "settings/accounts/limits/switch-box");
    assert!(tree(&rt).contains("Could not save: The host didn't answer.") || args(&fixture, "limits:auto-switch:save").len() == 2);
}

#[test]
fn the_projects_row_ticks_the_projects_on_an_account_and_assigns_one() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    pick(&mut rt, "codex", "personal");
    let shown = tree(&rt);
    assert!(shown.contains("1 of 4 run Codex on this account. Ticked ones come first."), "{shown}");
    assert!(rt.find("settings/accounts/project//fixture/fieldnotes").is_some());
    press(&mut rt, "settings/accounts/project//fixture/milagre-ade");
    assert_eq!(args(&fixture, "accounts:assign"), vec![json!(["/fixture/milagre-ade", "codex", "personal"])]);
    assert!(tree(&rt).contains("2 of 4 run Codex on this account."));
    press(&mut rt, "settings/accounts/project//fixture/fieldnotes");
    assert_eq!(args(&fixture, "accounts:assign").last(), Some(&json!(["/fixture/fieldnotes", "codex", null])));
    assert!(tree(&rt).contains("1 of 4"));

    pick(&mut rt, "codex", "default");
    assert!(tree(&rt).contains("New Projects use it too."));
    assert!(rt.find("settings/accounts/project//fixture/chats").is_some());
    assert_eq!(args(&fixture, "accounts:assign").len(), 2, "the default account stays on every Project it serves");
}

#[test]
fn the_page_keys_its_computer_menu_for_search() {
    let fixture = FixtureSource::new();
    let rt = runtime(&fixture);
    assert!(rt.find(&row_key("Computer")).is_some());
}
