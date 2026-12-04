use rune::{Env, Runtime, TextEdit};

use crate::app::{State, WINDOW_SIZE};
use crate::data::routines::fixture::NIGHTLY;
use crate::logic::routines::form::{ScheduleMode, TriggerKind};
use crate::routines::scenes::{self, local};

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

fn type_in(rt: &mut Runtime<State>, pick: fn(&mut super::Texts) -> &mut TextEdit, words: &str) {
    let editor = rt.state.routines.editor.as_mut().expect("the editor is open");
    *pick(&mut editor.texts) = TextEdit::new(words);
    rt.invalidate();
    rt.frame(1.0);
}

#[test]
fn new_routine_opens_the_editor_with_create_off_until_it_has_a_name_and_prompt() {
    let mut rt = runtime(scenes::list);
    press(&mut rt, "routines/new");
    assert!(rt.find("routines/editor").is_some());
    assert!(rt.find("routines/editor/runs-placeholder").is_some());
    assert!(!rt.state.routines.editor.as_ref().is_some_and(|editor| editor.ready()));
    type_in(&mut rt, |t| &mut t.name, "Morning summary");
    type_in(&mut rt, |t| &mut t.prompt, "Sum up yesterday's merged PRs.");
    assert!(rt.state.routines.editor.as_ref().is_some_and(|editor| editor.ready()));
}

#[test]
fn create_saves_the_routine_and_opens_its_page() {
    let mut rt = runtime(scenes::editor_new);
    type_in(&mut rt, |t| &mut t.name, "Morning summary");
    type_in(&mut rt, |t| &mut t.prompt, "Sum up yesterday's merged PRs.");
    press(&mut rt, "routines/editor/save");
    assert!(rt.state.routines.editor.is_none());
    let page = rt.state.routines.current().cloned().expect("the new Routine's page");
    assert_eq!(page.name, "Morning summary");
    assert!(rt.find("routine/runs").is_some());
}

#[test]
fn a_cron_schedule_without_an_expression_says_so_under_the_chips() {
    let mut rt = runtime(scenes::editor_new);
    type_in(&mut rt, |t| &mut t.name, "Cron check");
    type_in(&mut rt, |t| &mut t.prompt, "Check it.");
    super::with(&mut rt.state, |editor| editor.set_schedule_mode(ScheduleMode::Cron));
    rt.invalidate();
    rt.frame(1.0);
    press(&mut rt, "routines/editor/save");
    assert!(rt.state.routines.editor.is_some());
    assert!(rt.find("routines/editor/schedule-chip-error").is_some());
    type_in(&mut rt, |t| &mut t.cron, "30 8 * * 1-5");
    assert!(rt.find("routines/editor/schedule-chip-error").is_none());
}

#[test]
fn edit_fills_the_form_and_save_renames_the_routine() {
    let mut rt = runtime(scenes::page);
    press(&mut rt, "routine/edit");
    let name = rt.state.routines.editor.as_ref().map(|editor| editor.texts.name.text.clone()).unwrap_or_default();
    let routine = rt.state.routines.find(&local(NIGHTLY)).cloned().expect("nightly");
    assert_eq!(name, routine.name);
    assert!(rt.find("routines/editor/delete").is_some());
    type_in(&mut rt, |t| &mut t.name, "Dependency sweep");
    press(&mut rt, "routines/editor/save");
    assert!(rt.state.routines.editor.is_none());
    assert_eq!(rt.state.routines.find(&local(NIGHTLY)).map(|r| r.name.clone()).as_deref(), Some("Dependency sweep"));
}

#[test]
fn cancel_on_a_changed_form_asks_before_discarding() {
    let mut rt = runtime(scenes::editor_new);
    type_in(&mut rt, |t| &mut t.name, "Half written");
    press(&mut rt, "routines/editor/cancel");
    assert!(rt.find("routines/editor/discard").is_some());
    press(&mut rt, "routines/editor/discard-keep");
    assert!(rt.find("routines/editor/discard").is_none());
    press(&mut rt, "routines/editor/cancel");
    press(&mut rt, "routines/editor/discard-confirm");
    assert!(rt.state.routines.editor.is_none());
}

#[test]
fn typing_two_braces_lists_the_triggers_placeholders_and_picking_one_inserts_it() {
    let mut rt = runtime(scenes::editor_new);
    {
        let editor = rt.state.routines.editor.as_mut().expect("editor");
        let mut prompt = TextEdit::new("Today is {{da");
        prompt.anchor = prompt.text.len();
        prompt.focus = prompt.text.len();
        prompt.focused = true;
        editor.texts.prompt = prompt;
    }
    rt.invalidate();
    rt.frame(1.0);
    assert!(rt.find("routines/editor/placeholders").is_some());
    press(&mut rt, "routines/editor/placeholders/date");
    let text = rt.state.routines.editor.as_ref().map(|editor| editor.texts.prompt.text.clone()).unwrap_or_default();
    assert_eq!(text, "Today is {{date}}");
    assert!(rt.find("routines/editor/placeholders").is_none());
}

#[test]
fn a_new_webhook_routine_shows_its_url_on_its_page() {
    let mut rt = runtime(scenes::editor_new);
    press(&mut rt, "routines/editor/starts/2");
    assert_eq!(rt.state.routines.editor.as_ref().map(|editor| editor.fields.trigger), Some(TriggerKind::Webhook));
    assert!(rt.find("routines/editor/webhook").is_some());
    type_in(&mut rt, |t| &mut t.name, "Deploy hook");
    type_in(&mut rt, |t| &mut t.prompt, "Look at {{body}}.");
    press(&mut rt, "routines/editor/save");
    assert!(rt.state.routines.created_hook.is_some());
    assert!(rt.find("routine/created").is_some());
}

#[test]
fn a_linear_trigger_reads_the_workspace_and_lists_its_labels() {
    let mut rt = runtime(scenes::editor_new);
    press(&mut rt, "routines/editor/starts/1");
    let editor = rt.state.routines.editor.as_ref().expect("editor");
    assert_eq!(editor.fields.linear.workspace, "fieldnotes");
    assert!(editor.linear_options().is_some_and(|options| options.labels.contains(&"agent".to_string())));
    assert!(rt.find("routines/editor/linear").is_some());
}

#[test]
fn the_schedule_chip_opens_its_panel_and_escape_closes_it() {
    let mut rt = runtime(scenes::editor_new);
    press(&mut rt, "routines/editor/schedule-value");
    assert!(rt.find("routines/editor/schedule-content").is_some());
    rt.state.routine_editor_escape();
    rt.invalidate();
    rt.frame(1.0);
    assert!(rt.find("routines/editor/schedule-content").is_none());
    assert!(rt.state.routines.editor.is_some());
}

#[test]
fn delete_from_the_editor_removes_the_routine() {
    let mut rt = runtime(scenes::page);
    press(&mut rt, "routine/edit");
    press(&mut rt, "routines/editor/delete-start");
    press(&mut rt, "routines/editor/delete-confirm");
    assert!(rt.state.routines.editor.is_none());
    assert!(rt.state.routines.find(&local(NIGHTLY)).is_none());
}
