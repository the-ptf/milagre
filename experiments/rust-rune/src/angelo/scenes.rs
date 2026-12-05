//! Angelo's snapshot scenes: the empty thread, one with a sent message and its task, the board with a task in every
//! column, a card's Move or delete menu, and the Routines tab.

use serde_json::json;

use super::View;
use crate::app::State;
use crate::data::LOCAL;
use crate::data::fixture::NOW;

pub fn empty(s: &mut State) {
    s.show_angelo();
}

pub fn thread(s: &mut State) {
    s.show_angelo();
    s.angelo_send("Review today's PRs");
}

pub fn board(s: &mut State) {
    s.angelo.clock = Some(NOW);
    s.settings_request("angelo/scene", LOCAL, "orchestrator:settings:save", json!([{ "boardHidden": false }]), |_, _| {});
    s.show_angelo();
    s.angelo_show_view(View::Board);
}

pub fn board_menu(s: &mut State) {
    board(s);
    s.surfaces.open("angelo/card-menu/t-71");
}

pub fn routines(s: &mut State) {
    s.angelo.clock = Some(NOW);
    s.show_angelo();
    s.angelo_show_view(View::Routines);
}
