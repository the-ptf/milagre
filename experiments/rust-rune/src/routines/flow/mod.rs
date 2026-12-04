//! A flow Routine's page (`FlowPage.tsx`): its steps on a canvas with an inspector beside it, the draft that saves itself
//! and publishes as a revision, its Runs with one Run drawn on the canvas, and its settings.
//!
//! - `page.rs`: the header, toolbar, tabs, notices and each tab's body.
//! - `parts.rs`: the Draft chip, Publish and End Run popovers.
//! - `canvas.rs`: the steps laid out by [`crate::logic::routines::graph::layout_flow`], with their lines and Add buttons.
//! - `inspector.rs` and `fields.rs`: the step and trigger inspectors.
//! - `run.rs`: the Run bar and the Run's inspector.

mod agent;
mod canvas;
mod fields;
mod inspector;
mod page;
mod parts;
mod run;

#[cfg(test)]
mod tests;

use std::collections::{BTreeMap, HashMap, HashSet};

use rune::TextEdit;

use super::RoutineKey;
use crate::app::State;
use crate::data::routines::act::Act;
use crate::data::routines::{FlowStatus, FlowStep, Routine, RoutineCall, RoutineReply, Run, StepKind};
use crate::logic::routines::flow_look::{default_run_step, trigger_kind};
use crate::logic::routines::ops::{
    Problem, Where, find_step, flow_changes, flow_problems, insert_step, move_step, needs_answer, new_step, remove_step, replace_step,
};
use crate::workspace::panel::changes::load::Read;

pub use page::view;

/// The page's tabs.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Tab {
    #[default]
    Steps,
    Runs,
    Settings,
}

/// The popover open on the page.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Pop {
    Draft,
    Publish,
    End,
}

/// What a change does once its answer lands.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum After {
    Saved,
    Published,
    Discarded,
    ShowRun,
    Acted,
    Plain,
}

/// What the page was showing, kept when it closes (`lastView`).
#[derive(Clone, Debug, Default)]
struct View {
    tab: Tab,
    run_open: bool,
    run: Option<String>,
}

/// Everything the flow page keeps while it is open.
#[derive(Default)]
pub struct FlowState {
    pub tab: Tab,
    /// A Run is drawn on the Runs tab instead of the list.
    pub run_open: bool,
    pub run: Option<String>,
    /// The step each Run's view shows, by Run id.
    pub run_step: HashMap<String, String>,
    /// The step or `"trigger"` the inspector shows.
    pub selected: Option<String>,
    /// The steps being edited: the draft, else the published steps.
    pub steps: Vec<FlowStep>,
    /// The Routine `steps` came from.
    pub loaded: Option<RoutineKey>,
    /// Changed since the draft last saved.
    pub unsaved: bool,
    pub error: Option<String>,
    /// The If paths folded on the canvas, by `<ifId>:<branch>`.
    pub folded: HashSet<String>,
    pub pop: Option<Pop>,
    /// The Draft chip asks before it discards.
    pub discarding: bool,
    /// The selected step's text fields, by field name, while they are edited.
    pub texts: BTreeMap<String, TextEdit>,
    pub reject: Option<TextEdit>,
    pub note: Option<TextEdit>,
    pub starting: bool,
    pub publishing: bool,
    calls: Vec<(String, Read<RoutineReply>, After)>,
    views: HashMap<RoutineKey, View>,
}

impl FlowState {
    /// The page closed: everything goes but what each Routine's page last showed.
    pub fn closed(&mut self) -> FlowState {
        let mut views = std::mem::take(&mut self.views);
        if let Some(key) = self.loaded.clone() {
            views.insert(key, View { tab: self.tab, run_open: self.run_open, run: self.run.clone() });
        }
        FlowState { views, ..FlowState::default() }
    }
}

/// The published steps.
pub fn published(routine: &Routine) -> &[FlowStep] {
    routine.flow.as_ref().map_or(&[], |flow| &flow.def.steps)
}

pub fn revision(routine: &Routine) -> u32 {
    routine.flow.as_ref().map_or(0, |flow| flow.revision)
}

/// What the draft changes since the published revision.
pub fn changes(s: &State, routine: &Routine) -> Vec<String> {
    flow_changes(published(routine), &s.routines.flow.steps)
}

pub fn problems(s: &State, routine: &Routine) -> Vec<Problem> {
    flow_problems(&s.routines.flow.steps, trigger_kind(&routine.trigger))
}

/// The Runs with a flow, newest first.
pub fn flow_runs(routine: &Routine) -> Vec<&Run> {
    routine.runs.iter().filter(|run| run.flow.is_some()).collect()
}

pub fn waiting_runs(routine: &Routine) -> Vec<&Run> {
    flow_runs(routine).into_iter().filter(|run| run.flow.as_ref().is_some_and(needs_answer)).collect()
}

/// The Run the Runs tab draws: the one picked, else the first waiting one, else the newest.
pub fn shown_run<'a>(s: &State, routine: &'a Routine) -> Option<&'a Run> {
    let runs = flow_runs(routine);
    let picked = s.routines.flow.run.as_ref().and_then(|id| runs.iter().find(|run| run.id == *id).copied());
    picked.or_else(|| waiting_runs(routine).first().copied()).or_else(|| runs.first().copied())
}

pub fn viewing_run(s: &State, routine: &Routine) -> bool {
    s.routines.flow.tab == Tab::Runs && s.routines.flow.run_open && shown_run(s, routine).is_some()
}

/// The step a Run's view shows.
pub fn run_step(s: &State, run: &Run) -> String {
    s.routines.flow.run_step.get(&run.id).cloned().unwrap_or_else(|| default_run_step(Some(run)))
}

/// The Runs still in progress on the published revision.
pub fn in_progress(routine: &Routine) -> Vec<&Run> {
    flow_runs(routine)
        .into_iter()
        .filter(|run| {
            run.flow
                .as_ref()
                .is_some_and(|flow| !flow.dry_run && matches!(flow.status, FlowStatus::Running | FlowStatus::Waiting | FlowStatus::Paused))
        })
        .collect()
}

/// Whether the Settings tab draws the open editor inside the page.
pub fn embeds_editor(s: &State) -> bool {
    s.routines.flow.tab == Tab::Settings
        && s.routines.current().is_some_and(|routine| routine.flow.is_some())
        && s.routines.editor.as_ref().is_some_and(|editor| editor.editing.as_ref() == s.routines.page.as_ref())
}

impl State {
    fn flow_key(&self) -> Option<RoutineKey> {
        self.routines.page.clone()
    }

    /// Opening a flow's page: its draft, else its published steps, and what the page last showed.
    pub fn flow_open(&mut self) {
        let Some(key) = self.flow_key() else { return };
        let Some(routine) = self.routines.find(&key) else { return };
        let def = routine.flow.as_ref().map(|flow| flow.def.clone()).unwrap_or_default();
        let steps = def.draft.map_or(def.steps, |draft| draft.steps);
        let waiting = waiting_runs(routine).first().map(|run| run.id.clone());
        let flow = &mut self.routines.flow;
        let view = flow.views.remove(&key).unwrap_or_default();
        *flow = FlowState { views: std::mem::take(&mut flow.views), ..FlowState::default() };
        flow.tab = view.tab;
        flow.run_open = view.run_open;
        flow.run = view.run.or(waiting);
        flow.selected = Some(steps.first().map_or("trigger".to_string(), |step| step.id.clone()));
        flow.steps = steps;
        flow.loaded = Some(key);
        if flow.tab == Tab::Settings {
            self.flow_settings();
        }
    }

    /// A flow Run from the Runs list or a banner: drawn on the Runs tab.
    pub fn flow_open_run(&mut self, run: &str) {
        self.flow_set_tab(Tab::Runs);
        let flow = &mut self.routines.flow;
        flow.run_open = true;
        flow.run = Some(run.to_string());
    }

    pub fn flow_set_tab(&mut self, tab: Tab) {
        let flow = &mut self.routines.flow;
        if tab == Tab::Runs && flow.tab == Tab::Runs {
            flow.run_open = false;
        }
        let leaving = flow.tab == Tab::Settings && tab != Tab::Settings;
        flow.tab = tab;
        flow.pop = None;
        if leaving {
            self.routines.editor = None;
        }
        if tab == Tab::Settings {
            self.flow_settings();
        }
    }

    fn flow_settings(&mut self) {
        if let Some(key) = self.flow_key()
            && self.routines.editor.is_none()
        {
            self.routine_edit(&key);
        }
    }

    pub fn flow_select(&mut self, id: &str) {
        let flow = &mut self.routines.flow;
        if flow.selected.as_deref() != Some(id) {
            flow.texts.clear();
        }
        flow.selected = Some(id.to_string());
    }

    pub fn flow_select_run_step(&mut self, run: &str, id: &str) {
        let flow = &mut self.routines.flow;
        flow.run_step.insert(run.to_string(), id.to_string());
        flow.reject = None;
        flow.note = None;
    }

    /// The steps changed: they save [`super::timer::AUTOSAVE_SECS`] after the last change. `select` picks a step after it,
    /// `Some(None)` the first one.
    fn flow_edit(&mut self, steps: Vec<FlowStep>, select: Option<Option<String>>) {
        if let Some(select) = select {
            let id = select.or_else(|| steps.first().map(|step| step.id.clone())).unwrap_or_else(|| "trigger".to_string());
            self.flow_select(&id);
        }
        let flow = &mut self.routines.flow;
        flow.steps = steps;
        flow.unsaved = true;
        self.routines.timers.draft_changed();
    }

    pub fn flow_add(&mut self, kind: StepKind, place: &Where) {
        let steps = &self.routines.flow.steps;
        let step = new_step(kind, steps);
        let id = step.id.clone();
        match insert_step(steps, place, step) {
            Ok(next) => self.flow_edit(next, Some(Some(id))),
            Err(error) => self.routines.flow.error = Some(error),
        }
    }

    pub fn flow_move(&mut self, id: &str, by: i32) {
        let next = move_step(&self.routines.flow.steps, id, by);
        self.flow_edit(next, None);
    }

    pub fn flow_remove(&mut self, id: &str) {
        let next = remove_step(&self.routines.flow.steps, id);
        self.flow_edit(next, Some(None));
    }

    pub fn flow_replace(&mut self, step: FlowStep) {
        let next = replace_step(&self.routines.flow.steps, &step.id.clone(), &step);
        if next != self.routines.flow.steps {
            self.flow_edit(next, None);
        }
    }

    /// The selected step, as edited.
    pub fn flow_selected_step(&self) -> Option<&FlowStep> {
        let id = self.routines.flow.selected.as_deref()?;
        find_step(&self.routines.flow.steps, id)
    }

    /// The autosave: the draft, or no draft once it matches the published steps again.
    pub fn flow_autosave(&mut self) {
        let Some(routine) = self.routines.current() else { return };
        if !self.routines.flow.unsaved || routine.flow.is_none() {
            return;
        }
        let steps = self.routines.flow.steps.clone();
        let same = revision(routine) > 0 && published(routine) == steps.as_slice();
        let id = routine.id.clone();
        self.routines.flow.unsaved = false;
        self.flow_call(RoutineCall::SaveDraft { id, steps: (!same).then_some(steps) }, After::Saved);
    }

    fn flow_flush(&mut self) {
        self.routines.timers.autosave_at = None;
        self.flow_autosave();
    }

    pub fn flow_publish(&mut self) {
        let Some(id) = self.routines.current().map(|routine| routine.id.clone()) else { return };
        if self.routines.flow.publishing {
            return;
        }
        self.flow_flush();
        self.routines.flow.publishing = true;
        let steps = self.routines.flow.steps.clone();
        self.flow_call(RoutineCall::Publish { id, steps }, After::Published);
    }

    pub fn flow_discard(&mut self) {
        let Some(routine) = self.routines.current() else { return };
        let (id, steps) = (routine.id.clone(), published(routine).to_vec());
        let flow = &mut self.routines.flow;
        flow.pop = None;
        flow.discarding = false;
        flow.unsaved = false;
        self.routines.timers.autosave_at = None;
        self.flow_call(RoutineCall::SaveDraft { id, steps: None }, After::Discarded);
        let first = steps.first().map(|step| step.id.clone());
        self.routines.flow.steps = steps;
        self.flow_select(first.as_deref().unwrap_or("trigger"));
    }

    pub fn flow_test(&mut self) {
        let Some(id) = self.routines.current().map(|routine| routine.id.clone()) else { return };
        self.flow_flush();
        self.flow_call(RoutineCall::FlowTest { id }, After::ShowRun);
    }

    pub fn flow_run_now(&mut self) {
        let Some(id) = self.routines.current().map(|routine| routine.id.clone()) else { return };
        if self.routines.flow.starting {
            return;
        }
        self.routines.flow.starting = true;
        self.flow_call(RoutineCall::RunNow { id }, After::ShowRun);
    }

    pub fn flow_toggle(&mut self) {
        let Some(routine) = self.routines.current() else { return };
        let (id, enabled) = (routine.id.clone(), !routine.enabled);
        self.flow_call(RoutineCall::SetEnabled { id, enabled }, After::Plain);
    }

    /// Approve, Reject, Pause, Resume, End or Retry on the Run drawn.
    pub fn flow_act(&mut self, act: Act) {
        let Some(routine) = self.routines.current() else { return };
        let Some(run) = shown_run(self, routine).map(|run| run.id.clone()) else { return };
        let id = routine.id.clone();
        self.routines.flow.pop = None;
        self.flow_call(RoutineCall::FlowAct { routine: id, run, act }, After::Acted);
    }

    fn flow_call(&mut self, call: RoutineCall, after: After) {
        let Some(key) = self.flow_key() else { return };
        self.routines.flow.error = None;
        let mut read: Read<RoutineReply> = Read::default();
        read.start_waking(self.source.routine_call(key.computer.as_str().into(), call), self.routine_wake());
        if read.loading() {
            self.routines.flow.calls.push((key.computer, read, after));
        } else {
            self.flow_landed(&key.computer, &read, after);
        }
    }

    fn flow_landed(&mut self, computer: &str, read: &Read<RoutineReply>, after: After) {
        let flow = &mut self.routines.flow;
        match after {
            After::Published => flow.publishing = false,
            After::ShowRun => flow.starting = false,
            _ => {}
        }
        match (read.ok(), read.error()) {
            (Some(reply), _) => match (after, reply) {
                (After::Published, _) => flow.pop = None,
                (After::ShowRun, RoutineReply::Run(Some(run))) => {
                    let id = run.id.clone();
                    self.routines_reload(computer);
                    self.flow_open_run(&id);
                    return;
                }
                (After::Acted, _) => {
                    flow.reject = None;
                    flow.note = None;
                }
                _ => {}
            },
            (None, Some(error)) if after == After::Saved => flow.error = Some(format!("Couldn't save the draft: {error}")),
            (None, Some(error)) => flow.error = Some(error.to_string()),
            (None, None) => {}
        }
        self.routines_reload(computer);
    }
}

/// `AppSpec::poll` for the page: answers that landed, the inspector's text, and the Settings tab's editor.
pub fn poll(s: &mut State) -> bool {
    let mut changed = false;
    for (computer, mut read, after) in std::mem::take(&mut s.routines.flow.calls) {
        if read.land() {
            s.flow_landed(&computer, &read, after);
            changed = true;
        } else {
            s.routines.flow.calls.push((computer, read, after));
        }
    }
    let open = s.routines.open && s.routines.current().is_some_and(|routine| routine.flow.is_some());
    if !open {
        return changed;
    }
    if s.routines.flow.loaded != s.routines.page {
        s.flow_open();
        changed = true;
    }
    changed |= fields::sync(s);
    if s.routines.flow.tab == Tab::Settings && s.routines.editor.is_none() {
        s.flow_settings();
        changed = true;
    }
    changed
}
