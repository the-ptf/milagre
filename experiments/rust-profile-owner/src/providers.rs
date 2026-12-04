//! One provider name over adapters made per Project folder: the configured Claude and Codex adapters each serve one
//! folder (Codex also one model and TLDR choice), while the profile owner's `ChatHost` routes every Project's turns to
//! a single provider per name.
use crate::handler::{Drains, Stopped};
use milagre_owner_store::{
    chat_host::{
        AnswerId, ModeChangeId, Provider, ProviderError, ProviderErrorKind, ProviderEvent, TurnId,
    },
    jsjson::RawJson,
};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};

/// The most adapters one provider keeps; an adapter no Chat uses makes room for a new one.
pub const ADAPTERS: usize = 8;

/// Makes the adapter for a turn's request, or says why it can't.
pub type Make = Box<dyn FnMut(&Value) -> Result<(Box<dyn Provider>, Stopped), String> + Send>;

/// The adapter a request belongs to, `None` for a request no adapter can take.
pub type KeyOf = fn(&Value) -> Option<String>;

fn refused(message: impl Into<String>) -> ProviderError {
    ProviderError::new(ProviderErrorKind::Refused, message)
}

/// Claude's adapters are per folder.
pub fn claude_key(request: &Value) -> Option<String> {
    request["cwd"]
        .as_str()
        .filter(|cwd| cwd.starts_with('/'))
        .map(str::to_owned)
}

/// Codex's adapters are per folder, model and TLDR choice.
pub fn codex_key(request: &Value) -> Option<String> {
    let cwd = claude_key(request)?;
    let model = request["model"]
        .as_str()
        .filter(|model| !model.is_empty())?;
    let tldr = match request.get("tldrEnabled") {
        None | Some(Value::Null) => true,
        Some(Value::Bool(value)) => *value,
        Some(_) => return None,
    };
    Some(json!([cwd, model, tldr]).to_string())
}

/// A provider that hands each Chat's turns to the adapter of its request, making adapters on first use.
pub struct Router {
    name: String,
    key_of: KeyOf,
    make: Make,
    drains: Drains,
    adapters: BTreeMap<String, Box<dyn Provider>>,
    chats: HashMap<String, (String, TurnId)>,
    closed: bool,
}

impl Router {
    pub fn new(name: &str, key_of: KeyOf, make: Make, drains: Drains) -> Self {
        Self {
            name: name.to_owned(),
            key_of,
            make,
            drains,
            adapters: BTreeMap::new(),
            chats: HashMap::new(),
            closed: false,
        }
    }

    fn adapter_of(&mut self, chat: &str) -> Result<&mut Box<dyn Provider>, ProviderError> {
        let key = self
            .chats
            .get(chat)
            .map(|(key, _)| key.clone())
            .ok_or_else(|| refused("This Chat has no agent session."))?;
        self.adapters
            .get_mut(&key)
            .ok_or_else(|| refused("This Chat has no agent session."))
    }
}

impl Provider for Router {
    fn name(&self) -> &str {
        &self.name
    }
    fn start_turn(&mut self, turn: TurnId, request: &RawJson) -> Result<(), ProviderError> {
        if self.closed {
            return Err(refused("The agent provider is closed."));
        }
        let request = &request.0;
        let chat = request["chatId"]
            .as_str()
            .ok_or_else(|| refused("Choose a Chat."))?
            .to_owned();
        let key = (self.key_of)(request).ok_or_else(|| {
            refused("This turn's folder or model isn't supported by the Rust owner yet.")
        })?;
        if !self.adapters.contains_key(&key) {
            if self.adapters.len() >= ADAPTERS {
                let idle = self
                    .adapters
                    .keys()
                    .find(|key| !self.chats.values().any(|(used, _)| used == *key))
                    .cloned()
                    .ok_or_else(|| {
                        refused(
                            "Too many folders and models have agent sessions. Close a Chat first.",
                        )
                    })?;
                if let Some(mut adapter) = self.adapters.remove(&idle) {
                    adapter.shutdown();
                }
            }
            let (adapter, stopped) = (self.make)(request).map_err(refused)?;
            self.drains
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .push(stopped);
            self.adapters.insert(key.clone(), adapter);
        }
        self.adapters
            .get_mut(&key)
            .expect("made above")
            .start_turn(turn, &RawJson(request.clone()))?;
        if let Some((previous, previous_turn)) =
            self.chats.insert(chat.clone(), (key.clone(), turn))
        {
            if previous != key {
                if let Some(adapter) = self.adapters.get_mut(&previous) {
                    let _ = adapter.close_chat(&chat, previous_turn);
                }
            }
        }
        Ok(())
    }
    fn interrupt(&mut self, chat: &str, turn: TurnId) -> Result<(), ProviderError> {
        self.adapter_of(chat)?.interrupt(chat, turn)
    }
    fn respond_permission(
        &mut self,
        chat: &str,
        turn: TurnId,
        answer: AnswerId,
        request_id: &str,
        decision: &str,
    ) -> Result<(), ProviderError> {
        self.adapter_of(chat)?
            .respond_permission(chat, turn, answer, request_id, decision)
    }
    fn answer_question(
        &mut self,
        chat: &str,
        turn: TurnId,
        answer: AnswerId,
        request_id: &str,
        answers: &RawJson,
    ) -> Result<(), ProviderError> {
        self.adapter_of(chat)?
            .answer_question(chat, turn, answer, request_id, answers)
    }
    fn set_mode(
        &mut self,
        chat: &str,
        turn: TurnId,
        change: ModeChangeId,
        mode: &str,
    ) -> Result<(), ProviderError> {
        self.adapter_of(chat)?.set_mode(chat, turn, change, mode)
    }
    fn close_chat(&mut self, chat: &str, turn: TurnId) -> Result<(), ProviderError> {
        let Some((key, latest)) = self.chats.get(chat).cloned() else {
            return Ok(());
        };
        if latest == turn {
            self.chats.remove(chat);
        }
        match self.adapters.get_mut(&key) {
            Some(adapter) => adapter.close_chat(chat, turn),
            None => Ok(()),
        }
    }
    fn shutdown(&mut self) {
        self.closed = true;
        self.chats.clear();
        for adapter in self.adapters.values_mut() {
            adapter.shutdown();
        }
    }
    fn take_events(&mut self) -> Vec<ProviderEvent> {
        self.adapters
            .values_mut()
            .flat_map(|adapter| adapter.take_events())
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use milagre_owner_store::chat_host::MockProvider;
    use serde_json::json;
    use std::{
        sync::{Arc, Mutex},
        time::Duration,
    };

    struct Made {
        mocks: Arc<Mutex<Vec<(Value, MockProvider)>>>,
        drains: Drains,
    }

    fn router(name: &str, key_of: KeyOf) -> (Router, Made) {
        let mocks: Arc<Mutex<Vec<(Value, MockProvider)>>> = Arc::default();
        let drains: Drains = Arc::default();
        let made = mocks.clone();
        let label = name.to_owned();
        let make: Make = Box::new(move |request| {
            if request["cwd"] == "/refused" {
                return Err("No adapter for this folder".into());
            }
            let mock = MockProvider::new(&label);
            made.lock().unwrap().push((request.clone(), mock.clone()));
            Ok((Box::new(mock), Box::new(|_: Duration| true)))
        });
        (
            Router::new(name, key_of, make, drains.clone()),
            Made { mocks, drains },
        )
    }

    fn turn(chat: &str, cwd: &str, model: &str) -> RawJson {
        RawJson(json!({"provider":"codex","chatId":chat,"cwd":cwd,"model":model,"prompt":"hi"}))
    }

    #[test]
    fn makes_one_adapter_per_folder_and_routes_each_chat_to_its_own() {
        let (mut router, made) = router("claude", claude_key);
        router
            .start_turn(TurnId(1), &turn("/a#1", "/a", "m"))
            .unwrap();
        router
            .start_turn(TurnId(2), &turn("/a#2", "/a", "m"))
            .unwrap();
        router
            .start_turn(TurnId(3), &turn("/b#1", "/b", "m"))
            .unwrap();
        let mocks = made.mocks.lock().unwrap().clone();
        assert_eq!(mocks.len(), 2);
        assert_eq!(made.drains.lock().unwrap().len(), 2);
        let (a, b) = (&mocks[0].1, &mocks[1].1);
        assert_eq!(a.state.lock().unwrap().turns.len(), 2);
        assert_eq!(b.state.lock().unwrap().turns.len(), 1);
        assert_eq!(router.take_events().len(), 3);

        router.interrupt("/b#1", TurnId(3)).unwrap();
        assert_eq!(b.state.lock().unwrap().interrupts, ["/b#1"]);
        assert!(a.state.lock().unwrap().interrupts.is_empty());
        assert!(router.interrupt("/c#1", TurnId(9)).is_err());

        a.emit("/a#1", json!({"type":"turn-completed"}));
        b.emit("/b#1", json!({"type":"turn-cancelled"}));
        assert_eq!(router.take_events().len(), 2);
        assert!(router.take_events().is_empty());

        router.close_chat("/a#2", TurnId(2)).unwrap();
        assert_eq!(a.state.lock().unwrap().closed, ["/a#2"]);
        router.close_chat("/a#2", TurnId(2)).unwrap();
        assert_eq!(a.state.lock().unwrap().closed, ["/a#2"]);

        router.shutdown();
        assert!(a.state.lock().unwrap().shut_down && b.state.lock().unwrap().shut_down);
        assert!(router
            .start_turn(TurnId(4), &turn("/a#1", "/a", "m"))
            .is_err());
    }

    #[test]
    fn a_chat_moving_to_another_codex_model_closes_its_old_session() {
        let (mut router, made) = router("codex", codex_key);
        router
            .start_turn(TurnId(1), &turn("/a#1", "/a", "small"))
            .unwrap();
        router
            .start_turn(TurnId(2), &turn("/a#1", "/a", "large"))
            .unwrap();
        let mocks = made.mocks.lock().unwrap().clone();
        assert_eq!(mocks.len(), 2);
        assert_eq!(mocks[0].1.state.lock().unwrap().closed, ["/a#1"]);
        router.interrupt("/a#1", TurnId(2)).unwrap();
        assert!(mocks[0].1.state.lock().unwrap().interrupts.is_empty());
        assert_eq!(mocks[1].1.state.lock().unwrap().interrupts, ["/a#1"]);
    }

    #[test]
    fn refuses_a_turn_no_adapter_can_take_without_making_one() {
        let (mut router, made) = router("codex", codex_key);
        for request in [
            json!({"chatId":"/a#1","cwd":"relative","model":"m"}),
            json!({"chatId":"/a#1","cwd":"/a","model":""}),
            json!({"chatId":"/a#1","cwd":"/a","model":"m","tldrEnabled":"yes"}),
            json!({"cwd":"/a","model":"m"}),
        ] {
            assert!(router.start_turn(TurnId(1), &RawJson(request)).is_err());
        }
        let error = router
            .start_turn(TurnId(1), &turn("/refused#1", "/refused", "m"))
            .unwrap_err();
        assert_eq!(error.message, "No adapter for this folder");
        assert!(made.mocks.lock().unwrap().is_empty());
        assert!(made.drains.lock().unwrap().is_empty());
    }

    #[test]
    fn a_refused_start_records_no_session() {
        let (mut router, made) = router("claude", claude_key);
        router
            .start_turn(TurnId(1), &turn("/a#1", "/a", "m"))
            .unwrap();
        let mock = made.mocks.lock().unwrap()[0].1.clone();
        mock.state.lock().unwrap().refuse_next_start = Some("busy".into());
        assert!(router
            .start_turn(TurnId(2), &turn("/a#2", "/a", "m"))
            .is_err());
        assert!(router.interrupt("/a#2", TurnId(2)).is_err());
    }

    #[test]
    fn a_chat_whose_new_adapter_refuses_keeps_its_old_session() {
        let (mut router, made) = router("codex", codex_key);
        router
            .start_turn(TurnId(1), &turn("/a#1", "/a", "small"))
            .unwrap();
        assert!(router
            .start_turn(TurnId(2), &turn("/a#1", "/refused", "small"))
            .is_err());
        let old = made.mocks.lock().unwrap()[0].1.clone();
        assert!(old.state.lock().unwrap().closed.is_empty());
        router.interrupt("/a#1", TurnId(1)).unwrap();
        assert_eq!(old.state.lock().unwrap().interrupts, ["/a#1"]);
    }

    #[test]
    fn keeps_at_most_eight_adapters_and_drops_one_no_chat_uses() {
        let (mut router, made) = router("claude", claude_key);
        for index in 0..ADAPTERS {
            let folder = format!("/f{index}");
            router
                .start_turn(
                    TurnId(index as u64 + 1),
                    &turn(&format!("{folder}#1"), &folder, "m"),
                )
                .unwrap();
        }
        let error = router
            .start_turn(TurnId(20), &turn("/g#1", "/g", "m"))
            .unwrap_err();
        assert!(error.message.contains("Too many"), "{error:?}");
        assert_eq!(made.mocks.lock().unwrap().len(), ADAPTERS);
        router.close_chat("/f0#1", TurnId(1)).unwrap();
        router
            .start_turn(TurnId(21), &turn("/g#1", "/g", "m"))
            .unwrap();
        let mocks = made.mocks.lock().unwrap().clone();
        assert_eq!(mocks.len(), ADAPTERS + 1);
        assert!(mocks[0].1.state.lock().unwrap().shut_down);
        assert!(!mocks[1].1.state.lock().unwrap().shut_down);
    }

    #[test]
    fn codex_keys_keep_folder_model_and_tldr_apart() {
        let key = |cwd: &str, model: &str| codex_key(&json!({"cwd": cwd, "model": model})).unwrap();
        assert_ne!(key("/a\nb", "c"), key("/a", "b\nc"));
    }
}
