use rune::Runtime;
use serde_json::json;

use super::actions::Dialog;
use crate::app::State;
use crate::data::LOCAL;
use crate::data::fixture::{FixtureSource, NOW};
use crate::settings::nav::Section;
use crate::settings::testing::*;

fn page(name: &str) -> (Runtime<State>, FixtureSource) {
    let fixture = FixtureSource::new();
    let mut state = State::on_fixture(fixture.clone());
    state.settings.clock = Some(NOW);
    fixture.settings_host().call(LOCAL, "fixture:fleet", json!([name])).unwrap();
    let mut rt = draw(state, true);
    rt.state.fleet_save_enabled(true);
    rt.state.open_settings(Some(Section::Fleet));
    for _ in 0..4 {
        redraw(&mut rt);
        rt.frame(1.0);
    }
    (rt, fixture)
}

#[test]
fn with_fleet_off_the_page_says_where_to_turn_it_on() {
    let fixture = FixtureSource::new();
    let mut state = State::on_fixture(fixture);
    state.open_settings(Some(Section::Fleet));
    let rt = draw(state, true);
    assert!(rt.find("settings/fleet/off").is_some());
    assert!(!tree(&rt).contains("Fleet · "));
}

#[test]
fn a_member_sees_the_devices_the_chip_and_the_fleet_card_and_the_nav_replaces_phone_and_sharing() {
    let (rt, _) = page("member");
    assert!(rt.find("settings/fleet/role").is_some());
    assert!(rt.find("settings/fleet/card").is_some());
    assert!(rt.find("settings/fleet/map/member:fixture-member-harbor").is_some());
    assert!(rt.find("settings/nav/fleet").is_some());
    assert!(rt.find("settings/nav/devices").is_none(), "Phone & sharing is replaced");
    assert!(rt.find("settings/nav/this-mac").is_none(), "This Mac is replaced");
}

#[test]
fn the_nav_row_counts_the_requests_waiting() {
    let (rt, _) = page("requests");
    assert!(rt.find("settings/nav/fleet/count").is_some());
    assert_eq!(rt.state.fleet_request_count(), 2);
}

#[test]
fn add_device_asks_the_host_for_an_invitation_and_draws_its_code_and_closes_when_a_request_arrives() {
    let (mut rt, fixture) = page("member");
    press(&mut rt, "settings/fleet/add");
    redraw(&mut rt);
    assert!(fixture.settings_host().calls_of("fleet:command").iter().any(|call| call.args == json!([{ "op": "invite" }])));
    assert!(rt.find("settings/fleet/invite-qr").is_some());
    assert!(rt.find("settings/fleet/invite-left").is_some());
    assert!(!format!("{:?}", rt.state.settings.pages.fleet).contains("fixture-invite"), "the invitation stays out of Debug output");
    fixture.settings_host().call(LOCAL, "fixture:fleet", json!(["requests"])).unwrap();
    rt.state.fleet_refresh();
    for _ in 0..3 {
        rt.frame(1.0);
    }
    assert_eq!(rt.state.settings.pages.fleet.page.dialog, None);
}

#[test]
fn join_takes_only_an_invitation_link_and_sends_it() {
    let (mut rt, fixture) = page("none");
    press(&mut rt, "settings/fleet/join");
    redraw(&mut rt);
    type_into(&mut rt, "settings/fleet/link", "https://example.com");
    redraw(&mut rt);
    rt.state.fleet_join();
    assert!(fixture.settings_host().calls_of("fleet:command").iter().all(|call| call.args[0]["op"] != "join"));
    rt.state.fleet_paste("milagre://fleet?id=fixture-fleet-id&invite=fixture-invite-1");
    rt.state.fleet_join();
    let join = fixture.settings_host().calls_of("fleet:command").into_iter().find(|call| call.args[0]["op"] == "join").unwrap();
    assert_eq!(join.args[0]["link"], "milagre://fleet?id=fixture-fleet-id&invite=fixture-invite-1");
    assert!(!format!("{:?}", rt.state.settings.pages.fleet.page).contains("fixture-invite"));
}

#[test]
fn a_removed_device_leaves_the_page_and_comes_back_on_undo() {
    let (mut rt, fixture) = page("member");
    let harbor = rt.state.fleet_machines().into_iter().find(|m| m.id == "member:fixture-member-iphone").unwrap();
    assert!(rt.state.fleet_can_remove(&harbor));
    rt.state.fleet_remove(&harbor);
    rt.frame(1.0);
    assert!(!rt.state.fleet_machines().iter().any(|m| m.id == harbor.id));
    let toast = rt.state.settings.pages.fleet.page.pending[0].toast;
    rt.state.fleet_undo_toast(toast);
    assert!(rt.state.fleet_machines().iter().any(|m| m.id == harbor.id));
    assert!(fixture.settings_host().calls_of("fleet:command").iter().all(|call| call.args[0]["op"] != "remove"));
}

#[test]
fn change_access_sends_the_edit_with_the_revision_it_read() {
    let (mut rt, fixture) = page("member");
    rt.state.fleet_open(Dialog::Access("fixture-member-harbor".into()));
    rt.state.settings.pages.fleet.page.form.as_mut().unwrap().access = crate::logic::fleet::Access::Chats;
    rt.state.fleet_save_access();
    let edit = fixture.settings_host().calls_of("fleet:command").into_iter().find(|call| call.args[0]["op"] == "edit").unwrap();
    assert_eq!(edit.args[0]["id"], "fixture-member-harbor");
    assert_eq!(edit.args[0]["access"], "chats");
    assert!(edit.args[0]["revision"].is_i64());
}

#[test]
fn leave_sends_leave_and_closes() {
    let (mut rt, fixture) = page("member");
    rt.state.fleet_open(Dialog::Leave);
    rt.state.fleet_leave();
    assert!(fixture.settings_host().calls_of("fleet:command").iter().any(|call| call.args[0]["op"] == "leave"));
}

#[test]
fn search_finds_fleet_rows_only_while_fleet_is_on() {
    let (rt, _) = page("member");
    let hits = rt.state.settings_hits();
    assert!(hits.is_empty());
    let found = super::entries(&rt.state, crate::settings::search::entries("This Mac", &[], &[]));
    assert!(found.iter().any(|e| e.title == "Shared with your fleet" && e.page == Section::Fleet));
    assert!(!found.iter().any(|e| e.title == "Add computer" && e.page != Section::Experimental));
    assert!(found.iter().any(|e| e.title == "Drive other computers" && e.page == Section::Fleet));
    let off = FixtureSource::new();
    let state = State::on_fixture(off);
    let found = super::entries(&state, crate::settings::search::entries("This Mac", &[], &[]));
    assert!(!found.iter().any(|e| e.page == Section::Fleet));
}

#[test]
fn every_project_is_shared_by_default_and_unticking_one_sends_the_exclusion() {
    let (mut rt, fixture) = page("member");
    let projects = rt.state.settings_projects();
    assert!(!projects.is_empty());
    let first = projects[0].path.to_string();
    assert!(rt.state.settings.pages.fleet.state.as_ref().unwrap().excluded.is_empty());
    assert!(rt.find(&format!("settings/fleet/share/{first}")).is_some());
    rt.state.fleet_share(&first, false);
    let sent = fixture.settings_host().calls_of("fleet:command").into_iter().rev().find(|call| call.args[0]["op"] == "exclude").unwrap();
    assert_eq!(sent.args[0]["excluded"], json!([first.clone()]));
    assert_eq!(rt.state.settings.pages.fleet.state.as_ref().unwrap().excluded, vec![first.clone()]);
    rt.state.fleet_share(&first, true);
    let sent = fixture.settings_host().calls_of("fleet:command").into_iter().rev().find(|call| call.args[0]["op"] == "exclude").unwrap();
    assert_eq!(sent.args[0]["excluded"], json!([]));
}

#[test]
fn pairings_that_are_fleet_members_can_move_onto_fleet_access() {
    let (mut rt, fixture) = page("member");
    let devices = rt.state.settings.pages.fleet.page.devices.clone();
    let keys: Vec<String> = devices.iter().map(|d| d.key.clone()).collect();
    rt.state.settings.pages.fleet.page.review = keys.clone();
    rt.state.fleet_migrate();
    let sent = fixture.settings_host().calls_of("fleet:command").into_iter().rev().find(|call| call.args[0]["op"] == "migrate").unwrap();
    assert_eq!(sent.args[0]["keys"], json!(keys));
    assert!(rt.state.settings.pages.fleet.page.review.is_empty());
}

#[test]
fn the_cards_arm_after_half_a_second_and_allow_sends_the_chosen_access() {
    let (mut rt, fixture) = page("requests");
    let items = rt.state.fleet_items();
    assert_eq!(items.len(), 2);
    assert_eq!(items[0].id, "fleet:fixture-request-pad");
    redraw(&mut rt);
    assert!(rt.find("settings/fleet/card/fleet:fixture-request-pad").is_some());
    rt.frame(0.6);
    assert!(rt.state.settings.pages.fleet.cards_armed());
    redraw(&mut rt);
    for key in ["settings/fleet/card/fleet:fixture-request-pad/access/full", "settings/fleet/allow"] {
        let (x, y) = rt.find(key).expect("drawn");
        rt.pointer_down(x, y);
        rt.pointer_up(x, y);
        rt.frame(1.0);
        redraw(&mut rt);
        assert!(rt.state.settings.open, "a press on a card leaves Settings open");
    }
    let allow = fixture.settings_host().calls_of("fleet:command").into_iter().find(|call| call.args[0]["op"] == "allow").unwrap();
    assert_eq!(allow.args[0]["id"], "fixture-request-pad");
    assert_eq!(allow.args[0]["access"], "full");
    assert_eq!(allow.args[0]["role"], "member");
    assert_eq!(rt.state.fleet_items().len(), 1);
}

#[test]
fn later_puts_a_card_away_until_the_page_asks_for_it() {
    let (mut rt, _) = page("requests");
    rt.state.fleet_later("fleet:fixture-request-pad");
    assert_eq!(rt.state.fleet_items().len(), 1);
    let machine = rt.state.fleet_machines().into_iter().find(|m| m.id == "request:fixture-request-pad").unwrap();
    rt.state.fleet_show_request(&machine);
    assert_eq!(rt.state.fleet_items()[0].id, "fleet:fixture-request-pad");
}

#[test]
fn phones_waiting_for_allow_get_cards_and_a_dialog_while_fleet_is_off() {
    let (mut rt, fixture) = page("member");
    fixture.settings_host().call(LOCAL, "fixture:devices-pending", json!(["both"])).unwrap();
    rt.state.settings.pages.fleet.cards.started = false;
    rt.state.fleet_pending_follow();
    for _ in 0..3 {
        rt.frame(1.0);
    }
    assert_eq!(rt.state.fleet_items().len(), 2);
    rt.frame(0.6);
    let direct = rt.state.fleet_items()[0].clone();
    rt.state.fleet_card_answer_for_test(&direct, true);
    assert_eq!(fixture.settings_host().calls_of("devices:allow")[0].args, json!(["fixture-pending-phone"]));
    assert_eq!(rt.state.fleet_items().len(), 1);

    let off = FixtureSource::new();
    off.settings_host().call(LOCAL, "fixture:devices-pending", json!(["phone"])).unwrap();
    let mut state = State::on_fixture(off.clone());
    state.fleet_pending_follow();
    let mut rt = draw(state, true);
    for _ in 0..3 {
        rt.frame(1.0);
    }
    assert!(rt.find("settings/fleet/prompt").is_some());
    assert!(rt.find("settings/fleet/prompt-code").is_some());
}

#[test]
fn the_map_draws_the_related_devices_ghosts_before_a_fleet_and_a_card_opens_its_actions() {
    let (mut rt, _) = page("member");
    assert!(rt.find("settings/fleet/map/hub").is_some());
    assert!(rt.find("settings/fleet/map/member:fixture-member-harbor").is_some());
    assert!(
        rt.find("settings/fleet/map/member:fixture-member-ipad").is_none(),
        "a device that doesn't reach this computer isn't on the map"
    );
    let (x, y) = rt.find("settings/fleet/map/member:fixture-member-harbor").unwrap();
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(1.0);
    redraw(&mut rt);
    assert!(rt.find("settings/fleet/access/member:fixture-member-harbor").is_some(), "Change access is offered to an admin");
    assert!(rt.find("settings/fleet/remove/member:fixture-member-harbor").is_some());

    let (rt, _) = page("none");
    assert!(rt.find("settings/fleet/map/ghost:phone").is_some());
    assert!(rt.find("settings/fleet/map/search").is_none());
}

#[test]
fn the_list_view_is_the_other_half_of_the_switch() {
    let (mut rt, _) = page("member");
    assert!(rt.find("settings/fleet/devices").is_none());
    press(&mut rt, "settings/fleet/view/1");
    redraw(&mut rt);
    assert!(rt.find("settings/fleet/devices").is_some());
    assert!(rt.find("settings/fleet/map").is_none());
}
