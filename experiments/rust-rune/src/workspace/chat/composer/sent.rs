//! What a send does once the host answers, as `executeSend` ends: a new Chat opens; a refusal shows under the
//! prompt with the message and its attachments back when the composer still shows that Chat, or over the composer
//! (`setNotice`) when the user moved on.

use std::sync::Arc;

use super::{Attachment, NewChat, prompt};
use crate::app::State;
use crate::data::DataFuture;
use crate::logic::prompts::parts::ComposerQuote;

/// The composer as it was when a message went, to put back if the host refuses it.
#[derive(Default)]
pub(super) struct Unsent {
    /// The Chat the composer showed (`None`: none).
    pub chat: Option<String>,
    pub prompt: String,
    pub attachments: Vec<Attachment>,
    pub quotes: Vec<ComposerQuote>,
    /// The new-Chat tray the message left from.
    pub tray: Option<NewChat>,
    /// The queue entry shown for it.
    pub queued: Option<Arc<str>>,
    pub was_running: bool,
}

impl State {
    /// Waits on a send's answer without blocking the window.
    pub(super) fn composer_await(&mut self, unsent: Unsent, answer: DataFuture<Option<String>>) {
        self.composer.sends += 1;
        self.composer.unanswered += 1;
        let slot = format!("composer/send/{}", self.composer.sends);
        self.settings_await(slot, answer, move |s, answer| s.composer_answered(unsent, answer));
    }

    pub(super) fn composer_answered(&mut self, unsent: Unsent, answer: anyhow::Result<Option<String>>) {
        let shown = self.composer.chat.as_ref().map(|chat| chat.key.clone());
        let here = shown == unsent.chat && self.composer.new_chat.is_none();
        self.composer.unanswered = self.composer.unanswered.saturating_sub(1);
        match answer {
            Ok(Some(key)) if here => self.composer_open_started(key),
            Ok(_) if self.composer.behind => self.composer_follow(),
            Ok(_) => {}
            Err(error) if !here => {
                let words = error.to_string();
                self.settings_effect(move |s, tx| s.notify(words, tx));
            }
            Err(error) => {
                let c = &mut self.composer;
                if let Some(id) = &unsent.queued {
                    c.queued.retain(|entry| &entry.id != id);
                }
                c.running = unsent.was_running;
                c.error = Some(error.to_string());
                if !c.prompt().is_empty() || !c.attachments.is_empty() || (unsent.prompt.is_empty() && unsent.attachments.is_empty()) {
                    return;
                }
                c.quotes = unsent.quotes;
                c.attachments = unsent.attachments;
                c.new_chat = unsent.tray;
                let focused = c.edit.focused;
                c.edit = prompt::edit_from(&unsent.prompt, c.known());
                c.edit.focused = focused;
                let error = c.error.take();
                self.composer_changed();
                self.composer.error = error;
            }
        }
    }

    /// The open Chat's model landed again: the composer reads what changed in the Chat it shows.
    pub(crate) fn composer_follow(&mut self) {
        let open = &self.model.chat;
        if self.composer.new_chat.is_none() && self.composer.chat.as_ref().is_some_and(|chat| chat.key == open.key) {
            let running = open.running;
            let source = self.source.clone();
            self.composer.follow(source.as_ref(), running);
        }
    }

    /// Opens the Chat the host made for a new Chat's first message, now when the window lists it, else as soon as it
    /// does ([`poll`]).
    pub(crate) fn composer_open_started(&mut self, key: String) {
        if let Some(id) = Self::link_chat_id(&key, self.link.open.as_ref()) {
            self.link_pick(Some(id));
        } else if self.model.row(&key).is_some() {
            self.open_chat(&key);
        } else {
            self.composer.opening = Some(key);
        }
    }
}

impl State {
    /// The Chat `key` names when it belongs to the open Link and the Link's state lists it.
    pub(crate) fn link_chat_id(key: &str, open: Option<&crate::link::LinkWorkspace>) -> Option<crate::data::ChatId> {
        let open = open?;
        let chat = super::ChatRef::parse(key)?;
        (chat.scope == open.opened.link.scope() && open.opened.state.chat(chat.id).is_some()).then_some(chat.id)
    }
}

/// `AppSpec::poll`: reads the skills again once they land while they were loading, and opens the new Chat a send
/// started once the window lists it.
pub fn poll(s: &mut State) -> bool {
    skills_landed(s) | opened(s) | super::babysit::poll(s)
}

fn skills_landed(s: &mut State) -> bool {
    if !s.composer.skills_loading {
        return false;
    }
    let Some(scope) = s.composer.chat.as_ref().map(|chat| chat.scope.clone()).filter(|scope| s.source.skills_ready(scope)) else {
        return false;
    };
    s.composer.read_lists(s.source.as_ref(), &scope);
    true
}

fn opened(s: &mut State) -> bool {
    let Some(key) = s.composer.opening.clone() else { return false };
    if let Some(id) = State::link_chat_id(&key, s.link.open.as_ref()) {
        s.link_pick(Some(id));
        s.composer.opening = None;
        return true;
    }
    if s.model.row(&key).is_none() {
        return false;
    }
    s.open_chat(&key);
    s.composer.opening = None;
    true
}
