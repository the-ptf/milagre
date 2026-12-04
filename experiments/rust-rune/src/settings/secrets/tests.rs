use rune::{Env, Key, KeyEvent, Runtime};
use serde_json::json;

use super::copy::*;
use super::*;
use crate::app::WINDOW_SIZE;
use crate::data::FixtureSource;
use crate::data::fixture::{ATLAS, HARBOR, NOW};
use crate::settings::rows::row_key;

fn runtime(fixture: &FixtureSource) -> Runtime<State> {
    let mut state = State::on_fixture(fixture.clone());
    state.settings.clock = Some(NOW);
    state.open_settings(Some(Section::Secrets));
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
fn the_page_lists_names_flags_and_logins_never_values() {
    let fixture = FixtureSource::new();
    let rt = runtime(&fixture);
    assert_eq!(fixture.settings_host().calls_of("secrets:status").len(), 1);
    assert_eq!(fixture.settings_host().calls_of("secrets:list").len(), 1);
    let tree = tree(&rt);
    for words in [
        "NPM_TOKEN",
        "…x7Qa",
        "In environment",
        "Asks each use",
        "Unattended runs",
        "service-account.json",
        "github.com",
        "work@example.com",
        "Used 2 h ago",
        "Never used",
        "Changed on harbor",
        "2 Projects",
        SHARING_TITLE,
        "Removing from atlas when it's back online",
    ] {
        assert!(tree.contains(words), "{words} is on the page");
    }
    assert!(rt.find(&row_key(ADD)).is_some() && rt.find(&row_key(IMPORT_ENV)).is_some(), "search's hits land on the buttons");
}

#[test]
fn add_secret_masks_the_value_and_saves_it_once() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, &format!("settings/secrets/add/{ADD}"));
    assert!(rt.find("settings/secrets/dialog").is_some());
    type_into(&mut rt, "settings/secrets/name", "PATH");
    assert!(tree(&rt).contains("PATH is reserved"), "a reserved name says why");
    rt.state.settings.pages.secrets.form.name = rune::TextEdit::new("SENTRY_AUTH_TOKEN");
    type_into(&mut rt, "settings/secrets/value", "fixture-value-123456");
    let shown = tree(&rt);
    assert!(!shown.contains("fixture-value-123456"), "the value never reaches the accessibility tree");
    assert!(!format!("{:?}", rt.state.settings.pages.secrets).contains("fixture-value-123456"), "nor the state's Debug");
    press(&mut rt, "settings/secrets/opt-in/ambient");
    press(&mut rt, "settings/secrets/save");
    let sets = fixture.settings_host().calls_of("secrets:set");
    assert_eq!(sets.len(), 1);
    assert_eq!(sets[0].args[0]["name"], "SENTRY_AUTH_TOKEN");
    assert_eq!(sets[0].args[0]["delivery"], "ambient");
    assert_eq!(sets[0].args[0]["projects"], "all");
    assert!(rt.state.settings.pages.secrets.dialog.is_none(), "a save closes the dialog");
    assert!(tree(&rt).contains("SENTRY_AUTH_TOKEN"), "the list reads again");
}

#[test]
fn chosen_projects_need_one_and_edit_sends_the_scope() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, "settings/secrets/secret/0/edit");
    press(&mut rt, "settings/secrets/scope/1");
    assert!(tree(&rt).contains(NO_PROJECTS));
    assert!(!actions::ready(&rt.state.settings.pages.secrets));
    rt.state.settings.pages.secrets.form.scope = Some(vec!["github.com/acme/shop".into()]);
    rt.invalidate();
    rt.frame(1.0);
    press(&mut rt, "settings/secrets/save");
    let updates = fixture.settings_host().calls_of("secrets:update");
    assert_eq!(
        updates[0].args,
        json!([{ "name": "NPM_TOKEN", "projects": ["github.com/acme/shop"], "delivery": "ambient", "askEachUse": false, "unattended": false, "note": null }])
    );
}

#[test]
fn delete_asks_then_removes() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, "settings/secrets/secret/2/delete");
    assert!(tree(&rt).contains(&remove_confirm("VERCEL_TOKEN")));
    press(&mut rt, "settings/secrets/delete-confirm");
    assert_eq!(fixture.settings_host().calls_of("secrets:delete")[0].args, json!([{ "name": "VERCEL_TOKEN" }]));
    assert!(rt.state.settings.pages.secrets.find("VERCEL_TOKEN").is_none());
}

#[test]
fn recent_uses_name_the_chat_and_command() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, "settings/secrets/secret/0/log");
    let tree = tree(&rt);
    assert!(tree.contains("Chat 12") && tree.contains("npm publish --tag beta") && tree.contains(AMBIENT.0), "{tree}");
    rt.state.secrets_close();
    rt.state.secrets_show_log("VERCEL_TOKEN");
    rt.invalidate();
    rt.frame(1.0);
    assert!(rt.find("settings/secrets/no-uses").is_some());
}

#[test]
fn recent_uses_wait_for_the_log_and_a_save_waits_for_the_vault() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    fixture.settings_host().hold("secrets:log");
    press(&mut rt, "settings/secrets/secret/0/log");
    assert!(!tree(&rt).contains("npm publish --tag beta"));
    assert!(matches!(rt.state.settings.pages.secrets.dialog, Some(Dialog::Log { uses: None, .. })));
    fixture.settings_host().release("secrets:log");
    rt.frame(1.0);
    assert!(tree(&rt).contains("npm publish --tag beta"));
    rt.state.secrets_close();
    rt.state.secrets_open(Dialog::Add);
    rt.state.settings.pages.secrets.form.name = TextEdit::new("SLOW_TOKEN");
    rt.state.settings.pages.secrets.form.value = TextEdit::new("value").secure();
    rt.invalidate();
    rt.frame(1.0);
    fixture.settings_host().hold("secrets:set");
    press(&mut rt, "settings/secrets/save");
    assert!(rt.state.settings.pages.secrets.dialog.is_some(), "the dialog waits for the save");
    assert!(!rt.accessibility_action("settings/secrets/save", rune::accesskit::Action::Click, None), "Save waits");
    fixture.settings_host().release("secrets:set");
    rt.frame(1.0);
    assert!(rt.state.settings.pages.secrets.dialog.is_none());
    assert_eq!(fixture.settings_host().calls_of("secrets:set").len(), 1);
}

#[test]
fn imports_show_what_came_in_and_what_was_skipped() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.state.secrets_open(Dialog::Import(Picked { path: "/tmp/app/.env".into(), file_name: ".env".into() }));
    rt.state.secrets_save();
    rt.invalidate();
    rt.frame(1.0);
    assert_eq!(fixture.settings_host().calls_of("secrets:import")[0].args[0]["file"], "/tmp/app/.env");
    let shown = tree(&rt);
    assert!(shown.contains(&imported(2)) && shown.contains("SENTRY_DSN") && shown.contains(SKIPPED), "{shown}");
    rt.state.secrets_open(Dialog::ImportLogins(Picked { path: "/tmp/passwords.csv".into(), file_name: "passwords.csv".into() }));
    rt.state.secrets_save();
    rt.invalidate();
    rt.frame(1.0);
    assert_eq!(fixture.settings_host().calls_of("secrets:import-logins")[0].args[0]["remove"], true);
    assert!(tree(&rt).contains(EXPORT_DELETED));
}

#[test]
fn add_login_checks_the_site_and_names_it() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, &format!("settings/secrets/add/{ADD_LOGIN}"));
    type_into(&mut rt, "settings/secrets/site", "ftp://files");
    assert!(tree(&rt).contains(BAD_SITE));
    rt.state.settings.pages.secrets.form.site = rune::TextEdit::new("linear.app");
    rt.state.settings.pages.secrets.form.value = rune::TextEdit::new("fixture-password").secure();
    rt.state.secrets_save();
    let set = &fixture.settings_host().calls_of("secrets:set")[0].args[0];
    assert_eq!(set["login"]["origin"], "https://linear.app");
    assert_eq!(set["name"], login_name("https://linear.app", ""));
    assert_eq!(set["delivery"], "on-demand");
}

#[test]
fn sharing_toggles_a_computer() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, &format!("settings/secrets/share/{HARBOR}"));
    assert_eq!(fixture.settings_host().calls_of("secrets:share")[0].args, json!([{ "computer": HARBOR, "on": false }]));
    assert!(rt.state.settings.pages.secrets.sharing.iter().any(|p| p.id == ATLAS));
}

#[test]
fn every_sharing_box_waits_disabled_while_a_change_saves() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    let faded = |rt: &Runtime<State>, id: &str| {
        let key = format!("settings/secrets/share/{id}/box");
        rt.elements().into_iter().find(|e| e.key.as_deref() == Some(key.as_str())).is_some_and(|e| e.layer_opacity < 1.0)
    };
    assert!(!faded(&rt, ATLAS));
    fixture.settings_host().hold("secrets:share");
    press(&mut rt, &format!("settings/secrets/share/{HARBOR}"));
    assert!(faded(&rt, HARBOR) && faded(&rt, ATLAS), "every box waits for the change");
    assert!(!rt.accessibility_action(&format!("settings/secrets/share/{ATLAS}"), rune::accesskit::Action::Click, None));
    fixture.settings_host().release("secrets:share");
    rt.frame(1.0);
    rt.frame(2.0);
    assert!(!faded(&rt, ATLAS));
    assert_eq!(fixture.settings_host().calls_of("secrets:share").len(), 1);
}

#[test]
fn the_locked_vault_hides_the_lists() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    scene_locked(&mut rt.state);
    rt.invalidate();
    rt.frame(1.0);
    assert!(rt.find("settings/secrets/locked").is_some());
    assert!(!tree(&rt).contains(LOGINS_TITLE));
}

#[test]
fn copy_helpers_read_like_mains() {
    assert_eq!(name_problem("NPM_TOKEN"), None);
    assert!(name_problem("npm").is_some());
    assert!(name_problem("OPENAI_API_KEY").unwrap().contains("reserved"));
    assert!(name_problem("API_BASE_URL").is_some());
    assert_eq!(login_site("github.com"), Ok(Some("https://github.com".into())));
    assert_eq!(login_site("http://localhost:3000/x"), Ok(Some("http://localhost:3000".into())));
    assert_eq!(login_site("http://example.com"), Err(BAD_SITE));
    assert_eq!(login_site("  "), Ok(None));
    assert_eq!(scope_text(Some(&["a".into(), "b".into()])), "2 Projects");
    assert!(login_name("https://github.com", "me").starts_with("LOGIN_GITHUB_COM_"));
    assert_eq!(flags(true, false, true), vec!["In environment", "Unattended runs"]);
}
