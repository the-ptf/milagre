//! Angelo's snapshot scenes: the empty thread, one with a sent message and its task, the board with a task in every
//! column, a card's Move or delete menu, the Routines tab, a task's Chat beside the page, and the answer queue above
//! the box on Angelo's own question, a Project pick with its context and a task Chat's approval; the sidebar row's
//! waiting panel, the quick box, and Review for me's note on its way to the row and landing on it.

use rune::TextEdit;
use serde_json::json;

use super::View;
use crate::app::State;
use crate::data::LOCAL;
use crate::data::fixture::{FixtureSource, NOW};

pub fn empty(s: &mut State) {
    s.show_angelo();
}

pub fn thread(s: &mut State) {
    let fixture = FixtureSource::new();
    fixture.settings_host().seed_angelo_thread();
    *s = State::on_fixture(fixture);
    s.angelo.clock = Some(NOW);
    s.show_angelo();
    s.angelo_queue_hide();
}

pub fn thread_prompt(s: &mut State) {
    thread(s);
    s.angelo.expanded.insert("angelo/message/trail-brief/prompt".into());
}

pub fn idea_done(s: &mut State) {
    thread(s);
    s.angelo_resolve_idea("trail-idea", "accept");
    s.angelo.expanded.insert("angelo/message/trail-idea/prompt".into());
}

pub(super) fn ready_pull_requests(s: &mut State) {
    use crate::data::{Checks, PrState};
    for scope in &mut s.sidebar.data.scopes {
        for pr in scope
            .pull_requests
            .chats
            .values_mut()
            .flat_map(|prs| prs.values_mut())
            .chain(scope.pull_requests.worktrees.values_mut())
            .flatten()
        {
            if pr.number == Some(1019) {
                pr.state = PrState::Closed;
            }
            if pr.state == PrState::Open && pr.number == Some(1020) {
                pr.checks = Some(Checks::Passed);
                pr.ready_to_merge = true;
            }
        }
    }
}

pub fn merge_confirm(s: &mut State) {
    thread(s);
    ready_pull_requests(s);
    if let Some(task) = s.angelo.snapshot.tasks.iter().find(|task| task.title == "Fix the onboarding hang on Linux") {
        s.angelo.confirmed = Some(format!("angelo/message/trail-reply/task/{}/merge", task.id));
    }
}

pub fn reply(s: &mut State) {
    thread(s);
    s.angelo.reply = s.angelo.snapshot.messages.last().cloned();
}

pub fn photos(s: &mut State) {
    reply(s);
    use base64::{Engine as _, engine::general_purpose::STANDARD};
    let bytes = STANDARD.decode(crate::data::settings_host::angelo::PREVIEW_IMAGE).unwrap();
    s.angelo.images.push(crate::workspace::chat::composer::attachments::Attachment::pasted(1, (160, 100), &bytes));
}

pub fn sent_photo(s: &mut State) {
    photos(s);
    s.angelo.draft = TextEdit::new("Use this layout for the preview.");
    s.angelo_submit();
}

pub fn photo_preview(s: &mut State) {
    sent_photo(s);
    s.angelo_load_photos("message-1".into());
    s.angelo_preview_photo("message-1", 0);
}

pub fn tour(s: &mut State) {
    s.settings_request("angelo/scene", LOCAL, "orchestrator:settings:save", json!([{ "tourDone": false }]), |_, _| {});
    s.show_angelo();
}

pub fn tour_route(s: &mut State) {
    tour(s);
    s.angelo.tour.step = 1;
}

pub fn tour_approval(s: &mut State) {
    tour(s);
    s.angelo.tour.step = 2;
}

pub fn tour_consent(s: &mut State) {
    tour(s);
    s.angelo.snapshot.memory["importedAt"] = serde_json::Value::Null;
    s.angelo.tour.step = 3;
}

pub fn tour_summary(s: &mut State) {
    tour(s);
    s.angelo.tour.step = 3;
}

pub fn started(s: &mut State) {
    thread(s);
    if let Some(task) = s.angelo.snapshot.tasks.iter().find(|task| task.id == "t-74").cloned() {
        s.angelo_show_started(task);
    }
}

pub fn board(s: &mut State) {
    s.angelo.clock = Some(NOW);
    s.settings_request("angelo/scene", LOCAL, "orchestrator:settings:save", json!([{ "boardHidden": false }]), |_, _| {});
    s.show_angelo();
    s.angelo_show_view(View::Board);
}

pub fn today(s: &mut State) {
    s.angelo.clock = Some(NOW);
    s.angelo.today.zone = super::today::Clock(Some(0));
    s.show_angelo();
    s.angelo_show_view(View::Today);
}

pub fn pill_menu(s: &mut State) {
    today(s);
    s.surfaces.open("angelo/pill");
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
}

pub fn pane_terminal(s: &mut State) {
    pane(s);
    s.toggle_terminal();
}

pub fn pane_route_card(s: &mut State) {
    pane_why(s);
    s.surfaces.open("angelo/route/role");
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
}

pub fn queue_approval(s: &mut State) {
    queue_on(s, None);
}

/// Where the fixture's window lays out the sidebar row.
const ROW: [f32; 4] = [18.0, 50.0, 212.0, 32.0];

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
