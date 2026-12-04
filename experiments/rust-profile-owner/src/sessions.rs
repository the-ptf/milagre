//! Providers registered with the shared `ChatHost`, wrapped so the owner can end one Chat's agent session
//! (Node's `agents.closeChat`): reload, delete and stopping a subagent's whole session.
use milagre_owner_store::{
    chat_host::{
        AnswerId, ImageInput, ModeChangeId, Provider, ProviderError, ProviderEvent, TurnId,
    },
    jsjson::RawJson,
};
use serde_json::Value;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex, MutexGuard},
};

type Shared = Arc<Mutex<Box<dyn Provider>>>;
type Latest = Arc<Mutex<HashMap<String, TurnId>>>;

fn locked<T: ?Sized>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Every registered provider's session handle, by provider name.
#[derive(Default)]
pub struct Sessions {
    providers: Vec<(Shared, Latest)>,
}

impl Sessions {
    /// Wraps `provider` for the host and keeps a handle to it.
    pub fn wrap(&mut self, provider: Box<dyn Provider>) -> Box<dyn Provider> {
        let name = provider.name().to_owned();
        let shared: Shared = Arc::new(Mutex::new(provider));
        let latest: Latest = Arc::default();
        self.providers.push((shared.clone(), latest.clone()));
        Box::new(Closable {
            name,
            inner: shared,
            latest,
        })
    }

    /// Whether a provider still holds a session for the Chat (Node's live agent session).
    pub fn live(&self, chat: &str) -> bool {
        let chat = outbound(chat);
        self.providers
            .iter()
            .any(|(_, latest)| locked(latest).contains_key(&chat))
    }

    /// Ends the Chat's session in every provider that ran a turn for it. Returns whether any was ended.
    pub fn close(&self, chat: &str) -> Result<bool, String> {
        let chat = outbound(chat);
        let mut closed = false;
        for (provider, latest) in &self.providers {
            let Some(turn) = locked(latest).remove(&chat) else {
                continue;
            };
            locked(provider)
                .close_chat(&chat, turn)
                .map_err(|error| error.message.clone())?;
            closed = true;
        }
        Ok(closed)
    }
}

/// The Chat key as providers get it (the host's outbound identity), the key its sessions are held under.
fn outbound(chat: &str) -> String {
    milagre_owner_store::jsjson::decode_text_strict(chat).unwrap_or_else(|_| chat.to_owned())
}

struct Closable {
    name: String,
    inner: Shared,
    latest: Latest,
}

impl Closable {
    fn started(&self, turn: TurnId, request: &RawJson) {
        if let Some(chat) = request.0.get("chatId").and_then(Value::as_str) {
            locked(&self.latest).insert(chat.to_owned(), turn);
        }
    }
}

impl Provider for Closable {
    fn name(&self) -> &str {
        &self.name
    }
    fn supports_image_inputs(&self) -> bool {
        locked(&self.inner).supports_image_inputs()
    }
    fn validate_image_turn(
        &self,
        request: &RawJson,
        images: &[ImageInput],
    ) -> Result<(), ProviderError> {
        locked(&self.inner).validate_image_turn(request, images)
    }
    fn start_turn_with_images(
        &mut self,
        turn: TurnId,
        request: &RawJson,
        images: &[ImageInput],
    ) -> Result<(), ProviderError> {
        locked(&self.inner).start_turn_with_images(turn, request, images)?;
        self.started(turn, request);
        Ok(())
    }
    fn start_turn(&mut self, turn: TurnId, request: &RawJson) -> Result<(), ProviderError> {
        locked(&self.inner).start_turn(turn, request)?;
        self.started(turn, request);
        Ok(())
    }
    fn interrupt(&mut self, chat: &str, turn: TurnId) -> Result<(), ProviderError> {
        locked(&self.inner).interrupt(chat, turn)
    }
    fn respond_permission(
        &mut self,
        chat: &str,
        turn: TurnId,
        answer: AnswerId,
        request_id: &str,
        decision: &str,
    ) -> Result<(), ProviderError> {
        locked(&self.inner).respond_permission(chat, turn, answer, request_id, decision)
    }
    fn answer_question(
        &mut self,
        chat: &str,
        turn: TurnId,
        answer: AnswerId,
        request_id: &str,
        answers: &RawJson,
    ) -> Result<(), ProviderError> {
        locked(&self.inner).answer_question(chat, turn, answer, request_id, answers)
    }
    fn set_mode(
        &mut self,
        chat: &str,
        turn: TurnId,
        change: ModeChangeId,
        mode: &str,
    ) -> Result<(), ProviderError> {
        locked(&self.inner).set_mode(chat, turn, change, mode)
    }
    fn close_chat(&mut self, chat: &str, turn: TurnId) -> Result<(), ProviderError> {
        let mut latest = locked(&self.latest);
        if latest.get(chat) == Some(&turn) {
            latest.remove(chat);
        }
        drop(latest);
        locked(&self.inner).close_chat(chat, turn)
    }
    fn shutdown(&mut self) {
        locked(&self.latest).clear();
        locked(&self.inner).shutdown()
    }
    fn take_events(&mut self) -> Vec<ProviderEvent> {
        locked(&self.inner).take_events()
    }
}
