use rune::{Env, Runtime};

use super::scenes::{self, local};
use crate::app::{State, WINDOW_SIZE};
use crate::data::routines::fixture::NIGHTLY;

fn runtime(scene: fn(&mut State)) -> Runtime<State> {
    let mut state = State::fixture();
    scene(&mut state);
    let mut rt = Runtime::new(state, crate::workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.frame(0.0);
    rt
}

fn press(rt: &mut Runtime<State>, key: &str) {
    assert!(rt.accessibility_action(key, rune::accesskit::Action::Click, None), "{key} takes a click");
    rt.frame(1.0);
}

#[test]
fn the_top_bar_button_opens_the_list_with_both_groups() {
    let mut rt = runtime(|s| {
        s.routines.clock = Some(crate::data::fixture::NOW);
        s.routines.utc = true;
    });
    assert!(rt.find("routines/page").is_none());
    press(&mut rt, "bar/routines");
    assert!(rt.state.routines.open);
    assert!(rt.find("routines/group/heartbeats").is_some());
    assert!(rt.find("routines/group/triggers").is_some());
    assert!(rt.find(&format!("routines/row/{NIGHTLY}")).is_some());
}

#[test]
fn the_top_bar_button_and_a_sidebar_chat_leave_routines() {
    let mut rt = runtime(scenes::list);
    press(&mut rt, "bar/routines");
    assert!(!rt.state.routines.open);
    assert!(rt.find("routines/page").is_none());
    press(&mut rt, "bar/routines");
    assert!(rt.state.routines.open);
    let other = rt.state.model.rows.iter().map(|row| row.key.clone()).find(|key| Some(key) != rt.state.open.as_ref()).expect("another row");
    rt.state.open_chat(&other);
    rt.frame(2.0);
    assert!(!rt.state.routines.open);
    assert_eq!(rt.state.open.as_deref(), Some(other.as_str()));
}

#[test]
fn routines_take_the_whole_width_over_the_panels() {
    let mut rt = runtime(|s| {
        s.open_dock(crate::workspace::dock::PanelKind::Changes);
        s.open_dock(crate::workspace::dock::PanelKind::Browser);
        *s.terminal_open = true;
        s.layout.set_details_open(true);
        scenes::list(s);
    });
    rt.frame(1.0);
    let main = rt.presented("main").expect("main").0;
    let chat = rt.presented("main/chat").expect("chat area").0;
    assert_eq!(chat[2], main[2]);
    assert!(rt.presented("main/dock").is_none());
    assert!(rt.presented("terminal").is_none());
    assert!(rt.presented("details").is_none());
}

#[test]
fn a_row_opens_its_page_and_back_returns_to_the_list() {
    let mut rt = runtime(scenes::list);
    press(&mut rt, &format!("routines/row/{NIGHTLY}/open"));
    assert_eq!(rt.state.routines.page, Some(local(NIGHTLY)));
    assert!(rt.find("routine/runs").is_some());
    press(&mut rt, "routine/back");
    assert!(rt.state.routines.page.is_none());
    assert!(rt.find("routines/page").is_some());
}

#[test]
fn pause_from_the_row_menu_pauses_it_on_its_computer() {
    let mut rt = runtime(scenes::row_menu);
    press(&mut rt, "routines/menu/pause");
    let routine = rt.state.routines.find(&local(NIGHTLY)).cloned().expect("nightly");
    assert!(!routine.enabled);
    assert!(rt.find(&format!("routines/row/{NIGHTLY}/status")).is_some());
}

#[test]
fn delete_asks_first_then_removes_the_row() {
    let mut rt = runtime(scenes::delete_question);
    assert!(rt.find("routines/row/rt-sentry/delete-question").is_some());
    press(&mut rt, "routines/row/rt-sentry/delete-confirm");
    assert!(rt.state.routines.find(&local("rt-sentry")).is_none());
    assert!(rt.find("routines/row/rt-sentry").is_none());
}

#[test]
fn run_now_adds_a_running_run_to_the_page() {
    let mut rt = runtime(scenes::page);
    let before = rt.state.routines.current().map_or(0, |r| r.runs.len());
    press(&mut rt, "routine/run-now");
    assert_eq!(rt.state.routines.current().map_or(0, |r| r.runs.len()), before + 1);
}

#[test]
fn a_run_opens_its_chat_beside_the_page_and_escape_closes_it() {
    let mut rt = runtime(scenes::run_chat);
    assert!(rt.state.routines.run_chat.is_some());
    assert!(rt.find("routines/run-chat-header").is_some());
    assert!(rt.find("routines/split-page").is_some());
    press(&mut rt, "routines/run-chat-close");
    assert!(rt.state.routines.run_chat.is_none());
    assert!(rt.find("routines/run-chat-header").is_none());
}

#[test]
fn the_empty_list_says_no_routines_yet() {
    let rt = runtime(scenes::empty);
    assert!(rt.find("routines/empty").is_some());
}

#[test]
fn mark_as_read_clears_the_routines_unread_run_chats() {
    let mut state = State::fixture();
    scenes::pin(&mut state);
    let unread: Vec<_> = super::unread_run_chats(&state);
    let Some((_, routine)) = unread.first().cloned() else { return };
    state.mark_routine_read(&routine);
    assert!(super::unread_run_chats(&state).iter().all(|(_, id)| *id != routine));
}

#[test]
fn a_change_the_host_is_slow_to_answer_leaves_the_window_free_and_lands_later() {
    let fixture = crate::data::FixtureSource::new();
    let mut state = State::on_fixture(fixture.clone());
    scenes::pin(&mut state);
    fixture.settings_host().hold("routines:update");
    state.set_routine_enabled(&local(NIGHTLY), false);
    assert!(state.routines.find(&local(NIGHTLY)).is_some_and(|routine| routine.enabled), "the list waits for the answer");
    assert!(!crate::settings::calls::land(&mut state));
    fixture.settings_host().release("routines:update");
    assert!(crate::settings::calls::land(&mut state));
    assert!(state.routines.find(&local(NIGHTLY)).is_some_and(|routine| !routine.enabled), "the list is read again");
    assert!(state.routines.error.is_none());
}
