//! Routines (WP-45) and flows (WP-46): the page the top bar's Routines button opens in place of the Chat
//! (`components/routines/RoutinesPage.tsx`).
//!
//! - `list.rs` and `row.rs`: the list of every computer's Routines, its filters and each row's menu.
//! - `page.rs` and `runs.rs`: one Routine's page and its Runs, with a Run Chat open beside the page (`split.rs`).
//! - `editor/`: New Routine and Edit.
//! - `flow/`: a flow Routine's page: its steps on a canvas, their inspectors, publishing and a Run.
//! - `timer.rs`: every timer the pages wait on.
//!
//! Each computer's Routines are read through [`crate::data::DataSource::routines`] and changed through
//! [`crate::data::DataSource::routine_call`]; a change reads that computer's list again, as main's `refreshRoutines`.

pub mod editor;
pub mod flow;
pub mod list;
pub mod page;
pub mod row;
pub mod runs;
pub mod scenes;
pub mod split;
pub mod timer;

#[cfg(test)]
mod tests;

use std::collections::{BTreeMap, HashSet};

use rune::{El, KeyEvent, Tx};

use crate::app::State;
use crate::data::Millis;
use crate::data::routines::{Routine, RoutineCall, RoutineReply};
use crate::data::{ChatPatch, HostWrite, LOCAL};
use crate::logic::routines::words::RunFilter;
use crate::logic::usage::time::{FixedZone, SystemZone, Zone};
use crate::theme::Look;
use crate::ui::overlay::Layer;
use crate::workspace::panel::changes::load::Read;

/// What the list's Show filter keeps.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Show {
    #[default]
    All,
    Heartbeats,
    Triggers,
    Paused,
}

impl Show {
    pub const ALL: [Show; 4] = [Show::All, Show::Heartbeats, Show::Triggers, Show::Paused];

    pub fn label(self) -> &'static str {
        match self {
            Show::All => "All Routines",
            Show::Heartbeats => "Heartbeats",
            Show::Triggers => "Triggers",
            Show::Paused => "Paused",
        }
    }
}

/// A Routine by its computer and id.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct RoutineKey {
    pub computer: String,
    pub id: String,
}

impl RoutineKey {
    pub fn of(routine: &Routine) -> RoutineKey {
        RoutineKey { computer: routine.computer.clone(), id: routine.id.clone() }
    }
}

/// Everything the Routines pages keep while the window is open.
#[derive(Default)]
pub struct Routines {
    pub open: bool,
    /// The Routine page shown instead of the list.
    pub page: Option<RoutineKey>,
    pub show: Show,
    /// The Computer filter: `None` is every computer.
    pub on_computer: Option<String>,
    /// Each computer's Routines, by computer id.
    pub lists: BTreeMap<String, Read<Vec<Routine>>>,
    /// Changes still on their way, with the computer to read again once each lands.
    pub calls: Vec<(String, Read<RoutineReply>)>,
    pub run_filter: RunFilter,
    /// How many days of Runs the page shows (`RunList`'s Show earlier days).
    pub shown_days: usize,
    /// Folds and older days opened on the Runs list.
    pub expanded: HashSet<String>,
    /// The Run Chat open beside the page, by Chat key.
    pub run_chat: Option<String>,
    /// The row or page asking whether to delete.
    pub confirm_delete: Option<RoutineKey>,
    pub error: Option<String>,
    /// A new webhook Routine's URL, shown on its page until dismissed.
    pub created_hook: Option<(RoutineKey, String)>,
    /// `routines:changed` pushes the lists were read after.
    pub pushes: u64,
    /// The time the pages read; `None` is the system clock. Scenes and tests pin it.
    pub clock: Option<Millis>,
    /// Times in UTC instead of this Mac's zone (scenes and tests).
    pub utc: bool,
    pub editor: Option<editor::Editor>,
    /// A text field's edits when no editor is open to take them.
    pub scratch: rune::TextEdit,
    pub flow: flow::FlowState,
    pub timers: timer::Timers,
}

impl Routines {
    pub fn now(&self) -> Millis {
        self.clock.unwrap_or_else(timer::system_now)
    }

    pub fn zone(&self) -> &'static dyn Zone {
        if self.utc { &FixedZone(0) } else { &SystemZone }
    }

    /// Every computer's Routines, this Mac's first.
    pub fn all(&self) -> Vec<&Routine> {
        let local = self.lists.get(LOCAL).into_iter();
        let others = self.lists.iter().filter(|(id, _)| id.as_str() != LOCAL).map(|(_, list)| list);
        local.chain(others).filter_map(Read::ok).flatten().collect()
    }

    pub fn find(&self, key: &RoutineKey) -> Option<&Routine> {
        self.lists.get(&key.computer)?.ok()?.iter().find(|routine| routine.id == key.id)
    }

    pub fn current(&self) -> Option<&Routine> {
        self.page.as_ref().and_then(|key| self.find(key))
    }
}

/// The hidden Run Chats with a result nobody opened, by Chat key, with their Routine's id (`unreadRunChats`).
pub fn unread_run_chats(s: &State) -> Vec<(String, String)> {
    let mut found = Vec::new();
    for scope in &s.sidebar.data.scopes {
        for chat in scope.state.sessions.values() {
            if let Some(routine) = chat.routine.as_ref().filter(|_| chat.unread && !chat.archived) {
                found.push((scope.project.scope().chat_key(chat.id), routine.routine_id.to_string()));
            }
        }
    }
    found.sort();
    found
}

pub fn unread_chats(s: &State) -> HashSet<String> {
    unread_run_chats(s).into_iter().map(|(chat, _)| chat).collect()
}

pub fn unread_routines(s: &State) -> HashSet<String> {
    unread_run_chats(s).into_iter().map(|(_, routine)| routine).collect()
}

/// A Chat's title from the sidebar's data, for "in <Chat>" and the Run Chat header.
pub fn chat_title(s: &State, key: &str) -> Option<String> {
    let (scope, id) = key.rsplit_once('#')?;
    let data = s.sidebar.data.scopes.iter().find(|data| data.project.scope().0.as_ref() == scope)?;
    let chat = data.state.sessions.values().find(|chat| chat.id.to_string() == id)?;
    Some(chat.display_title(&[]))
}

impl State {
    /// The top bar's Routines button, the palette's Routines and `routines.open`.
    pub fn open_routines(&mut self) {
        if self.canvas.open {
            self.close_canvas();
        }
        if self.designs_page_open() {
            self.designs_page_close();
        }
        self.routines.open = true;
        self.routines.page = None;
        self.routines.editor = None;
        self.routines.confirm_delete = None;
        self.routines_load();
    }

    /// Back to the Chat: Escape, the top bar's button again, or opening a Chat.
    pub fn leave_routines(&mut self) {
        self.routines.open = false;
        self.routines.run_chat = None;
        self.routines.editor = None;
    }

    pub fn toggle_routines(&mut self) {
        if self.routines.open { self.leave_routines() } else { self.open_routines() }
    }

    /// Reads every computer's Routines again.
    pub fn routines_load(&mut self) {
        self.routines.pushes = self.source.topic("routines:changed");
        let ids = self.sidebar.data.computers.ids();
        for id in ids {
            self.routines_reload(&id);
        }
    }

    pub fn routines_reload(&mut self, computer: &str) {
        let future = self.source.routines(computer.into());
        self.routines.lists.entry(computer.to_string()).or_insert_with(Read::sticky).start(future);
    }

    pub fn open_routine(&mut self, key: RoutineKey) {
        let flow = self.routines.find(&key).is_some_and(|routine| routine.flow.is_some());
        self.routines.page = Some(key);
        self.routines.run_filter = RunFilter::All;
        self.routines.shown_days = runs::FIRST_DAYS;
        self.routines.expanded.clear();
        self.routines.confirm_delete = None;
        self.routines.error = None;
        if flow {
            self.flow_open();
        }
    }

    /// The page's Back: the list.
    pub fn routine_back(&mut self) {
        self.routines.page = None;
        self.routines.run_chat = None;
        self.routines.created_hook = None;
        self.routines.editor = None;
        self.routines.flow = self.routines.flow.closed();
    }

    /// Sends `call` to `computer`; its answer when it lands at once. The computer's list is read again after it.
    pub fn routine_call(&mut self, computer: &str, call: RoutineCall) -> Option<RoutineReply> {
        self.routines.error = None;
        let mut read: Read<RoutineReply> = Read::default();
        read.start(self.source.routine_call(computer.into(), call));
        if read.loading() {
            self.routines.calls.push((computer.to_string(), read));
            return None;
        }
        let answer = match read.ok() {
            Some(reply) => Some(reply.clone()),
            None => {
                self.routines.error = read.error().map(str::to_string);
                None
            }
        };
        self.routines_reload(computer);
        answer
    }

    /// Pause or Resume.
    pub fn set_routine_enabled(&mut self, key: &RoutineKey, enabled: bool) {
        self.routine_call(&key.computer, RoutineCall::SetEnabled { id: key.id.clone(), enabled });
    }

    pub fn run_routine_now(&mut self, key: &RoutineKey) {
        self.routine_call(&key.computer, RoutineCall::RunNow { id: key.id.clone() });
    }

    pub fn delete_routine(&mut self, key: &RoutineKey) {
        self.routines.confirm_delete = None;
        if self.routines.page.as_ref() == Some(key) {
            self.routine_back();
        }
        self.routine_call(&key.computer, RoutineCall::Delete { id: key.id.clone() });
    }

    /// Mark as read: every unread Run Chat of the Routine (`markRoutineRead`).
    pub fn mark_routine_read(&mut self, id: &str) {
        for (chat, routine) in unread_run_chats(self) {
            if routine != id {
                continue;
            }
            if let Some(row) = self.sidebar.data.chat_mut(&chat) {
                row.unread = false;
            }
            self.sidebar_send(HostWrite::PatchChat { chat, patch: ChatPatch::Unread(false) });
        }
        self.sidebar.refresh();
    }

    /// A Run's Chat, beside the page.
    pub fn open_run_chat(&mut self, key: &str) {
        self.routines.run_chat = Some(key.to_string());
        self.open_chat(key);
        if let Some(row) = self.sidebar.data.chat_mut(key) {
            row.unread = false;
        }
    }

    pub fn close_run_chat(&mut self) {
        self.routines.run_chat = None;
    }

    /// A row's Open Chat: the Chat itself, leaving Routines.
    pub fn routine_open_chat(&mut self, key: &str) {
        self.leave_routines();
        self.open_chat(key);
    }
}

/// `AppSpec::poll`: changes and reads that answered, and the timers.
pub fn poll(s: &mut State, clock: f64, tx: &mut Tx) -> bool {
    let mut changed = false;
    if s.routines.open && s.source.topic("routines:changed") != s.routines.pushes {
        s.routines_load();
        changed = true;
    }
    for list in s.routines.lists.values_mut() {
        changed |= list.land();
    }
    let mut reload = Vec::new();
    for (computer, mut read) in std::mem::take(&mut s.routines.calls) {
        if read.land() {
            if let Some(error) = read.error() {
                s.routines.error = Some(error.to_string());
            }
            reload.push(computer);
            changed = true;
        } else {
            s.routines.calls.push((computer, read));
        }
    }
    for computer in reload {
        s.routines_reload(&computer);
    }
    changed |= editor::poll(s);
    changed |= flow::poll(s);
    changed | timer::poll(s, clock, tx)
}

/// Escape on the Routines pages: closes the run pane, then the editor, then the page, then Routines.
pub fn escape_key(s: &mut State, key: &KeyEvent, _: &mut Tx) -> bool {
    if !s.routines.open || key.key != rune::Key::Escape || s.surfaces.any_open() || s.settings.open {
        return false;
    }
    if s.routines.confirm_delete.take().is_some() {
    } else if s.routines.run_chat.is_some() {
        s.close_run_chat();
    } else if s.routines.editor.is_some() {
        s.routine_editor_escape();
    } else if s.routines.page.is_some() {
        s.routine_back();
    } else {
        s.leave_routines();
    }
    true
}

/// The main area while Routines is open: the editor, a Routine's page or the list, with a Run Chat beside it.
pub fn view(s: &State, look: Look, layer: &mut Layer) -> El {
    if s.routines.run_chat.is_some() {
        return split::view(s, look, layer);
    }
    content(s, look, layer, false)
}

fn content(s: &State, look: Look, layer: &mut Layer, narrow: bool) -> El {
    if let Some(editing) = s.routines.editor.as_ref().filter(|_| !flow::embeds_editor(s)) {
        return editor::view(s, editing, look, layer);
    }
    match s.routines.current() {
        Some(routine) if routine.flow.is_some() => flow::view(s, routine, look, layer),
        Some(routine) => page::view(s, routine, look, layer, narrow),
        None => list::view(s, look, layer, narrow),
    }
}
