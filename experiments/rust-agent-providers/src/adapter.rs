//! The generic multi-Chat [`Provider`]: SessionManager's routing for one provider. Each Chat's session runs as one
//! task (a *generation*) on a shared runtime, fed [`Command`]s in order; it reports through its [`Sink`]. A provider
//! module implements [`Driver::run`] and nothing else of the host contract.
//!
//! - A turn for a Chat with a live generation goes to it; otherwise a new generation starts with that turn.
//! - `close_chat(chat, turn)` ends the generation that ran `turn` and only that one: a newer generation stays.
//! - Every answer handed over carries a [`Receipt`]; exactly one `AnswerSettled` follows, `NotWaiting` if the session
//!   drops it unsettled.
//! - A generation that panics reports `Exited` for the last turn handed to it.
//! - Events queue up to [`MAX_EVENTS`]; past it the adapter is [`Provider::failed`] and refuses later turns.
use milagre_owner_store::{
    chat_host::{
        AnswerId, AnswerOutcome, Provider, ProviderError, ProviderErrorKind, ProviderEvent, TurnId,
    },
    jsjson::RawJson,
};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet, VecDeque},
    future::Future,
    pin::Pin,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Condvar, Mutex, OnceLock,
    },
    time::{Duration, Instant},
};
use tokio::sync::mpsc;

/// Events held for the host before the adapter gives up as stalled.
pub const MAX_EVENTS: usize = 50_000;

/// Whether the owner still holds its data; checked before a new session launches.
pub type Check = Arc<dyn Fn() -> Result<(), String> + Send + Sync>;

/// What the host asks of one session generation, in the order it asked.
#[derive(Debug)]
pub enum Command {
    /// Begin `turn` with the host's start request (`{ provider, model, permissionMode, prompt, chatId, cwd, … }`).
    Start {
        turn: TurnId,
        request: Value,
    },
    Interrupt {
        turn: TurnId,
    },
    Permission {
        turn: TurnId,
        request_id: String,
        decision: String,
        receipt: Receipt,
    },
    Question {
        turn: TurnId,
        request_id: String,
        answers: Value,
        receipt: Receipt,
    },
    /// End this generation: stop its process and return once it is reaped.
    Close,
}

/// One generation's commands, in the order the host sent them. The generation ends only through [`Commands::end`],
/// which never drops a Start the host already handed over.
pub struct Commands {
    receiver: mpsc::UnboundedReceiver<Command>,
    gate: Arc<Mutex<()>>,
    closed: bool,
}

impl Commands {
    pub async fn recv(&mut self) -> Option<Command> {
        let command = self.receiver.recv().await;
        self.saw(command)
    }

    pub fn try_recv(&mut self) -> Option<Command> {
        let command = self.receiver.try_recv().ok();
        self.saw(command)
    }

    /// The next command already sent, or, when none is, the end of the generation: later turns go to a new one.
    pub fn end(&mut self) -> Option<Command> {
        let next = {
            let _gate = self
                .gate
                .lock()
                .unwrap_or_else(|poison| poison.into_inner());
            let next = self.receiver.try_recv().ok();
            if next.is_none() {
                self.receiver.close();
            }
            next
        };
        self.saw(next)
    }

    fn saw(&mut self, command: Option<Command>) -> Option<Command> {
        self.closed |= matches!(command, Some(Command::Close));
        command
    }
}

/// The turns a session couldn't take because it closed first (Node's `sessionClosed`), for the next session.
pub type Retry = Vec<(TurnId, Value)>;

/// The message of Node's `sessionClosedError`.
pub const SESSION_CLOSED: &str = "The agent session closed before this message was sent.";

fn session_closed() -> ProviderError {
    ProviderError::new(ProviderErrorKind::Unavailable, SESSION_CLOSED)
}

/// SessionManager's session loop for one generation: `session` runs one provider session from its queued commands
/// (the first a Start) and gives back the commands and the turns it couldn't take; a new session takes those once,
/// as Node retries a `sessionClosed` start once, and any Start that arrives while one ends. The generation ends once a
/// session leaves nothing and no Start is queued, or the host closed the Chat.
pub async fn sessions<F, Run>(mut commands: Commands, sink: &Sink, mut session: F)
where
    F: FnMut(VecDeque<Command>, Commands) -> Run,
    Run: Future<Output = (Commands, Retry)>,
{
    let mut queued: VecDeque<Command> = VecDeque::new();
    let mut retried: HashSet<TurnId> = HashSet::new();
    loop {
        while queued.is_empty() {
            match commands.recv().await {
                Some(start @ Command::Start { .. }) => queued.push_back(start),
                Some(Command::Permission { receipt, .. } | Command::Question { receipt, .. }) => {
                    receipt.settle_bool(false)
                }
                Some(Command::Interrupt { .. }) => {}
                Some(Command::Close) | None => return,
            }
        }
        let (back, retry) = session(std::mem::take(&mut queued), commands).await;
        commands = back;
        for (turn, request) in retry {
            if commands.closed || !retried.insert(turn) {
                sink.start_failed(turn, session_closed());
            } else {
                queued.push_back(Command::Start { turn, request });
            }
        }
        while queued.is_empty() || commands.closed {
            match commands.end() {
                Some(start @ Command::Start { .. }) => queued.push_back(start),
                Some(Command::Permission { receipt, .. } | Command::Question { receipt, .. }) => {
                    receipt.settle_bool(false)
                }
                Some(Command::Interrupt { .. } | Command::Close) => {}
                None => {
                    for command in queued {
                        if let Command::Start { turn, .. } = command {
                            sink.start_failed(turn, session_closed());
                        }
                    }
                    return;
                }
            }
        }
    }
}

/// SessionManager's idle close: a session closes `after` its last turn ended, unless a turn starts or a subagent
/// still runs.
#[derive(Debug)]
pub struct Idle {
    after: Duration,
    at: Option<Instant>,
    children: HashSet<String>,
}

impl Idle {
    pub fn new(after: Duration) -> Self {
        Idle {
            after,
            at: None,
            children: HashSet::new(),
        }
    }

    /// When the session closes, if nothing starts first.
    pub fn deadline(&self) -> Option<Instant> {
        self.at
    }

    /// A Start reached the session (`clearTimeout(entry.idleTimer)`).
    pub fn starting(&mut self) {
        self.at = None;
    }

    /// `forward(event)`'s timer rules, with whether the session's turn is still active.
    pub fn saw(&mut self, event: &Value, turn_active: bool) {
        match event.get("type").and_then(Value::as_str) {
            Some("subagent-update") => {
                let id = crate::opencode::js::string(
                    event.get("agent").and_then(|agent| agent.get("id")),
                );
                let status = event
                    .get("agent")
                    .and_then(|agent| agent.get("status"))
                    .and_then(Value::as_str);
                if matches!(status, Some("initializing" | "running" | "waiting")) {
                    self.children.insert(id);
                    self.at = None;
                } else {
                    self.children.remove(&id);
                    if !turn_active {
                        self.schedule();
                    }
                }
            }
            Some("turn-started") => self.at = None,
            Some("turn-completed" | "turn-cancelled" | "turn-failed") => self.schedule(),
            _ => {}
        }
    }

    /// A start that resolved cancelled with no turn running schedules the close too.
    pub fn cancelled(&mut self, turn_active: bool) {
        if !turn_active {
            self.schedule();
        }
    }

    fn schedule(&mut self) {
        self.at = None;
        if self.children.is_empty() {
            self.at = Some(Instant::now() + self.after);
        }
    }
}

/// SessionManager's `IDLE_MS`.
pub const IDLE_AFTER: Duration = Duration::from_secs(10 * 60);

pub type SessionFuture = Pin<Box<dyn Future<Output = ()> + Send + 'static>>;

/// One provider's session logic.
pub trait Driver: Send + Sync + 'static {
    /// The provider id (`opencode`, `pi`, …).
    fn name(&self) -> &'static str;
    /// Run one generation of `sink.chat()`'s session: the first command is its first `Start`. Return once the
    /// session's processes are gone, after `Close`, a process exit or the end of `commands`.
    fn run(self: Arc<Self>, commands: Commands, sink: Sink) -> SessionFuture;
}

/// The runtime every adapter's sessions share, so many adapters don't each hold their own threads.
pub fn runtime() -> &'static tokio::runtime::Runtime {
    static RUNTIME: OnceLock<tokio::runtime::Runtime> = OnceLock::new();
    RUNTIME.get_or_init(|| {
        tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .thread_name("milagre-agents")
            .enable_all()
            .build()
            .expect("the agent provider runtime starts")
    })
}

#[derive(Default)]
struct Shared {
    events: Mutex<VecDeque<ProviderEvent>>,
    overflowed: AtomicBool,
    live: Mutex<usize>,
    idle: Condvar,
    finished: Mutex<Vec<(String, u64)>>,
}

impl Shared {
    fn push(&self, event: ProviderEvent) {
        let mut events = self
            .events
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        if events.len() >= MAX_EVENTS {
            self.overflowed.store(true, Ordering::SeqCst);
            return;
        }
        events.push_back(event);
    }
}

/// Where a session reports. Cheap to clone; every event is tagged with the session's Chat.
#[derive(Clone)]
pub struct Sink {
    chat: Arc<str>,
    shared: Arc<Shared>,
}

impl Sink {
    pub fn chat(&self) -> &str {
        &self.chat
    }

    /// What SessionManager.startTurn resolved with (`{ turnId, steered }`).
    pub fn started(&self, turn: TurnId, result: Value) {
        self.shared.push(ProviderEvent::Started {
            chat: self.chat.to_string(),
            turn,
            result: RawJson(result),
        });
    }

    pub fn start_failed(&self, turn: TurnId, error: ProviderError) {
        self.shared.push(ProviderEvent::StartFailed {
            chat: self.chat.to_string(),
            turn,
            error,
        });
    }

    /// One Node agent event (`{ type, … }`).
    pub fn agent(&self, turn: TurnId, event: Value) {
        self.shared.push(ProviderEvent::Agent {
            chat: self.chat.to_string(),
            turn,
            event: RawJson(event),
        });
    }

    pub fn exited(&self, turn: TurnId, error: ProviderError) {
        self.shared.push(ProviderEvent::Exited {
            chat: self.chat.to_string(),
            turn,
            error,
        });
    }

    fn receipt(&self, answer: AnswerId) -> Receipt {
        Receipt {
            sink: self.clone(),
            answer,
            settled: false,
        }
    }
}

/// The promise of exactly one `AnswerSettled` for an answer the host handed over.
pub struct Receipt {
    sink: Sink,
    answer: AnswerId,
    settled: bool,
}

impl std::fmt::Debug for Receipt {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Receipt")
            .field("answer", &self.answer)
            .finish()
    }
}

impl Receipt {
    pub fn settle(mut self, outcome: AnswerOutcome) {
        self.settled = true;
        self.sink.shared.push(ProviderEvent::AnswerSettled {
            chat: self.sink.chat.to_string(),
            answer: self.answer,
            outcome,
        });
    }

    /// Node's `true`/`false` from resolve/answer.
    pub fn settle_bool(self, taken: bool) {
        self.settle(if taken {
            AnswerOutcome::Accepted
        } else {
            AnswerOutcome::NotWaiting
        });
    }

    fn forget(mut self) {
        self.settled = true;
    }
}

impl Drop for Receipt {
    fn drop(&mut self) {
        if !self.settled {
            self.sink.shared.push(ProviderEvent::AnswerSettled {
                chat: self.sink.chat.to_string(),
                answer: self.answer,
                outcome: AnswerOutcome::NotWaiting,
            });
        }
    }
}

struct Entry {
    generation: u64,
    first: TurnId,
    latest: Arc<AtomicU64>,
    commands: mpsc::UnboundedSender<Command>,
    gate: Arc<Mutex<()>>,
}

impl Entry {
    /// Hands `command` over unless the generation ended; never while it is deciding to end.
    fn send(&self, command: Command) -> Result<(), Box<Command>> {
        let _gate = self
            .gate
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        self.commands
            .send(command)
            .map_err(|refused| Box::new(refused.0))
    }
}

/// Waits for an adapter's sessions; outlives the adapter.
#[derive(Clone)]
pub struct Monitor(Arc<Shared>);

impl Monitor {
    /// `true` once no session task is left, waiting up to `timeout`.
    pub fn wait_stopped(&self, timeout: Duration) -> bool {
        let deadline = Instant::now() + timeout;
        let mut live = self
            .0
            .live
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        while *live > 0 {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return false;
            }
            live = self
                .0
                .idle
                .wait_timeout(live, left)
                .unwrap_or_else(|poison| poison.into_inner())
                .0;
        }
        true
    }

    pub fn live(&self) -> usize {
        *self
            .0
            .live
            .lock()
            .unwrap_or_else(|poison| poison.into_inner())
    }
}

/// One provider for every Chat of one owner.
pub struct Adapter<D: Driver> {
    driver: Arc<D>,
    shared: Arc<Shared>,
    chats: HashMap<String, Entry>,
    next_generation: u64,
    check: Option<Check>,
    lifetime: Option<Arc<dyn Send + Sync>>,
    closed: bool,
}

fn refused(message: impl Into<String>) -> ProviderError {
    ProviderError::new(ProviderErrorKind::Refused, message)
}

fn ended() -> ProviderError {
    ProviderError::new(
        ProviderErrorKind::Unavailable,
        "This Chat's agent session has ended.",
    )
}

impl<D: Driver> Adapter<D> {
    /// `check` runs before each new session; `lifetime` is held by each session task until it returns.
    pub fn new(driver: D, check: Option<Check>, lifetime: Option<Arc<dyn Send + Sync>>) -> Self {
        Adapter {
            driver: Arc::new(driver),
            shared: Arc::default(),
            chats: HashMap::new(),
            next_generation: 0,
            check,
            lifetime,
            closed: false,
        }
    }

    pub fn monitor(&self) -> Monitor {
        Monitor(self.shared.clone())
    }

    pub fn driver(&self) -> &D {
        &self.driver
    }

    fn reap(&mut self) {
        let finished = std::mem::take(
            &mut *self
                .shared
                .finished
                .lock()
                .unwrap_or_else(|poison| poison.into_inner()),
        );
        for (chat, generation) in finished {
            if self.chats.get(&chat).map(|entry| entry.generation) == Some(generation) {
                self.chats.remove(&chat);
            }
        }
    }

    /// The live generation that ran `turn`, if any.
    fn entry(&mut self, chat: &str, turn: TurnId) -> Option<&Entry> {
        self.reap();
        self.chats
            .get(chat)
            .filter(|entry| turn >= entry.first && !entry.commands.is_closed())
    }

    fn spawn(&mut self, chat: String, turn: TurnId, request: Value) {
        let (commands, receiver) = mpsc::unbounded_channel();
        let gate = Arc::new(Mutex::new(()));
        let receiver = Commands {
            receiver,
            gate: gate.clone(),
            closed: false,
        };
        let generation = self.next_generation;
        self.next_generation += 1;
        let latest = Arc::new(AtomicU64::new(turn.0));
        let _ = commands.send(Command::Start { turn, request });
        let sink = Sink {
            chat: Arc::from(chat.as_str()),
            shared: self.shared.clone(),
        };
        *self
            .shared
            .live
            .lock()
            .unwrap_or_else(|poison| poison.into_inner()) += 1;
        let session = self.driver.clone().run(receiver, sink.clone());
        let lifetime = self.lifetime.clone();
        let last = latest.clone();
        let name = self.driver.name();
        runtime().spawn(async move {
            let _lifetime = lifetime;
            if tokio::spawn(session).await.is_err() {
                sink.exited(
                    TurnId(last.load(Ordering::SeqCst)),
                    ProviderError::new(
                        ProviderErrorKind::Exited,
                        crate::messages::crash_message(name, "", None),
                    ),
                );
            }
            let shared = &sink.shared;
            shared
                .finished
                .lock()
                .unwrap_or_else(|poison| poison.into_inner())
                .push((sink.chat.to_string(), generation));
            let mut live = shared
                .live
                .lock()
                .unwrap_or_else(|poison| poison.into_inner());
            *live -= 1;
            shared.idle.notify_all();
        });
        self.chats.insert(
            chat,
            Entry {
                generation,
                first: turn,
                latest,
                commands,
                gate,
            },
        );
    }

    fn answer(
        &mut self,
        chat: &str,
        turn: TurnId,
        answer: AnswerId,
        command: impl FnOnce(Receipt) -> Command,
    ) -> Result<(), ProviderError> {
        let sink = Sink {
            chat: Arc::from(chat),
            shared: self.shared.clone(),
        };
        let entry = self.entry(chat, turn).ok_or_else(ended)?;
        if let Err(command) = entry.send(command(sink.receipt(answer))) {
            if let Command::Permission { receipt, .. } | Command::Question { receipt, .. } =
                *command
            {
                receipt.forget();
            }
            return Err(ended());
        }
        Ok(())
    }
}

impl<D: Driver> Provider for Adapter<D> {
    fn name(&self) -> &str {
        self.driver.name()
    }

    fn start_turn(&mut self, turn: TurnId, request: &RawJson) -> Result<(), ProviderError> {
        self.reap();
        if self.closed || self.shared.overflowed.load(Ordering::SeqCst) {
            return Err(ProviderError::new(
                ProviderErrorKind::Unavailable,
                "This provider adapter has stopped.",
            ));
        }
        let chat = request
            .0
            .get("chatId")
            .and_then(Value::as_str)
            .filter(|chat| !chat.is_empty())
            .ok_or_else(|| refused("A turn needs its Chat."))?
            .to_owned();
        if let Some(entry) = self.chats.get(&chat) {
            let start = Command::Start {
                turn,
                request: request.0.clone(),
            };
            if entry.send(start).is_ok() {
                entry.latest.store(turn.0, Ordering::SeqCst);
                return Ok(());
            }
            self.chats.remove(&chat);
        }
        if let Some(check) = &self.check {
            check()
                .map_err(|message| ProviderError::new(ProviderErrorKind::Unavailable, message))?;
        }
        self.spawn(chat, turn, request.0.clone());
        Ok(())
    }

    fn interrupt(&mut self, chat: &str, turn: TurnId) -> Result<(), ProviderError> {
        let entry = self.entry(chat, turn).ok_or_else(ended)?;
        entry.send(Command::Interrupt { turn }).map_err(|_| ended())
    }

    fn respond_permission(
        &mut self,
        chat: &str,
        turn: TurnId,
        answer: AnswerId,
        request_id: &str,
        decision: &str,
    ) -> Result<(), ProviderError> {
        self.answer(chat, turn, answer, |receipt| Command::Permission {
            turn,
            request_id: request_id.to_owned(),
            decision: decision.to_owned(),
            receipt,
        })
    }

    fn answer_question(
        &mut self,
        chat: &str,
        turn: TurnId,
        answer: AnswerId,
        request_id: &str,
        answers: &RawJson,
    ) -> Result<(), ProviderError> {
        self.answer(chat, turn, answer, |receipt| Command::Question {
            turn,
            request_id: request_id.to_owned(),
            answers: answers.0.clone(),
            receipt,
        })
    }

    fn close_chat(&mut self, chat: &str, turn: TurnId) -> Result<(), ProviderError> {
        self.reap();
        if self
            .chats
            .get(chat)
            .is_some_and(|entry| turn >= entry.first)
        {
            if let Some(entry) = self.chats.remove(chat) {
                let _ = entry.send(Command::Close);
            }
        }
        Ok(())
    }

    fn shutdown(&mut self) {
        self.closed = true;
        for (_, entry) in self.chats.drain() {
            let _ = entry.send(Command::Close);
        }
    }

    fn take_events(&mut self) -> Vec<ProviderEvent> {
        self.reap();
        self.shared
            .events
            .lock()
            .unwrap_or_else(|poison| poison.into_inner())
            .drain(..)
            .collect()
    }

    fn failed(&self) -> bool {
        self.shared.overflowed.load(Ordering::SeqCst)
    }

    fn holds_session(&mut self, chat: &str) -> bool {
        self.reap();
        self.chats
            .get(chat)
            .is_some_and(|entry| !entry.commands.is_closed())
    }
}

impl<D: Driver> Drop for Adapter<D> {
    fn drop(&mut self) {
        self.shutdown();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// Echoes each command as an agent event; `Close` and a "crash" prompt end the generation.
    struct Echo;

    impl Driver for Echo {
        fn name(&self) -> &'static str {
            "pi"
        }

        fn run(self: Arc<Self>, mut commands: Commands, sink: Sink) -> SessionFuture {
            Box::pin(async move {
                while let Some(command) = commands.recv().await {
                    match command {
                        Command::Start { turn, request } => {
                            if request["prompt"] == "crash" {
                                panic!("crash");
                            }
                            sink.started(turn, json!({ "turnId": turn.0, "steered": false }));
                            sink.agent(
                                turn,
                                json!({ "type": "text-delta", "text": request["prompt"] }),
                            );
                        }
                        Command::Interrupt { turn } => {
                            sink.agent(turn, json!({ "type": "turn-cancelled" }));
                        }
                        Command::Permission {
                            decision, receipt, ..
                        } => {
                            receipt.settle_bool(decision == "allow");
                        }
                        Command::Question { receipt, .. } => drop(receipt),
                        Command::Close => return,
                    }
                }
            })
        }
    }

    /// One session per run of turns through [`sessions`]: "hold" keeps its session busy until `release`, "refuse"
    /// hands its turn back as if the session had closed first; each event names the session that sent it.
    #[derive(Default)]
    struct Serial {
        count: AtomicU64,
        release: Arc<tokio::sync::Notify>,
    }

    impl Driver for Serial {
        fn name(&self) -> &'static str {
            "pi"
        }

        fn run(self: Arc<Self>, commands: Commands, sink: Sink) -> SessionFuture {
            Box::pin(async move {
                sessions(commands, &sink, |mut queued, mut commands| {
                    let (driver, sink) = (self.clone(), sink.clone());
                    async move {
                        let session = driver.count.fetch_add(1, Ordering::SeqCst) + 1;
                        loop {
                            let command = match queued.pop_front() {
                                Some(command) => command,
                                None => match commands.recv().await {
                                    Some(command) => command,
                                    None => return (commands, Vec::new()),
                                },
                            };
                            let Command::Start { turn, request } = command else {
                                return (commands, Vec::new());
                            };
                            if request["prompt"] == "refuse" {
                                return (commands, vec![(turn, request)]);
                            }
                            sink.started(turn, json!({ "session": session }));
                            if request["prompt"] == "hold" {
                                driver.release.notified().await;
                                return (commands, Vec::new());
                            }
                        }
                    }
                })
                .await
            })
        }
    }

    fn sessions_of(events: &[ProviderEvent]) -> Vec<(u64, Value)> {
        events
            .iter()
            .map(|event| match event {
                ProviderEvent::Started { turn, result, .. } => {
                    (turn.0, result.0["session"].clone())
                }
                ProviderEvent::StartFailed { turn, error, .. } => (turn.0, json!(error.message)),
                other => panic!("unexpected {other:?}"),
            })
            .collect()
    }

    #[test]
    fn a_start_sent_while_a_session_ends_runs_on_the_next_one() {
        let driver = Serial::default();
        let release = driver.release.clone();
        let mut adapter = Adapter::new(driver, None, None);
        let send = |adapter: &mut Adapter<Serial>, turn: u64, prompt: &str| {
            adapter
                .start_turn(
                    TurnId(turn),
                    &RawJson(json!({ "chatId": "a", "prompt": prompt })),
                )
                .unwrap()
        };
        send(&mut adapter, 1, "hold");
        let first = serial_events(&mut adapter, 1);
        send(&mut adapter, 2, "next");
        release.notify_one();
        let second = serial_events(&mut adapter, 1);
        send(&mut adapter, 3, "more");
        let third = serial_events(&mut adapter, 1);
        assert_eq!(
            sessions_of(&[first, second, third].concat()),
            [(1, json!(1)), (2, json!(2)), (3, json!(2))]
        );
        assert!(adapter.holds_session("a"));
    }

    #[test]
    fn a_turn_two_sessions_refuse_fails_as_closed() {
        let mut adapter = Adapter::new(Serial::default(), None, None);
        adapter
            .start_turn(
                TurnId(1),
                &RawJson(json!({ "chatId": "a", "prompt": "refuse" })),
            )
            .unwrap();
        assert_eq!(
            sessions_of(&serial_events(&mut adapter, 1)),
            [(1, json!(SESSION_CLOSED))]
        );
        assert!(adapter.monitor().wait_stopped(Duration::from_secs(5)));
        assert!(!adapter.holds_session("a"));
    }

    fn serial_events(adapter: &mut Adapter<Serial>, count: usize) -> Vec<ProviderEvent> {
        let deadline = Instant::now() + Duration::from_secs(5);
        let mut events = Vec::new();
        while events.len() < count && Instant::now() < deadline {
            events.extend(adapter.take_events());
            std::thread::sleep(Duration::from_millis(5));
        }
        events
    }

    fn start(adapter: &mut Adapter<Echo>, turn: u64, chat: &str, prompt: &str) {
        adapter
            .start_turn(
                TurnId(turn),
                &RawJson(json!({ "chatId": chat, "prompt": prompt })),
            )
            .unwrap();
    }

    fn events(adapter: &mut Adapter<Echo>, count: usize) -> Vec<ProviderEvent> {
        let deadline = Instant::now() + Duration::from_secs(5);
        let mut events = Vec::new();
        while events.len() < count && Instant::now() < deadline {
            events.extend(adapter.take_events());
            std::thread::sleep(Duration::from_millis(5));
        }
        events
    }

    #[test]
    fn routes_turns_answers_and_closes_by_generation() {
        let mut adapter = Adapter::new(Echo, None, None);
        start(&mut adapter, 1, "a", "hello");
        assert_eq!(events(&mut adapter, 2).len(), 2);
        adapter
            .respond_permission("a", TurnId(1), AnswerId(7), "r1", "allow")
            .unwrap();
        adapter
            .answer_question("a", TurnId(1), AnswerId(8), "q1", &RawJson(Value::Null))
            .unwrap();
        let settled = events(&mut adapter, 2);
        assert!(matches!(
            &settled[..],
            [
                ProviderEvent::AnswerSettled {
                    answer: AnswerId(7),
                    outcome: AnswerOutcome::Accepted,
                    ..
                },
                ProviderEvent::AnswerSettled {
                    answer: AnswerId(8),
                    outcome: AnswerOutcome::NotWaiting,
                    ..
                },
            ]
        ));
        start(&mut adapter, 2, "a", "again");
        assert_eq!(events(&mut adapter, 2).len(), 2);
        adapter.close_chat("a", TurnId(1)).unwrap();
        assert!(adapter.monitor().wait_stopped(Duration::from_secs(5)));
        assert!(adapter.interrupt("a", TurnId(2)).is_err());
        assert!(adapter
            .respond_permission("a", TurnId(2), AnswerId(9), "r2", "allow")
            .is_err());
        assert!(
            adapter.take_events().is_empty(),
            "a refused answer settles nothing"
        );
        start(&mut adapter, 3, "a", "fresh");
        assert_eq!(events(&mut adapter, 2).len(), 2);
        adapter.close_chat("a", TurnId(2)).unwrap();
        adapter.interrupt("a", TurnId(3)).unwrap();
        assert_eq!(
            events(&mut adapter, 1).len(),
            1,
            "an older close leaves the newer generation"
        );
    }

    #[test]
    fn a_panicking_session_exits_its_last_turn() {
        let mut adapter = Adapter::new(Echo, None, None);
        start(&mut adapter, 4, "b", "crash");
        let exited = events(&mut adapter, 1);
        assert!(matches!(
            &exited[..],
            [ProviderEvent::Exited {
                turn: TurnId(4),
                ..
            }]
        ));
        assert!(adapter.monitor().wait_stopped(Duration::from_secs(5)));
        start(&mut adapter, 5, "b", "after");
        assert_eq!(events(&mut adapter, 2).len(), 2);
    }

    #[test]
    fn check_refuses_a_new_session() {
        let check: Check = Arc::new(|| Err("The owner let go of this profile.".into()));
        let mut adapter = Adapter::new(Echo, Some(check), None);
        let error = adapter
            .start_turn(TurnId(1), &RawJson(json!({ "chatId": "c" })))
            .unwrap_err();
        assert_eq!(error.kind, ProviderErrorKind::Unavailable);
    }
}
