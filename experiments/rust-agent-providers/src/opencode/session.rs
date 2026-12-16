//! `OpenCodeSession`: one Chat's OpenCode session on the shared server, as one task. Node's awaits become messages
//! the task handles in order: a start's steps, sends and interrupts report back on `internal`.
use super::events::{self, State};
use super::js::{self, str_of};
use super::lease::Lease;
use super::permissions::{Access, Escalation};
use super::server::Signal;
use super::start::{Catalog, Liveness, Progress, StartError};
use super::Config;
use crate::adapter::{Command, Commands, Idle, Retry, Sink};
use crate::messages::{crash_message, failed_with, missing_cli_message};
use crate::pending::{PendingPermissions, PendingQuestions};
use milagre_owner_store::chat_host::TurnId;
use serde_json::{json, Map, Value};
use std::{
    collections::{HashSet, VecDeque},
    sync::Arc,
    time::Duration,
};
use tokio::{sync::mpsc, time::Instant};

pub(super) const PROVIDER: &str = "opencode";
pub(super) const COMPACT_COMMAND: &str = "/compact";
pub(super) const STOPPED: &str = "The user stopped this turn.";

/// What a permission's answer goes back to: its session, OpenCode's id, and the Always allow rule.
pub(super) struct PermissionToken {
    pub(super) session: String,
    pub(super) id: Value,
    pub(super) rule: String,
}

/// A form a question card stands for.
pub(super) struct FormToken {
    pub(super) session: String,
    pub(super) form: String,
    pub(super) fields: Vec<Value>,
}

/// Node's awaited calls, finished.
pub(super) enum Internal {
    Picked {
        turn: TurnId,
        request: Value,
        outcome: Result<Option<Value>, StartError>,
    },
    SendFailed {
        turn_id: String,
        message: String,
    },
    Steered {
        turn: TurnId,
        request: Value,
        ok: bool,
    },
    Interrupted,
    Active(Value),
    History(Value),
}

pub(super) struct Waiter {
    pub(super) turn: TurnId,
    pub(super) request: Value,
    pub(super) stops: Option<u64>,
}

/// The turn waiting on the start in flight.
pub(super) struct Awaiting {
    pub(super) turn: TurnId,
    pub(super) request: Value,
}

pub(super) struct Watch {
    pub(super) id: String,
    pub(super) started_at: i64,
    pub(super) slow_at: Option<Instant>,
    pub(super) limit_at: Instant,
    pub(super) visible: bool,
    pub(super) resuming: bool,
}

pub(super) struct Session {
    pub(super) config: Arc<Config>,
    pub(super) sink: Sink,
    pub(super) cwd: String,
    pub(super) roots: Vec<String>,
    pub(super) access: Access,
    pub(super) state: State,
    pub(super) lease: Option<Lease>,
    pub(super) subscription: Option<(u64, mpsc::UnboundedReceiver<Signal>)>,
    pub(super) liveness: Liveness,
    pub(super) starting: Option<tokio::task::JoinHandle<()>>,
    pub(super) started: bool,
    pub(super) watch: Option<Watch>,
    pub(super) awaiting: Option<Awaiting>,
    pub(super) ready: bool,
    pub(super) closed: bool,
    pub(super) turn_active: bool,
    pub(super) cancel_requested: bool,
    pub(super) running: bool,
    pub(super) stops: u64,
    pub(super) process_count: u64,
    pub(super) model: Option<Value>,
    pub(super) catalog: Catalog,
    pub(super) children: HashSet<String>,
    pub(super) chat_allowed: HashSet<String>,
    pub(super) permissions: PendingPermissions<PermissionToken>,
    pub(super) questions: PendingQuestions<FormToken>,
    pub(super) guard: Option<Value>,
    pub(super) escalation: Option<Escalation>,
    pub(super) turn: TurnId,
    pub(super) waiters: Vec<Waiter>,
    pub(super) interrupt_at: Option<Instant>,
    pub(super) wake_at: Option<Instant>,
    pub(super) internal: mpsc::UnboundedSender<Internal>,
    pub(super) internal_receiver: Option<mpsc::UnboundedReceiver<Internal>>,
    pub(super) progress: mpsc::UnboundedSender<(u64, Progress)>,
    pub(super) progress_receiver: Option<mpsc::UnboundedReceiver<(u64, Progress)>>,
    pub(super) idle: std::sync::Mutex<Idle>,
    pub(super) retry: Retry,
}

fn strings(value: Option<&Value>) -> Vec<String> {
    value
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default()
}

impl Session {
    pub fn new(config: Arc<Config>, sink: Sink, turn: TurnId, request: &Value) -> Session {
        let cwd = str_of(request.get("cwd")).to_owned();
        let roots = strings(request.get("workspaceRoots"));
        let access = Access {
            cwd: cwd.clone(),
            roots: request
                .get("workspaceRoots")
                .is_some()
                .then(|| roots.clone()),
            read_only: strings(request.get("readOnlyRoots")),
            skills: config.skills_directory.clone(),
        };
        let state = State {
            session_id: request
                .get("resumeId")
                .and_then(Value::as_str)
                .filter(|id| !id.is_empty())
                .map(str::to_owned),
            cwd: cwd.clone(),
            skills: super::steps::Skills::new(config.skills_directory.as_deref()),
            ..State::default()
        };
        let (internal, internal_receiver) = mpsc::unbounded_channel();
        let (progress, progress_receiver) = mpsc::unbounded_channel();
        let idle = std::sync::Mutex::new(Idle::new(config.idle));
        Session {
            config,
            sink,
            cwd,
            roots,
            access,
            state,
            lease: None,
            subscription: None,
            liveness: Liveness::default(),
            starting: None,
            started: false,
            watch: None,
            awaiting: None,
            ready: false,
            closed: false,
            turn_active: false,
            cancel_requested: false,
            running: false,
            stops: 0,
            process_count: 0,
            model: None,
            catalog: Vec::new(),
            children: HashSet::new(),
            chat_allowed: HashSet::new(),
            permissions: PendingPermissions::default(),
            questions: PendingQuestions::default(),
            guard: None,
            escalation: None,
            turn,
            waiters: Vec::new(),
            interrupt_at: None,
            wake_at: None,
            internal,
            internal_receiver: Some(internal_receiver),
            progress,
            progress_receiver: Some(progress_receiver),
            idle,
            retry: Vec::new(),
        }
    }

    pub fn emit(&self, event: Value) {
        self.idle().saw(&event, self.turn_active);
        self.sink.agent(self.turn, event);
    }

    pub(super) fn idle(&self) -> std::sync::MutexGuard<'_, Idle> {
        self.idle
            .lock()
            .unwrap_or_else(|poison| poison.into_inner())
    }

    /// A start that resolved cancelled.
    pub(super) fn cancelled_start(&self, turn: TurnId) {
        self.idle().cancelled(self.turn_active);
        self.sink.started(
            turn,
            json!({ "turnId": null, "steered": false, "cancelled": true }),
        );
    }

    /// `this.call(method, path, body, { query })` in the background; the answer is ignored.
    pub fn fire(
        &self,
        method: &'static str,
        path: String,
        body: Option<Value>,
        query: Vec<(String, String)>,
    ) {
        let Some(server) = self.lease.as_ref().map(|lease| lease.server.clone()) else {
            return;
        };
        tokio::spawn(async move {
            let _ = server
                .request(
                    method,
                    &path,
                    body.as_ref(),
                    &query,
                    Some(super::server::REQUEST_TIMEOUT),
                )
                .await;
        });
    }

    /// Runs the session until `Close`, its own close or the end of `commands`; gives back the commands and the turns
    /// it couldn't take.
    pub async fn run(
        mut self,
        queued: VecDeque<Command>,
        mut commands: Commands,
    ) -> (Commands, Retry) {
        for command in queued {
            self.command(command);
        }
        let mut internal = self
            .internal_receiver
            .take()
            .expect("the session runs once");
        let mut progress = self
            .progress_receiver
            .take()
            .expect("the session runs once");
        loop {
            let far = Instant::now() + Duration::from_secs(86_400);
            let watch_at = self
                .watch
                .as_ref()
                .map(|watch| watch.slow_at.unwrap_or(watch.limit_at).min(watch.limit_at))
                .unwrap_or(far);
            let interrupt_at = self.interrupt_at.unwrap_or(far);
            let wake_at = self.wake_at.unwrap_or(far);
            let idle_at = self.idle().deadline().map(Instant::from_std);
            let signals = async {
                match self.subscription.as_mut() {
                    Some((_, receiver)) => receiver.recv().await,
                    None => std::future::pending().await,
                }
            };
            tokio::select! {
                biased;
                command = commands.recv() => match command {
                    Some(Command::Close) | None => {
                        self.close().await;
                        break;
                    }
                    Some(command) => self.command(command),
                },
                Some((attempt, step)) = progress.recv() => self.progress(attempt, step),
                Some(message) = internal.recv() => self.internal(message),
                signal = signals => match signal {
                    Some(signal) => self.signal(signal),
                    None => self.subscription = None,
                },
                _ = tokio::time::sleep_until(interrupt_at), if self.interrupt_at.is_some() => {
                    self.interrupt_at = None;
                    self.finish_turn(vec![json!({ "type": "turn-cancelled" })]);
                }
                _ = tokio::time::sleep_until(wake_at), if self.wake_at.is_some() => {
                    self.wake_at = None;
                    self.settle("session.execution.succeeded", None);
                }
                _ = tokio::time::sleep_until(watch_at), if self.watch.is_some() => self.watch_tick(),
                _ = tokio::time::sleep_until(idle_at.unwrap_or(far)), if idle_at.is_some() => {
                    self.close().await;
                    break;
                }
            }
            if self.closed {
                break;
            }
            self.resume_waiters();
        }
        self.drain();
        (commands, std::mem::take(&mut self.retry))
    }

    /// The messages that waited for a turn of this session, which closed: each starts on the next session unless a
    /// Stop came after it.
    fn drain(&mut self) {
        for waiter in std::mem::take(&mut self.waiters) {
            if waiter.stops.is_some_and(|stops| stops != self.stops) {
                self.cancelled_start(waiter.turn);
            } else {
                self.retry.push((waiter.turn, waiter.request));
            }
        }
    }

    fn command(&mut self, command: Command) {
        match command {
            Command::Start { turn, request } => {
                self.idle().starting();
                self.start_turn(turn, request)
            }
            Command::Interrupt { .. } => self.interrupt(),
            Command::Permission {
                request_id,
                decision,
                receipt,
                ..
            } => {
                let taken = self.respond_to_permission(&request_id, &decision);
                receipt.settle_bool(taken);
            }
            Command::Question {
                request_id,
                answers,
                receipt,
                ..
            } => {
                let taken = self.answer_question(&request_id, &answers);
                receipt.settle_bool(taken);
            }
            Command::Close => {}
        }
    }

    pub(super) fn start_turn(&mut self, turn: TurnId, request: Value) {
        if self.closed {
            self.retry.push((turn, request));
            return;
        }
        if self.turn_active {
            self.steer(turn, request);
            return;
        }
        self.turn = turn;
        if self.config.program.is_none() {
            self.emit(failed_with(missing_cli_message(PROVIDER), None));
            self.sink
                .started(turn, json!({ "turnId": null, "steered": false }));
            return;
        }
        self.turn_active = true;
        self.cancel_requested = false;
        let guard = request
            .get("guard")
            .filter(|guard| js::truthy(Some(guard)))
            .cloned();
        if guard
            .as_ref()
            .and_then(|guard| guard.get("level"))
            .and_then(Value::as_str)
            == Some("escalation")
        {
            self.guard = None;
            self.escalation = guard.map(Escalation::new);
        } else {
            self.guard = guard;
            self.escalation = None;
        }
        self.begin_turn(turn, request);
    }

    fn steer(&mut self, turn: TurnId, request: Value) {
        if !self.turn_active || !self.ready || self.cancel_requested || self.closed {
            self.waiters.push(Waiter {
                turn,
                request,
                stops: Some(self.stops),
            });
            return;
        }
        for resolution in self.questions.dismiss_all() {
            self.question_settled(resolution);
        }
        if let Some(guard) = request.get("guard").filter(|guard| js::truthy(Some(guard))) {
            if self.escalation.is_none() {
                self.guard = Some(guard.clone());
            }
        }
        self.set_mode_from(&request);
        let mut body = prompt_body(&request);
        body.insert("delivery".into(), json!("steer"));
        let session = self.state.session_id.clone().unwrap_or_default();
        let server = self.lease.as_ref().map(|lease| lease.server.clone());
        let internal = self.internal.clone();
        tokio::spawn(async move {
            let ok = match server {
                Some(server) => server
                    .request(
                        "POST",
                        &format!("/api/session/{session}/prompt"),
                        Some(&Value::Object(body)),
                        &[],
                        Some(super::server::REQUEST_TIMEOUT),
                    )
                    .await
                    .is_ok(),
                None => false,
            };
            let _ = internal.send(Internal::Steered { turn, request, ok });
        });
    }

    fn set_mode_from(&mut self, request: &Value) {
        if let Some(mode) = request
            .get("permissionMode")
            .and_then(Value::as_str)
            .filter(|mode| !mode.is_empty())
        {
            for resolution in self.permissions.set_mode(mode) {
                self.permission_settled(resolution);
            }
        }
    }

    fn begin_turn(&mut self, turn: TurnId, request: Value) {
        let turn_id = js::uuid();
        self.state.turn_id = Some(turn_id);
        self.state.has_text = false;
        self.state.text_break = false;
        self.state.last_tokens = None;
        self.state.cost = 0.0;
        self.set_mode_from(&request);
        self.awaiting = Some(Awaiting { turn, request });
        if self.started {
            self.started_ok();
        } else if self.starting.is_none() {
            self.launch_start();
        }
    }

    fn internal(&mut self, message: Internal) {
        match message {
            Internal::Picked {
                turn,
                request,
                outcome,
            } => self.picked(turn, request, outcome),
            Internal::SendFailed { turn_id, message } => {
                if self.state.turn_id.as_deref() != Some(turn_id.as_str()) || !self.turn_active {
                    return;
                }
                let end = if self.cancel_requested {
                    json!({ "type": "turn-cancelled" })
                } else {
                    failed_with(
                        events::error_text(Some(&json!({ "message": message }))),
                        None,
                    )
                };
                self.finish_turn(vec![end]);
            }
            Internal::Steered { turn, request, ok } => {
                if ok {
                    let turn_id = self
                        .state
                        .turn_id
                        .clone()
                        .map_or(Value::Null, Value::String);
                    self.sink
                        .started(turn, json!({ "turnId": turn_id, "steered": true }));
                } else {
                    self.waiters.push(Waiter {
                        turn,
                        request,
                        stops: None,
                    });
                }
            }
            Internal::Interrupted => {
                if self.turn_active && !self.running && self.state.subagents.is_empty() {
                    self.finish_turn(vec![json!({ "type": "turn-cancelled" })]);
                }
            }
            Internal::Active(active) => self.reconcile_active(active),
            Internal::History(history) => self.reconcile_history(history),
        }
    }

    fn signal(&mut self, signal: Signal) {
        match signal {
            Signal::Event(event) => self.handle_event(event),
            Signal::Reconnected => self.reconcile(),
            Signal::Exit { detail, signal } => {
                self.disconnect();
                let end = if self.cancel_requested {
                    json!({ "type": "turn-cancelled" })
                } else {
                    failed_with(crash_message(PROVIDER, &detail, signal.as_deref()), None)
                };
                self.finish_turn(vec![end]);
                if let Some(awaiting) = self.awaiting.take() {
                    self.settle_watch(false);
                    self.sink
                        .started(awaiting.turn, json!({ "turnId": null, "steered": false }));
                }
            }
        }
    }
}

/// `promptBody(prompt)`: text only; images are refused before they reach this adapter.
pub(super) fn prompt_body(request: &Value) -> Map<String, Value> {
    let mut body = Map::new();
    body.insert("text".into(), json!(str_of(request.get("prompt"))));
    body
}

/// `workspaceNote(cwd, roots)`.
pub(super) fn workspace_note(cwd: &str, roots: &[String]) -> String {
    let others: Vec<&str> = roots
        .iter()
        .filter(|root| root.as_str() != cwd)
        .map(String::as_str)
        .collect();
    let mut note = format!("Your working directory is {cwd}.");
    if !others.is_empty() {
        note.push_str(&format!(" You may also work in: {}.", others.join(", ")));
    }
    note
}
