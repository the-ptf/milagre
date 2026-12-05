//! Angelo's snapshot scenes: the empty thread, one with a sent message and its task, the board with a task in every
//! column, a card's Move or delete menu, the Routines tab, a task's Chat beside the page, and the answer queue above
//! the box on Angelo's own question, a Project pick with its context and a task Chat's approval; the sidebar row's
//! waiting panel, the quick box, and Review for me's note on its way to the row and landing on it.

use rune::TextEdit;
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

/// Where the fixture's window lays out the sidebar row and its mascot.
const ROW: [f32; 4] = [18.0, 50.0, 212.0, 32.0];
const ROW_MASCOT: [f32; 4] = [26.0, 56.0, 20.0, 20.0];

pub fn row_waiting(s: &mut State) {
    s.angelo.clock = Some(NOW);
    s.show_angelo();
    s.angelo.row_rect = Some(ROW);
    s.angelo.row_right = ROW[0] + ROW[2] + 6.0;
    s.angelo.waiting = true;
    s.angelo_queue_focus("t-ask");
}

pub fn quick(s: &mut State) {
    s.angelo.clock = Some(NOW);
    s.show_angelo();
    let mut quick = super::quick::Quick { edit: TextEdit::new("Bump the parser to 2.4 in orbit".to_string()), ..Default::default() };
    quick.edit.focused = true;
    s.angelo.quick = Some(quick);
}

fn review_flight_at(s: &mut State, at: f64) {
    crate::pull_requests::scenes::pin(s);
    s.angelo.flight = Some(super::flight::Flight {
        id: "t-review".into(),
        text: "#88 Plan picker for the onboarding flow".into(),
        from: [264.0, 172.0, 320.0, super::flight::NOTE_HEIGHT],
        bot: ROW_MASCOT,
        rest: Some(ROW_MASCOT),
        to: ROW,
        started: 0.0,
        now: at,
        scale: 1.0,
    });
}

pub fn review_flight(s: &mut State) {
    review_flight_at(s, 1.1);
}

pub fn review_flight_land(s: &mut State) {
    review_flight_at(s, 1.56);
}
