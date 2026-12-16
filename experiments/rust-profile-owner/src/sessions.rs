//! Providers registered with the shared `ChatHost`, wrapped so the owner can end one Chat's agent session
//! (Node's `agents.closeChat`): reload, delete and stopping a subagent's whole session, and add the notes Milagre
//! tells the agent to the next turn it starts (runtime.cjs `agentNotes`). A turn whose task checkpoint is still being
//! captured starts once that capture finished, as runtime.cjs awaits `beforeTask` before it starts the turn.
use crate::asks::{self, Asked};
use crate::checkpoint_queue::Gate;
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
type Notes = Arc<Mutex<HashMap<String, Vec<String>>>>;
/// The start capture each Chat's next turn waits for, by the Chat key providers get.
pub type Gates = Arc<Mutex<HashMap<String, Arc<Gate>>>>;

fn locked<T: ?Sized>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// A turn waiting for its Chat's start capture.
struct Waiting {
    chat: String,
    turn: TurnId,
    request: RawJson,
    images: Vec<ImageInput>,
    interrupted: bool,
    gate: Arc<Gate>,
}

/// One registered provider and what the owner keeps beside it.
#[derive(Clone)]
struct Handle {
    inner: Shared,
    latest: Latest,
    notes: Notes,
    waiting: Arc<Mutex<Vec<Waiting>>>,
    /// Failed starts of waiting turns and the approval cards' events, handed to the host with the provider's next
    /// events.
    left: Arc<Mutex<Vec<ProviderEvent>>>,
    asks: asks::Shared,
    /// A turn that names no permission mode keeps the session's (every provider but Claude and Codex).
    keeps_mode: bool,
}

/// Every registered provider's session handle, by provider name.
#[derive(Default)]
pub struct Sessions {
    providers: Vec<Handle>,
    notes: Notes,
    gates: Gates,
}

impl Sessions {
    /// Wraps `provider` for the host and keeps a handle to it.
    pub fn wrap(&mut self, provider: Box<dyn Provider>) -> Box<dyn Provider> {
        let name = provider.name().to_owned();
        let handle = Handle {
            inner: Arc::new(Mutex::new(provider)),
            latest: Arc::default(),
            notes: self.notes.clone(),
            waiting: Arc::default(),
            left: Arc::default(),
            asks: Arc::default(),
            keeps_mode: !matches!(name.as_str(), "claude" | "codex"),
        };
        self.providers.push(handle.clone());
        Box::new(Closable {
            name,
            handle,
            gates: self.gates.clone(),
        })
    }

    /// Where the checkpoint hook leaves the capture a Chat's next turn waits for.
    pub fn gates(&self) -> Gates {
        self.gates.clone()
    }

    /// The capture `chat`'s next turn waits for.
    pub fn wait_for(gates: &Gates, chat: &str, gate: Arc<Gate>) {
        locked(gates).insert(outbound(chat), gate);
    }

    /// Starts every waiting turn whose capture finished.
    pub fn start_ready(&self) {
        for handle in &self.providers {
            handle.start_ready();
        }
    }

    /// `agentNotes` `tell`: a `<milagre_note>` the Chat's next turn starts with, after its prompt.
    pub fn tell(&self, chat: &str, text: String) {
        locked(&self.notes)
            .entry(outbound(chat))
            .or_default()
            .push(text);
    }

    /// Whether a provider still holds a session for the Chat (Node's live agent session).
    pub fn live(&self, chat: &str) -> bool {
        let chat = outbound(chat);
        self.providers
            .iter()
            .any(|handle| locked(&handle.latest).contains_key(&chat))
    }

    /// The live session holding the Chat and the turn it ran last.
    fn holding(&self, chat: &str) -> Option<(&Handle, TurnId)> {
        self.providers
            .iter()
            .filter_map(|handle| {
                let turn = *locked(&handle.latest).get(chat)?;
                Some((handle, turn))
            })
            .max_by_key(|(_, turn)| *turn)
    }

    /// session-manager.cjs permissionMode(chat, null): the live session's permission mode.
    pub fn mode(&self, chat: &str) -> Option<String> {
        let chat = outbound(chat);
        let (handle, _) = self.holding(&chat)?;
        asks::locked(&handle.asks).mode(&chat)
    }

    /// session-manager.cjs askApproval: the card waits in the Chat's live session; with none it closes at once.
    pub fn ask(&self, chat: &str, request: Value) -> Asked {
        let chat = outbound(chat);
        let Some((handle, turn)) = self.holding(&chat) else {
            return Asked::Decided("cancelled".into());
        };
        let (asked, event) = asks::locked(&handle.asks).ask(&chat, turn, request);
        handle.tell(event);
        asked
    }

    /// The user's answer to one of Milagre's own cards: `None` when the Chat's session holds no card with this id.
    pub fn resolve(&self, chat: &str, id: &str, decision: &str) -> Option<bool> {
        let chat = outbound(chat);
        let (handle, turn) = self.holding(&chat)?;
        let event = asks::locked(&handle.asks).resolve(&chat, turn, id, decision)?;
        handle.tell(Some(event));
        Some(true)
    }

    /// What a closed card came to, once.
    pub fn decided(&self, id: &str) -> Option<String> {
        self.providers
            .iter()
            .find_map(|handle| asks::locked(&handle.asks).take(id))
    }

    /// Ends the Chat's session in every provider that ran a turn for it. Returns whether any was ended.
    pub fn close(&self, chat: &str) -> Result<bool, String> {
        let chat = outbound(chat);
        let mut closed = false;
        for handle in &self.providers {
            let Some(turn) = locked(&handle.latest).remove(&chat) else {
                continue;
            };
            handle.forget(&chat, turn);
            handle.drop_waiting(&chat, turn);
            locked(&handle.inner)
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

fn chat_of(request: &RawJson) -> &str {
    request
        .0
        .get("chatId")
        .and_then(Value::as_str)
        .unwrap_or("")
}

impl Handle {
    /// runtime.cjs startTurn: the prompt, then the notes waiting for the Chat, each after a blank line. The notes go
    /// back in front of any told meanwhile when the start fails.
    fn with_notes(
        &self,
        request: &RawJson,
        start: impl FnOnce(&RawJson) -> Result<(), ProviderError>,
    ) -> Result<(), ProviderError> {
        let chat = chat_of(request);
        let notes = locked(&self.notes).remove(chat).unwrap_or_default();
        if notes.is_empty() {
            return start(request);
        }
        let mut changed = request.0.clone();
        let prompt = changed.get("prompt").and_then(Value::as_str).unwrap_or("");
        let text: Vec<&str> = std::iter::once(prompt)
            .chain(notes.iter().map(String::as_str))
            .filter(|part| !part.is_empty())
            .collect();
        changed["prompt"] = Value::String(text.join("\n\n"));
        let result = start(&RawJson(changed));
        if result.is_err() {
            let mut waiting = locked(&self.notes);
            let later = waiting.remove(chat).unwrap_or_default();
            waiting.insert(chat.to_owned(), notes.into_iter().chain(later).collect());
        }
        result
    }

    fn start(
        &self,
        turn: TurnId,
        request: &RawJson,
        images: &[ImageInput],
    ) -> Result<(), ProviderError> {
        let inner = self.inner.clone();
        self.with_notes(request, |request| {
            let mut inner = locked(&inner);
            if images.is_empty() {
                inner.start_turn(turn, request)
            } else {
                inner.start_turn_with_images(turn, request, images)
            }
        })
    }

    fn started(&self, turn: TurnId, request: &RawJson) {
        if let Some(chat) = request.0.get("chatId").and_then(Value::as_str) {
            locked(&self.latest).insert(chat.to_owned(), turn);
            let mode = request.0.get("permissionMode").and_then(Value::as_str);
            if mode.is_none() && self.keeps_mode {
                return;
            }
            let events = asks::locked(&self.asks).set_mode(chat, turn, mode);
            locked(&self.left).extend(events);
        }
    }

    fn tell(&self, event: Option<ProviderEvent>) {
        locked(&self.left).extend(event);
    }

    fn forget(&self, chat: &str, turn: TurnId) {
        let events = asks::locked(&self.asks).forget(chat, turn);
        locked(&self.left).extend(events);
    }

    /// PendingPermissions.cancelAll before a turn's end reaches the host, as the providers cancel at a turn's end.
    fn closing_cards(&self, events: Vec<ProviderEvent>) -> Vec<ProviderEvent> {
        let mut out = Vec::with_capacity(events.len());
        for event in events {
            let ended = match &event {
                ProviderEvent::Agent { chat, turn, event } => event
                    .0
                    .get("type")
                    .and_then(Value::as_str)
                    .is_some_and(|kind| {
                        matches!(kind, "turn-completed" | "turn-failed" | "turn-cancelled")
                    })
                    .then(|| (chat.clone(), *turn)),
                ProviderEvent::StartFailed { chat, turn, .. }
                | ProviderEvent::Exited { chat, turn, .. } => Some((chat.clone(), *turn)),
                _ => None,
            };
            let current = |(chat, turn): &(String, TurnId)| {
                locked(&self.latest)
                    .get(chat)
                    .is_none_or(|known| known == turn)
            };
            if let Some((chat, turn)) = ended.filter(current) {
                out.extend(asks::locked(&self.asks).close(&chat, turn, "cancelled"));
            }
            out.push(event);
        }
        out
    }

    /// A turn starts now, or once its Chat's start capture finished; a message steering a turn that still waits
    /// starts after it.
    fn accept(
        &self,
        gates: &Gates,
        turn: TurnId,
        request: &RawJson,
        images: &[ImageInput],
    ) -> Result<(), ProviderError> {
        let chat = chat_of(request).to_owned();
        let gate = locked(gates)
            .remove(&chat)
            .filter(|gate| !gate.is_open())
            .or_else(|| {
                locked(&self.waiting)
                    .iter()
                    .rfind(|waiting| waiting.chat == chat)
                    .map(|waiting| waiting.gate.clone())
            });
        if let Some(gate) = gate {
            locked(&self.waiting).push(Waiting {
                chat,
                turn,
                request: request.clone(),
                images: images.to_vec(),
                interrupted: false,
                gate,
            });
        } else {
            self.start(turn, request, images)?;
        }
        self.started(turn, request);
        Ok(())
    }

    /// The waiting turns whose capture finished start, in the order they were asked for. A failed start is told as
    /// the provider tells one; an interrupt asked for meanwhile follows the start.
    fn start_ready(&self) {
        let ready: Vec<Waiting> = {
            let mut waiting = locked(&self.waiting);
            let (ready, still) = std::mem::take(&mut *waiting)
                .into_iter()
                .partition(|waiting| waiting.gate.is_open());
            *waiting = still;
            ready
        };
        for waiting in ready {
            match self.start(waiting.turn, &waiting.request, &waiting.images) {
                Ok(()) if waiting.interrupted => {
                    let _ = locked(&self.inner).interrupt(&waiting.chat, waiting.turn);
                }
                Ok(()) => {}
                Err(error) => locked(&self.left).push(ProviderEvent::StartFailed {
                    chat: waiting.chat,
                    turn: waiting.turn,
                    error,
                }),
            }
        }
    }

    fn drop_waiting(&self, chat: &str, turn: TurnId) {
        locked(&self.waiting).retain(|waiting| waiting.chat != chat || waiting.turn != turn);
    }
}

struct Closable {
    name: String,
    handle: Handle,
    gates: Gates,
}

impl Provider for Closable {
    fn name(&self) -> &str {
        &self.name
    }
    fn supports_image_inputs(&self) -> bool {
        locked(&self.handle.inner).supports_image_inputs()
    }
    fn failed(&self) -> bool {
        locked(&self.handle.inner).failed()
    }
    fn validate_image_turn(
        &self,
        request: &RawJson,
        images: &[ImageInput],
    ) -> Result<(), ProviderError> {
        locked(&self.handle.inner).validate_image_turn(request, images)
    }
    fn start_turn_with_images(
        &mut self,
        turn: TurnId,
        request: &RawJson,
        images: &[ImageInput],
    ) -> Result<(), ProviderError> {
        self.handle.accept(&self.gates, turn, request, images)
    }
    fn start_turn(&mut self, turn: TurnId, request: &RawJson) -> Result<(), ProviderError> {
        self.handle.accept(&self.gates, turn, request, &[])
    }
    fn interrupt(&mut self, chat: &str, turn: TurnId) -> Result<(), ProviderError> {
        let events = asks::locked(&self.handle.asks).close(chat, turn, "cancelled");
        locked(&self.handle.left).extend(events);
        if let Some(waiting) = locked(&self.handle.waiting)
            .iter_mut()
            .find(|waiting| waiting.chat == chat && waiting.turn == turn)
        {
            waiting.interrupted = true;
            return Ok(());
        }
        locked(&self.handle.inner).interrupt(chat, turn)
    }
    fn respond_permission(
        &mut self,
        chat: &str,
        turn: TurnId,
        answer: AnswerId,
        request_id: &str,
        decision: &str,
    ) -> Result<(), ProviderError> {
        locked(&self.handle.inner).respond_permission(chat, turn, answer, request_id, decision)
    }
    fn answer_question(
        &mut self,
        chat: &str,
        turn: TurnId,
        answer: AnswerId,
        request_id: &str,
        answers: &RawJson,
    ) -> Result<(), ProviderError> {
        locked(&self.handle.inner).answer_question(chat, turn, answer, request_id, answers)
    }
    fn set_mode(
        &mut self,
        chat: &str,
        turn: TurnId,
        change: ModeChangeId,
        mode: &str,
    ) -> Result<(), ProviderError> {
        let events = asks::locked(&self.handle.asks).set_mode(chat, turn, Some(mode));
        locked(&self.handle.left).extend(events);
        locked(&self.handle.inner).set_mode(chat, turn, change, mode)
    }
    fn close_chat(&mut self, chat: &str, turn: TurnId) -> Result<(), ProviderError> {
        let mut latest = locked(&self.handle.latest);
        let current = latest.get(chat).is_none_or(|known| *known == turn);
        if latest.get(chat) == Some(&turn) {
            latest.remove(chat);
        }
        drop(latest);
        if current {
            self.handle.forget(chat, turn);
        }
        self.handle.drop_waiting(chat, turn);
        locked(&self.handle.inner).close_chat(chat, turn)
    }
    fn shutdown(&mut self) {
        locked(&self.handle.latest).clear();
        locked(&self.handle.waiting).clear();
        locked(&self.handle.inner).shutdown()
    }
    fn take_events(&mut self) -> Vec<ProviderEvent> {
        self.handle.start_ready();
        let mut events = std::mem::take(&mut *locked(&self.handle.left));
        let inner = locked(&self.handle.inner).take_events();
        events.extend(self.handle.closing_cards(inner));
        events
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use milagre_owner_store::chat_host::MockProvider;
    use serde_json::json;

    #[test]
    fn a_turn_waits_for_its_capture_keeps_an_interrupt_and_drops_on_close() {
        let mock = MockProvider::new("claude");
        let mut sessions = Sessions::default();
        let mut provider = sessions.wrap(Box::new(mock.clone()));
        let gates = sessions.gates();
        let request = |chat: &str| RawJson(json!({ "chatId": chat, "prompt": "go" }));

        let gate = Arc::new(Gate::default());
        Sessions::wait_for(&gates, "/p#1", gate.clone());
        provider.start_turn(TurnId(1), &request("/p#1")).unwrap();
        provider.interrupt("/p#1", TurnId(1)).unwrap();
        assert!(provider.take_events().is_empty());
        assert!(mock.state.lock().unwrap().turns.is_empty());
        assert!(sessions.live("/p#1"));
        gate.open();
        sessions.start_ready();
        assert_eq!(mock.state.lock().unwrap().turns.len(), 1);
        assert_eq!(mock.state.lock().unwrap().interrupts, ["/p#1"]);
        assert!(matches!(
            provider.take_events().as_slice(),
            [ProviderEvent::Started {
                turn: TurnId(1),
                ..
            }]
        ));

        let gate = Arc::new(Gate::default());
        Sessions::wait_for(&gates, "/p#2", gate.clone());
        provider.start_turn(TurnId(2), &request("/p#2")).unwrap();
        assert!(sessions.close("/p#2").unwrap());
        gate.open();
        assert!(provider.take_events().is_empty());
        assert_eq!(mock.state.lock().unwrap().turns.len(), 1);

        provider.start_turn(TurnId(3), &request("/p#3")).unwrap();
        assert_eq!(mock.state.lock().unwrap().turns.len(), 2);
    }

    #[test]
    fn a_steer_waits_behind_the_turn_waiting_for_its_capture() {
        let mock = MockProvider::new("claude");
        let mut sessions = Sessions::default();
        let mut provider = sessions.wrap(Box::new(mock.clone()));
        let gates = sessions.gates();
        let request = |prompt: &str| RawJson(json!({ "chatId": "/p#1", "prompt": prompt }));

        let gate = Arc::new(Gate::default());
        Sessions::wait_for(&gates, "/p#1", gate.clone());
        provider.start_turn(TurnId(1), &request("task")).unwrap();
        provider.start_turn(TurnId(2), &request("steer")).unwrap();
        assert!(mock.state.lock().unwrap().turns.is_empty());
        gate.open();
        sessions.start_ready();
        let prompts: Vec<Value> = mock
            .state
            .lock()
            .unwrap()
            .turns
            .iter()
            .map(|turn| turn["prompt"].clone())
            .collect();
        assert_eq!(prompts, [json!("task"), json!("steer")]);
    }
}
