use rune::{Env, Runtime};
use serde_json::json;

use super::*;
use crate::app::WINDOW_SIZE;
use crate::data::FixtureSource;
use crate::data::fixture::{HARBOR, NOW};

fn runtime(fixture: &FixtureSource) -> Runtime<State> {
    let mut state = State::on_fixture(fixture.clone());
    state.settings.clock = Some(NOW);
    state.open_settings(Some(Section::Browser));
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

fn tree(rt: &Runtime<State>) -> String {
    format!("{:?}", rt.accessibility_tree())
}

#[test]
fn the_page_reads_sessions_and_imported_sites() {
    let fixture = FixtureSource::new();
    let rt = runtime(&fixture);
    assert_eq!(fixture.settings_host().calls_of("browser:sign-ins").len(), 1);
    let tree = tree(&rt);
    for words in
        [OPEN_LINKS_IN, "Milagre's Browser panel", SIGN_INS_TITLE, IMPORTED_TITLE, "github.com", "Chrome · 3 h ago", "Arc · 2 d ago"]
    {
        assert!(tree.contains(words), "{words} is on the page");
    }
    assert!(tree.contains(&sign_out_hint(Some("harbor"))), "each computer has its own row");
    assert!(rt.find(&row_key(SIGN_OUT)).is_some(), "search's Sign out hit lands on the first session");
    assert!(rt.find(&row_key(SIGN_IN_IMPORT_ROW)).is_some());
}

#[test]
fn open_links_in_saves_the_choice() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, "settings/open-links-in-value");
    press(&mut rt, "settings/open-links-in/1");
    assert_eq!(rt.state.settings.store.open_links_in, "external");
    assert!(tree(&rt).contains("Your default browser"));
}

#[test]
fn sign_out_clears_one_session_then_says_so() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, &format!("settings/browser/sign-out/{HARBOR}"));
    let calls = fixture.settings_host().calls_of("browser:sign-ins:clear");
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0].args, json!([HARBOR]));
    assert!(tree(&rt).contains(SIGNED_OUT));
    rt.frame(SIGNED_OUT_FOR - 0.1);
    assert!(tree(&rt).contains(SIGNED_OUT), "still signed out just before three seconds");
    rt.frame(0.2);
    assert!(!tree(&rt).contains(SIGNED_OUT), "the button offers Sign out again after three seconds, on its own");
}

#[test]
fn a_failed_sign_out_replaces_the_rows_description() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.state.browser_sign_out("nowhere");
    assert_eq!(
        rt.state.settings.pages.browser.sign_out("nowhere"),
        SignOut::Failed("This Mac has no Browser sign-ins for that computer.".into())
    );
}

#[test]
fn ago_reads_like_mains() {
    assert_eq!(ago(NOW, NOW + 30_000), "just now");
    assert_eq!(ago(NOW, NOW + 5 * 60_000), "5 min ago");
    assert_eq!(ago(NOW, NOW + 3 * 3_600_000), "3 h ago");
    assert_eq!(ago(NOW, NOW + 49 * 3_600_000), "2 d ago");
}
