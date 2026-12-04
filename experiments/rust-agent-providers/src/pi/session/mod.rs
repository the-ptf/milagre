//! `PiSession` from `pi-session.cjs`, with the parts of `SessionManager` a Pi session needs: one Pi process per
//! session, restarted for a switch between a local and a hosted model.
//!
//! Node runs the session's async methods on one thread and continues each awaited RPC reply as a microtask, after
//! the read that carried it. The port keeps that order: everything runs on one thread, the records of one read are
//! handled together, and each awaiting flow is a local task that wakes after them.
use super::events::{TurnMetrics, TurnState};
use super::js::{js_string, truthy};
use super::models::resolve_pi_model;
use super::profile::with_browser_owner;
use super::rpc::{Deliver, Rpc, RpcInput};
use super::tools::Skills;
use super::{Cancel, PiConfig};
use crate::adapter::{Command, Commands, Sink};
use crate::messages::{failed_with, missing_cli_message, RESUME_FAILED_MESSAGE};
use crate::opencode::permissions::Escalation;
use crate::pending::{PendingPermissions, Resolution};
use milagre_owner_store::chat_host::TurnId;
use serde_json::{json, Map, Value};
use std::{
    cell::{Cell, RefCell},
    collections::{HashMap, HashSet, VecDeque},
    future::Future,
    pin::Pin,
    rc::Rc,
    sync::Arc,
    time::Duration,
};
use tokio::sync::{mpsc, oneshot, Notify};

mod inputs;
mod start;

const START_TIMEOUT: Duration = Duration::from_secs(60);
const COMMAND_TIMEOUT: Duration = Duration::from_secs(15);
const STATS_TIMEOUT: Duration = Duration::from_secs(5);
const COMPACT_COMMAND: &str = "/compact";
use crate::adapter::SESSION_CLOSED as CLOSED_MESSAGE;
const STOPPED_MESSAGE: &str = "The turn was stopped.";
const NO_MODELS_MESSAGE: &str = "Pi has no model to run. Start Ollama with a model that can call tools (`ollama pull qwen3`), or connect a provider with `pi auth login <provider>` in a terminal, then send your message again.";
const HIDDEN_MODEL_MESSAGE: &str = "Milagre doesn't run subscription sign-ins through Pi. Pick this model in its own provider (Claude, Codex or Antigravity).";
const TERMINAL: [&str; 3] = ["turn-completed", "turn-cancelled", "turn-failed"];

type Local<T> = Pin<Box<dyn Future<Output = T>>>;

/// Why an RPC request failed, as the flags on Node's error.
#[derive(Debug)]
enum RpcError {
    Exited(String),
    Refused(String),
    Other(String),
}

impl RpcError {
    fn message(&self) -> String {
        match self {
            RpcError::Exited(message) | RpcError::Refused(message) | RpcError::Other(message) => {
                message.clone()
            }
        }
    }
}

/// Why a start failed: its message, and whether the resumed session is gone.
struct StartError {
    message: String,
    resume_failed: bool,
}

impl From<String> for StartError {
    fn from(message: String) -> Self {
        StartError {
            message,
            resume_failed: false,
        }
    }
}

fn resume_failed() -> StartError {
    StartError {
        message: RESUME_FAILED_MESSAGE.into(),
        resume_failed: true,
    }
}

/// `startTurn` threw `sessionClosed`: SessionManager retries the turn on a new session.
pub struct Closed;

type Reply = oneshot::Sender<Result<Value, RpcError>>;

struct Process {
    rpc: Rpc,
    generation: u64,
}

#[derive(Clone)]
struct Answer {
    ui: Value,
    rule: String,
}

struct State {
    cwd: String,
    session_id: Option<String>,
    turn: TurnState,
    process: Option<Process>,
    generation: u64,
    pending: HashMap<(u64, String), (Reply, String)>,
    started: bool,
    ready: bool,
    closed: bool,
    turn_active: bool,
    cancel_requested: bool,
    stops: u64,
    process_count: u64,
    model: Option<String>,
    thinking_level: Option<Value>,
    running_local: Option<bool>,
    last_messages: Vec<Value>,
    retry_error: Option<String>,
    chat_allowed: HashSet<String>,
    ending: Option<Vec<oneshot::Sender<()>>>,
    metrics: Option<TurnMetrics>,
    permissions: PendingPermissions<Answer>,
    interrupt_timer: u64,
    idle_timer: u64,
    guard: Option<Value>,
    escalation: Option<Escalation>,
}

struct Core {
    config: Arc<PiConfig>,
    sink: Sink,
    env: std::collections::BTreeMap<String, String>,
    skills: Option<Skills>,
    tag: Cell<TurnId>,
    first: TurnId,
    state: RefCell<State>,
    inbox: mpsc::UnboundedSender<(u64, RpcInput)>,
    flows: Cell<usize>,
    panicked: Cell<bool>,
    wake: Notify,
    fresh: RefCell<Vec<(TurnId, Value)>>,
    closing: tokio::sync::watch::Sender<bool>,
    cancel: Cancel,
}

fn text(request: &Value, key: &str) -> Option<String> {
    request
        .get(key)
        .filter(|value| !value.is_null())
        .map(|value| js_string(Some(value)))
}

/// SessionManager's `turnMode`: an unknown mode asks.
fn turn_mode(request: &Value) -> Option<String> {
    text(request, "permissionMode").map(|mode| {
        if ["ask", "auto", "full"].contains(&mode.as_str()) {
            mode
        } else {
            "ask".into()
        }
    })
}

fn uuid() -> String {
    uuid::Uuid::new_v4().to_string()
}

fn span(duration: Duration) -> String {
    let ms = duration.as_millis() as f64;
    if ms >= 60_000.0 {
        format!("{} minutes", super::models::js_round(ms / 60_000.0))
    } else {
        format!("{} seconds", super::models::js_round(ms / 1000.0))
    }
}

impl Core {
    fn emit(self: &Rc<Self>, event: Value) {
        let kind = event.get("type").and_then(Value::as_str).unwrap_or("");
        let started = kind == "turn-started";
        let terminal = TERMINAL.contains(&kind);
        self.sink.agent(self.tag.get(), event);
        if started {
            self.state.borrow_mut().idle_timer += 1;
        }
        if terminal {
            self.schedule_idle();
        }
    }

    /// Runs `flow` as one of the session's flows; a flow that panics ends the session.
    fn spawn(self: &Rc<Self>, flow: impl Future<Output = ()> + 'static) {
        self.flows.set(self.flows.get() + 1);
        let core = self.clone();
        let running = tokio::task::spawn_local(flow);
        tokio::task::spawn_local(async move {
            if running.await.is_err() {
                core.panicked.set(true);
            }
            core.flows.set(core.flows.get() - 1);
            core.wake.notify_one();
        });
    }

    fn schedule_idle(self: &Rc<Self>) {
        let token = {
            let mut state = self.state.borrow_mut();
            state.idle_timer += 1;
            state.idle_timer
        };
        let core = self.clone();
        let idle = self.config.idle;
        tokio::task::spawn_local(async move {
            tokio::time::sleep(idle).await;
            let due = {
                let state = core.state.borrow();
                state.idle_timer == token && !state.turn_active && !state.closed
            };
            if due {
                core.close_now(false);
            }
        });
    }

    fn deliver(&self, generation: u64) -> Deliver {
        let inbox = self.inbox.clone();
        Arc::new(move |input| {
            let _ = inbox.send((generation, input));
        })
    }

    /// `rpc.request(type, params, { timeoutMs })`: written at once, answered later.
    fn request(
        self: &Rc<Self>,
        kind: &str,
        params: Value,
        timeout: Option<Duration>,
    ) -> Local<Result<Value, RpcError>> {
        let (reply, answer) = oneshot::channel();
        let sent = {
            let mut state = self.state.borrow_mut();
            let state = &mut *state;
            match state.process.as_mut().filter(|process| !process.rpc.exited) {
                None => Err(RpcError::Other("Pi is not running.".into())),
                Some(process) => {
                    let id = process.rpc.next_id();
                    let mut record = match params {
                        Value::Object(params) => params,
                        _ => Map::new(),
                    };
                    record.insert("id".into(), json!(id));
                    record.insert("type".into(), json!(kind));
                    let key = (process.generation, id);
                    match process.rpc.write(&Value::Object(record)) {
                        Ok(()) => {
                            state.pending.insert(key.clone(), (reply, kind.to_owned()));
                            Ok(key)
                        }
                        Err(message) => Err(RpcError::Other(message)),
                    }
                }
            }
        };
        let core = self.clone();
        let kind = kind.to_owned();
        Box::pin(async move {
            let key = sent?;
            let Some(timeout) = timeout else {
                return answer
                    .await
                    .unwrap_or_else(|_| Err(RpcError::Other("Pi is not running.".into())));
            };
            tokio::select! {
                answered = answer => answered.unwrap_or_else(|_| Err(RpcError::Other("Pi is not running.".into()))),
                _ = tokio::time::sleep(timeout) => {
                    core.state.borrow_mut().pending.remove(&key);
                    Err(RpcError::Other(format!(
                        "Pi did not answer {kind} within {} s.",
                        super::models::js_round(timeout.as_millis() as f64 / 1000.0)
                    )))
                }
            }
        })
    }

    fn answer_ui(&self, id: &Value, answer: Value) {
        let state = self.state.borrow();
        if let Some(process) = state.process.as_ref().filter(|process| !process.rpc.exited) {
            let mut record = Map::new();
            record.insert("type".into(), json!("extension_ui_response"));
            record.insert("id".into(), id.clone());
            if let Value::Object(answer) = answer {
                record.extend(answer);
            }
            let _ = process.rpc.write(&Value::Object(record));
        }
    }

    fn decide(&self, id: &Value, decision: &str, reason: Option<&str>) {
        let value = if decision == "allow" || decision == "allow-for-chat" {
            "allow".to_owned()
        } else {
            format!("deny:{}", reason.unwrap_or(""))
        };
        self.answer_ui(id, json!({ "value": value }));
    }

    fn resolved(self: &Rc<Self>, resolutions: Vec<Resolution<Answer>>) {
        for resolution in resolutions {
            if resolution.decision == "allow-for-chat" {
                self.state
                    .borrow_mut()
                    .chat_allowed
                    .insert(resolution.token.rule.clone());
            }
            let reason = (resolution.decision == "cancelled").then_some(STOPPED_MESSAGE);
            self.decide(&resolution.token.ui, &resolution.decision, reason);
            self.emit(resolution.event);
        }
    }

    fn set_mode(self: &Rc<Self>, mode: &str) {
        let resolutions = self.state.borrow_mut().permissions.set_mode(mode);
        self.resolved(resolutions);
    }

    fn cancel_permissions(self: &Rc<Self>) {
        let resolutions = self.state.borrow_mut().permissions.cancel_all();
        self.resolved(resolutions);
    }

    /// The current turn's end; at once when no turn is open.
    fn turn_ended(&self) -> Local<()> {
        let (done, ended) = oneshot::channel();
        match self.state.borrow_mut().ending.as_mut() {
            Some(waiters) => waiters.push(done),
            None => return Box::pin(async {}),
        }
        Box::pin(async move {
            let _ = ended.await;
        })
    }

    fn start_turn(self: Rc<Self>, turn: TurnId, request: Value) -> Local<Result<Value, Closed>> {
        Box::pin(async move {
            let (closed, active) = {
                let state = self.state.borrow();
                (state.closed, state.turn_active)
            };
            if closed {
                return Err(Closed);
            }
            if active {
                return self.steer(turn, request).await;
            }
            self.tag.set(turn);
            if self.config.program.is_none() {
                self.emit(failed_with(missing_cli_message("pi"), None));
                return Ok(json!({ "turnId": null, "steered": false }));
            }
            {
                let mut state = self.state.borrow_mut();
                state.turn_active = true;
                state.cancel_requested = false;
                let guard = request
                    .get("guard")
                    .filter(|guard| truthy(Some(guard)))
                    .cloned();
                let level = guard
                    .as_ref()
                    .and_then(|guard| guard.get("level"))
                    .and_then(Value::as_str);
                if level == Some("escalation") {
                    state.guard = None;
                    state.escalation = guard.map(Escalation::new);
                } else {
                    state.guard = guard;
                    state.escalation = None;
                }
                state.ending = Some(Vec::new());
            }
            Ok(self.begin_turn(request).await)
        })
    }

    async fn steer(self: Rc<Self>, turn: TurnId, request: Value) -> Result<Value, Closed> {
        let open = {
            let state = self.state.borrow();
            state.turn_active && state.ready && !state.cancel_requested && !state.closed
        };
        if !open {
            let stops = self.state.borrow().stops;
            self.turn_ended().await;
            let (stopped, closed) = {
                let state = self.state.borrow();
                (state.stops != stops, state.closed)
            };
            if stopped {
                return Ok(json!({ "turnId": null, "steered": false, "cancelled": true }));
            }
            if closed {
                return Err(Closed);
            }
            return self.start_turn(turn, request).await;
        }
        if let Some(guard) = request.get("guard").filter(|guard| truthy(Some(guard))) {
            let mut state = self.state.borrow_mut();
            if state.escalation.is_none() {
                state.guard = Some(guard.clone());
            }
        }
        if let Some(mode) = turn_mode(&request) {
            self.set_mode(&mode);
        }
        let message = js_string(request.get("prompt"));
        let steered = self
            .request(
                "steer",
                json!({ "message": message }),
                Some(COMMAND_TIMEOUT),
            )
            .await;
        if steered.is_err() {
            self.turn_ended().await;
            if self.state.borrow().closed {
                return Err(Closed);
            }
            return self.start_turn(turn, request).await;
        }
        let turn_id = self.state.borrow().turn.turn_id.clone();
        Ok(json!({ "turnId": turn_id, "steered": true }))
    }

    async fn begin_turn(self: &Rc<Self>, request: Value) -> Value {
        let turn_id = uuid();
        {
            let mut state = self.state.borrow_mut();
            state.turn.begin(turn_id.clone());
            state.last_messages.clear();
            state.retry_error = None;
        }
        if let Some(mode) = turn_mode(&request) {
            self.set_mode(&mode);
        }
        let model = resolve_pi_model(request.get("model").and_then(Value::as_str));
        let effort = text(&request, "effort");
        let prepared: Result<bool, StartError> = async {
            let restart = {
                let state = self.state.borrow();
                state.ready
                    && model
                        .as_ref()
                        .is_some_and(|model| Some(model.local()) != state.running_local)
            };
            if restart {
                self.restart().await;
            }
            if !self.state.borrow().started {
                self.watch_start(model.clone()).await?;
                self.state.borrow_mut().started = true;
            }
            if self.stopping() {
                return Ok(false);
            }
            if let Some(model) = &model {
                if Some(model.key()) != self.state.borrow().model {
                    self.request(
                        "set_model",
                        json!({ "provider": model.provider, "modelId": model.id }),
                        Some(COMMAND_TIMEOUT),
                    )
                    .await
                    .map_err(|error| error.message())?;
                    self.state.borrow_mut().model = Some(model.key());
                }
            }
            self.apply_effort(effort).await?;
            Ok(true)
        }
        .await;
        match prepared {
            Ok(false) => {
                self.finish_turn(vec![json!({ "type": "turn-cancelled" })]);
                return json!({ "turnId": null, "steered": false });
            }
            Err(error) => {
                self.fail_start(error).await;
                return json!({ "turnId": null, "steered": false });
            }
            Ok(true) => {}
        }
        if self.stopping() {
            self.finish_turn(vec![json!({ "type": "turn-cancelled" })]);
            return json!({ "turnId": null, "steered": false, "cancelled": true });
        }
        self.emit(json!({ "type": "turn-started", "turnId": turn_id }));
        let prompt = js_string(request.get("prompt"));
        if prompt.trim() == COMPACT_COMMAND {
            self.state.borrow_mut().metrics = None;
            let compacting = self.request("compact", json!({}), None);
            let core = self.clone();
            let id = turn_id.clone();
            self.spawn(async move {
                match compacting.await {
                    Err(error) => {
                        if matches!(error, RpcError::Exited(_))
                            || core.state.borrow().turn.turn_id != id
                        {
                            return;
                        }
                        core.finish_turn(vec![core.failure(&error)]);
                    }
                    Ok(_) => core.settled(&id, false).await,
                }
            });
            return json!({ "turnId": turn_id, "steered": false });
        }
        self.state.borrow_mut().metrics = Some(TurnMetrics::new());
        let prompting = self.request(
            "prompt",
            json!({ "message": prompt }),
            Some(COMMAND_TIMEOUT),
        );
        let core = self.clone();
        let id = turn_id.clone();
        self.spawn(async move {
            match prompting.await {
                Ok(data) => {
                    if data.get("disposition") == Some(&json!("handled")) {
                        core.settled(&id, false).await;
                    }
                }
                Err(error) => {
                    let stale = {
                        let state = core.state.borrow();
                        state.turn.turn_id != id || !state.turn_active
                    };
                    if matches!(error, RpcError::Exited(_)) || stale {
                        return;
                    }
                    core.finish_turn(vec![core.failure(&error)]);
                }
            }
        });
        json!({ "turnId": turn_id, "steered": false })
    }

    fn stopping(&self) -> bool {
        let state = self.state.borrow();
        state.cancel_requested || state.closed
    }

    fn failure(&self, error: &RpcError) -> Value {
        if self.state.borrow().cancel_requested {
            json!({ "type": "turn-cancelled" })
        } else {
            json!({ "type": "turn-failed", "message": error.message() })
        }
    }

    fn finish_turn(self: &Rc<Self>, events: Vec<Value>) {
        let waiters = {
            let mut state = self.state.borrow_mut();
            if !state.turn_active {
                return;
            }
            state.turn_active = false;
            state.escalation = None;
            state.interrupt_timer += 1;
            state.ending.take().unwrap_or_default()
        };
        self.cancel_permissions();
        let (thinking, open) = {
            let mut state = self.state.borrow_mut();
            (state.turn.close_thinking(), state.turn.end_calls())
        };
        for event in thinking.into_iter().chain(open).chain(events) {
            self.emit(event);
        }
        for waiter in waiters {
            let _ = waiter.send(());
        }
    }

    async fn interrupt(self: Rc<Self>) {
        if self.begin_interrupt() {
            self.send_abort().await;
        }
    }

    /// `interrupt()` up to its first await: marks the Stop, arms the forced stop and cancels the cards. `true` when
    /// Pi should be asked to abort.
    pub(super) fn begin_interrupt(self: &Rc<Self>) -> bool {
        let token = {
            let mut state = self.state.borrow_mut();
            if !state.turn_active {
                return false;
            }
            if !state.cancel_requested {
                state.stops += 1;
            }
            state.cancel_requested = true;
            state.interrupt_timer += 1;
            state.interrupt_timer
        };
        let core = self.clone();
        let grace = self.config.interrupt_grace;
        tokio::task::spawn_local(async move {
            tokio::time::sleep(grace).await;
            if core.state.borrow().interrupt_timer == token {
                core.stop_now().await;
            }
            core.wake.notify_one();
        });
        self.cancel_permissions();
        let state = self.state.borrow();
        state.ready && state.process.is_some() && !state.closed
    }

    pub(super) async fn send_abort(self: &Rc<Self>) {
        let grace = self.config.interrupt_grace;
        if self
            .request("clear_queue", json!({}), Some(COMMAND_TIMEOUT))
            .await
            .is_ok()
        {
            let _ = self.request("abort", json!({}), Some(grace)).await;
        }
    }

    async fn stop_now(self: &Rc<Self>) {
        if let Some(closing) = self.mark_closed(true) {
            let _ = closing.await;
        }
        self.finish_turn(vec![json!({ "type": "turn-cancelled" })]);
    }

    async fn close(self: Rc<Self>) {
        if let Some(closing) = self.mark_closed(false) {
            let _ = closing.await;
        }
    }

    /// `close({ descendants })` up to its first await: cancels the cards, marks the session closed, stops a model
    /// list in flight and starts stopping Pi. The handle finishes once Pi is gone.
    fn mark_closed(self: &Rc<Self>, descendants: bool) -> Option<tokio::task::JoinHandle<()>> {
        self.cancel_permissions();
        let _ = self.closing.send(true);
        let mut state = self.state.borrow_mut();
        if state.turn_active {
            state.cancel_requested = true;
        }
        state.closed = true;
        state
            .process
            .as_mut()
            .map(|process| process.rpc.close(descendants))
    }

    /// Closes the session at once and waits for Pi as one of its flows, so no turn can begin in between.
    fn close_now(self: &Rc<Self>, descendants: bool) {
        let closing = self.mark_closed(descendants);
        self.spawn(async move {
            if let Some(closing) = closing {
                let _ = closing.await;
            }
        });
    }

    pub(super) fn cancel(&self) -> Cancel {
        self.cancel.clone()
    }

    fn finished(&self) -> bool {
        let state = self.state.borrow();
        state.closed && !state.turn_active && self.flows.get() == 0
    }
}

/// The commands of one session.
enum Next {
    Command(Option<Command>),
    Input(u64, RpcInput),
    Wake,
}

/// Runs one Pi session from `first` (a queued `Start`) until it closes, and returns the turns that must start on a
/// new session (Node's `sessionClosed` retry).
pub async fn run(
    config: Arc<PiConfig>,
    sink: Sink,
    commands: &mut Commands,
    mut queued: VecDeque<Command>,
) -> Vec<(TurnId, Value)> {
    let Some(Command::Start {
        turn: first,
        request,
    }) = queued.front()
    else {
        return Vec::new();
    };
    let (first, request) = (*first, request.clone());
    let chat = sink.chat().to_owned();
    let cwd = js_string(request.get("cwd"));
    let mut env = config.environment();
    with_browser_owner(&chat, &mut env);
    let (inbox, mut inputs) = mpsc::unbounded_channel();
    let (closing, cancel) = Cancel::new();
    let core = Rc::new(Core {
        skills: config.skills.as_deref().and_then(Skills::new),
        config,
        sink,
        env,
        tag: Cell::new(first),
        first,
        state: RefCell::new(State {
            cwd: cwd.clone(),
            session_id: text(&request, "resumeId").filter(|id| !id.is_empty()),
            turn: TurnState::new(cwd),
            process: None,
            generation: 0,
            pending: HashMap::new(),
            started: false,
            ready: false,
            closed: false,
            turn_active: false,
            cancel_requested: false,
            stops: 0,
            process_count: 0,
            model: None,
            thinking_level: None,
            running_local: None,
            last_messages: Vec::new(),
            retry_error: None,
            chat_allowed: HashSet::new(),
            ending: None,
            metrics: None,
            permissions: PendingPermissions::default(),
            interrupt_timer: 0,
            idle_timer: 0,
            guard: None,
            escalation: None,
        }),
        inbox,
        flows: Cell::new(0),
        panicked: Cell::new(false),
        wake: Notify::new(),
        fresh: RefCell::new(Vec::new()),
        closing,
        cancel,
    });
    let mut ended = false;
    loop {
        if core.panicked.get() {
            core.mark_closed(false);
            break;
        }
        if core.finished() {
            break;
        }
        let next = match queued.pop_front() {
            Some(command) => Next::Command(Some(command)),
            None => tokio::select! {
                biased;
                input = inputs.recv() => match input {
                    Some((generation, input)) => Next::Input(generation, input),
                    None => Next::Wake,
                },
                command = commands.recv(), if !ended => Next::Command(command),
                _ = core.wake.notified() => Next::Wake,
            },
        };
        match next {
            Next::Wake => {}
            Next::Input(generation, input) => core.handle_input(generation, input),
            Next::Command(None) => {
                ended = true;
                core.close_now(false);
            }
            Next::Command(Some(command)) => accept(&core, command),
        }
    }
    let last = core
        .state
        .borrow_mut()
        .process
        .as_mut()
        .map(|process| process.rpc.close(false));
    if let Some(last) = last {
        let _ = last.await;
    }
    if core.panicked.get() {
        panic!("A flow of Pi's session panicked.");
    }
    core.fresh.take()
}

fn accept(core: &Rc<Core>, command: Command) {
    match command {
        Command::Start { turn, request } => {
            core.state.borrow_mut().idle_timer += 1;
            if js_string(request.get("cwd")) != core.state.borrow().cwd {
                core.fresh.borrow_mut().push((turn, request));
                core.close_now(false);
                return;
            }
            let flow = core.clone();
            core.spawn(async move {
                match flow.clone().start_turn(turn, request.clone()).await {
                    Ok(result) => {
                        let cancelled = truthy(result.get("cancelled"));
                        flow.sink.started(turn, result);
                        if cancelled && !flow.state.borrow().turn_active {
                            flow.schedule_idle();
                        }
                    }
                    Err(Closed) => flow.fresh.borrow_mut().push((turn, request)),
                }
            });
        }
        Command::Interrupt { turn } => {
            if turn >= core.first {
                core.spawn(core.clone().interrupt());
            }
        }
        Command::Permission {
            request_id,
            decision,
            receipt,
            ..
        } => receipt.settle_bool(core.respond_to_permission(&request_id, &decision)),
        Command::Question { receipt, .. } => receipt.settle_bool(false),
        Command::Close => core.close_now(false),
    }
}
