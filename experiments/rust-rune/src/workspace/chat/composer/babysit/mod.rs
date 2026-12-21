//! Angelo babysitting the PR a sidebar Chat opened (`composer/BabysitTray.tsx`, `lib/angelo-babysit.ts`): one row
//! docked over the composer, like the `@` menu's tray, that opens into what Angelo is doing now, what needs the
//! owner and its passes by what they did. The status is `babysit:status` on the Chat's computer, read when the Chat
//! opens and again on each `babysit:changed` or `routines:changed` push; the buttons are `babysit:act`
//! (`accept`, `decline`, `hand-back`, `resume`, `dismiss`, `answer`, `merge`), `routines:update` and
//! `routines:delete` for Pause, Resume and Stop watching, and `agent:respond-permission` on Angelo's own Chat.

mod view;

#[cfg(test)]
mod tests;

use std::collections::BTreeMap;

use serde_json::{Value, json};

pub use view::tray;

use super::Composer;
use crate::app::State;
use crate::logic::angelo_babysit::{State as Phase, Status};

pub const CHANGED: &str = "babysit:changed";
const ROUTINES: &str = "routines:changed";
const STATUS_SLOT: &str = "babysit/status";
const ACT_SLOT: &str = "babysit/act";
/// What `babysitAct` failing without a reason says.
const FAILED: &str = "GitHub didn't do it.";

/// The tray's state for the open Chat.
#[derive(Clone, Debug, Default)]
pub struct Babysit {
    /// The Chat the status below was asked for.
    pub chat: Option<String>,
    /// The `babysit:changed` and `routines:changed` pushes it was read after.
    pub pushes: (u64, u64),
    pub status: Option<Status>,
    pub open: bool,
    /// The merge target the first press of Merge asked to confirm.
    pub confirming: Option<String>,
    pub busy: bool,
    pub error: Option<String>,
    /// The labels picked for each question of the open question, by question id.
    pub picks: BTreeMap<String, Vec<String>>,
    seen: Option<Phase>,
    /// Groups the owner folded or opened, by kind.
    pub groups: BTreeMap<String, bool>,
}

impl Babysit {
    /// Whether group `kind` shows its passes: fixes start open, the rest folded.
    pub fn group_open(&self, kind: &str) -> bool {
        self.groups.get(kind).copied().unwrap_or(kind == "fixed")
    }

    fn take(&mut self, status: Option<Status>) {
        let phase = status.as_ref().map(|status| status.state);
        if phase != self.seen {
            self.confirming = None;
            if matches!(phase, Some(Phase::NeedsYou | Phase::Asking)) {
                self.open = true;
            }
            if phase.is_none() {
                self.open = false;
                self.picks.clear();
            }
            self.seen = phase;
        }
        if status.as_ref().map(|status| status.attention.as_ref().map(|a| a.request_id().to_owned()))
            != self.status.as_ref().map(|status| status.attention.as_ref().map(|a| a.request_id().to_owned()))
        {
            self.picks.clear();
        }
        self.status = status;
    }
}

impl Composer {
    /// The open Chat's id as the host names it for `babysit:*` (`unqualifyKey`): its Project's path and its number.
    fn babysit_chat_id(&self) -> Option<String> {
        let chat = self.chat.as_ref()?;
        let key = chat.scope.as_str();
        let path = key.split_once('|').map_or(key, |(_, path)| path);
        Some(format!("{path}#{}", chat.id))
    }
}

impl State {
    fn babysit_pushes(&self) -> (u64, u64) {
        (self.source.topic(CHANGED), self.source.topic(ROUTINES))
    }

    /// `babysit:status` for the open Chat on its computer.
    pub fn babysit_status_read(&mut self) {
        let Some(chat) = self.composer.chat.as_ref().map(|chat| (chat.key.clone(), chat.scope.computer().to_owned())) else { return };
        let Some(id) = self.composer.babysit_chat_id() else { return };
        let (key, computer) = chat;
        let pushes = self.babysit_pushes();
        self.composer.babysit.chat = Some(key.clone());
        self.composer.babysit.pushes = pushes;
        self.settings_request(STATUS_SLOT, &computer, "babysit:status", json!([id]), move |s, answer| {
            if s.composer.babysit.chat.as_deref() != Some(key.as_str()) {
                return;
            }
            if let Ok(value) = answer {
                s.composer.babysit.take(Status::decode(&value));
            }
        });
    }

    fn babysit_call(&mut self, method: &str, args: Value, after: impl FnOnce(&mut State, &Value) + 'static) {
        let Some(computer) = self.composer.chat.as_ref().map(|chat| chat.scope.computer().to_owned()) else { return };
        let key = self.composer.babysit.chat.clone();
        self.composer.babysit.busy = true;
        self.composer.babysit.error = None;
        self.settings_request(ACT_SLOT, &computer, method, args, move |s, answer| {
            if s.composer.babysit.chat != key {
                return;
            }
            s.composer.babysit.busy = false;
            match answer {
                Ok(value) if value["ok"] == false => {
                    s.composer.babysit.error = Some(value["message"].as_str().unwrap_or(FAILED).to_owned());
                }
                Ok(value) => after(s, &value),
                Err(error) => s.composer.babysit.error = Some(error.to_string()),
            }
            s.babysit_status_read();
        });
    }

    /// `babysitAct(chatId, action, input)`.
    pub fn babysit_act(&mut self, action: &str, input: Value) {
        let Some(id) = self.composer.babysit_chat_id() else { return };
        self.babysit_call("babysit:act", json!([id, action, input]), |_, _| {});
    }

    fn babysit_routine(&self) -> Option<String> {
        self.composer.babysit.status.as_ref().map(|status| status.routine_id.clone())
    }

    /// The input of the watch's own `babysit:act`s: its routine.
    fn babysit_input(&self) -> Value {
        json!({ "routineId": self.babysit_routine() })
    }

    pub fn babysit_simple(&mut self, action: &'static str) {
        let input = self.babysit_input();
        self.babysit_act(action, input);
    }

    /// Merge asks to confirm on its first press and merges on the second.
    pub fn babysit_merge(&mut self) {
        let Some(target) = self.composer.babysit.status.as_ref().map(Status::merge_target) else { return };
        let id = target.to_string();
        if self.composer.babysit.confirming.as_deref() != Some(id.as_str()) {
            self.composer.babysit.confirming = Some(id);
            return;
        }
        self.composer.babysit.confirming = None;
        self.babysit_act("merge", target);
    }

    /// Pause or Resume: the Routine's `enabled`.
    pub fn babysit_enable(&mut self, enabled: bool) {
        let Some(id) = self.babysit_routine() else { return };
        self.babysit_call("routines:update", json!([id, { "enabled": enabled }]), |_, _| {});
    }

    /// Stop watching: the Routine goes.
    pub fn babysit_stop(&mut self) {
        let Some(id) = self.babysit_routine() else { return };
        self.babysit_call("routines:delete", json!([id]), |_, _| {});
    }

    /// Allow or Deny Angelo's own pending approval, in its Chat.
    pub fn babysit_respond(&mut self, decision: &'static str) {
        let Some((runner, request)) = self.composer.babysit.status.as_ref().and_then(|status| {
            Some((status.runner_chat_id.clone().unwrap_or_default(), status.attention.as_ref()?.request_id().to_owned()))
        }) else {
            return;
        };
        self.babysit_call("agent:respond-permission", json!([{ "chatId": runner, "requestId": request, "decision": decision }]), |_, _| {});
    }

    /// Sends the picked answers to Angelo's question.
    pub fn babysit_answer(&mut self) {
        let Some(status) = self.composer.babysit.status.as_ref() else { return };
        let Some(crate::logic::angelo_babysit::Attention::Question { request_id, questions }) = &status.attention else { return };
        let picks = &self.composer.babysit.picks;
        let answers: serde_json::Map<String, Value> =
            questions.iter().filter_map(|q| Some((q.id.clone(), json!(picks.get(&q.id).filter(|p| !p.is_empty())?)))).collect();
        if answers.len() != questions.len() {
            return;
        }
        let input = json!({ "routineId": status.routine_id, "requestId": request_id, "answers": answers });
        self.babysit_act("answer", input);
    }

    /// Picks `label` for question `id`: one for a single choice, toggled for several.
    pub fn babysit_pick(&mut self, id: &str, label: &str, multi: bool) {
        let picked = self.composer.babysit.picks.entry(id.to_owned()).or_default();
        if !multi {
            *picked = vec![label.to_owned()];
        } else if let Some(at) = picked.iter().position(|item| item == label) {
            picked.remove(at);
        } else {
            picked.push(label.to_owned());
        }
    }
}

/// A scene: the open Chat watched in `state` (a fixture state name), the tray open or folded.
pub fn scene(s: &mut State, state: &str, open: bool) {
    s.composer.running = false;
    if let Some(id) = s.composer.babysit_chat_id() {
        drop(s.source.settings_call(crate::data::LOCAL.into(), "fixture:babysit".into(), json!([id, state])));
    }
    s.babysit_status_read();
    s.composer.babysit.open = open;
}

/// `AppSpec::poll`: asks for the status when the Chat changed or a push moved a channel it follows. The answer lands
/// through the Settings call slots, which wake the window themselves.
pub fn poll(s: &mut State) -> bool {
    let Some(key) = s.composer.chat.as_ref().map(|chat| chat.key.as_str()) else { return false };
    let babysit = &s.composer.babysit;
    if babysit.chat.as_deref() == Some(key) && babysit.pushes == s.babysit_pushes() {
        return false;
    }
    s.babysit_status_read();
    false
}
