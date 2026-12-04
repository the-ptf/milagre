//! The flow page driven headless on the fixture.

use rune::{Env, Runtime, TextEdit};

use super::{Pop, Tab, revision, shown_run};
use crate::app::{State, WINDOW_SIZE};
use crate::data::routines::{FlowStatus, StepKind};
use crate::logic::routines::ops::{find_step, flatten};
use crate::routines::scenes;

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

fn refresh(rt: &mut Runtime<State>) {
    rt.invalidate();
    rt.frame(1.0);
}

fn poll_at(rt: &mut Runtime<State>, clock: f64) {
    crate::routines::poll(&mut rt.state);
    crate::ui::timers::poll(&mut rt.state, |s| &mut s.timers, clock, &mut rune::Tx::default());
    rt.invalidate();
    rt.frame(clock);
}

fn routine_revision(rt: &Runtime<State>) -> u32 {
    rt.state.routines.current().map_or(0, revision)
}

fn draft_saved(rt: &Runtime<State>) -> bool {
    rt.state.routines.current().and_then(|routine| routine.flow.as_ref()).is_some_and(|flow| flow.def.draft.is_some())
}

#[test]
fn a_flow_opens_on_its_draft_with_the_canvas_and_the_first_steps_inspector() {
    let rt = runtime(scenes::flow_page);
    assert!(rt.find("flow/canvas").is_some());
    assert!(rt.find("flow/draft-chip").is_some());
    assert_eq!(rt.state.routines.flow.selected.as_deref(), Some("classify"));
    assert!(rt.find("flow/inspector/classify").is_some());
    assert!(rt.find("flow/waiting-banner").is_some());
}

#[test]
fn the_add_menu_puts_a_step_after_the_selected_one_and_selects_it() {
    let mut rt = runtime(scenes::flow_page);
    let before = flatten(&rt.state.routines.flow.steps).len();
    press(&mut rt, "flow/add/top::1");
    press(&mut rt, "flow/add/top::1/wait");
    assert_eq!(flatten(&rt.state.routines.flow.steps).len(), before + 1);
    let step = rt.state.flow_selected_step().cloned().expect("the new step is selected");
    assert_eq!(step.kind(), StepKind::Wait);
    assert_eq!(rt.state.routines.flow.steps[1].id, step.id);
    assert!(rt.state.routines.flow.unsaved);
}

#[test]
fn an_edited_name_saves_the_draft_once_the_autosave_timer_fires() {
    let mut rt = runtime(scenes::flow_page);
    poll_at(&mut rt, 1.0);
    rt.state.routines.flow.texts.insert("name".into(), TextEdit::new("Size it"));
    poll_at(&mut rt, 1.1);
    assert_eq!(find_step(&rt.state.routines.flow.steps, "classify").map(|step| step.name.as_str()), Some("Size it"));
    assert!(rt.state.routines.flow.unsaved);
    assert!(rt.state.timers.pending(crate::routines::timer::AUTOSAVE));
    poll_at(&mut rt, 1.2);
    assert!(rt.state.routines.flow.unsaved);
    poll_at(&mut rt, 1.2 + crate::routines::timer::AUTOSAVE_SECS);
    assert!(!rt.state.routines.flow.unsaved);
    let saved =
        rt.state.routines.current().and_then(|routine| routine.flow.as_ref()).and_then(|flow| flow.def.draft.clone()).expect("a draft");
    assert_eq!(find_step(&saved.steps, "classify").map(|step| step.name.as_str()), Some("Size it"));
}

#[test]
fn publish_asks_then_makes_the_next_revision_and_drops_the_draft() {
    let mut rt = runtime(scenes::flow_page);
    assert_eq!(routine_revision(&rt), 3);
    press(&mut rt, "flow/publish");
    assert_eq!(rt.state.routines.flow.pop, Some(Pop::Publish));
    assert!(rt.find("flow/publish-dialog").is_some());
    press(&mut rt, "flow/publish-confirm");
    refresh(&mut rt);
    assert_eq!(routine_revision(&rt), 4);
    assert_eq!(rt.state.routines.flow.pop, None);
    assert!(!draft_saved(&rt));
    assert!(rt.find("flow/draft-chip").is_none());
}

#[test]
fn discard_asks_first_then_goes_back_to_the_published_steps() {
    let mut rt = runtime(scenes::flow_page);
    press(&mut rt, "flow/draft-chip");
    press(&mut rt, "flow/discard");
    assert!(rt.state.routines.flow.discarding);
    press(&mut rt, "flow/discard-confirm");
    refresh(&mut rt);
    let published = super::published(rt.state.routines.current().expect("the page")).to_vec();
    assert_eq!(rt.state.routines.flow.steps, published);
    assert!(!draft_saved(&rt));
}

#[test]
fn test_run_opens_the_new_dry_run_on_the_runs_tab() {
    let mut rt = runtime(scenes::flow_page);
    press(&mut rt, "flow/test");
    refresh(&mut rt);
    assert_eq!(rt.state.routines.flow.tab, Tab::Runs);
    assert!(rt.state.routines.flow.run_open);
    let routine = rt.state.routines.current().expect("the page");
    let run = shown_run(&rt.state, routine).expect("the Run shown");
    assert!(run.flow.as_ref().is_some_and(|flow| flow.dry_run));
    assert!(rt.find("flow/run-canvas").is_some());
}

#[test]
fn approving_a_waiting_run_moves_it_on() {
    let mut rt = runtime(scenes::flow_run);
    let id = rt.state.routines.flow.run.clone().expect("a waiting Run");
    assert!(rt.find("flow/approval").is_some());
    press(&mut rt, "flow/approve");
    refresh(&mut rt);
    let routine = rt.state.routines.current().expect("the page");
    let run = routine.runs.iter().find(|run| run.id == id).expect("the Run");
    assert_ne!(run.flow.as_ref().map(|flow| flow.status), Some(FlowStatus::Waiting));
}

#[test]
fn show_run_on_the_banner_draws_that_run() {
    let mut rt = runtime(scenes::flow_page);
    press(&mut rt, "flow/show-waiting");
    assert_eq!(rt.state.routines.flow.tab, Tab::Runs);
    assert!(rt.find("flow/run-bar").is_some());
    press(&mut rt, "flow/all-runs");
    assert!(!rt.state.routines.flow.run_open);
    assert!(rt.find("routine/run-list").is_some());
}

#[test]
fn the_step_menu_deletes_the_step_and_selects_the_first() {
    let mut rt = runtime(scenes::flow_inspector);
    press(&mut rt, "flow/inspector-menu/classify");
    press(&mut rt, "flow/inspector-menu/classify/delete");
    assert!(find_step(&rt.state.routines.flow.steps, "classify").is_none());
    let first = rt.state.routines.flow.steps.first().map(|step| step.id.clone());
    assert_eq!(rt.state.routines.flow.selected, first);
}

#[test]
fn the_first_steps_move_up_is_disabled_and_ignores_a_press() {
    let mut rt = runtime(scenes::flow_inspector);
    press(&mut rt, "flow/inspector-menu/classify");
    let up = "flow/inspector-menu/classify/up";
    let row = rt.elements().into_iter().find(|e| e.key.as_deref() == Some(up)).expect("Move up is drawn");
    assert!(row.layer_opacity < 1.0 && !row.focusable, "{row:?}");
    let before: Vec<String> = flatten(&rt.state.routines.flow.steps).iter().map(|entry| entry.step.id.clone()).collect();
    let (x, y) = rt.find(up).expect("Move up");
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(1.0);
    let after: Vec<String> = flatten(&rt.state.routines.flow.steps).iter().map(|entry| entry.step.id.clone()).collect();
    assert_eq!(before, after);
    assert!(rt.state.surfaces.is_open("flow/inspector-menu/classify"), "the menu stays open, as a disabled row takes no press");
}

#[test]
fn a_folded_path_shows_its_count_and_unfolds() {
    let mut rt = runtime(scenes::flow_page);
    rt.state.routines.flow.folded.insert("if-large:yes".into());
    refresh(&mut rt);
    assert!(rt.find("flow/collapsed/if-large:yes").is_some());
    press(&mut rt, "flow/collapsed/if-large:yes");
    assert!(!rt.state.routines.flow.folded.contains("if-large:yes"));
}

#[test]
fn the_settings_tab_embeds_the_editor_and_cancel_keeps_it_open() {
    let mut rt = runtime(scenes::flow_page);
    press(&mut rt, "flow/tab/settings");
    assert!(rt.find("flow/page").is_some());
    assert!(rt.find("routines/editor").is_some());
    press(&mut rt, "routines/editor/cancel");
    rt.frame(2.0);
    assert!(rt.state.routines.editor.is_some());
    press(&mut rt, "flow/tab/steps");
    assert!(rt.state.routines.editor.is_none());
    assert!(rt.find("flow/canvas").is_some());
}

#[test]
fn an_unpublished_flow_cannot_test_or_publish_without_steps() {
    let mut rt = runtime(scenes::flow_empty);
    assert!(rt.find("flow/revision").is_some());
    for key in ["flow/test", "flow/publish"] {
        rt.accessibility_action(key, rune::accesskit::Action::Click, None);
        rt.frame(1.0);
    }
    assert_eq!(rt.state.routines.flow.tab, Tab::Steps);
    assert_eq!(rt.state.routines.flow.pop, None);
    assert!(rt.state.routines.current().is_some_and(|routine| routine.runs.is_empty()));
    assert_eq!(rt.state.routines.flow.selected.as_deref(), Some("trigger"));
    assert!(rt.find("flow/inspector/trigger").is_some());
}

#[test]
fn back_remembers_the_tab_for_next_time() {
    let mut rt = runtime(scenes::flow_page);
    press(&mut rt, "flow/tab/runs");
    press(&mut rt, "flow/back");
    assert!(rt.state.routines.page.is_none());
    rt.state.open_routine(scenes::local("rt-review"));
    refresh(&mut rt);
    assert_eq!(rt.state.routines.flow.tab, Tab::Runs);
}

#[test]
fn the_flow_page_ticks_its_clock_every_15_seconds_and_the_list_every_30() {
    use crate::routines::timer::{DISPLAY, DISPLAY_NOW_SECS, FLOW_NOW_SECS};
    let mut rt = runtime(scenes::flow_page);
    rt.state.routines.clock = None;
    let armed = |rt: &mut Runtime<State>, clock: f64| {
        let from = rt.state.timers.now();
        poll_at(rt, clock);
        rt.state.timers.due(DISPLAY).map(|due| due - from)
    };
    assert_eq!(armed(&mut rt, 1.0), Some(FLOW_NOW_SECS));
    press(&mut rt, "flow/back");
    assert_eq!(armed(&mut rt, 2.0), Some(DISPLAY_NOW_SECS));
    rt.state.leave_routines();
    poll_at(&mut rt, 3.0);
    assert!(!rt.state.timers.pending(DISPLAY), "closed, nothing ticks");
}

#[test]
fn copied_reads_for_a_second_and_a_half() {
    let mut rt = runtime(scenes::flow_page);
    poll_at(&mut rt, 1.0);
    rt.state.routines_copied();
    assert!(rt.state.routines_is_copied());
    poll_at(&mut rt, 1.0 + crate::routines::timer::COPIED_SECS);
    assert!(!rt.state.routines_is_copied());
}
