//! Settings › Accounts: a computer's accounts, adding and signing in, the Computer menu, the usage limit switches and
//! the Project account switch.

use rune::{Env, Runtime, TextEdit};
use serde_json::json;

use super::code_key;
use super::model::AccountState;
use crate::app::{State, WINDOW_SIZE};
use crate::data::fixture::{ATLAS, HARBOR};
use crate::data::{FixtureSource, LOCAL};
use crate::settings::nav::Section;
use crate::settings::rows::row_key;

fn runtime(fixture: &FixtureSource) -> Runtime<State> {
    let mut state = State::on_fixture(fixture.clone());
    state.open_settings(Some(Section::Accounts));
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

fn redraw(rt: &mut Runtime<State>) {
    rt.invalidate();
    rt.frame(0.0);
}

fn tree(rt: &Runtime<State>) -> String {
    format!("{:?}", rt.accessibility_tree())
}

fn args(fixture: &FixtureSource, method: &str) -> Vec<serde_json::Value> {
    fixture.settings_host().calls_of(method).into_iter().map(|call| call.args).collect()
}

fn state_of(rt: &Runtime<State>, provider: &str, id: &str) -> Option<AccountState> {
    let snapshot = rt.state.settings.pages.accounts.snapshot.as_ref()?;
    let group = snapshot.providers.iter().find(|group| group.provider == provider)?;
    group.accounts.iter().find(|account| account.id == id).map(|account| account.state)
}

#[test]
fn the_page_lists_each_providers_accounts_and_the_switches() {
    let fixture = FixtureSource::new();
    let rt = runtime(&fixture);
    assert_eq!(args(&fixture, "accounts:list"), vec![json!([false])]);
    for key in ["settings/accounts/codex", "settings/accounts/claude", "settings/accounts/antigravity", "settings/accounts/pi/offer"] {
        assert!(rt.find(key).is_some(), "{key} is drawn");
    }
    for title in ["Computer", "Add account", "Switch accounts at usage limits", "Continue when the limit resets", "Project or Link"] {
        assert!(rt.find(&row_key(title)).is_some(), "{title} is keyed for search");
    }
    let shown = tree(&rt);
    assert!(shown.contains("A newer Antigravity is available."), "{shown}");
    assert!(shown.contains("Run more models with Pi"));
    assert!(shown.contains("Business account"));
    assert!(shown.contains("Not signed in"));
    assert!(shown.contains("Not checked"));
    assert!(rt.find("settings/accounts/codex/default/remove").is_none(), "the CLI account can't be removed");
    assert!(rt.find("settings/accounts/claude/side/login").is_some());
}

#[test]
fn copy_puts_pis_install_command_on_the_clipboard() {
    let clipboard = rune::clipboard::memory();
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.use_clipboard(&clipboard);
    press(&mut rt, "settings/accounts/pi/offer/copy");
    rt.frame(0.0);
    let copied = clipboard.content().map(|content| content.text().to_owned());
    assert_eq!(copied.as_deref(), Some("npm install -g @earendil-works/pi-coding-agent"));
    assert!(rt.state.settings.pages.accounts.pi_copied);
    assert!(tree(&rt).contains("Copied"));
}

#[test]
fn choosing_an_account_makes_it_the_default() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, "settings/accounts/codex/personal");
    assert_eq!(args(&fixture, "accounts:select"), vec![json!(["codex", "personal"])]);
    let snapshot = rt.state.settings.pages.accounts.snapshot.clone().unwrap_or_default();
    assert_eq!(snapshot.providers[0].selected_id, "personal");
    press(&mut rt, "settings/accounts/codex/personal");
    assert_eq!(args(&fixture, "accounts:select").len(), 1, "the default stays put");
}

#[test]
fn adding_an_account_signs_it_in_with_a_code() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, &row_key("Add account"));
    assert_eq!(rt.state.settings.pages.accounts.adding.as_deref(), Some("codex"));
    assert!(tree(&rt).contains("Sign-in opens in your computer's browser. Choose the account you want to add."));
    rt.state.settings.pages.accounts.label = TextEdit::new("Personal");
    redraw(&mut rt);
    press(&mut rt, "settings/accounts/codex/continue");
    assert_eq!(args(&fixture, "accounts:add"), vec![json!(["codex", "Personal"])]);
    assert_eq!(rt.state.settings.pages.accounts.adding, None);
    assert_eq!(state_of(&rt, "codex", "added-1"), Some(AccountState::SigningIn));

    let key = code_key("codex", "added-1");
    rt.state.settings.pages.accounts.codes.insert(key.clone(), TextEdit::new("wrong"));
    redraw(&mut rt);
    press(&mut rt, &format!("settings/accounts/{key}/code-send"));
    assert!(rt.state.settings.pages.accounts.code_errors.contains_key(&key));
    assert!(tree(&rt).contains("That code didn't work."));

    rt.state.settings.pages.accounts.codes.insert(key.clone(), TextEdit::new("123456"));
    redraw(&mut rt);
    press(&mut rt, &format!("settings/accounts/{key}/code-send"));
    assert_eq!(state_of(&rt, "codex", "added-1"), Some(AccountState::Ready));
    assert!(rt.state.settings.pages.accounts.code_errors.is_empty());
}

#[test]
fn signing_in_cancels_and_removing_drops_the_account() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, "settings/accounts/claude/side/login");
    assert_eq!(state_of(&rt, "claude", "side"), Some(AccountState::SigningIn));
    assert!(rt.find("settings/accounts/claude/side/login").is_none());
    let lists = || fixture.settings_host().calls_of("accounts:list").len();
    let before = lists();
    rt.frame(super::SIGN_IN_POLL);
    assert_eq!(lists(), before + 1, "an account signing in is read again every 1.5 seconds");
    press(&mut rt, "settings/accounts/claude/side/cancel");
    assert_eq!(state_of(&rt, "claude", "side"), Some(AccountState::SignedOut));
    rt.frame(super::SIGN_IN_POLL);
    let settled = lists();
    rt.frame(super::SIGN_IN_POLL);
    rt.frame(super::SIGN_IN_POLL);
    assert_eq!(lists(), settled, "nothing signing in, nothing read");
    press(&mut rt, "settings/accounts/claude/side/remove");
    assert_eq!(args(&fixture, "accounts:remove"), vec![json!(["claude", "side"])]);
    assert_eq!(state_of(&rt, "claude", "side"), None);
    press(&mut rt, "settings/accounts/refresh");
    assert_eq!(args(&fixture, "accounts:list").last(), Some(&json!([true])));
}

#[test]
fn the_computer_menu_shows_a_paired_computers_accounts() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.state.accounts_choose_computer(HARBOR);
    redraw(&mut rt);
    assert_eq!(fixture.settings_host().calls_of("accounts:list").last().map(|call| call.computer.clone()), Some(HARBOR.to_string()));
    let shown = tree(&rt);
    assert!(shown.contains("Not installed on"), "{shown}");
    assert!(rt.find("settings/accounts/codex").is_none());
    assert!(rt.find("settings/project-accounts/claude/row").is_some(), "the switch stays on this computer");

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
fn the_limit_switches_save_and_put_back_a_failed_save() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, &row_key("Switch accounts at usage limits"));
    assert_eq!(args(&fixture, "limits:auto-switch:save"), vec![json!([true])]);
    assert_eq!(rt.state.settings.pages.accounts.auto_switch, Some(true));
    press(&mut rt, &row_key("Continue when the limit resets"));
    assert_eq!(rt.state.settings.pages.accounts.resume, Some(true));

    fixture.settings_host().call(LOCAL, "fixture:fail", json!(["limits:auto-switch:save"])).unwrap();
    press(&mut rt, &row_key("Switch accounts at usage limits"));
    assert_eq!(rt.state.settings.pages.accounts.auto_switch, Some(true), "the failed save is put back");
    assert!(tree(&rt).contains("Could not save: The host didn't answer."));
}

#[test]
fn the_project_switch_assigns_and_warns_about_a_missing_account() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.state.accounts_set_scope("/fixture/fieldnotes");
    redraw(&mut rt);
    let tree_text = tree(&rt);
    assert!(tree_text.contains("Codex account: personal@example.com"), "{tree_text}");
    assert!(tree_text.contains("Claude account: work@example.com"));

    press(&mut rt, "settings/project-accounts/codex-value");
    press(&mut rt, "settings/project-accounts/codex/0");
    assert_eq!(args(&fixture, "accounts:assign"), vec![json!(["/fixture/fieldnotes", "codex", null])]);
    assert!(tree(&rt).contains("Codex account: work@example.com"));

    rt.state.accounts_set_scope("link:web");
    redraw(&mut rt);
    assert!(tree(&rt).contains("This Link's accounts are independent of its member Projects."));
    fixture.settings_host().call(LOCAL, "accounts:assign", json!(["link:web", "claude", "gone"])).unwrap();
    rt.state.accounts_read_scope();
    redraw(&mut rt);
    assert!(tree(&rt).contains("The assigned account is unavailable. Choose another saved account."));

    rt.state.accounts_set_scope("/fixture/chats");
    redraw(&mut rt);
    assert!(tree(&rt).contains("Every quick Chat on this computer."));
}
