use serde_json::json;

use super::machines::{self, FleetComputer, MapState};
use crate::app::State;
use crate::data::LOCAL;
use crate::data::fixture::{FixtureSource, NOW};
use crate::logic::fleet::rules::Membership;
use crate::logic::fleet::{Access, Choice, Command, Role, Scope};
use crate::settings::devices::model::PairedDevice;

fn seeded(name: &str) -> (State, FixtureSource) {
    let fixture = FixtureSource::new();
    let mut state = State::on_fixture(fixture.clone());
    state.settings.clock = Some(NOW);
    fixture.settings_host().call(LOCAL, "fixture:fleet", json!([name])).unwrap();
    state.fleet_follow();
    state.fleet_follow();
    (state, fixture)
}

fn directory(state: &State) -> crate::logic::fleet::Snapshot {
    match state.settings.pages.fleet.membership() {
        Membership::Member { snapshot, .. } => snapshot,
        other => panic!("not a member: {}", other.status()),
    }
}

#[test]
fn the_switch_is_read_once_and_follows_the_hosts_push() {
    let fixture = FixtureSource::new();
    let mut state = State::on_fixture(fixture.clone());
    assert!(!state.fleet_enabled());
    state.fleet_follow();
    assert_eq!(fixture.settings_host().calls_of("fleet:setting").len(), 1);
    assert_eq!(fixture.settings_host().calls_of("fleet:setting")[0].args, json!([]));
    assert!(!state.fleet_enabled());
    state.fleet_save_enabled(true);
    assert_eq!(fixture.settings_host().calls_of("fleet:setting")[1].args, json!([true]));
    assert!(state.fleet_enabled());
    assert!(state.timers.pending("fleet/refresh"), "an enabled Fleet checks the directory on a timer");
    assert!(!state.fleet_follow(), "the push the save raised says what the answer already did");
    fixture.settings_host().call(LOCAL, "fleet:setting", json!([false])).unwrap();
    fixture.recorder().push_with("fleet:setting", json!(false));
    assert!(state.fleet_follow(), "a push from the host moves the switch");
    assert!(!state.fleet_enabled());
    state.fleet_save_enabled(true);
    state.fleet_save_enabled(false);
    assert!(!state.fleet_enabled());
    assert!(!state.timers.pending("fleet/refresh"));
    assert_eq!(state.settings.pages.fleet.membership, None);
}

#[test]
fn the_directory_is_read_through_fleet_command_and_the_members_are_known() {
    let (mut state, fixture) = seeded("requests");
    state.fleet_refresh();
    let calls = fixture.settings_host().calls_of("fleet:command");
    assert_eq!(calls.last().unwrap().args, json!([{ "op": "local" }]));
    assert_eq!(directory(&state).members.len(), 5);
    assert_eq!(state.fleet_request_count(), 2);
    assert!(state.fleet_replaces_pairing());
    assert!(
        fixture.settings_host().calls_of("fleet:command").iter().any(|call| call.args == json!([{ "op": "read" }])),
        "an unread directory is asked for"
    );
}

#[test]
fn a_member_who_cannot_approve_counts_no_requests() {
    let (mut state, _) = seeded("requests");
    state.fleet_refresh();
    state.settings.pages.fleet.membership = match state.settings.pages.fleet.membership() {
        Membership::Member { snapshot, mut me } => {
            me.role = Role::Member;
            Some(Membership::Member { snapshot, me })
        }
        other => Some(other),
    };
    assert_eq!(state.fleet_request_count(), 0);
}

#[test]
fn allow_and_deny_send_main_s_commands_and_mark_the_request_answered_here() {
    let (mut state, fixture) = seeded("requests");
    state.fleet_refresh();
    let snapshot = directory(&state);
    let (pad, laptop) = (snapshot.requests[0].clone(), snapshot.requests[1].clone());
    state.fleet_answer(
        &pad,
        true,
        &Choice { access: Access::Chats, computers: Scope::Some(vec!["fixture-member-mac".into()]) },
        |_, outcome| assert!(outcome.is_ok()),
    );
    let sent = fixture.settings_host().calls_of("fleet:command").into_iter().rev().find(|call| call.args[0]["op"] == "allow").unwrap();
    assert_eq!(sent.args[0]["scope"], json!(["fixture-member-mac"]));
    assert_eq!(sent.args[0]["role"], "member");
    state.fleet_answer(&laptop, false, &Choice::first(&snapshot.members[0]), |_, _| {});
    assert_eq!(fixture.settings_host().calls_of("fleet:command").last().unwrap().args[0]["op"], "deny");
    assert_eq!(directory(&state).requests.len(), 0);
    assert_eq!(directory(&state).members.len(), 6);
    assert!(state.settings.pages.fleet.answers.is_empty(), "answers given here raise no card about another computer");
}

#[test]
fn a_request_another_admin_answered_is_noted_for_a_card() {
    let (mut state, fixture) = seeded("requests");
    state.fleet_refresh();
    let id = directory(&state).requests[0].clone();
    let code = id.code.reveal().to_owned();
    fixture.settings_host().call(LOCAL, "fleet:command", json!([{ "op": "deny", "id": id.member.id, "code": code }])).unwrap();
    state.fleet_refresh();
    let answers = &state.settings.pages.fleet.answers;
    assert_eq!(answers.len(), 1);
    assert!(!answers[0].0.allowed);
    state.fleet_dismiss_answer(&id.member.id);
    assert!(state.settings.pages.fleet.answers.is_empty());
}

#[test]
fn a_failed_command_hands_the_hosts_reason_back_and_keeps_the_request_open_here() {
    let (mut state, fixture) = seeded("requests");
    state.fleet_refresh();
    fixture.settings_host().call(LOCAL, "fixture:fail-fleet", json!(["allow"])).unwrap();
    let request = directory(&state).requests[0].clone();
    let reason = std::rc::Rc::new(std::cell::RefCell::new(String::new()));
    let kept = reason.clone();
    state.fleet_answer(&request, true, &Choice::first(&directory(&state).members[0]), move |_, outcome| {
        *kept.borrow_mut() = outcome.unwrap_err()
    });
    assert_eq!(&*reason.borrow(), "The fixture refused allow.");
    assert_eq!(directory(&state).requests.len(), 2);
}

#[test]
fn join_create_leave_and_forget_move_the_membership() {
    let (mut state, _) = seeded("none");
    state.fleet_refresh();
    assert_eq!(state.settings.pages.fleet.membership().status(), "none");
    state.fleet_run(Command::join("not a link"), |_, outcome| assert_eq!(outcome.unwrap_err(), "Paste a Fleet invitation from Milagre."));
    state.fleet_run(Command::join("milagre://fleet?id=fixture&invite=fixture"), |_, outcome| assert!(outcome.is_ok()));
    assert_eq!(state.settings.pages.fleet.membership().status(), "pending");
    state.fleet_run(Command::forget(), |_, _| {});
    state.fleet_run(Command::create(), |_, _| {});
    assert_eq!(state.settings.pages.fleet.membership().status(), "member");
    state.fleet_run(Command::invite(), |_, outcome| {
        let state = outcome.unwrap();
        assert!(state.link.is_some() && state.until.is_some());
    });
    state.fleet_run(Command::leave(), |_, _| {});
    assert_eq!(state.settings.pages.fleet.membership().status(), "none");
}

#[test]
fn connecting_a_fleet_computer_turns_on_drive_other_computers() {
    let (mut state, fixture) = seeded("member");
    let done = std::rc::Rc::new(std::cell::Cell::new(false));
    let seen = done.clone();
    state.fleet_connect("fixture-member-harbor", move |_, outcome| seen.set(outcome.is_ok()));
    assert!(done.get());
    assert_eq!(fixture.settings_host().calls_of("fleet:connect")[0].args, json!(["fixture-member-harbor"]));
    assert!(state.settings.store.other_computers);
    let failed = std::rc::Rc::new(std::cell::RefCell::new(String::new()));
    let kept = failed.clone();
    state.fleet_connect("fixture-member-atlas", move |_, outcome| *kept.borrow_mut() = outcome.unwrap_err());
    assert_eq!(&*failed.borrow(), "atlas isn't reachable right now.");
}

fn computers(state: &State) -> Vec<FleetComputer> {
    FleetComputer::read_list(&state.settings_call(LOCAL, "computers:list", json!([])).unwrap())
}

fn devices(state: &State) -> Vec<PairedDevice> {
    PairedDevice::read_list(&state.settings_call(LOCAL, "devices:list", json!([])).unwrap())
}

#[test]
fn members_are_machines_with_their_route_state_and_what_they_can_reach() {
    let (mut state, _) = seeded("requests");
    state.fleet_refresh();
    let snapshot = directory(&state);
    let all = machines::machines(&snapshot, &computers(&state), &devices(&state), NOW, None);
    let by = |id: &str| all.iter().find(|machine| machine.id == id).unwrap_or_else(|| panic!("{id}"));
    assert_eq!(all[0].id, "request:fixture-request-pad", "requests come first");
    assert_eq!(by("request:fixture-request-pad").state, MapState::Waiting);
    let harbor = by("member:fixture-member-harbor");
    assert_eq!((harbor.state, harbor.route.as_str(), harbor.detail.as_str()), (MapState::Active, "LAN", "Two-way"));
    assert_eq!(harbor.computer_id.as_deref(), Some("harbor-studio"));
    let atlas = by("member:fixture-member-atlas");
    assert_eq!(atlas.state, MapState::Offline);
    let iphone = by("member:fixture-member-iphone");
    assert_eq!((iphone.state, iphone.detail.as_str()), (MapState::Active, "Chats only · active now"));
    assert_eq!(iphone.access.as_deref(), Some("Chats only"));
    assert!(iphone.device_key.is_some(), "a member also paired directly keeps its pairing to remove");
    let ipad = by("member:fixture-member-ipad");
    assert_eq!((ipad.state, ipad.route.as_str()), (MapState::Standby, "Not connected"));
    assert!(!ipad.related, "an iPad that reaches only harbor has nothing to do with this computer");
    assert!(all.iter().all(|machine| machine.id != "member:fixture-member-mac"), "this computer is the hub");
}

#[test]
fn a_computer_that_refused_this_one_reads_as_access_removed() {
    let (mut state, _) = seeded("member");
    state.fleet_refresh();
    let snapshot = directory(&state);
    let mut paired = computers(&state);
    for computer in &mut paired {
        if computer.view.id == "harbor-studio" {
            computer.view.state = "refused".into();
        }
    }
    let all = machines::machines(&snapshot, &paired, &devices(&state), NOW, None);
    assert_eq!(all.iter().find(|m| m.id == "member:fixture-member-harbor").unwrap().state, MapState::Degraded);
}

#[test]
fn what_is_paired_directly_stays_beside_the_fleet_until_a_member_takes_its_place() {
    let (mut state, _) = seeded("member");
    state.fleet_refresh();
    let snapshot = directory(&state);
    let mut paired = computers(&state);
    paired.push(FleetComputer {
        host_id: "fixture-host-old".into(),
        view: crate::settings::computers::model::ComputerView {
            id: "old-mac".into(),
            name: "old-mac".into(),
            state: "offline".into(),
            ..Default::default()
        },
    });
    let (computers_left, devices_left) = machines::direct_pairings(&snapshot, &paired, &devices(&state));
    assert_eq!(computers_left.iter().map(|c| c.id.as_str()).collect::<Vec<_>>(), ["old-mac"]);
    assert!(devices_left.iter().all(|d| d.key != "fixture-iphone"));
    let all = machines::machines(&snapshot, &paired, &devices(&state), NOW, None);
    let direct = all.iter().find(|machine| machine.id == "computer:old-mac").unwrap();
    assert_eq!((direct.computer_id.as_deref(), direct.access.as_deref()), (Some("old-mac"), Some("Paired directly")));
    assert_eq!(machines::ghosts().len(), 2);
}
