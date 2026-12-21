//! The composer's actions beyond sending a prompt: `/compact` from the context capsule (`compactContext`), the PR
//! pill (`executeSend` with a `prAction` context), Restore Chat under an archived Chat, and the commands
//! `use-side-questions.tsx` runs instead of sending (`/btw`), Esc Esc opening the Undo panel, and the messages the
//! review panels send to the Chat.

use rune::{Key, KeyEvent, Tx};

use super::{Composer, ready_now};
use crate::app::State;
use crate::data::{Action, Delivery, OutgoingImage, OutgoingMessage, PrActionSend};
use crate::logic::copy::js;
use crate::logic::prs::action::{pull_request_action_body, pull_request_action_prompt};
use crate::logic::prs::blockers::update_blocker_dismissals;
use crate::workspace::chat::pills::{Panel, toggle_undo};

/// `COMPACT_COMMAND`.
pub const COMPACT_COMMAND: &str = "/compact";

fn message(c: &Composer, body: &str, delivery: Delivery) -> OutgoingMessage {
    OutgoingMessage {
        body: body.into(),
        files: Vec::new(),
        images: Vec::new(),
        provider: c.provider.into(),
        model: c.model.into(),
        effort: c.effort.map(Into::into),
        fast_mode: c.fast && c.model_option().fast_mode,
        ultracode: c.ultracode && c.model_option().ultracode,
        permission: c.permission,
        delivery,
    }
}

/// `/btw <question>`: the question with the command taken off, or `None` for any other prompt.
pub fn side_question(prompt: &str) -> Option<&str> {
    let trimmed = crate::logic::copy::js::trim(prompt);
    let head = trimmed.get(..4)?;
    if !head.eq_ignore_ascii_case("/btw") {
        return None;
    }
    let rest = &trimmed[4..];
    if !rest.is_empty() && !rest.starts_with(char::is_whitespace) {
        return None;
    }
    Some(crate::logic::copy::js::trim(rest))
}

impl State {
    /// Compact (or Compact now): `/compact` now, or after the running turn.
    pub fn composer_compact(&mut self) {
        let c = &self.composer;
        let Some(chat) = c.chat.clone() else { return };
        if !c.can_compact() || c.compacting || c.block.is_some() {
            return;
        }
        let delivery = if c.running { Delivery::Queue } else { Delivery::Now };
        let message = message(c, COMPACT_COMMAND, delivery);
        let _ = ready_now(self.source.write(Action::Compact { scope: chat.scope, chat: chat.id, message }.into()));
        let c = &mut self.composer;
        if delivery == Delivery::Queue {
            c.compact_id = Some(c.queued_id());
            c.compact_queued = true;
        } else {
            c.compacting = true;
            c.running = true;
        }
    }

    /// Cancel queued compaction: the `/compact` waiting for the turn leaves the queue.
    pub fn composer_cancel_compact(&mut self) {
        let c = &mut self.composer;
        let (Some(chat), Some(id)) = (c.chat.clone(), c.compact_id.take()) else { return };
        c.compact_queued = false;
        let _ = ready_now(self.source.remove_queued(chat.scope, chat.id, id));
    }

    /// The PR pill: the blocker is used up for this PR, and the Chat is asked to act on it.
    pub fn composer_run_pr_action(&mut self) {
        let c = &self.composer;
        let (Some(chat), Some(pill)) = (c.chat.clone(), c.pr_pill()) else { return };
        if c.running || c.block.is_some() {
            return;
        }
        let body = pull_request_action_body(&pill.context);
        let pr = PrActionSend {
            action: pill.blocker.key().into(),
            pr: pill.context.pr,
            url: pill.context.url.as_str().into(),
            prompt: pull_request_action_prompt(&pill.context).into(),
        };
        let message = message(c, &body, Delivery::Now);
        let _ = ready_now(self.source.write(Action::PrAction { scope: chat.scope, chat: chat.id, message, pr }.into()));
        let c = &mut self.composer;
        c.pr_dismissed = update_blocker_dismissals(&c.pr_dismissed, Some(&pill.pr), Some(pill.blocker));
        c.running = true;
    }

    /// `executeSend(text, mode, [], [], true)`: a message another view writes (line comments, Fix in Chat, Send to
    /// agent) goes to the open Chat by the composer's rules, now when it is idle and queued or steered while a turn
    /// runs, and the prompt stays as typed. `false` when it couldn't go; a refused send says why under the prompt.
    pub fn composer_send_text(&mut self, text: &str) -> bool {
        self.composer_send_with(text, Vec::new())
    }

    /// [`State::composer_send_text`] with pictures that go up with the message, named in `images`.
    pub fn composer_send_with(&mut self, text: &str, images: Vec<OutgoingImage>) -> bool {
        let c = &self.composer;
        let Some(chat) = c.chat.clone() else { return false };
        if c.new_chat.is_some() || c.block.is_some() || js::trim(text).is_empty() {
            return false;
        }
        let state = c.send_state();
        let queue = state.running && state.queues_follow_up();
        let mut message = message(c, text, if queue { Delivery::Queue } else { Delivery::Now });
        message.images = images;
        let was_running = c.running;
        let queued = queue.then(|| self.composer.queued(&message));
        let unsent = super::sent::Unsent {
            chat: Some(chat.key.clone()),
            queued: queued.as_ref().map(|entry| entry.id.clone()),
            was_running,
            ..Default::default()
        };
        let sent = crate::data::then(self.source.send_message(chat.scope, chat.id, message), |()| Ok(None));
        let c = &mut self.composer;
        c.error = None;
        c.queued.extend(queued);
        c.running = true;
        self.composer_await(unsent, sent);
        self.composer.error.is_none()
    }

    /// Restore Chat: the archived Chat comes back, and its composer takes messages again.
    pub fn composer_restore(&mut self) {
        let Some(chat) = self.composer.chat.clone() else { return };
        let _ = ready_now(self.source.write(Action::Restore { scope: chat.scope, chat: chat.id }.into()));
        self.composer.block = None;
    }

    /// `/btw`: asks the side question (its answer shows over the composer, `btw.rs`) and clears the prompt; `true`
    /// when the prompt was one. Without an open Chat, or while it takes no messages, the prompt stays.
    pub fn composer_side_question(&mut self) -> bool {
        let c = &self.composer;
        let prompt = c.prompt();
        let Some(question) = side_question(&prompt).map(str::to_owned) else { return false };
        if let (Some(chat), None, None) = (c.chat.clone(), &c.block, &c.new_chat) {
            let _ = ready_now(self.source.save_draft(chat.key.as_str().into(), "".into()));
            let c = &mut self.composer;
            c.edit.clear();
            c.menu = Default::default();
            self.composer_btw_ask(&question);
        }
        true
    }

    /// Escape heard by the window (`useComposerUndo`'s `onEscape`): twice within 450 ms on an empty prompt opens the
    /// Undo panel; Escape in the prompt while it is open closes it. Focus in another field, a typed prompt, an open
    /// menu or popover, a selection to drop, or no Chat start the count over and leave the key to others. A counted
    /// Escape is taken, so the prompt keeps its focus.
    pub fn composer_escape(&mut self, key: &KeyEvent, tx: &mut Tx) -> bool {
        if key.key != Key::Escape || key.mods.shift || key.mods.alt || key.mods.cmd || key.mods.ctrl {
            return false;
        }
        let in_prompt = tx.focused() == Some(super::editor::INPUT);
        let undo_open = self.chat_column.pills.open == Some(Panel::Undo);
        if undo_open && in_prompt {
            self.composer.escape_at = None;
            toggle_undo(self);
            return true;
        }
        let c = &self.composer;
        let column = &self.chat_column;
        let idle = c.chat.is_some() && c.new_chat.is_none() && c.block.is_none() && !c.edit.is_composing();
        let elsewhere = column.pills.open.is_some() || column.find.selection.is_some() || self.surfaces.any_open();
        if !idle || elsewhere || !(in_prompt || tx.focused().is_none()) || !js::trim(&c.prompt()).is_empty() {
            self.composer.escape_at = None;
            return false;
        }
        let now = tx.clock();
        if self.composer.escape_at.is_some_and(|at| now - at < DOUBLE_ESCAPE) {
            self.composer.escape_at = None;
            toggle_undo(self);
            return true;
        }
        self.composer.escape_at = Some(now);
        true
    }
}

/// The window two Escapes must fall in, in seconds.
const DOUBLE_ESCAPE: f64 = 0.45;
