//! Routines' snapshot scenes, on the fixture at its own time in UTC.

use super::RoutineKey;
use crate::app::State;
use crate::data::LOCAL;
use crate::data::routines::fixture::NIGHTLY;

pub fn pin(s: &mut State) {
    s.routines.clock = Some(crate::data::fixture::NOW);
    s.routines.utc = true;
    s.open_routines();
}

pub fn local(id: &str) -> RoutineKey {
    RoutineKey { computer: LOCAL.into(), id: id.into() }
}

pub fn list(s: &mut State) {
    pin(s);
}

pub fn row_menu(s: &mut State) {
    pin(s);
    s.surfaces.open(&format!("routines/row/{NIGHTLY}/menu"));
}

pub fn delete_question(s: &mut State) {
    pin(s);
    s.routines.confirm_delete = Some(local("rt-sentry"));
}

pub fn empty(s: &mut State) {
    pin(s);
    for list in s.routines.lists.values_mut() {
        list.set(Vec::new());
    }
}

pub fn page(s: &mut State) {
    pin(s);
    s.open_routine(local(NIGHTLY));
}

pub fn heartbeat(s: &mut State) {
    pin(s);
    s.open_routine(local("hb-chimes"));
}

pub fn run_chat(s: &mut State) {
    page(s);
    let chat = s.routines.current().and_then(|routine| routine.runs.iter().find_map(|run| run.chat_id.clone()));
    if let Some(chat) = chat {
        s.open_run_chat(&chat);
    }
}

pub fn editor_new(s: &mut State) {
    pin(s);
    s.routine_new();
}

pub fn editor_schedule(s: &mut State) {
    editor_new(s);
    super::editor::with(s, |editor| {
        editor.texts.name = rune::TextEdit::new("Morning summary");
        editor.panel = Some(super::editor::Panel::Schedule);
        editor.fields.schedule.mode = crate::logic::routines::form::ScheduleMode::At;
    });
}

pub fn editor_timezone(s: &mut State) {
    editor_schedule(s);
    s.surfaces.open("routines/editor/timezone");
    s.surfaces.query = rune::TextEdit::new("america");
}

pub fn editor_linear(s: &mut State) {
    editor_new(s);
    super::editor::with(s, |editor| {
        editor.texts.name = rune::TextEdit::new("Triage agent issues");
        editor.texts.prompt = rune::TextEdit::new("Read {{issue.title}} and {{issue.description}}, then reproduce it.");
        editor.set_trigger(crate::logic::routines::form::TriggerKind::Linear);
    });
    s.routine_editor_landed();
}

pub fn editor_edit(s: &mut State) {
    page(s);
    s.routine_edit(&local(NIGHTLY));
}

pub fn flow_page(s: &mut State) {
    pin(s);
    s.open_routine(local("rt-review"));
    s.flow_set_tab(super::flow::Tab::Steps);
}

pub fn flow_inspector(s: &mut State) {
    flow_page(s);
    s.flow_select("classify");
}

pub fn flow_step_menu(s: &mut State) {
    flow_inspector(s);
    s.surfaces.open("flow/inspector-menu/classify");
}

pub fn flow_run(s: &mut State) {
    flow_page(s);
    let waiting = s.routines.current().and_then(|routine| super::flow::waiting_runs(routine).first().map(|run| run.id.clone()));
    if let Some(run) = waiting {
        s.flow_open_run(&run);
    }
}

pub fn flow_publish(s: &mut State) {
    flow_page(s);
    s.routines.flow.pop = Some(super::flow::Pop::Publish);
}

pub fn flow_runs(s: &mut State) {
    flow_page(s);
    s.flow_set_tab(super::flow::Tab::Runs);
    s.routines.flow.run_open = false;
}

pub fn flow_settings(s: &mut State) {
    flow_page(s);
    s.flow_set_tab(super::flow::Tab::Settings);
}

pub fn flow_empty(s: &mut State) {
    pin(s);
    s.open_routine(local("rt-flow"));
}
