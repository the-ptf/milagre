//! The Devices page's snapshot scenes.

use serde_json::json;

use super::actions::Dialog;
use crate::app::State;
use crate::data::LOCAL;
use crate::settings::nav::Section;

fn open(s: &mut State, fleet: &str) {
    s.settings.clock = Some(crate::data::fixture::NOW);
    let _ = s.settings_call(LOCAL, "fixture:fleet", json!([fleet]));
    s.fleet_save_enabled(true);
    crate::settings::scenes::open(s, Section::Fleet);
}

pub fn member(s: &mut State) {
    open(s, "member");
}

pub fn requests(s: &mut State) {
    open(s, "requests");
}

pub fn none(s: &mut State) {
    open(s, "none");
}

pub fn pending(s: &mut State) {
    open(s, "pending");
}

pub fn unavailable(s: &mut State) {
    open(s, "unavailable");
}

pub fn off(s: &mut State) {
    crate::settings::scenes::open(s, Section::Fleet);
}

pub fn add(s: &mut State) {
    open(s, "member");
    s.fleet_open(Dialog::Add);
}

pub fn join(s: &mut State) {
    open(s, "none");
    s.fleet_open(Dialog::Join);
}

pub fn access(s: &mut State) {
    open(s, "member");
    s.fleet_open(Dialog::Access("fixture-member-harbor".into()));
}

pub fn leave(s: &mut State) {
    open(s, "member");
    s.fleet_open(Dialog::Leave);
}

pub fn direct(s: &mut State) {
    open(s, "member");
    let _ = s.settings_call(LOCAL, "fixture:devices-pending", json!(["both"]));
    s.settings.pages.fleet.cards.started = false;
    s.fleet_pending_follow();
}

pub fn prompt(s: &mut State) {
    let _ = s.settings_call(LOCAL, "fixture:devices-pending", json!(["phone"]));
    s.fleet_pending_follow();
}

pub fn answered(s: &mut State) {
    open(s, "requests");
    let request = s.settings.pages.fleet.membership().member().map(|(snapshot, _)| snapshot.requests[0].clone());
    if let Some(request) = request {
        let _ = s.settings_call(LOCAL, "fleet:command", json!([{ "op": "deny", "id": request.member.id, "code": request.code.reveal() }]));
        s.fleet_refresh();
    }
}

pub fn list(s: &mut State) {
    open(s, "requests");
    s.settings_change(|store| store.computers_view = "list".into());
}

pub fn map_ghosts(s: &mut State) {
    open(s, "none");
}

pub fn popover(s: &mut State) {
    open(s, "member");
    s.settings.surfaces.open("settings/fleet/map/member:fixture-member-harbor");
}
