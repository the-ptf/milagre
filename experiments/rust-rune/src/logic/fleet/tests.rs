use std::collections::BTreeSet;

use serde_json::json;

use super::rules::*;
use super::*;
use crate::logic::copy::source::shared;

fn identity(id: &str, kind: Kind) -> Identity {
    Identity { id: id.into(), name: id.into(), key: Secret::new(format!("key-{id}")), last_seen: None, kind, host: None }
}

fn member(id: &str, patch: impl FnOnce(&mut Member)) -> Member {
    let mut member = Member { identity: identity(id, Kind::Computer), role: Role::Member, access: Access::Full, scope: Scope::All };
    patch(&mut member);
    member
}

fn request(id: &str, until: i64) -> Request {
    let mut who = identity(id, Kind::Phone);
    who.name = format!("{id}'s iPhone");
    Request { member: who, code: Secret::new("482913"), until }
}

fn snapshot(members: Vec<Member>, requests: Vec<Request>) -> Snapshot {
    Snapshot { me: "mbp".into(), revision: 4, members, requests }
}

fn state(directory: Option<Directory>) -> FleetState {
    FleetState { fleet: Some(Secret::new("fixture-fleet")), directory, ..FleetState::default() }
}

#[test]
fn membership_tells_no_fleet_a_pending_join_an_unavailable_directory_and_a_member_apart() {
    assert_eq!(Membership::of(None).status(), "none");
    assert_eq!(Membership::of(Some(&FleetState::default())).status(), "none");
    let pending = Membership::of(Some(&state(Some(Directory::Pending { code: Secret::new("651208"), until: 9 }))));
    assert_eq!(pending, Membership::Pending { code: Secret::new("651208"), until: 9 });
    assert_eq!(Membership::of(Some(&state(None))).status(), "unavailable");
    let joined = Membership::of(Some(&state(Some(Directory::Snapshot(snapshot(vec![member("mbp", |m| m.role = Role::Admin)], vec![]))))));
    assert_eq!(joined.status(), "member");
    let stranger = Membership::of(Some(&state(Some(Directory::Snapshot(snapshot(vec![member("other", |_| {})], vec![]))))));
    assert_eq!(stranger.status(), "unavailable");
}

#[test]
fn all_computers_toggles_every_computer_at_once_and_keeps_computers_that_join_later() {
    let ids: Vec<String> = ["mbp", "studio", "mini"].map(String::from).to_vec();
    let some = |names: &[&str]| Scope::Some(names.iter().map(|name| name.to_string()).collect());
    assert_eq!(toggle_all(&Scope::All), some(&[]));
    assert_eq!(toggle_all(&some(&[])), Scope::All);
    assert_eq!(toggle_all(&some(&["studio"])), Scope::All);
    assert_eq!(toggle_computer(&Scope::All, "studio", &ids), some(&["mbp", "mini"]));
    assert_eq!(toggle_computer(&some(&["mbp"]), "mini", &ids), some(&["mbp", "mini"]));
    assert_eq!(toggle_computer(&some(&["mbp", "mini"]), "mbp", &ids), some(&["mini"]));
    assert!(can_allow(&Scope::All) && can_allow(&some(&["mini"])) && !can_allow(&some(&[])));
    let options: Vec<ComputerOption> =
        ids.iter().map(|id| ComputerOption { id: id.clone(), name: if id == "mbp" { "Harbor Pro".into() } else { id.clone() } }).collect();
    assert_eq!(choice_label(&Scope::All, &options), "All computers");
    assert_eq!(choice_label(&some(&["mbp"]), &options), "Harbor Pro");
    assert_eq!(choice_label(&some(&["mbp", "mini"]), &options), "2 computers");
    assert_eq!(choice_label(&some(&[]), &options), "No computers");
}

#[test]
fn the_requests_choices_become_the_fleet_allow_and_deny_commands() {
    let ana = request("ana", 0);
    let all = Command::allow(&ana, &Choice { access: Access::Chats, computers: Scope::All });
    assert_eq!(all.json(), &json!({ "op": "allow", "id": "ana", "code": "482913", "access": "chats", "scope": "all", "role": "member" }));
    let studio = Command::allow(&ana, &Choice { access: Access::Full, computers: Scope::Some(vec!["studio".into()]) });
    assert_eq!(studio.json()["scope"], json!(["studio"]));
    assert_eq!(Command::deny(&ana).json(), &json!({ "op": "deny", "id": "ana", "code": "482913" }));
    assert_eq!(
        Command::edit("ana", 4, Access::Chats, &Scope::All, Role::Approver).json(),
        &json!({ "op": "edit", "id": "ana", "revision": 4, "access": "chats", "scope": "all", "role": "approver" })
    );
    assert_eq!(Command::exclude(&["/work/api".into()]).json(), &json!({ "op": "exclude", "excluded": ["/work/api"] }));
    assert_eq!(Command::migrate(&["k".into()]).json(), &json!({ "op": "migrate", "keys": ["k"] }));
    assert_eq!(Command::join("milagre://fleet?id=x&invite=y").json()["link"], "milagre://fleet?id=x&invite=y");
}

#[test]
fn the_countdown_reads_m_ss_and_turns_low_under_a_minute() {
    let ten = countdown(10 * 60_000, 0);
    assert_eq!((ten.text.as_str(), ten.low, ten.expired), ("10:00 left", false, false));
    let low = countdown(59_000, 0);
    assert_eq!((low.text.as_str(), low.low, low.expired), ("0:59 left", true, false));
    assert!(countdown(0, 1).expired);
    assert_eq!(clock(1), "0:01");
}

#[test]
fn seen_lines_follow_main() {
    assert_eq!(seen_line(None, 0), "Not seen yet");
    assert_eq!(seen_line(Some(1_000_000), 1_060_000), "Seen just now");
    assert_eq!(seen_line(Some(1), 5 * 60_000), "Seen 4 min ago");
    assert_eq!(seen_line(Some(1), 3 * 3_600_000), "Seen 2 h ago");
    assert_eq!(seen_line(Some(1), 3 * 86_400_000), "Seen 2 d ago");
}

#[test]
fn a_request_gone_from_the_directory_was_answered_elsewhere() {
    let (ana, air, old) = (request("ana", 10_000), request("air", 10_000), request("old", 5));
    let now = snapshot(vec![member("mbp", |_| {}), member("ana", |m| m.access = Access::Chats)], vec![]);
    let answers = answered_elsewhere(&[ana.clone(), air, old], &now, &BTreeSet::new(), 100);
    let outcome: Vec<(&str, bool)> = answers.iter().map(|a| (a.request.member.id.as_str(), a.allowed)).collect();
    assert_eq!(outcome, [("ana", true), ("air", false)]);
    assert_eq!(answered_title(&answers[0]), "Allowed on another computer");
    assert_eq!(answered_title(&answers[1]), "Denied on another computer");
    assert_eq!(answered_detail(&answers[0]), "ana's iPhone · Chats only. Nothing to do here.");
    assert_eq!(answered_detail(&answers[1]), "air's iPhone. Nothing to do here.");
    let here: BTreeSet<String> = ["ana".to_string()].into();
    assert!(answered_elsewhere(std::slice::from_ref(&ana), &now, &here, 100).is_empty());
    assert!(
        answered_elsewhere(std::slice::from_ref(&ana), &snapshot(vec![member("mbp", |_| {})], vec![ana.clone()]), &BTreeSet::new(), 100)
            .is_empty()
    );
}

#[test]
fn the_admins_line_counts_members_and_names_the_admins_you_first() {
    let admin = |m: &mut Member| m.role = Role::Admin;
    assert_eq!(admins_line(&snapshot(vec![member("mbp", admin)], vec![])), "1 member · you are the admin");
    let marcos = member("marcos", |m| {
        m.role = Role::Admin;
        m.identity.name = "Marcos".into();
    });
    assert_eq!(
        admins_line(&snapshot(vec![member("mbp", admin), marcos, member("x", |_| {})], vec![])),
        "3 members · you and Marcos are admins"
    );
    assert_eq!(admins_line(&snapshot(vec![member("mbp", |_| {}), member("x", |_| {})], vec![])), "2 members");
}

#[test]
fn what_a_member_can_hand_out_follows_its_own_access() {
    let wide = member("mbp", |_| {});
    let narrow = member("air", |m| {
        m.access = Access::Chats;
        m.scope = Scope::Some(vec!["studio".into()]);
    });
    assert_eq!(access_options_for(&wide).len(), 2);
    assert_eq!(access_options_for(&narrow).len(), 1);
    assert!(can_choose_all(&wide) && !can_choose_all(&narrow));
    let shared = snapshot(vec![wide.clone(), member("studio", |_| {}), member("mini", |_| {})], vec![]);
    assert_eq!(computer_options(&shared, &wide).len(), 3);
    assert_eq!(computer_options(&shared, &narrow), [ComputerOption { id: "studio".into(), name: "studio".into() }]);
}

#[test]
fn a_directory_answer_reads_into_the_fleet_state_without_printing_a_secret() {
    let reply = json!({
        "fleet": "fixture-fleet-id",
        "snapshot": {
            "me": "mbp",
            "revision": 4,
            "members": [
                { "id": "mbp", "name": "Harbor", "key": "fixture-key-mbp", "kind": "computer", "host": { "hostId": "h-mbp", "url": "wss://relay.example.com" },
                  "role": "admin", "access": "full", "scope": "all", "lastSeen": 5 },
                { "id": "ana", "name": "Ana's iPhone", "key": "fixture-key-ana", "kind": "phone", "host": null,
                  "role": "member", "access": "chats", "scope": ["mbp"] },
            ],
            "requests": [{ "member": { "id": "pad", "name": "Pad", "key": "fixture-key-pad", "kind": "phone", "host": null }, "code": "123456", "until": 99 }],
        },
        "checked": 7,
        "excluded": ["/work/api"],
        "migrated": [],
        "link": "milagre://fleet?id=fixture&invite=fixture-invite",
        "until": 1000,
    });
    let state = FleetState::read(&reply);
    let Some(Directory::Snapshot(snapshot)) = &state.directory else { panic!("no snapshot") };
    assert_eq!(snapshot.members.len(), 2);
    assert_eq!(snapshot.members[0].identity.host.as_deref(), Some("h-mbp"));
    assert_eq!(snapshot.members[1].scope, Scope::Some(vec!["mbp".into()]));
    assert!(!snapshot.members[0].can_reach(&snapshot.members[0]));
    assert!(snapshot.members[1].can_reach(&snapshot.members[0]));
    assert_eq!(snapshot.requests[0].code.reveal(), "123456");
    assert_eq!(state.excluded, ["/work/api"]);
    let printed = format!("{state:?} {:?} {:?}", snapshot.requests, snapshot.members);
    for secret in ["fixture-key", "123456", "fixture-invite", "fixture-fleet-id"] {
        assert!(!printed.contains(secret), "{secret} reached a Debug output");
    }
    let pending = FleetState::read(&json!({ "fleet": "f", "snapshot": { "pending": true, "code": "651208", "until": 9 } }));
    assert_eq!(pending.directory, Some(Directory::Pending { code: Secret::new("651208"), until: 9 }));
    assert!(!format!("{pending:?}").contains("651208"));
    assert!(!format!("{:?}", Command::join("milagre://fleet?id=x&invite=secret")).contains("secret"));
}

#[test]
fn copy_matches_packages_shared() {
    let Some(source) = shared("fleet-devices.ts") else { return };
    for text in [
        ALL_COMPUTERS,
        ALL_COMPUTERS_DETAIL,
        CODE_CAPTION,
        "Chats only",
        "Full control",
        "Use Chats in the shared Projects",
        "Also files, uploads and new worktrees",
        "Allowed on another computer",
        "Denied on another computer",
        "Not seen yet",
        "Seen just now",
        "No computers",
        "are the admin",
        "is the admin",
        "are admins",
        "Nothing to do here.",
    ] {
        assert!(source.contains(&format!("\"{text}\"")) || source.contains(text), "`{text}` is not in fleet-devices.ts");
    }
    assert!(source.contains("FLEET_ARM_MS = 500") && source.contains("FLEET_ANSWERED_MS = 3000"));
    assert_eq!((ARM_SECONDS, ANSWERED_SECONDS), (0.5, 3.0));
    let fleet = shared("fleet.mjs").unwrap_or_default();
    assert!(fleet.contains("FLEET_INVITE_MS = 10 * 60 * 1000"));
    assert_eq!(INVITE_MS, 600_000);
}
