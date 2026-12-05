//! New Routine and Edit (`RoutineEditor.tsx`, `use-routine-form.tsx`): the form in place of the page, saved through
//! `routines:create` or `routines:update`.
//!
//! - `view.rs`: the form, top to bottom.
//! - `panels.rs`: the Schedule and Where popovers, the Linear and webhook rows.
//! - `pick.rs`: the selects, as fields and as chips.
//! - `prompt.rs`: the prompt with its `{{` placeholder list.
//!
//! The text fields' `TextEdit`s hold their text; [`Editor::form`] reads them into the [`RoutineForm`] the shared rules
//! check, so a change is seen without a handler per field.

pub mod panels;
pub mod pick;
pub mod prompt;
pub mod view;

#[cfg(test)]
mod tests;

use rune::TextEdit;

use super::RoutineKey;
use crate::app::State;
use crate::data::routines::model::{DAY_MS, MINUTE_MS, Target, TargetProject, Trigger};
use crate::data::routines::{LinearOptions, Routine, RoutineCall, RoutineReply};
use crate::data::{LOCAL, Millis};
use crate::logic::routines::form::{
    Field, FormError, RoutineForm, RunIn, ScheduleMode, StopKind, TriggerKind, empty_form, form_from_routine, form_to_input,
    form_to_update, is_comment, schedule_cron, with_run_in,
};
use crate::logic::routines::words::{ORCHESTRATOR_WHERE, trigger_chip_text};
use crate::logic::usage::time::{Zone, days_from_civil, local_time};
use crate::workspace::panel::changes::load::Read;

pub use view::view;

/// The popover open over a chip.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Panel {
    Schedule,
    Where,
}

/// The form's text fields.
#[derive(Default)]
pub struct Texts {
    pub name: TextEdit,
    pub prompt: TextEdit,
    pub cron: TextEdit,
    pub time: TextEdit,
    pub label: TextEdit,
    pub state: TextEdit,
    pub header: TextEdit,
    pub secret: TextEdit,
    pub runs: TextEdit,
    pub date: TextEdit,
}

/// The `{{` list under the prompt: the row picked, and the `{{` Escape dismissed.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct PromptList {
    pub active: usize,
    pub dismissed: Option<usize>,
}

/// The open editor: a new Routine, or the one it edits.
pub struct Editor {
    pub editing: Option<RoutineKey>,
    /// Everything the form holds but its text fields, which [`Editor::form`] reads from [`Editor::texts`].
    pub fields: RoutineForm,
    pub texts: Texts,
    /// The form as it opened, to tell whether it changed.
    pub initial: RoutineForm,
    pub flow: bool,
    pub initial_flow: bool,
    pub opened_at: Millis,
    /// The zone a new schedule is in.
    pub zone: String,
    /// The last check's problem, shown until the form changes.
    pub error: Option<(FormError, RoutineForm)>,
    pub top_error: Option<String>,
    pub delete_error: Option<String>,
    pub panel: Option<Panel>,
    /// Discard your changes? after Cancel or Escape on a changed form.
    pub asking: bool,
    pub confirming: bool,
    pub rotating: bool,
    pub created: bool,
    /// Each source computer's Projects and Chats.
    pub targets: Vec<(String, Read<RoutineReply>)>,
    pub linear: Read<RoutineReply>,
    /// The (computer, workspace, team) the Linear options were read for.
    pub linear_for: Option<(String, String, String)>,
    pub hook: Read<RoutineReply>,
    /// The save on its way, with the computer it went to.
    pub saving: Option<(String, Read<RoutineReply>)>,
    pub prompt_list: PromptList,
}

fn edit_of(text: &str) -> TextEdit {
    TextEdit::new(text)
}

/// `YYYY-MM-DD` of `at` on `zone`'s calendar.
pub fn date_value(at: Millis, zone: &dyn Zone) -> String {
    let wall = local_time(at, zone);
    format!("{:04}-{:02}-{:02}", wall.year, wall.month, wall.day)
}

/// 23:59 on the day a `YYYY-MM-DD` names, on `zone`'s calendar (`dateAt`).
pub fn date_at(value: &str, zone: &dyn Zone) -> Option<Millis> {
    let mut parts = value.trim().splitn(3, '-');
    let (y, m, d) = (parts.next()?, parts.next()?, parts.next()?);
    if y.len() != 4 || m.len() != 2 || d.len() != 2 {
        return None;
    }
    let (year, month, day): (i64, i64, i64) = (y.parse().ok()?, m.parse().ok()?, d.parse().ok()?);
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let wall = days_from_civil(year, month, day) * DAY_MS + (23 * 60 + 59) * MINUTE_MS;
    Some(wall - i64::from(zone.offset_minutes(wall)) * MINUTE_MS)
}

impl Editor {
    fn open(editing: Option<RoutineKey>, fields: RoutineForm, flow: bool, now: Millis, zone: String, z: &dyn Zone) -> Editor {
        let texts = Texts {
            name: edit_of(&fields.name),
            prompt: edit_of(&fields.prompt),
            cron: edit_of(&fields.schedule.cron),
            time: edit_of(&fields.schedule.time),
            label: edit_of(&fields.linear.label),
            state: edit_of(&fields.linear.state),
            header: edit_of(&fields.webhook.signing_header),
            secret: edit_of(&fields.webhook.signing_secret),
            runs: edit_of(&fields.stop.runs.to_string()),
            date: edit_of(&date_value(fields.stop.at, z)),
        };
        Editor {
            editing,
            initial: fields.clone(),
            fields,
            texts,
            flow,
            initial_flow: flow,
            opened_at: now,
            zone,
            error: None,
            top_error: None,
            delete_error: None,
            panel: None,
            asking: false,
            confirming: false,
            rotating: false,
            created: false,
            targets: Vec::new(),
            linear: Read::default(),
            linear_for: None,
            hook: Read::default(),
            saving: None,
            prompt_list: PromptList::default(),
        }
    }

    /// The form as it stands: the fields with the text fields' text.
    pub fn form(&self, zone: &dyn Zone) -> RoutineForm {
        let mut form = self.fields.clone();
        let t = &self.texts;
        form.name = t.name.text.clone();
        form.prompt = t.prompt.text.clone();
        form.schedule.cron = t.cron.text.clone();
        form.schedule.time = t.time.text.clone();
        form.linear.label = t.label.text.clone();
        form.linear.state = t.state.text.clone();
        form.webhook.signing_header = t.header.text.clone();
        form.webhook.signing_secret = t.secret.text.clone();
        form.stop.runs = t.runs.text.trim().parse().unwrap_or(0);
        if let Some(at) = date_at(&t.date.text, zone) {
            form.stop.at = at.min(self.opened_at + 30 * DAY_MS - MINUTE_MS);
        }
        form
    }

    pub fn dirty(&self, zone: &dyn Zone) -> bool {
        !self.created && (self.form(zone) != self.initial || self.flow != self.initial_flow)
    }

    /// The problem to show: the last check's, until the form changes.
    pub fn problem(&self, zone: &dyn Zone) -> Option<&FormError> {
        self.error.as_ref().filter(|(_, at)| *at == self.form(zone)).map(|(error, _)| error)
    }

    pub fn orchestrated(&self) -> bool {
        self.fields.run_in == RunIn::Orchestrator
    }

    pub fn comment_trigger(&self) -> bool {
        is_comment(&self.fields)
    }

    /// A Linear comment Routine whose comments go into the issue's Chat.
    pub fn comment(&self) -> bool {
        self.comment_trigger() && !self.orchestrated()
    }

    pub fn heartbeat(&self) -> bool {
        self.fields.run_in == RunIn::Chat && !self.comment()
    }

    /// Every source computer's Projects, as they land.
    pub fn projects(&self) -> Vec<&TargetProject> {
        self.targets
            .iter()
            .filter_map(|(_, read)| match read.ok() {
                Some(RoutineReply::Targets(projects)) => Some(projects.iter()),
                _ => None,
            })
            .flatten()
            .collect()
    }

    pub fn targets_loading(&self) -> bool {
        self.targets.iter().any(|(_, read)| read.loading() || read.unread())
    }

    pub fn project(&self) -> Option<&TargetProject> {
        self.projects().into_iter().find(|project| project.path == self.fields.project_path)
    }

    pub fn linear_options(&self) -> Option<&LinearOptions> {
        match self.linear.ok() {
            Some(RoutineReply::Linear(options)) => Some(options),
            _ => None,
        }
    }

    pub fn hook_url(&self) -> Option<&str> {
        match self.hook.ok() {
            Some(RoutineReply::Hook(url)) if !url.is_empty() => Some(url),
            _ => None,
        }
    }

    pub fn busy(&self) -> bool {
        self.saving.as_ref().is_some_and(|(_, read)| read.loading())
    }

    /// Name and prompt written: Create can go.
    pub fn ready(&self) -> bool {
        !self.texts.name.text.trim().is_empty() && (self.flow || !self.texts.prompt.text.trim().is_empty())
    }

    /// The trigger chip's words (`draftTriggerText`).
    pub fn trigger_text(&self, zone: &dyn Zone) -> String {
        let form = self.form(zone);
        match form.trigger {
            TriggerKind::Schedule => match schedule_cron(&form.schedule) {
                Ok(cron) => trigger_chip_text(&Trigger::Schedule { cron, timezone: form.schedule.timezone.clone() }, Some(&self.zone)),
                Err(_) => "Schedule".into(),
            },
            TriggerKind::Linear => {
                let opt = |text: &str| (!text.is_empty()).then(|| text.to_string());
                trigger_chip_text(
                    &Trigger::Linear {
                        workspace: form.linear.workspace.clone(),
                        event: form.linear.event,
                        team: opt(&form.linear.team),
                        label: opt(&form.linear.label),
                        state: opt(&form.linear.state),
                    },
                    None,
                )
            }
            TriggerKind::Webhook => "Webhook".into(),
        }
    }

    /// The Where chip's words (`whereLabel`).
    pub fn where_text(&self) -> String {
        if self.orchestrated() {
            return ORCHESTRATOR_WHERE.into();
        }
        if self.comment_trigger() {
            return "The issue's Chat".into();
        }
        if self.heartbeat() {
            let title = self.chat_choices().into_iter().find(|(id, _)| *id == self.fields.chat_id).map(|(_, title)| title);
            return format!("In {}", title.unwrap_or_else(|| "a Chat".into()));
        }
        let name = self
            .project()
            .map(|project| project.name.clone())
            .unwrap_or_else(|| self.fields.project_path.rsplit('/').find(|part| !part.is_empty()).unwrap_or_default().to_string());
        let place = if name.is_empty() { "a Project".to_string() } else { name };
        format!("New {} in {place}", if self.fields.run_in == RunIn::Worktree { "Worktree" } else { "Chat" })
    }

    /// The Chat select's choices: the Project's Chats, and the Routine's own when it isn't among them.
    pub fn chat_choices(&self) -> Vec<(String, String)> {
        let mut choices: Vec<(String, String)> = self
            .project()
            .map(|project| {
                project
                    .chats
                    .iter()
                    .map(|(id, title)| (id.clone(), if title.is_empty() { "Untitled Chat".into() } else { title.clone() }))
                    .collect()
            })
            .unwrap_or_default();
        if !self.fields.chat_id.is_empty() && !choices.iter().any(|(id, _)| *id == self.fields.chat_id) {
            choices.insert(0, (self.fields.chat_id.clone(), "This Chat".into()));
        }
        choices
    }

    /// Clears the shown problems, as any change does in main.
    fn changed(&mut self) {
        self.top_error = None;
    }

    pub fn set_trigger(&mut self, trigger: TriggerKind) {
        self.changed();
        if trigger != TriggerKind::Schedule && self.fields.run_in == RunIn::Chat {
            self.fields.run_in = RunIn::Worktree;
        }
        self.fields.trigger = trigger;
    }

    pub fn set_flow(&mut self, on: bool, now: Millis) {
        self.flow = on;
        if on && matches!(self.fields.run_in, RunIn::Chat | RunIn::Orchestrator) {
            self.fields = with_run_in(&self.fields, RunIn::Worktree, now);
        }
    }

    pub fn set_run_in(&mut self, run_in: RunIn, now: Millis, zone: &dyn Zone) {
        let kind = self.fields.stop.kind;
        self.fields = with_run_in(&self.fields, run_in, now);
        if kind != self.fields.stop.kind {
            self.texts.date = edit_of(&date_value(self.fields.stop.at, zone));
        }
    }

    pub fn set_schedule_mode(&mut self, mode: ScheduleMode) {
        self.changed();
        self.fields.schedule.mode = mode;
    }

    pub fn set_stop(&mut self, kind: StopKind) {
        self.changed();
        self.fields.stop.kind = kind;
    }
}

/// The open editor, for a handler.
pub fn with(s: &mut State, f: impl FnOnce(&mut Editor)) {
    if let Some(editor) = s.routines.editor.as_mut() {
        f(editor);
    }
}

/// A text field of the open editor, for its `on_edit`.
pub fn text_of(s: &mut State, pick: fn(&mut Texts) -> &mut TextEdit) -> &mut TextEdit {
    let routines = &mut *s.routines;
    match routines.editor.as_mut() {
        Some(editor) => pick(&mut editor.texts),
        None => &mut routines.scratch,
    }
}

/// The zone a new schedule is in: UTC when the pages are pinned to it, else this computer's.
fn zone_name(s: &State) -> String {
    if s.routines.utc { "UTC".into() } else { crate::settings::notifications::local_zone() }
}

impl State {
    pub fn routine_new(&mut self) {
        let now = self.routines.now();
        let zone = zone_name(self);
        let mut form = empty_form(&zone, now);
        if self.routines.orchestrated {
            form.run_in = RunIn::Orchestrator;
        }
        let mut editor = Editor::open(None, form, false, now, zone, self.routines.zone());
        let mut sources = vec![LOCAL.to_string()];
        sources
            .extend(self.routines.lists.iter().filter(|(id, list)| id.as_str() != LOCAL && list.ok().is_some()).map(|(id, _)| id.clone()));
        for computer in sources {
            let mut read = Read::default();
            read.start_waking(self.source.routine_call(computer.as_str().into(), RoutineCall::Targets), self.read_waker());
            editor.targets.push((computer, read));
        }
        self.routines.editor = Some(editor);
        self.routine_editor_landed();
    }

    pub fn routine_edit(&mut self, key: &RoutineKey) {
        let Some(routine) = self.routines.find(key).cloned() else { return };
        let now = self.routines.now();
        let zone = zone_name(self);
        let fields = form_from_routine(&routine, &zone, now);
        let mut editor = Editor::open(Some(key.clone()), fields, routine.flow.is_some(), now, zone, self.routines.zone());
        let mut read = Read::default();
        read.start_waking(self.source.routine_call(key.computer.as_str().into(), RoutineCall::Targets), self.read_waker());
        editor.targets.push((key.computer.clone(), read));
        if matches!(routine.trigger, Trigger::Webhook { .. }) {
            let hook = self.source.routine_call(key.computer.as_str().into(), RoutineCall::Hook { id: key.id.clone() });
            editor.hook.start_waking(hook, self.read_waker());
        }
        self.routines.editor = Some(editor);
        self.routine_editor_landed();
    }

    /// The editor's Routine, when it edits one.
    pub fn routine_editing(&self) -> Option<&Routine> {
        self.routines.editor.as_ref().and_then(|editor| editor.editing.as_ref()).and_then(|key| self.routines.find(key))
    }

    /// The computer a Linear Routine's options come from: the edited Routine's, else the Project's.
    fn linear_computer(&self, editor: &Editor) -> String {
        if let Some(key) = &editor.editing {
            return key.computer.clone();
        }
        editor.project().map_or_else(|| LOCAL.to_string(), |project| project.computer.clone())
    }

    /// What the editor does once a read lands: the first Project picked, a heartbeat's Project found, the Linear options
    /// read for the workspace and team.
    pub fn routine_editor_landed(&mut self) {
        let Some(computer) = self.routines.editor.as_ref().map(|editor| self.linear_computer(editor)) else { return };
        let Some(editor) = self.routines.editor.as_mut() else { return };
        if editor.fields.project_path.is_empty() {
            let chat = editor.fields.chat_id.clone();
            let found = editor
                .projects()
                .into_iter()
                .find(|project| chat.is_empty() || project.chats.iter().any(|(id, _)| *id == chat))
                .map(|project| project.path.clone());
            if let Some(path) = found {
                editor.fields.project_path = path;
            }
        }
        if let Some(options) = editor.linear_options()
            && editor.fields.linear.workspace.is_empty()
            && let Some((id, _)) = options.workspaces.first()
        {
            editor.fields.linear.workspace = id.clone();
        }
        if editor.fields.trigger != TriggerKind::Linear {
            return;
        }
        let wanted = (computer.clone(), editor.fields.linear.workspace.clone(), editor.fields.linear.team.clone());
        if editor.linear_for.as_ref() == Some(&wanted) {
            return;
        }
        if editor.linear_for.as_ref().is_some_and(|(was, _, _)| *was != computer) {
            let linear = &mut editor.fields.linear;
            linear.workspace.clear();
            linear.team.clear();
            editor.texts.label = TextEdit::default();
            editor.texts.state = TextEdit::default();
        }
        editor.linear_for = Some((computer.clone(), editor.fields.linear.workspace.clone(), editor.fields.linear.team.clone()));
        let workspace = editor.fields.linear.workspace.clone();
        let team = Some(editor.fields.linear.team.clone()).filter(|team| !team.is_empty());
        let future = self.source.routine_call(computer.as_str().into(), RoutineCall::LinearOptions { workspace, team });
        let wake = self.read_waker();
        if let Some(editor) = self.routines.editor.as_mut() {
            editor.linear.start_waking(future, wake);
        }
        self.routine_editor_landed();
    }

    /// Save or Create: checks the form, then sends it.
    pub fn routine_save(&mut self) {
        let now = self.routines.now();
        let zone = self.routines.zone();
        let editing = self.routine_editing().cloned();
        let Some(editor) = self.routines.editor.as_mut() else { return };
        if editor.created || editor.busy() {
            return;
        }
        let form = editor.form(zone);
        let checked =
            if editor.flow && form.prompt.trim().is_empty() { RoutineForm { prompt: "flow".into(), ..form.clone() } } else { form.clone() };
        let call = match &editing {
            Some(routine) => form_to_update(&checked, routine, now).map(|mut patch| {
                if editor.flow {
                    patch.prompt = routine.prompt.clone();
                }
                RoutineCall::Update { id: routine.id.clone(), patch }
            }),
            None => form_to_input(&checked, now).map(|mut input| {
                if editor.flow {
                    input.prompt = form.prompt.trim().to_string();
                    input.flow = true;
                }
                RoutineCall::Create(input)
            }),
        };
        let call = match call {
            Ok(call) => call,
            Err(mut error) => {
                if editor.comment() && matches!(error.field, Field::Project | Field::RunIn | Field::Chat) {
                    error.field = Field::Workspace;
                }
                editor.error = Some((error, form));
                return;
            }
        };
        editor.top_error = None;
        let computer = match (&editing, &call) {
            (Some(routine), _) => routine.computer.clone(),
            (None, RoutineCall::Create(input)) => match &input.target {
                Target::NewChat { project_path, .. } => editor
                    .projects()
                    .into_iter()
                    .find(|project| project.path == *project_path)
                    .map_or_else(|| LOCAL.to_string(), |project| project.computer.clone()),
                Target::Chat { chat_id } => crate::logic::identity::scopes::computer_of_key(chat_id).to_string(),
                Target::Orchestrator => LOCAL.to_string(),
            },
            _ => LOCAL.to_string(),
        };
        let mut read = Read::default();
        read.start_waking(self.source.routine_call(computer.as_str().into(), call), self.read_waker());
        if let Some(editor) = self.routines.editor.as_mut() {
            editor.saving = Some((computer, read));
        }
        self.routine_save_landed();
    }

    /// The save's answer: a new Routine opens its page, an edit goes back to the page.
    fn routine_save_landed(&mut self) {
        let Some(editor) = self.routines.editor.as_mut() else { return };
        let Some((computer, read)) = editor.saving.as_ref() else { return };
        if read.loading() {
            return;
        }
        let computer = computer.clone();
        if let Some(error) = read.error() {
            editor.top_error = Some(error.to_string());
            editor.saving = None;
            return;
        }
        let reply = read.ok().cloned();
        let editing = editor.editing.clone();
        self.routines_reload(&computer);
        match (editing, reply) {
            (None, Some(RoutineReply::Routine { routine, hook_url })) => {
                if let Some(editor) = self.routines.editor.as_mut() {
                    editor.created = true;
                }
                let key = RoutineKey { computer, id: routine.id.clone() };
                if let Some(list) = self.routines.lists.get_mut(&key.computer)
                    && let Some(routines) = list.ok_mut()
                    && !routines.iter().any(|known| known.id == routine.id)
                {
                    routines.insert(0, Routine { computer: key.computer.clone(), ..*routine });
                }
                self.routines.editor = None;
                self.open_routine(key.clone());
                self.routines.created_hook = hook_url.map(|url| (key, url));
            }
            _ => self.routines.editor = None,
        }
    }

    /// Cancel: asks first when the form changed.
    pub fn routine_cancel(&mut self) {
        let zone = self.routines.zone();
        let Some(editor) = self.routines.editor.as_mut() else { return };
        if editor.dirty(zone) {
            editor.asking = true;
        } else {
            self.routines.editor = None;
        }
    }

    /// Escape on the editor: the open popover, the prompt's list, the Discard question, then Cancel.
    pub fn routine_editor_escape(&mut self) {
        let Some(editor) = self.routines.editor.as_mut() else { return };
        if editor.panel.take().is_some() {
            return;
        }
        if prompt::list_open(editor) {
            prompt::dismiss(editor);
            return;
        }
        if editor.asking {
            editor.asking = false;
            return;
        }
        self.routine_cancel();
    }

    /// The Delete box's Delete.
    pub fn routine_editor_delete(&mut self) {
        let Some(key) = self.routines.editor.as_ref().and_then(|editor| editor.editing.clone()) else { return };
        self.routine_call(&key.computer, RoutineCall::Delete { id: key.id.clone() });
        if let Some(error) = self.routines.error.take() {
            with(self, |editor| {
                editor.confirming = false;
                editor.delete_error = Some(error);
            });
            return;
        }
        self.routines.editor = None;
        self.routines.page = None;
    }

    /// Rotate's confirm: a new URL; the old one stops working.
    pub fn routine_rotate_hook(&mut self) {
        let Some(key) = self.routines.editor.as_ref().and_then(|editor| editor.editing.clone()) else { return };
        let future = self.source.routine_call(key.computer.as_str().into(), RoutineCall::RotateHook { id: key.id.clone() });
        let wake = self.read_waker();
        with(self, |editor| {
            editor.rotating = false;
            editor.hook.start_waking(future, wake);
        });
    }
}

/// Lands the editor's reads; true when one landed.
pub fn poll(s: &mut State) -> bool {
    let Some(editor) = s.routines.editor.as_mut() else { return false };
    let mut changed = false;
    for (_, read) in &mut editor.targets {
        changed |= read.land();
    }
    changed |= editor.linear.land();
    changed |= editor.hook.land();
    let saved = editor.saving.as_mut().is_some_and(|(_, read)| read.land());
    if changed {
        s.routine_editor_landed();
    }
    if saved {
        s.routine_save_landed();
    }
    changed || saved
}
