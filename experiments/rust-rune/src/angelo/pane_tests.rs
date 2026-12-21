use rune::{App, Env, Key, KeyEvent, Mods, Runtime};
use serde_json::json;

use crate::app::{State, WINDOW_SIZE, spec};
use crate::data::LOCAL;
use crate::data::fixture::{FixtureSource, NOW};

fn runtime(fixture: &FixtureSource) -> Runtime<State> {
    let source = fixture.clone();
    let mut rt = App::new(spec()).headless_runtime(WINDOW_SIZE, Env::new(true, 2.0));
    rt.update(move |s, _| {
        *s = State::on_fixture(source);
        s.angelo.clock = Some(NOW);
    });
    rt.frame(0.0);
    rt.update(|s, _| s.show_angelo());
    rt.frame(1.0);
    rt
}

fn press(rt: &mut Runtime<State>, key: &str, at: f64) {
    let key = match key {
        "angelo/assistant" => "angelo/pill/assistant".to_string(),
        other => other.replacen("angelo/view/", "angelo/pill/view/", 1),
    };
    if key.starts_with("angelo/pill/") {
        rt.update(|s, _| s.surfaces.open("angelo/pill"));
        rt.frame(at - 0.5);
    }
    assert!(rt.accessibility_action(&key, rune::accesskit::Action::Click, None), "{key} takes a click");
    rt.frame(at);
}

fn key_of(rt: &Runtime<State>, id: &str) -> String {
    let task = rt.state.angelo.snapshot.tasks.iter().find(|task| task.id == id).expect("the task");
    rt.state.task_chat_key(task).expect("its Chat")
}

fn tree(rt: &Runtime<State>) -> String {
    format!("{:?}", rt.accessibility_tree())
}

#[test]
fn a_task_opens_beside_the_page_in_the_side_panels_place() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    assert!(rt.find("angelo/side").is_some());
    let key = key_of(&rt, "t-74");
    press(&mut rt, "angelo/task/t-74", 2.0);
    assert!(rt.state.angelo.open);
    assert_eq!(rt.state.angelo.pane.as_deref(), Some(key.as_str()));
    assert_eq!(rt.state.open.as_deref(), Some(key.as_str()), "the pane shows that Chat");
    assert!(rt.find("angelo/pane").is_some() && rt.find("angelo/side").is_none(), "it takes the side panel's place");
    assert!(rt.find("angelo/side-toggle").is_none(), "the side panel's toggle goes with it");
    assert!(rt.find("angelo/conversation").is_some(), "the thread stays");
    let pane = rt.presented("angelo/pane").expect("drawn").0;
    assert_eq!(pane[2], super::side::CHAT_RULE.default);
    assert!(tree(&rt).contains("Back to the tasks"));
    press(&mut rt, "angelo/pane/back", 3.0);
    assert!(rt.state.angelo.pane.is_none() && rt.find("angelo/side").is_some());
}

#[test]
fn escape_goes_back_to_the_tasks_and_stays_on_the_page() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    let key = key_of(&rt, "t-74");
    rt.update(move |s, _| s.angelo_open_task(&key));
    rt.frame(2.0);
    rt.key(KeyEvent { key: Key::Escape, mods: Mods::default() });
    rt.frame(3.0);
    assert!(rt.state.angelo.open && rt.state.angelo.pane.is_none());
}

#[test]
fn the_board_opens_a_card_beside_it() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.update(|s, _| {
        s.settings_request("test/board", LOCAL, "orchestrator:settings:save", json!([{ "boardHidden": false }]), |s, _| s.angelo_read());
    });
    rt.frame(2.0);
    press(&mut rt, "angelo/view/board", 3.0);
    press(&mut rt, "angelo/card/t-41", 4.0);
    assert!(rt.find("angelo/board").is_some() && rt.find("angelo/pane").is_some());
    assert_eq!(rt.state.angelo.pane, Some(key_of(&rt, "t-41")));
}

#[test]
fn the_project_button_shows_the_routing_row_and_its_hover_cards() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, "angelo/task/t-74", 2.0);
    assert!(rt.find("angelo/route").is_none());
    press(&mut rt, "angelo/pane/route", 3.0);
    assert!(rt.state.angelo.why);
    for part in ["role", "model", "computer"] {
        assert!(rt.find(&format!("angelo/route/{part}/chip")).is_some(), "{part}");
    }
    press(&mut rt, "angelo/route/computer/chip", 4.0);
    assert!(rt.find("angelo/route/room").is_some() && rt.find("angelo/route/room/2").is_some(), "the room's three facts show");
    assert!(rt.find("angelo/route/line/Why here").is_some());
    assert_eq!(
        super::snapshot::room_facts(
            rt.state.angelo.snapshot.tasks.iter().find(|task| task.id == "t-74").and_then(|task| task.room.as_ref())
        ),
        ["85% CPU free", "40% memory free", "2 agents running"]
    );
    press(&mut rt, "angelo/route/role/chip", 5.0);
    assert!(rt.find("angelo/route/checks").is_some() && rt.find("angelo/route/line/Done when").is_some());
    assert_eq!(rt.state.angelo.snapshot.tasks.iter().find(|task| task.id == "t-74").map(|task| task.checks.len()), Some(2));
}

#[test]
fn re_route_to_another_project_closes_the_pane_and_follows_the_task() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    let leaving = key_of(&rt, "t-74");
    press(&mut rt, "angelo/task/t-74", 2.0);
    press(&mut rt, "angelo/pane/menu-button", 3.0);
    assert!(rt.find("angelo/pane/menu/stop").is_some(), "a running task can stop");
    press(&mut rt, "angelo/pane/menu/reroute", 4.0);
    assert!(rt.state.angelo.rerouting && rt.state.surfaces.is_open("angelo/pane/menu"), "Re-route swaps the rows in place");
    let fieldnotes = rt.state.angelo.projects.iter().position(|(path, _)| path.ends_with("fieldnotes")).expect("fieldnotes");
    press(&mut rt, &format!("angelo/pane/menu/project/{fieldnotes}"), 5.0);
    let rerouted = fixture.settings_host().calls_of("orchestrator:task:reroute");
    assert_eq!(rerouted.last().map(|call| call.args.clone()), Some(json!(["t-74", { "projectPath": "/fixture/fieldnotes" }])));
    assert!(rt.state.angelo.pane.is_none());
    assert_eq!(rt.state.angelo.follow, Some(("t-74".into(), Some(leaving.clone()))));
    let next = rt.state.sidebar.data.scopes.iter().find_map(|scope| {
        let key = scope.project.scope();
        scope
            .state
            .sessions
            .values()
            .map(|chat| (scope.project.path.to_string(), chat.id, key.chat_key(chat.id)))
            .find(|(_, _, k)| *k != leaving)
    });
    let (path, id, key) = next.expect("another Chat");
    rt.update(move |s, _| {
        if let Some(task) = s.angelo.snapshot.tasks.iter_mut().find(|task| task.id == "t-74") {
            task.project = Some(path);
            task.session = Some(id);
            task.remote = None;
        }
        s.angelo_follow();
    });
    rt.frame(6.0);
    assert_eq!(rt.state.angelo.pane.as_deref(), Some(key.as_str()), "the task's next Chat opens");
    assert!(rt.state.angelo.follow.is_none());
}

#[test]
fn delete_task_from_the_pane_closes_it() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, "angelo/task/t-74", 2.0);
    press(&mut rt, "angelo/pane/menu-button", 3.0);
    press(&mut rt, "angelo/pane/menu/delete", 4.0);
    assert_eq!(fixture.settings_host().calls_of("orchestrator:task:delete").last().map(|call| call.args.clone()), Some(json!(["t-74"])));
    assert!(rt.state.angelo.pane.is_none());
    assert!(rt.state.angelo.snapshot.tasks.iter().all(|task| task.id != "t-74"));
}

#[test]
fn angelos_own_chat_opens_in_the_pane_with_close() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, "angelo/assistant", 2.0);
    assert!(rt.state.angelo.open && rt.state.angelo.pane.is_some());
    assert!(rt.find("angelo/pane/back").is_none() && rt.find("angelo/pane/close").is_some(), "not a task: title and Close");
    assert!(tree(&rt).contains("What's a good name for a CLI?"));
    press(&mut rt, "angelo/pane/close", 3.0);
    assert!(rt.state.angelo.pane.is_none());
}

#[test]
fn the_pane_resizes_from_its_left_edge() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, "angelo/task/t-74", 2.0);
    assert!(rt.find("angelo/pane/resize").is_some());
    rt.update(|s, _| s.angelo.side.set_chat_width(600.0));
    rt.frame(3.0);
    assert_eq!(rt.presented("angelo/pane").expect("drawn").0[2], 600.0);
    rt.update(|s, _| s.angelo.side.set_chat_width(100.0));
    rt.frame(4.0);
    assert_eq!(rt.presented("angelo/pane").expect("drawn").0[2], super::side::CHAT_RULE.min);
}

#[test]
fn a_wide_pane_takes_the_row_when_the_conversation_would_fall_under_its_minimum() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, "angelo/task/t-74", 2.0);
    assert!(rt.find("angelo/body").is_some() || rt.find("angelo/conversation").is_some());
    rt.update(|s, _| s.angelo.side.set_chat_width(900.0));
    rt.frame(3.0);
    assert!(rt.find("angelo/conversation").is_none(), "the conversation steps aside");
    let room = crate::workspace::dock_room(&rt.state);
    assert_eq!(rt.presented("angelo/pane").expect("drawn").0[2], room, "the Chat is as wide as the room");
    rt.update(|s, _| s.angelo.side.set_chat_width(520.0));
    rt.frame(4.0);
    assert!(rt.find("angelo/conversation").is_some());
}

#[test]
fn the_terminal_opens_under_a_task_chat() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    assert!(rt.find("corner/terminal").is_none(), "no Chat, no Terminals button");
    press(&mut rt, "angelo/task/t-74", 2.0);
    assert!(rt.find("corner/terminal").is_some());
    assert!(rt.find("terminal").is_none());
    press(&mut rt, "corner/terminal", 3.0);
    assert!(rt.find("terminal").is_some(), "the drawer sits under the task's Chat");
    assert!(crate::platform::keys::context(&rt.state, false).is_true("chatView"));
}

#[test]
fn leaving_the_board_forgets_its_project_filter_and_the_view_is_kept_across_visits() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.update(|s, _| {
        s.angelo_show_view(super::View::Board);
        s.angelo.board_project = Some("/fixture/site".into());
        s.angelo_show_view(super::View::Today);
    });
    assert_eq!(rt.state.angelo.board_project, None);
    rt.update(|s, _| s.leave_angelo());
    rt.update(|s, _| s.show_angelo());
    rt.frame(3.0);
    assert_eq!(rt.state.angelo.shown_view(), super::View::Today, "the last view comes back");
}

#[test]
fn a_routines_run_chat_opens_in_the_pane_on_angelos_routines_tab() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, "angelo/view/routines", 2.0);
    let key = key_of(&rt, "t-74");
    rt.update(move |s, _| s.open_run_chat(&key));
    rt.frame(3.0);
    assert!(rt.state.angelo.open && rt.state.angelo.pane.is_some());
    assert!(rt.find("angelo/routines").is_some() && rt.find("angelo/pane").is_some());
    assert!(rt.state.routines.run_chat.is_none(), "the Routines page keeps its list");
}
