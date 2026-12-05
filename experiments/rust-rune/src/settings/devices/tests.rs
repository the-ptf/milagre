use rune::{Env, Runtime, TextEdit};
use serde_json::{Value, json};

use super::super::nav::Section;
use super::super::rows::row_key;
use crate::app::{State, WINDOW_SIZE};
use crate::data::LOCAL;
use crate::data::fixture::{FixtureSource, NOW};

const MINUTE: i64 = 60_000;

fn runtime(fixture: &FixtureSource, clock: i64) -> Runtime<State> {
    let mut state = State::on_fixture(fixture.clone());
    state.settings.clock = Some(clock);
    state.open_settings(Some(Section::Devices));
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

fn index_titles(page: &str) -> Vec<String> {
    let index: Value = serde_json::from_str(include_str!("../index.json")).unwrap_or_default();
    let entries = index["index"].as_array().cloned().unwrap_or_default();
    entries.iter().filter(|e| e["page"] == page).filter_map(|e| e["title"].as_str().map(str::to_owned)).collect()
}

#[test]
fn every_search_entry_lands_on_a_row() {
    let fixture = FixtureSource::new();
    let rt = runtime(&fixture, NOW + 30 * MINUTE);
    for title in index_titles("devices") {
        assert!(rt.find(&row_key(&title)).is_some(), "search's {title:?} lands on the page");
    }
}

#[test]
fn opening_the_page_opens_the_pairing_window_and_acknowledges_new_devices() {
    let fixture = FixtureSource::new();
    let rt = runtime(&fixture, NOW);
    let host = fixture.settings_host();
    assert_eq!(host.calls_of("phone:open-pairing").len(), 1);
    let acknowledged = host.calls_of("devices:acknowledge");
    assert_eq!(acknowledged.len(), 1);
    assert_eq!(acknowledged[0].args, json!([["fixture-iphone"]]));
    assert!(rt.find("settings/devices/new/fixture-iphone").is_some(), "the new phone stays marked New this visit");
    assert!(rt.find("settings/devices/new/test-ipad").is_none());
    assert!(tree(&rt).contains("New devices can pair for 10 more minutes"));
}

#[test]
fn the_open_page_reads_the_devices_again_every_fifteen_seconds_and_stops_once_closed() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, NOW);
    let reads = || fixture.settings_host().calls_of("devices:list").len();
    assert_eq!(reads(), 1);
    rt.state.settings.clock = Some(NOW + 4 * MINUTE);
    rt.frame(super::REREAD_EVERY - 0.1);
    assert_eq!(reads(), 1);
    assert!(tree(&rt).contains("New devices can pair for 10 more minutes"));
    rt.frame(0.2);
    assert_eq!(reads(), 2);
    assert!(tree(&rt).contains("New devices can pair for 6 more minutes"), "the pairing window counts down");
    rt.state.close_settings();
    rt.frame(super::REREAD_EVERY);
    rt.frame(super::REREAD_EVERY);
    assert_eq!(reads(), 2, "a closed page stops reading");
    assert!(!rt.state.timers.pending("settings/devices/reread"), "and its timer is gone");
}

#[test]
fn the_code_and_tree_never_show_the_pairing_token() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, NOW);
    assert!(rt.find("settings/devices/qr").is_some());
    rt.state.settings.pages.devices.pairing_route = "private".into();
    rt.frame(1.0);
    assert!(!tree(&rt).contains("fixture-token"), "the link with its token is never drawn as words");
}

#[test]
fn turning_access_off_hides_the_code_and_keeps_the_devices() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, NOW);
    press(&mut rt, &row_key("Allow devices to connect"));
    assert_eq!(fixture.settings_host().calls_of("phone:set-enabled")[0].args, json!([false]));
    assert!(rt.find("settings/devices/qr").is_none());
    assert!(rt.find("settings/devices/device/test-ipad").is_some());
}

#[test]
fn a_refused_change_says_so() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, NOW);
    let _ = fixture.settings_host().call(LOCAL, "fixture:fail-phone", json!(["phone:set-lan"]));
    press(&mut rt, &row_key("Allow on local network"));
    assert!(tree(&rt).contains("Couldn't change device access: The fixture refused phone:set-lan."));
    assert!(
        rt.state.settings.pages.devices.status.as_ref().is_some_and(|status| status.lan.as_ref().is_some_and(|lan| lan.enabled)),
        "the switch stays on"
    );
}

#[test]
fn the_paired_devices_and_a_removal_wait_off_the_ui_thread() {
    let fixture = FixtureSource::new();
    fixture.settings_host().hold("devices:list");
    let mut rt = runtime(&fixture, NOW);
    assert!(rt.state.settings.pages.devices.devices.is_none(), "the list waits for its read");
    fixture.settings_host().release("devices:list");
    rt.frame(1.0);
    assert!(rt.find("settings/devices/device/test-ipad").is_some());
    press(&mut rt, "settings/devices/remove/test-ipad");
    fixture.settings_host().hold("devices:remove");
    press(&mut rt, "settings/devices/remove-confirm/test-ipad");
    assert!(rt.find("settings/devices/device/test-ipad").is_some(), "the device stays until the host answers");
    fixture.settings_host().release("devices:remove");
    rt.frame(1.0);
    assert!(rt.find("settings/devices/device/test-ipad").is_none());
}

#[test]
fn remove_asks_first_then_drops_the_device() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, NOW);
    press(&mut rt, "settings/devices/remove/test-ipad");
    assert!(fixture.settings_host().calls_of("devices:remove").is_empty(), "the first press only asks");
    press(&mut rt, "settings/devices/cancel/test-ipad");
    assert!(rt.find("settings/devices/remove-confirm/test-ipad").is_none());
    press(&mut rt, "settings/devices/remove/test-ipad");
    press(&mut rt, "settings/devices/remove-confirm/test-ipad");
    assert_eq!(fixture.settings_host().calls_of("devices:remove")[0].args, json!(["test-ipad"]));
    assert!(rt.find("settings/devices/device/test-ipad").is_none());
}

#[test]
fn reset_asks_first_then_forgets_every_device_and_changes_the_code() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, NOW);
    let before = rt.state.settings.pages.devices.status.as_ref().and_then(|status| status.code_link("automatic"));
    press(&mut rt, "settings/devices/reset");
    assert!(fixture.settings_host().calls_of("phone:reset").is_empty());
    press(&mut rt, "settings/devices/reset-confirm");
    assert_eq!(fixture.settings_host().calls_of("phone:reset").len(), 1);
    let after = rt.state.settings.pages.devices.status.as_ref().and_then(|status| status.code_link("automatic"));
    assert_ne!(before, after, "the old code stops working");
    assert!(rt.find("settings/devices/empty").is_some());
}

#[test]
fn a_closed_window_opens_again() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, NOW + 30 * MINUTE);
    assert!(tree(&rt).contains("Pairing is closed to new devices."));
    press(&mut rt, &row_key("Allow pairing again"));
    assert_eq!(fixture.settings_host().calls_of("phone:open-pairing").len(), 2);
    rt.update(|s, _| {
        s.settings.clock = Some(NOW);
        s.settings.pages.devices.now = NOW;
    });
    rt.frame(1.0);
    assert!(rt.find("settings/devices/pairing/open").is_some());
}

#[test]
fn the_route_picks_the_code_and_the_copied_link() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, NOW);
    let status = rt.state.settings.pages.devices.status.clone().unwrap_or_default();
    assert_ne!(status.code_link("automatic"), status.code_link("private"), "private pairing has its own code");
    assert!(status.copy_link("private").is_some_and(|link| link.contains("192.168.1.20")));
    press(&mut rt, &row_key("Copy link"));
    assert!(rt.state.settings.pages.devices.copied);
    assert!(tree(&rt).contains("Copied"));
    rt.frame(super::COPIED_FOR + 0.1);
    assert!(!tree(&rt).contains("Copied"), "Copy link comes back after 1.6 seconds");
}

#[test]
fn save_and_check_sends_the_token_once_and_forgets_it() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, NOW);
    press(&mut rt, &row_key("Simlock devices"));
    rt.state.settings.pages.devices.simlock.gateway = TextEdit::new("https://simlock.example.com");
    rt.state.settings.pages.devices.simlock.token = TextEdit::new("fixture-secret");
    rt.frame(1.0);
    assert!(!tree(&rt).contains("fixture-secret"), "the typed token is masked");
    press(&mut rt, "settings/devices/simlock-save");
    let saves = fixture.settings_host().calls_of("simlock:settings:save");
    let save = saves.last().map(|call| call.args.clone()).unwrap_or_default();
    assert_eq!(save, json!([{ "gatewayUrl": "https://simlock.example.com", "agentToken": "fixture-secret" }]));
    let simlock = &rt.state.settings.pages.devices.simlock;
    assert!(simlock.token.text.is_empty(), "the token leaves the form once saved");
    assert_eq!(simlock.check, Some((false, "Connected to https://simlock.example.com as fixture-agent (agent).".into())));
    assert!(!tree(&rt).contains("fixture-secret"));
}

#[test]
fn save_and_check_without_a_gateway_says_why() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture, NOW);
    press(&mut rt, &row_key("Simlock devices"));
    press(&mut rt, "settings/devices/simlock-save");
    assert!(fixture.settings_host().calls_of("simlock:settings:save").iter().all(|call| call.args[0].get("gatewayUrl").is_none()));
    assert!(tree(&rt).contains("No Simlock gateway found. Enter its address."));
}
