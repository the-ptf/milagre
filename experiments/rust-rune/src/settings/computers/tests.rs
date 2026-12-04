use rune::{Env, Runtime};
use serde_json::{Value, json};

use super::map::{self, Direction, LineState};
use super::model::{ComputerView, route_line, short_date};
use super::resources::{format_disk, format_memory, gauges};
use crate::app::{State, WINDOW_SIZE};
use crate::data::LOCAL;
use crate::data::fixture::{ATLAS, FixtureSource, HARBOR, NOW};
use crate::settings::Target;
use crate::settings::nav::Section;
use crate::settings::rows::row_key;

fn runtime(fixture: &FixtureSource, change: impl FnOnce(&mut State)) -> Runtime<State> {
    let mut state = State::on_fixture(fixture.clone());
    state.settings.clock = Some(NOW);
    change(&mut state);
    let mut rt = Runtime::new(state, crate::workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.poll = crate::app::spec().poll;
    rt.frame(0.0);
    rt
}

fn this_mac(fixture: &FixtureSource) -> Runtime<State> {
    runtime(fixture, |s| s.open_settings(Some(Section::ThisMac)))
}

fn computer(fixture: &FixtureSource, id: &str) -> Runtime<State> {
    let id = id.to_owned();
    runtime(fixture, move |s| {
        s.open_settings(Some(Section::ThisMac));
        s.settings_go(Section::Computer, Target::Computer(id));
    })
}

fn press(rt: &mut Runtime<State>, key: &str) {
    assert!(rt.accessibility_action(key, rune::accesskit::Action::Click, None), "{key} takes a click");
    rt.frame(1.0);
}

fn tree(rt: &Runtime<State>) -> String {
    format!("{:?}", rt.accessibility_tree())
}

#[test]
fn every_search_entry_lands_on_a_row() {
    let index: Value = serde_json::from_str(include_str!("../index.json")).unwrap_or_default();
    let titles: Vec<String> = index["index"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|e| e["page"] == "this-mac")
        .filter_map(|e| e["title"].as_str().map(str::to_owned))
        .collect();
    let fixture = FixtureSource::new();
    let mut rt = this_mac(&fixture);
    rt.state.settings_change(|store| store.other_computers = true);
    rt.frame(1.0);
    for title in titles {
        assert!(rt.find(&row_key(&title)).is_some(), "search's {title:?} lands on the page");
    }
}

#[test]
fn the_map_folds_a_computer_on_both_sides_into_one_two_way_line() {
    let fixture = FixtureSource::new();
    let rt = this_mac(&fixture);
    let machines = super::this_mac::map_machines(&rt.state.settings.pages.computers);
    let harbor = machines.iter().find(|m| m.name == "harbor").map(|m| m.direction);
    assert_eq!(harbor, Some(Direction::Both));
    assert_eq!(machines.iter().filter(|m| m.name == "harbor").count(), 1);
    let atlas = machines.iter().find(|m| m.name == "atlas").cloned();
    assert_eq!(atlas.as_ref().map(|m| m.state), Some(LineState::Offline));
    assert_eq!(atlas.map(|m| m.detail), Some("Offline, seen 2h ago".into()));
    assert!(rt.find(&format!("settings/computers/map/computer:{HARBOR}")).is_some());
    assert!(rt.find("settings/computers/map/device:fixture-iphone").is_some());
}

#[test]
fn zoom_steps_from_the_fitted_zoom_and_fit_returns_to_it() {
    let fixture = FixtureSource::new();
    let mut rt = this_mac(&fixture);
    press(&mut rt, "settings/computers/map/zoom-in");
    let zoomed = rt.state.settings.pages.computers.zoom.unwrap_or_default();
    let layout = map::layout(&super::this_mac::map_machines(&rt.state.settings.pages.computers));
    let fitted = map::fit_zoom(&layout, [super::this_mac::map_width(&rt.state), map::HEIGHT]);
    assert!((zoomed - fitted * 1.25).abs() < 1e-4);
    press(&mut rt, "settings/computers/map/fit");
    assert_eq!(rt.state.settings.pages.computers.zoom, None);
}

#[test]
fn the_list_view_is_remembered_and_lists_paired_computers_while_driving() {
    let fixture = FixtureSource::new();
    let mut rt = this_mac(&fixture);
    rt.state.computers_set_view(true);
    rt.frame(1.0);
    assert_eq!(rt.state.settings.store.computers_view, "list");
    assert!(rt.find(&format!("settings/computers/resources/{LOCAL}")).is_some());
    assert!(rt.find(&format!("settings/computers/resources/{HARBOR}")).is_none(), "only this computer while not driving others");
    press(&mut rt, &row_key("Drive other computers"));
    assert_eq!(fixture.settings_host().calls_of("computers:set-enabled")[0].args, json!([true]));
    assert!(rt.find(&format!("settings/computers/resources/{HARBOR}")).is_some());
    assert!(rt.find("settings/computers/add").is_some());
    assert!(tree(&rt).contains("Seen 2h ago"));
    rt.state.settings.clock = Some(NOW + 60 * 60_000);
    rt.frame(super::ticks::NOW_EVERY);
    assert!(tree(&rt).contains("Seen 3h ago"), "the ages count on while the page shows");
}

#[test]
fn this_mac_reads_its_devices_and_memory_again_every_fifteen_seconds() {
    let fixture = FixtureSource::new();
    let mut rt = this_mac(&fixture);
    let reads = |method: &str| fixture.settings_host().calls_of(method).iter().filter(|c| c.computer == LOCAL).count();
    let (devices, resources) = (reads("devices:list"), reads("computer:resources:read"));
    rt.frame(super::ticks::REREAD_EVERY - 0.1);
    assert_eq!(reads("computer:resources:read"), resources);
    rt.frame(0.2);
    assert_eq!(reads("devices:list"), devices + 1);
    assert_eq!(reads("computer:resources:read"), resources + 1);
    rt.state.close_settings();
    rt.frame(super::ticks::REREAD_EVERY);
    rt.frame(super::ticks::NOW_EVERY);
    assert_eq!(reads("computer:resources:read"), resources + 1, "a closed page stops reading");
    assert_eq!(rt.state.timers.next(), None, "and keeps no timer");
}

#[test]
fn a_row_opens_what_milagre_uses() {
    let fixture = FixtureSource::new();
    let mut rt = this_mac(&fixture);
    rt.state.computers_set_view(true);
    rt.frame(1.0);
    press(&mut rt, &format!("settings/computers/resources/{LOCAL}"));
    assert!(rt.find(&format!("settings/computers/breakdown/{LOCAL}")).is_some());
    assert!(tree(&rt).contains("Claude · 3 agents"));
    assert!(tree(&rt).contains("Worktrees · 41"));
    press(&mut rt, &format!("settings/computers/resources/{LOCAL}"));
    assert!(rt.find(&format!("settings/computers/breakdown/{LOCAL}")).is_none());
}

#[test]
fn gauges_read_like_main() {
    assert_eq!(format_memory(48.0 * 1024.0 * 1024.0 * 1024.0), "48 GB");
    assert_eq!(format_memory(512.0 * 1024.0 * 1024.0), "512 MB");
    assert_eq!(format_disk(1.5e12), "1.5 TB");
    assert_eq!(format_disk(999.96e9), "1 TB");
    let low = json!({ "memory": { "total": 100.0, "available": 5.0, "milagre": 30.0 }, "disk": { "total": 10.0, "available": 9.0, "milagre": null, "measuring": true } });
    let (memory, disk) = gauges(&low).unwrap_or_else(|| panic!("readable"));
    assert!(memory.low);
    assert!(disk.is_some_and(|d| d.measuring && d.tooltip == "Measuring Milagre's folders"));
    assert!(gauges(&json!({ "memory": { "total": "x" } })).is_none());
}

#[test]
fn delegation_and_its_errors() {
    let fixture = FixtureSource::new();
    let mut rt = this_mac(&fixture);
    press(&mut rt, &row_key("Delegate to other computers"));
    assert_eq!(fixture.settings_host().calls_of("linked:remote-enabled:save")[0].args, json!([false]));
    assert!(!rt.state.settings.pages.computers.delegation.enabled);
    let _ = fixture.settings_host().call(LOCAL, "fixture:fail-computers", json!(["linked:remote-enabled:save"]));
    press(&mut rt, &row_key("Delegate to other computers"));
    assert!(tree(&rt).contains("The fixture refused linked:remote-enabled:save."));
}

fn dimmed(rt: &Runtime<State>, key: &str) -> bool {
    rt.elements().into_iter().find(|e| e.key.as_deref() == Some(key)).is_some_and(|e| e.layer_opacity < 1.0)
}

fn click(rt: &mut Runtime<State>, key: &str) {
    let (x, y) = rt.find(key).unwrap_or_else(|| panic!("{key} is drawn"));
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(1.0);
}

#[test]
fn delegation_waits_disabled_while_it_saves() {
    let fixture = FixtureSource::new();
    let mut rt = this_mac(&fixture);
    let title = "Delegate to other computers";
    let mark = format!("{}/box", row_key(title));
    assert!(!dimmed(&rt, &mark), "ready and idle, the box is live");
    fixture.settings_host().hold("linked:remote-enabled:save");
    click(&mut rt, &row_key(title));
    rt.frame(1.0);
    assert!(dimmed(&rt, &mark), "saving, the box fades");
    click(&mut rt, &row_key(title));
    assert!(!rt.accessibility_action(&row_key(title), rune::accesskit::Action::Click, None), "a disabled row takes no click");
    fixture.settings_host().release("linked:remote-enabled:save");
    rt.frame(1.0);
    rt.frame(2.0);
    assert!(!dimmed(&rt, &mark), "saved, the box is live again");
    assert_eq!(fixture.settings_host().calls_of("linked:remote-enabled:save").len(), 1, "a press while it saves does nothing");
}

#[test]
fn computer_use_is_disabled_where_it_is_not_supported() {
    let fixture = FixtureSource::new();
    let mut rt = this_mac(&fixture);
    press(&mut rt, &row_key("Computer use"));
    if let Some(status) = rt.state.settings.pages.computers.computer_use.as_mut() {
        status.supported = false;
    }
    rt.invalidate();
    rt.frame(1.0);
    assert!(dimmed(&rt, &format!("{}/box", row_key("Computer use"))));
    assert!(tree(&rt).contains("Not available on this computer."));
    click(&mut rt, &row_key("Computer use"));
    assert!(fixture.settings_host().calls_of("computer-use:settings:save").is_empty());
}

#[test]
fn computer_use_opens_its_page_and_grants() {
    let fixture = FixtureSource::new();
    let mut rt = this_mac(&fixture);
    press(&mut rt, &row_key("Computer use"));
    assert!(rt.find("settings/computers/computer-use").is_some());
    assert!(rt.find("settings/computers/grant/screen-recording").is_some());
    assert!(rt.find("settings/computers/grant/accessibility").is_none(), "Accessibility is granted");
    let checks = fixture.settings_host().calls_of("computer-use:status").len();
    rt.frame(super::ticks::RECHECK_EVERY);
    assert!(fixture.settings_host().calls_of("computer-use:status").len() > checks, "a missing permission is checked again");
    assert!(rt.find("settings/computers/grant/screen-recording").is_some());
    let _ = crate::data::now(rt.state.source.settings_call(LOCAL.into(), "computer-use:guide".into(), json!([])));
    rt.frame(super::ticks::RECHECK_EVERY);
    assert!(
        rt.find("settings/computers/grant/screen-recording").is_none(),
        "a permission granted in System Settings shows within 3 seconds"
    );
    let rechecks = fixture.settings_host().calls_of("computer-use:status").len();
    rt.frame(super::ticks::RECHECK_EVERY * 2.0);
    assert_eq!(fixture.settings_host().calls_of("computer-use:status").len(), rechecks, "nothing missing, nothing checked");
    press(&mut rt, &row_key("Show the agent's cursor"));
    assert_eq!(fixture.settings_host().calls_of("computer-use:settings:save")[0].args, json!([{ "cursor": false }]));
    press(&mut rt, "settings/computers/computer-use/back");
    assert!(rt.find("settings/computers/computer-use").is_none());
    let fixture = FixtureSource::new();
    let mut rt = this_mac(&fixture);
    press(&mut rt, &row_key("Computer use"));
    press(&mut rt, "settings/computers/grant/screen-recording");
    assert_eq!(fixture.settings_host().calls_of("computer-use:guide").len(), 1);
    assert!(rt.find("settings/computers/grant/screen-recording").is_none());
}

#[test]
fn a_paired_computer_reads_what_lives_there_off_the_ui_thread() {
    let fixture = FixtureSource::new();
    fixture.settings_host().hold("project:recent");
    let mut rt = computer(&fixture, HARBOR);
    assert!(tree(&rt).contains("Reading…"), "What lives there waits for both reads");
    assert!(rt.state.settings.pages.computers.about.is_none());
    fixture.settings_host().release("project:recent");
    rt.frame(1.0);
    let words = tree(&rt);
    assert!(!words.contains("Reading…"));
    assert!(words.contains("orbit, notes."), "{words}");
    press(&mut rt, "settings/computers/remove");
    fixture.settings_host().hold("computers:remove");
    press(&mut rt, "settings/computers/remove-confirm");
    assert!(!rt.accessibility_action("settings/computers/remove-cancel", rune::accesskit::Action::Click, None), "Cancel waits");
    assert_eq!(rt.state.settings.section, Section::Computer);
    fixture.settings_host().release("computers:remove");
    rt.frame(1.0);
    assert_eq!(rt.state.settings.section, Section::Devices);
}

#[test]
fn an_online_computer_shows_what_lives_there_and_its_update() {
    let fixture = FixtureSource::new();
    let mut rt = computer(&fixture, HARBOR);
    let words = tree(&rt);
    assert!(words.contains("Connected · Milagre 0.261.3 · paired"));
    assert!(words.contains("orbit, notes. Accounts and simulators stay on harbor."), "hidden Projects stay out");
    assert!(words.contains("Update available: v0.262.0"));
    press(&mut rt, "settings/computers/update-install");
    assert_eq!(fixture.settings_host().calls_of("app-update:install")[0].computer, HARBOR);
    assert!(tree(&rt).contains("Restarting…"));
    let follows = fixture.settings_host().calls_of("app-update:state").len();
    rt.frame(super::ticks::FOLLOW_EVERY + 0.1);
    assert_eq!(fixture.settings_host().calls_of("app-update:state").len(), follows + 1, "the restart is followed every 2 seconds");
    rt.frame(super::ticks::RESTART_GIVE_UP);
    assert!(tree(&rt).contains(&super::ticks::restart_lost("harbor")), "six minutes without coming back says so");
    press(&mut rt, &row_key("Auto update"));
    assert_eq!(fixture.settings_host().calls_of("app-update:auto:save")[0].args, json!([true]));
}

#[test]
fn an_offline_computer_says_when_it_was_seen_and_reads_nothing_there() {
    let fixture = FixtureSource::new();
    let rt = computer(&fixture, ATLAS);
    let words = tree(&rt);
    assert!(words.contains("atlas is offline"));
    assert!(words.contains("Last seen 2h ago."));
    assert!(words.contains("Offline, seen 2h ago"));
    assert!(fixture.settings_host().calls().iter().all(|call| call.computer != ATLAS), "nothing is asked of an offline computer");
    assert!(rt.find("settings/computers/update-check").is_none());
}

#[test]
fn rename_keeps_a_new_name_and_puts_back_an_empty_one() {
    let fixture = FixtureSource::new();
    let mut rt = computer(&fixture, HARBOR);
    rt.state.settings.pages.computers.name = rune::TextEdit::new("   ");
    rt.state.computer_rename();
    assert!(fixture.settings_host().calls_of("computers:rename").is_empty());
    assert_eq!(rt.state.settings.pages.computers.name.text, "harbor");
    rt.state.settings.pages.computers.name = rune::TextEdit::new("harbor studio");
    rt.state.computer_rename();
    assert_eq!(fixture.settings_host().calls_of("computers:rename")[0].args, json!([HARBOR, "harbor studio"]));
}

#[test]
fn remove_asks_first_then_unhides_and_opens_phone_and_sharing() {
    let fixture = FixtureSource::new();
    let mut rt = computer(&fixture, HARBOR);
    rt.state.sidebar_set_computer_hidden(HARBOR, true);
    press(&mut rt, "settings/computers/remove");
    assert!(fixture.settings_host().calls_of("computers:remove").is_empty());
    press(&mut rt, "settings/computers/remove-confirm");
    assert_eq!(fixture.settings_host().calls_of("computers:remove")[0].args, json!([HARBOR]));
    assert!(!rt.state.sidebar.prefs.hidden_computers.contains(HARBOR));
    assert_eq!(rt.state.settings.section, Section::Devices);
}

#[test]
fn words_match_main() {
    let mut view = ComputerView { state: "offline".into(), last_seen: Some(NOW - 3 * 60_000), ..ComputerView::default() };
    assert_eq!(route_line(&view, NOW), "Offline, seen 3 min ago");
    view.state = "refused".into();
    assert_eq!(route_line(&view, NOW), "Pair again with a new link.");
    assert_eq!(short_date(NOW), "Nov 11");
    assert_eq!(map::route_name(Some("lan"), Some("100.101.2.3"), None), "Tailscale");
    assert_eq!(map::route_name(Some("relay"), None, Some("wss://relay.example.com/path")), "relay.example.com");
}
