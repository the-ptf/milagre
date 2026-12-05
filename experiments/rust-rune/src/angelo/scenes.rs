//! Angelo's snapshot scenes: the empty thread, one with a sent message and its task, the board with a task in every
//! column, a card's Move or delete menu, the Routines tab, a task's Chat beside the page, and the answer queue above
//! the box on Angelo's own question, a Project pick with its context and a task Chat's approval.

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

fn open_task(s: &mut State, id: &str) {
    let key = s.angelo.snapshot.tasks.iter().find(|task| task.id == id).and_then(|task| s.task_chat_key(task));
    if let Some(key) = key {
        s.angelo_open_task(&key);
    }
}

pub fn pane(s: &mut State) {
    s.angelo.clock = Some(NOW);
    s.show_angelo();
    open_task(s, "t-74");
}

pub fn pane_why(s: &mut State) {
    pane(s);
    s.angelo.why = true;
    s.surfaces.open("angelo/pane/menu");
}

pub fn pane_reroute(s: &mut State) {
    pane(s);
    s.angelo.rerouting = true;
    s.surfaces.open("angelo/pane/menu");
}

fn queue_on(s: &mut State, id: Option<&str>) {
    s.angelo.clock = Some(NOW);
    s.show_angelo();
    s.angelo_send("Review today's PRs");
    let id = id
        .map(str::to_string)
        .or_else(|| s.angelo_cards().into_iter().find(|card| matches!(card.ask, Some(super::queue::Ask::Approval(_)))).map(|card| card.id));
    if let Some(id) = id {
        s.angelo_queue_focus(&id);
    }
}

pub fn queue(s: &mut State) {
    queue_on(s, Some("t-ask"));
}

pub fn queue_project(s: &mut State) {
    queue_on(s, Some("t-project"));
    s.angelo.queue.context = true;
}

pub fn queue_approval(s: &mut State) {
    queue_on(s, None);
}
