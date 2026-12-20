//! The separate-task suggestion tray (`WorkSuggestionTray.tsx`, `useWorkSuggestion` in `work-suggestion.ts`): when
//! Settings › Angelo › "Suggest separate work in Chats" is on and Angelo offered a task for the open Chat, a tray over
//! the prompt names it with Not now (Esc) and Accept (⌘Enter); a click on the line shows the brief. Once accepted it
//! reads "Accepted as a separate task." with Undo while the task can still be taken back, and Open; it goes after
//! three seconds unless the pointer rests on it or a call is in flight. Only this computer's Chats are followed.

mod view;

use serde_json::json;

use crate::angelo::snapshot::{Task, WorkSuggestion};
use crate::app::State;
use crate::data::LOCAL;
use crate::logic::identity::scopes::{computer_of_key, unqualify_key};

pub use view::tray;

/// `CONFIRMATION_MS`, in seconds.
const CONFIRMATION: f64 = 3.0;
const HIDE: &str = "composer/suggestion/hide";
const RESOLVE: &str = "angelo/suggestion";

/// What the tray remembers between frames (`useWorkSuggestion`'s state).
#[derive(Debug, Default)]
pub struct Memory {
    pending: Option<String>,
    hidden: Option<String>,
    pub hovered: bool,
    pub busy: bool,
    failure: Option<(String, String)>,
    expanded: Option<String>,
}

/// `canRetractSuggestion`: the task hasn't started, so Undo can take it back.
pub fn can_retract(task: Option<&Task>) -> bool {
    task.is_some_and(|task| {
        task.session.is_none()
            && !task.remote_task
            && !task.step
            && task.state != "started"
            && !(task.state == "routing" && task.project.is_some())
    })
}

/// What the tray shows.
pub struct Shown<'a> {
    pub entry: &'a WorkSuggestion,
    pub accepted: bool,
    pub expanded: bool,
    pub task: Option<&'a Task>,
    pub error: &'a str,
    pub name: &'a str,
    pub color: &'a str,
}

fn entry(s: &State) -> Option<&WorkSuggestion> {
    let key = &s.model.chat.key;
    if key.is_empty() || computer_of_key(key) != LOCAL {
        return None;
    }
    let snapshot = &s.angelo.snapshot;
    if !snapshot.enabled || !snapshot.suggest_in_chats {
        return None;
    }
    let chat = unqualify_key(key);
    snapshot.suggestions.iter().find(|item| item.chat_id == chat)
}

fn is_accepted(s: &State, entry: &WorkSuggestion) -> bool {
    let memory = &s.angelo.suggestion;
    entry.status == "accepted"
        && memory.pending.as_deref() == Some(entry.id.as_str())
        && memory.hidden.as_deref() != Some(entry.id.as_str())
}

/// The tray's `hidden` prop: a read-only Chat, a question, an approval, or the new-Chat tray.
fn held_back(s: &State) -> bool {
    use crate::workspace::chat::transcript::{live, question};
    let run = s.model.chat.thread.run.as_ref();
    !crate::workspace::chat::transcript::state::shown(s)
        || crate::workspace::chat::pills::documents::read_only(s)
        || question::asking(s).is_some()
        || run.is_some_and(|run| live::asking(s, run))
}

/// The tray's contents, or nothing while it is hidden or has no suggestion.
pub fn shown(s: &State) -> Option<Shown<'_>> {
    if held_back(s) {
        return None;
    }
    let entry = entry(s)?;
    let accepted = is_accepted(s, entry);
    if entry.status != "pending" && !accepted {
        return None;
    }
    let memory = &s.angelo.suggestion;
    let snapshot = &s.angelo.snapshot;
    let task = accepted.then(|| snapshot.tasks.iter().find(|task| task.id == entry.id)).flatten();
    let expanded = entry.permission_mode.is_some() && memory.expanded.as_deref() == Some(entry.id.as_str()) && !accepted;
    let error = memory.failure.as_ref().filter(|(id, _)| *id == entry.id).map_or("", |(_, message)| message.as_str());
    Some(Shown { entry, accepted, expanded, task, error, name: &snapshot.name, color: &snapshot.color })
}

/// Follows the snapshot: a new pending suggestion starts clean, and an accepted one leaves after its confirmation.
/// It writes the tracked state only when something changed, so a quiet frame leaves the composer as it was.
pub fn poll(s: &mut State) -> bool {
    let Some(entry) = entry(s).cloned() else {
        if s.timers.pending(HIDE) {
            s.timers.cancel(HIDE);
        }
        return false;
    };
    let mut changed = false;
    if entry.status == "pending" && s.angelo.suggestion.pending.as_deref() != Some(entry.id.as_str()) {
        let memory = &mut s.angelo.suggestion;
        memory.pending = Some(entry.id.clone());
        memory.failure = None;
        memory.hovered = false;
        changed = true;
    }
    let memory = &s.angelo.suggestion;
    if is_accepted(s, &entry) && !memory.hovered && !memory.busy {
        if !s.timers.pending(HIDE) {
            s.timers.after(HIDE, CONFIRMATION, |s| {
                let memory = &s.angelo.suggestion;
                if !memory.hovered && !memory.busy {
                    let pending = memory.pending.clone();
                    s.angelo.suggestion.hidden = pending;
                }
            });
        }
    } else if s.timers.pending(HIDE) {
        s.timers.cancel(HIDE);
    }
    changed
}

/// The pointer rests on the tray, or leaves it.
pub fn hover(s: &mut State, inside: bool) {
    if s.angelo.suggestion.hovered != inside {
        s.angelo.suggestion.hovered = inside;
    }
}

impl State {
    /// Opens or folds the brief (`toggleBrief`).
    pub fn suggestion_toggle_brief(&mut self) {
        let Some(shown) = shown(self) else { return };
        let id = shown.entry.id.clone();
        let open = shown.expanded;
        self.angelo.suggestion.expanded = (!open).then_some(id);
    }

    /// Accept, or Accept with its brief while that is open (`accept`).
    pub fn suggestion_accept(&mut self) {
        let Some(shown) = shown(self) else { return };
        let action = if shown.expanded { "accept-brief" } else { "accept" };
        self.suggestion_act(action);
    }

    /// `act`: asks the host to settle the suggestion; a refusal shows under the line.
    pub fn suggestion_act(&mut self, action: &'static str) {
        if self.angelo.suggestion.busy {
            return;
        }
        let Some(id) = entry(self).map(|entry| entry.id.clone()) else { return };
        let memory = &mut self.angelo.suggestion;
        memory.busy = true;
        memory.failure = None;
        let asked = id.clone();
        self.settings_request(RESOLVE, LOCAL, "orchestrator:suggestion:resolve", json!([id, action]), move |s, answer| {
            s.angelo.suggestion.busy = false;
            if let Err(error) = answer {
                let raw = error.to_string();
                let message = crate::logic::activity::send_retry::ipc_error_message(&raw);
                s.angelo.suggestion.failure = Some((asked.clone(), message.to_owned()));
            }
            s.angelo_read();
        });
    }

    /// Open: the task's Chat, else Angelo's page.
    pub fn suggestion_open(&mut self, tx: &mut rune::Tx) {
        let Some(shown) = shown(self) else { return };
        let key = shown.task.and_then(|task| self.task_chat_key(task));
        match key {
            Some(key) => self.open_chat(&key),
            None => self.open_angelo(tx),
        }
    }
}

/// ⌘Enter accepts and Escape dismisses while the prompt (or nothing) has focus and no menu, dialog or picker is
/// open; the key is taken so the composer doesn't hear it.
pub fn on_key(s: &mut State, key: &rune::KeyEvent, tx: &mut rune::Tx) -> bool {
    let wants_accept = key.key == rune::Key::Enter && (key.mods.cmd || key.mods.ctrl);
    if !wants_accept && key.key != rune::Key::Escape {
        return false;
    }
    if s.surfaces.any_open() || s.settings.open || s.palette.open || s.chat_column.pills.open.is_some() {
        return false;
    }
    if tx.focused().is_some_and(|focused| !focused.starts_with("composer")) {
        return false;
    }
    let Some(shown) = shown(s) else { return false };
    if shown.accepted {
        return false;
    }
    if wants_accept {
        s.suggestion_accept();
    } else {
        s.suggestion_act("dismiss");
    }
    true
}

#[cfg(test)]
mod tests;

pub mod scenes {
    use super::*;

    pub fn offer(s: &mut State) {
        let chat = unqualify_key(&s.model.chat.key);
        let brief = "Add exponential backoff to the journal sync and test it.";
        let _ = s.settings_call("local", "orchestrator:suggestion:offer", json!([chat, "Add the retry backoff", brief, "auto"]));
        s.angelo_read();
    }

    pub fn pending(s: &mut State) {
        s.model.edit_chat(|chat| chat.thread.run = None);
        offer(s);
    }

    pub fn accepted(s: &mut State) {
        pending(s);
        let id = s.angelo.snapshot.suggestions.first().map(|item| item.id.clone()).unwrap_or_default();
        let _ = s.settings_call("local", "orchestrator:suggestion:resolve", json!([id, "accept"]));
        s.angelo_read();
        s.angelo.suggestion.pending = Some(id);
    }
}
