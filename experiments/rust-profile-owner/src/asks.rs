//! The approval cards Milagre's own tools raise in the calling Chat's agent session (session-manager.cjs
//! `askApproval`, agents/permissions.cjs `PendingPermissions`): told as the session's `permission-request`, closed by
//! the user's answer, the session's permission mode turning Full, its turn ending, an interrupt or its close, each
//! told as `permission-resolved`.
use milagre_owner_store::{
    chat_host::{ProviderEvent, TurnId},
    jsjson::RawJson,
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

struct Card {
    chat: String,
    allow_for_chat: bool,
}

/// What `ask` came to at once, or the card the caller waits on.
pub enum Asked {
    Decided(String),
    Waiting(String),
}

#[derive(Default)]
pub(crate) struct Book {
    cards: Vec<(String, Card)>,
    decided: HashMap<String, String>,
    modes: HashMap<String, Option<String>>,
}

pub(crate) type Shared = Arc<Mutex<Book>>;

pub(crate) fn locked(book: &Shared) -> std::sync::MutexGuard<'_, Book> {
    book.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn told(chat: &str, turn: TurnId, event: Value) -> ProviderEvent {
    ProviderEvent::Agent {
        chat: chat.to_owned(),
        turn,
        event: RawJson(event),
    }
}

impl Book {
    /// PendingPermissions.mode of the Chat's session; `None` when its turn didn't name one.
    pub(crate) fn mode(&self, chat: &str) -> Option<String> {
        self.modes.get(chat).cloned().flatten()
    }

    /// startTurn and setPermissionMode: the session's mode, Full answering every card waiting in it.
    pub(crate) fn set_mode(
        &mut self,
        chat: &str,
        turn: TurnId,
        mode: Option<&str>,
    ) -> Vec<ProviderEvent> {
        self.modes.insert(chat.to_owned(), mode.map(str::to_owned));
        if mode == Some("full") {
            return self.close(chat, turn, "allow");
        }
        Vec::new()
    }

    /// PendingPermissions.add: Full answers at once; otherwise the card waits, told to the session's turn.
    pub(crate) fn ask(
        &mut self,
        chat: &str,
        turn: TurnId,
        request: Value,
    ) -> (Asked, Option<ProviderEvent>) {
        if self.mode(chat).as_deref() == Some("full") {
            return (Asked::Decided("allow".into()), None);
        }
        let id = request["requestId"].as_str().unwrap_or_default().to_owned();
        self.cards.push((
            id.clone(),
            Card {
                chat: chat.to_owned(),
                allow_for_chat: request["allowForChat"] == json!(true),
            },
        ));
        let mut event = json!({"type": "permission-request"});
        if let (Some(event), Some(request)) = (event.as_object_mut(), request.as_object()) {
            event.extend(request.clone());
        }
        (Asked::Waiting(id), Some(told(chat, turn, event)))
    }

    /// PendingPermissions.resolve: `None` when no card of the Chat has this id.
    pub(crate) fn resolve(
        &mut self,
        chat: &str,
        turn: TurnId,
        id: &str,
        decision: &str,
    ) -> Option<ProviderEvent> {
        let index = self
            .cards
            .iter()
            .position(|(known, card)| known == id && card.chat == chat)?;
        let (id, card) = self.cards.remove(index);
        let given = if decision == "allow-for-chat" && !card.allow_for_chat {
            "allow"
        } else {
            decision
        };
        self.decided.insert(id.clone(), given.to_owned());
        Some(told(
            chat,
            turn,
            json!({"type": "permission-resolved", "requestId": id, "decision": given}),
        ))
    }

    /// PendingPermissions.cancelAll and setMode("full"): every card of the Chat closes with `decision`.
    pub(crate) fn close(&mut self, chat: &str, turn: TurnId, decision: &str) -> Vec<ProviderEvent> {
        let ids: Vec<String> = self
            .cards
            .iter()
            .filter(|(_, card)| card.chat == chat)
            .map(|(id, _)| id.clone())
            .collect();
        ids.iter()
            .filter_map(|id| self.resolve(chat, turn, id, decision))
            .collect()
    }

    /// The session ended: its cards close and its mode goes with it.
    pub(crate) fn forget(&mut self, chat: &str, turn: TurnId) -> Vec<ProviderEvent> {
        self.modes.remove(chat);
        self.close(chat, turn, "cancelled")
    }

    /// The decision a closed card came to, once.
    pub(crate) fn take(&mut self, id: &str) -> Option<String> {
        self.decided.remove(id)
    }
}
