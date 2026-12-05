//! One provider name over adapters made per Project folder: the configured Claude and Codex adapters each serve one
//! folder (Codex also one model and TLDR choice), while the profile owner's `ChatHost` routes every Project's turns to
//! a single provider per name. A new adapter is made on a thread of its own, since making one reads its folder and
//! bundled files, and the turns waiting for it start once it is made. An adapter that failed for good is dropped, its
//! last events kept, and made again on its folder's next turn. One still being made when the owner stops is shut down
//! as soon as it is made, and the owner's drain waits for its processes.
use crate::handler::{Drains, Stopped};
use milagre_owner_store::{
    chat_host::{
        AnswerId, ModeChangeId, Provider, ProviderError, ProviderErrorKind, ProviderEvent, TurnId,
    },
    jsjson::RawJson,
};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap},
    sync::{Arc, Condvar, Mutex, MutexGuard},
    time::{Duration, Instant},
};

/// The most adapters one provider keeps, counting those being made; an adapter no Chat uses makes room for a new one.
pub const ADAPTERS: usize = 8;

/// Makes the adapter for a turn's request, or says why it can't. Runs on a thread of its own.
pub type Make = Arc<dyn Fn(&Value) -> Made + Send + Sync>;

/// A made adapter and how to wait for its processes, or why it couldn't be made.
pub type Made = Result<(Box<dyn Provider>, Stopped), String>;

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

/// OpenCode's and Pi's adapters are per folder and TLDR choice: their instructions are fixed per adapter.
pub fn tldr_key(request: &Value) -> Option<String> {
    let cwd = claude_key(request)?;
    let tldr = match request.get("tldrEnabled") {
        None | Some(Value::Null) => true,
        Some(Value::Bool(value)) => *value,
        Some(_) => return None,
    };
    Some(json!([cwd, tldr]).to_string())
}

/// A turn that waits for its adapter to be made.
struct Waiting {
    chat: String,
    turn: TurnId,
    request: RawJson,
    interrupted: bool,
}

/// Where a making thread leaves its adapter, or, once the Router has shut down, shuts it down itself.
#[derive(Default)]
enum Slot {
    #[default]
    Making,
    Made(Made),
    Taken,
    Abandoned,
    Stopped(Stopped),
}

#[derive(Default)]
struct Hand {
    slot: Mutex<Slot>,
    changed: Condvar,
}

impl Hand {
    fn slot(&self) -> MutexGuard<'_, Slot> {
        self.slot
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// The making thread's end: hand the adapter over, or shut it down when no Router will take it.
    fn put(&self, made: Made) {
        let mut slot = self.slot();
        *slot = match (&*slot, made) {
            (Slot::Abandoned, Ok((mut adapter, stopped))) => {
                adapter.shutdown();
                Slot::Stopped(stopped)
            }
            (Slot::Abandoned, Err(_)) => Slot::Taken,
            (_, made) => Slot::Made(made),
        };
        self.changed.notify_all();
    }

    fn take(&self) -> Option<Made> {
        let mut slot = self.slot();
        match std::mem::take(&mut *slot) {
            Slot::Made(made) => {
                *slot = Slot::Taken;
                Some(made)
            }
            other => {
                *slot = other;
                None
            }
        }
    }

    /// The Router shut down while this adapter was being made: the wait for its processes, whenever it is made.
    fn abandon(self: Arc<Self>) -> Stopped {
        let mut slot = self.slot();
        match std::mem::replace(&mut *slot, Slot::Taken) {
            Slot::Made(Ok((mut adapter, stopped))) => {
                adapter.shutdown();
                return stopped;
            }
            Slot::Making => *slot = Slot::Abandoned,
            _ => return Box::new(|_| true),
        }
        drop(slot);
        Box::new(move |timeout: Duration| {
            let deadline = Instant::now() + timeout;
            let mut slot = self.slot();
            while matches!(*slot, Slot::Abandoned) {
                let left = deadline.saturating_duration_since(Instant::now());
                if left.is_zero() {
                    return false;
                }
                slot = self
                    .changed
                    .wait_timeout(slot, left)
                    .unwrap_or_else(|poisoned| poisoned.into_inner())
                    .0;
            }
            match &*slot {
                Slot::Stopped(stopped) => {
                    stopped(deadline.saturating_duration_since(Instant::now()))
                }
                _ => true,
            }
        })
    }
}

/// An adapter being made, and the turns waiting for it.
struct Making {
    hand: Arc<Hand>,
    waiting: Vec<Waiting>,
}

/// A provider that hands each Chat's turns to the adapter of its request, making adapters on first use.
pub struct Router {
    name: String,
    key_of: KeyOf,
    make: Make,
    drains: Drains,
    adapters: BTreeMap<String, Box<dyn Provider>>,
    making: BTreeMap<String, Making>,
    chats: HashMap<String, (String, TurnId)>,
    /// Events no adapter holds any more (a dropped adapter's last ones, a start that couldn't begin), handed out with
    /// the next `take_events`.
    left: Vec<ProviderEvent>,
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
            making: BTreeMap::new(),
            chats: HashMap::new(),
            left: Vec::new(),
            closed: false,
        }
    }

    /// Drop each adapter that failed for good, with its Chats' sessions (gone with it), keeping its last events.
    fn drop_failed(&mut self) {
        let failed: Vec<String> = self
            .adapters
            .iter()
            .filter(|(_, adapter)| adapter.failed())
            .map(|(key, _)| key.clone())
            .collect();
        for key in failed {
            if let Some(mut adapter) = self.adapters.remove(&key) {
                self.left.extend(adapter.take_events());
                adapter.shutdown();
            }
            self.chats.retain(|_, (used, _)| *used != key);
        }
    }

    fn waiting(&mut self, chat: &str) -> Option<&mut Waiting> {
        self.making
            .values_mut()
            .flat_map(|making| making.waiting.iter_mut())
            .rfind(|waiting| waiting.chat == chat)
    }

    fn adapter_of(&mut self, chat: &str) -> Result<&mut Box<dyn Provider>, ProviderError> {
        if self.waiting(chat).is_some() {
            return Err(refused("This Chat's agent session is still starting."));
        }
        let key = self
            .chats
            .get(chat)
            .map(|(key, _)| key.clone())
            .ok_or_else(|| refused("This Chat has no agent session."))?;
        self.adapters
            .get_mut(&key)
            .ok_or_else(|| refused("This Chat has no agent session."))
    }

    /// Room for one more adapter: drop one no Chat uses, or refuse. A Chat whose session closed itself (the idle
    /// close) no longer uses its adapter.
    fn make_room(&mut self) -> Result<(), ProviderError> {
        if self.adapters.len() + self.making.len() < ADAPTERS {
            return Ok(());
        }
        let held: Vec<(String, String)> = self
            .chats
            .iter()
            .map(|(chat, (key, _))| (chat.clone(), key.clone()))
            .collect();
        for (chat, key) in held {
            if self
                .adapters
                .get_mut(&key)
                .is_some_and(|adapter| !adapter.holds_session(&chat))
            {
                self.chats.remove(&chat);
            }
        }
        let idle = self
            .adapters
            .keys()
            .find(|key| !self.chats.values().any(|(used, _)| used == *key))
            .cloned()
            .ok_or_else(|| {
                refused("Too many folders and models have agent sessions. Close a Chat first.")
            })?;
        if let Some(mut adapter) = self.adapters.remove(&idle) {
            self.left.extend(adapter.take_events());
            adapter.shutdown();
        }
        Ok(())
    }

    /// Start a turn on the adapter of `key`, moving its Chat there.
    fn begin(
        &mut self,
        key: &str,
        chat: String,
        turn: TurnId,
        request: &RawJson,
    ) -> Result<(), ProviderError> {
        self.adapters
            .get_mut(key)
            .ok_or_else(|| refused("This Chat has no agent session."))?
            .start_turn(turn, request)?;
        if let Some((previous, previous_turn)) =
            self.chats.insert(chat.clone(), (key.to_owned(), turn))
        {
            if previous != key {
                if let Some(adapter) = self.adapters.get_mut(&previous) {
                    let _ = adapter.close_chat(&chat, previous_turn);
                }
            }
        }
        Ok(())
    }

    /// Adapters made since the last look: start the turns waiting for each, or fail them with why it couldn't be made.
    fn settle_made(&mut self) {
        let keys: Vec<String> = self.making.keys().cloned().collect();
        for key in keys {
            let Some(made) = self.making[&key].hand.take() else {
                continue;
            };
            let Some(Making { waiting, .. }) = self.making.remove(&key) else {
                continue;
            };
            match made {
                Ok((adapter, stopped)) => {
                    self.drains
                        .lock()
                        .unwrap_or_else(|poisoned| poisoned.into_inner())
                        .push(stopped);
                    self.adapters.insert(key.clone(), adapter);
                    for waiting in waiting {
                        let Waiting {
                            chat,
                            turn,
                            request,
                            interrupted,
                        } = waiting;
                        match self.begin(&key, chat.clone(), turn, &request) {
                            Ok(()) if interrupted => {
                                if let Some(adapter) = self.adapters.get_mut(&key) {
                                    let _ = adapter.interrupt(&chat, turn);
                                }
                            }
                            Ok(()) => {}
                            Err(error) => {
                                self.left
                                    .push(ProviderEvent::StartFailed { chat, turn, error })
                            }
                        }
                    }
                }
                Err(message) => {
                    for Waiting { chat, turn, .. } in waiting {
                        self.left.push(ProviderEvent::StartFailed {
                            chat,
                            turn,
                            error: refused(message.clone()),
                        });
                    }
                }
            }
        }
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
        let fields = &request.0;
        let chat = fields["chatId"]
            .as_str()
            .ok_or_else(|| refused("Choose a Chat."))?
            .to_owned();
        let key = (self.key_of)(fields).ok_or_else(|| {
            refused("This turn's folder or model isn't supported by the Rust owner yet.")
        })?;
        self.drop_failed();
        if self.adapters.contains_key(&key) {
            return self.begin(&key, chat, turn, request);
        }
        let waiting = Waiting {
            chat,
            turn,
            request: request.clone(),
            interrupted: false,
        };
        if let Some(making) = self.making.get_mut(&key) {
            making.waiting.push(waiting);
            return Ok(());
        }
        self.make_room()?;
        let hand = Arc::new(Hand::default());
        let (make, fields, made) = (self.make.clone(), fields.clone(), hand.clone());
        std::thread::Builder::new()
            .name(format!("{}-adapter", self.name))
            .spawn(move || {
                let result =
                    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| make(&fields)))
                        .unwrap_or_else(
                            |_| Err("The agent's adapter couldn't be made.".to_owned()),
                        );
                made.put(result);
            })
            .map_err(|error| refused(format!("The agent's adapter couldn't be made: {error}")))?;
        self.making.insert(
            key,
            Making {
                hand,
                waiting: vec![waiting],
            },
        );
        Ok(())
    }
    fn interrupt(&mut self, chat: &str, turn: TurnId) -> Result<(), ProviderError> {
        if let Some(waiting) = self.waiting(chat).filter(|waiting| waiting.turn == turn) {
            waiting.interrupted = true;
            return Ok(());
        }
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
        for making in self.making.values_mut() {
            making
                .waiting
                .retain(|waiting| waiting.chat != chat || waiting.turn != turn);
        }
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
        let abandoned: Vec<Stopped> = std::mem::take(&mut self.making)
            .into_values()
            .map(|making| making.hand.abandon())
            .collect();
        self.drains
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .extend(abandoned);
        for adapter in self.adapters.values_mut() {
            adapter.shutdown();
        }
    }
    fn take_events(&mut self) -> Vec<ProviderEvent> {
        self.settle_made();
        let mut events = std::mem::take(&mut self.left);
        events.extend(
            self.adapters
                .values_mut()
                .flat_map(|adapter| adapter.take_events()),
        );
        events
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
        let make: Make = Arc::new(move |request| {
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

    /// Take events until no adapter is being made.
    fn settled(router: &mut Router) -> Vec<ProviderEvent> {
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        let mut events = router.take_events();
        while !router.making.is_empty() {
            assert!(
                std::time::Instant::now() < deadline,
                "an adapter was never made"
            );
            std::thread::sleep(Duration::from_millis(1));
            events.extend(router.take_events());
        }
        events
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
        assert_eq!(settled(&mut router).len(), 3);
        let mocks = made.mocks.lock().unwrap().clone();
        assert_eq!(mocks.len(), 2);
        assert_eq!(made.drains.lock().unwrap().len(), 2);
        let made_for = |cwd: &str| {
            &mocks
                .iter()
                .find(|(request, _)| request["cwd"] == cwd)
                .unwrap()
                .1
        };
        let (a, b) = (made_for("/a"), made_for("/b"));
        assert_eq!(a.state.lock().unwrap().turns.len(), 2);
        assert_eq!(b.state.lock().unwrap().turns.len(), 1);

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
        settled(&mut router);
        router
            .start_turn(TurnId(2), &turn("/a#1", "/a", "large"))
            .unwrap();
        settled(&mut router);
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
        assert!(router.making.is_empty());
        router
            .start_turn(TurnId(1), &turn("/refused#1", "/refused", "m"))
            .unwrap();
        let events = settled(&mut router);
        assert!(
            matches!(&events[..], [ProviderEvent::StartFailed { chat, turn: TurnId(1), error }]
                if chat == "/refused#1" && error.message == "No adapter for this folder"),
            "{events:?}"
        );
        assert!(made.mocks.lock().unwrap().is_empty());
        assert!(made.drains.lock().unwrap().is_empty());
        assert!(router.interrupt("/refused#1", TurnId(1)).is_err());
    }

    #[test]
    fn a_refused_start_records_no_session() {
        let (mut router, made) = router("claude", claude_key);
        router
            .start_turn(TurnId(1), &turn("/a#1", "/a", "m"))
            .unwrap();
        settled(&mut router);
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
        settled(&mut router);
        router
            .start_turn(TurnId(2), &turn("/a#1", "/refused", "small"))
            .unwrap();
        assert!(router.interrupt("/a#1", TurnId(1)).is_err());
        let events = settled(&mut router);
        assert!(matches!(
            &events[..],
            [ProviderEvent::StartFailed {
                turn: TurnId(2),
                ..
            }]
        ));
        let old = made.mocks.lock().unwrap()[0].1.clone();
        assert!(old.state.lock().unwrap().closed.is_empty());
        router.interrupt("/a#1", TurnId(1)).unwrap();
        assert_eq!(old.state.lock().unwrap().interrupts, ["/a#1"]);
    }

    #[test]
    fn a_turn_closed_while_its_adapter_is_made_never_starts() {
        let (mut router, made) = router("claude", claude_key);
        router
            .start_turn(TurnId(1), &turn("/a#1", "/a", "m"))
            .unwrap();
        router.close_chat("/a#1", TurnId(1)).unwrap();
        assert!(settled(&mut router).is_empty());
        let mocks = made.mocks.lock().unwrap().clone();
        assert!(mocks[0].1.state.lock().unwrap().turns.is_empty());
        assert!(router.interrupt("/a#1", TurnId(1)).is_err());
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
        settled(&mut router);
        assert_eq!(made.mocks.lock().unwrap().len(), ADAPTERS);
        router.close_chat("/f0#1", TurnId(1)).unwrap();
        router
            .start_turn(TurnId(21), &turn("/g#1", "/g", "m"))
            .unwrap();
        settled(&mut router);
        let mocks = made.mocks.lock().unwrap().clone();
        assert_eq!(mocks.len(), ADAPTERS + 1);
        let shut_down = |cwd: &str| {
            let (_, mock) = mocks
                .iter()
                .find(|(request, _)| request["cwd"] == cwd)
                .unwrap();
            mock.state.lock().unwrap().shut_down
        };
        assert!(shut_down("/f0"));
        assert!(!shut_down("/f1"));
    }

    #[test]
    fn an_adapter_whose_sessions_closed_themselves_makes_room() {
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
        settled(&mut router);
        let mocks = made.mocks.lock().unwrap().clone();
        let mock_of = |cwd: &str| {
            mocks
                .iter()
                .find(|(request, _)| request["cwd"] == cwd)
                .unwrap()
                .1
                .clone()
        };
        mock_of("/f3")
            .state
            .lock()
            .unwrap()
            .released
            .push("/f3#1".into());
        router
            .start_turn(TurnId(20), &turn("/g#1", "/g", "m"))
            .unwrap();
        settled(&mut router);
        assert!(mock_of("/f3").state.lock().unwrap().shut_down);
        assert!(!mock_of("/f2").state.lock().unwrap().shut_down);
        assert_eq!(made.mocks.lock().unwrap().len(), ADAPTERS + 1);
    }

    #[test]
    fn a_failed_adapter_is_dropped_with_its_events_kept_and_made_again() {
        let (mut router, made) = router("claude", claude_key);
        router
            .start_turn(TurnId(1), &turn("/a#1", "/a", "m"))
            .unwrap();
        assert_eq!(settled(&mut router).len(), 1);
        let first = made.mocks.lock().unwrap()[0].1.clone();
        first.emit("/a#1", json!({"type":"turn-failed"}));
        first.state.lock().unwrap().failed = true;
        router
            .start_turn(TurnId(2), &turn("/a#2", "/a", "m"))
            .unwrap();
        assert!(first.state.lock().unwrap().shut_down);
        assert!(router.interrupt("/a#1", TurnId(1)).is_err());
        let events = settled(&mut router);
        assert_eq!(events.len(), 2, "{events:?}");
        assert!(matches!(&events[0], ProviderEvent::Agent { chat, .. } if chat == "/a#1"));
        let mocks = made.mocks.lock().unwrap().clone();
        assert_eq!(mocks.len(), 2);
        assert_eq!(mocks[1].1.state.lock().unwrap().turns.len(), 1);
        assert!(!router.failed());
    }

    #[test]
    fn makes_an_adapter_off_the_callers_thread_and_starts_its_turns_once_made() {
        let (release, released) = std::sync::mpsc::channel::<()>();
        let released = Mutex::new(released);
        let mock = MockProvider::new("claude");
        let made = mock.clone();
        let make: Make = Arc::new(move |_request| {
            released
                .lock()
                .unwrap()
                .recv_timeout(Duration::from_secs(2))
                .map_err(|_| "made on the caller's thread".to_string())?;
            Ok((Box::new(made.clone()), Box::new(|_: Duration| true)))
        });
        let mut router = Router::new("claude", claude_key, make, Arc::default());
        let begun = std::time::Instant::now();
        router
            .start_turn(TurnId(1), &turn("/a#1", "/a", "m"))
            .unwrap();
        router
            .start_turn(TurnId(2), &turn("/a#2", "/a", "m"))
            .unwrap();
        router.interrupt("/a#2", TurnId(2)).unwrap();
        assert!(begun.elapsed() < Duration::from_secs(1));
        assert!(mock.state.lock().unwrap().turns.is_empty());
        release.send(()).unwrap();
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        let mut started = Vec::new();
        while started.len() < 2 && std::time::Instant::now() < deadline {
            for event in router.take_events() {
                if let ProviderEvent::Started { chat, .. } = event {
                    started.push(chat);
                }
            }
            std::thread::sleep(Duration::from_millis(1));
        }
        assert_eq!(started, ["/a#1", "/a#2"]);
        assert_eq!(mock.state.lock().unwrap().interrupts, ["/a#2"]);
    }

    #[test]
    fn an_adapter_made_after_shutdown_is_shut_down_and_drained() {
        let (release, released) = std::sync::mpsc::channel::<()>();
        let released = Mutex::new(released);
        let mock = MockProvider::new("claude");
        let made = mock.clone();
        let make: Make = Arc::new(move |_request| {
            released
                .lock()
                .unwrap()
                .recv_timeout(Duration::from_secs(5))
                .map_err(|_| "never released".to_string())?;
            Ok((Box::new(made.clone()), Box::new(|_: Duration| true)))
        });
        let drains: Drains = Arc::default();
        let mut router = Router::new("claude", claude_key, make, drains.clone());
        router
            .start_turn(TurnId(1), &turn("/a#1", "/a", "m"))
            .unwrap();
        router.shutdown();
        assert_eq!(drains.lock().unwrap().len(), 1);
        assert!(!drains.lock().unwrap()[0](Duration::ZERO));
        release.send(()).unwrap();
        assert!(drains.lock().unwrap()[0](Duration::from_secs(5)));
        assert!(mock.state.lock().unwrap().shut_down);
        assert!(mock.state.lock().unwrap().turns.is_empty());
    }

    #[test]
    fn an_adapter_made_before_shutdown_but_not_yet_taken_is_shut_down_and_drained() {
        let mock = MockProvider::new("claude");
        let made = mock.clone();
        let (done, finished) = std::sync::mpsc::channel::<()>();
        let done = Mutex::new(done);
        let make: Make = Arc::new(move |_request| {
            let _ = done.lock().unwrap().send(());
            Ok((Box::new(made.clone()), Box::new(|_: Duration| true)))
        });
        let drains: Drains = Arc::default();
        let mut router = Router::new("claude", claude_key, make, drains.clone());
        router
            .start_turn(TurnId(1), &turn("/a#1", "/a", "m"))
            .unwrap();
        finished.recv_timeout(Duration::from_secs(5)).unwrap();
        router.shutdown();
        assert_eq!(drains.lock().unwrap().len(), 1);
        assert!(drains.lock().unwrap()[0](Duration::from_secs(5)));
        assert!(mock.state.lock().unwrap().shut_down);
    }

    #[test]
    fn codex_keys_keep_folder_model_and_tldr_apart() {
        let key = |cwd: &str, model: &str| codex_key(&json!({"cwd": cwd, "model": model})).unwrap();
        assert_ne!(key("/a\nb", "c"), key("/a", "b\nc"));
    }
}
