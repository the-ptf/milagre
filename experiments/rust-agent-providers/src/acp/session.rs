//! One generation of a Chat's AcpSession: its loop, the agent's events, the end of a turn, Stop and close.
use super::{
    permission::{outcome, pick_option, str_trim},
    process::{escaped_descendants, signal_descendants},
    start::{Failure, StartWatch},
    AcpDriver,
};
use crate::{
    adapter::{Command, Commands, Idle, Receipt, Retry, Sink},
    messages::{cli_name, crash_message, failed_with, missing_cli_message, now_ms},
    pending::{PendingPermissions, PendingQuestions, Resolution},
};
use milagre_acp::{
    events::{close_thinking, map_acp_update, AcpEventState},
    queue::EventReceiver,
    rpc::signal_name,
    AcpRpc, ExitInfo, RequestId, RpcError, ServerEvent,
};
use milagre_owner_store::chat_host::{ProviderError, ProviderErrorKind, TurnId};
use serde_json::{json, Value};
use std::{collections::VecDeque, future::Future, path::PathBuf, pin::Pin, sync::Arc};
use tokio::time::Instant;

/// `sessionClosedError()`.
pub(super) use crate::adapter::SESSION_CLOSED as CLOSED_MESSAGE;
const STATE_UPDATES: [&str; 4] = [
    "usage_update",
    "current_mode_update",
    "config_option_update",
    "available_commands_update",
];

/// `typedAnswerPrompt(question, answers)`.
fn typed_answer_prompt(question: &str, answers: &[&str]) -> String {
    format!(
        "You asked: \"{question}\". Instead of one of your options, the user answered:\n\n{}",
        answers.join("\n")
    )
}

pub(super) type RpcFuture = Pin<Box<dyn Future<Output = Result<Value, RpcError>> + Send>>;

/// What a permission card answers the agent with.
pub(super) struct PermissionToken {
    pub id: RequestId,
    pub options: Vec<Value>,
    pub once: bool,
}

/// What a question answers the agent with.
pub(super) struct QuestionToken {
    pub id: RequestId,
    pub question: String,
    pub choices: Vec<Value>,
}

/// A message sent while a turn ran (`queue(request)`): `stops` is the Stop count it saw, `None` when no turn ran.
struct Queued {
    turn: TurnId,
    request: Value,
    stops: Option<u64>,
}

/// `continuation`: what follows the running prompt in the same turn once the agent answers the cancel, and the steered
/// messages it carries.
#[derive(Default)]
struct Continuation {
    blocks: Vec<Value>,
    steered: Vec<Queued>,
    timed: bool,
}

/// The `session/prompt` in flight and the turn it belongs to.
pub(super) struct Prompt {
    pub turn_id: String,
    pub future: RpcFuture,
}

pub(super) struct Session {
    pub driver: Arc<AcpDriver>,
    pub sink: Sink,
    pub commands: Commands,
    pub commands_done: bool,
    pub cwd: String,
    pub roots: Option<Vec<String>>,
    pub read_only: Vec<String>,
    pub session_id: Option<String>,
    pub state: AcpEventState,
    pub rpc: Option<AcpRpc>,
    pub events: Option<EventReceiver<ServerEvent>>,
    pub boundaries: Vec<String>,
    pub ready: bool,
    pub closed: bool,
    pub turn_active: bool,
    pub cancel_requested: bool,
    pub stops: u64,
    pub started: bool,
    pub start_error: Option<Failure>,
    pub instructions_sent: bool,
    pub replaying: bool,
    pub process_count: u64,
    pub tmpdir: Option<PathBuf>,
    pub turn: TurnId,
    pub permissions: PendingPermissions<PermissionToken>,
    pub questions: PendingQuestions<QuestionToken>,
    pub agent_capabilities: Value,
    pub interrupt_deadline: Option<Instant>,
    pub watch: Option<StartWatch>,
    queued: VecDeque<Queued>,
    continuation: Option<Continuation>,
    pub prompt: Option<Prompt>,
    pub exit_seen: bool,
    pub stopping: bool,
    pub crashed: Option<String>,
    idle: std::sync::Mutex<Idle>,
    retry: Retry,
}

fn strings(value: &Value) -> Option<Vec<String>> {
    value.as_array().map(|list| {
        list.iter()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect()
    })
}

/// Waits for the next agent event; pending forever once there is no process.
pub(super) async fn next_event(
    events: &mut Option<EventReceiver<ServerEvent>>,
) -> Option<ServerEvent> {
    match events {
        Some(receiver) => {
            let event = receiver.recv().await;
            if event.is_none() {
                *events = None;
            }
            event
        }
        None => std::future::pending().await,
    }
}

/// Fires at `deadline`; never without one.
pub(super) async fn until(deadline: Option<Instant>) {
    match deadline {
        Some(deadline) => tokio::time::sleep_until(deadline).await,
        None => std::future::pending().await,
    }
}

async fn prompt_result(prompt: &mut Option<Prompt>) -> (String, Result<Value, RpcError>) {
    match prompt {
        Some(prompt) => {
            let result = (&mut prompt.future).await;
            (prompt.turn_id.clone(), result)
        }
        None => std::future::pending().await,
    }
}

/// Runs one session from its queued commands, the first a `Start`; gives back the commands and the turns it couldn't
/// take.
pub(super) async fn run(
    driver: Arc<AcpDriver>,
    sink: Sink,
    mut queued: VecDeque<Command>,
    commands: Commands,
) -> (Commands, Retry) {
    let Some(Command::Start { turn, request }) = queued.pop_front() else {
        return (commands, Vec::new());
    };
    let mut session = Session::new(driver, commands, sink, turn, &request);
    session.idle().starting();
    session.start_turn(turn, request).await;
    for command in queued {
        session.handle(Some(command)).await;
    }
    session.serve().await;
    let retry = session.finish().await;
    (session.commands, retry)
}

impl Session {
    fn new(
        driver: Arc<AcpDriver>,
        commands: Commands,
        sink: Sink,
        turn: TurnId,
        request: &Value,
    ) -> Self {
        let mut state = AcpEventState::new(Value::Null);
        state.set_skills_directory(driver.config.skills_directory.clone());
        Session {
            sink,
            commands,
            commands_done: false,
            cwd: request["cwd"].as_str().unwrap_or_default().to_owned(),
            roots: strings(&request["workspaceRoots"]),
            read_only: strings(&request["readOnlyRoots"]).unwrap_or_default(),
            session_id: request["resumeId"]
                .as_str()
                .filter(|id| !id.is_empty())
                .map(str::to_owned),
            state,
            rpc: None,
            events: None,
            boundaries: Vec::new(),
            ready: false,
            closed: false,
            turn_active: false,
            cancel_requested: false,
            stops: 0,
            started: false,
            start_error: None,
            instructions_sent: false,
            replaying: false,
            process_count: 0,
            tmpdir: None,
            turn,
            permissions: PendingPermissions::default(),
            questions: PendingQuestions::default(),
            agent_capabilities: json!({}),
            interrupt_deadline: None,
            watch: None,
            queued: VecDeque::new(),
            continuation: None,
            prompt: None,
            exit_seen: false,
            stopping: false,
            crashed: None,
            idle: std::sync::Mutex::new(Idle::new(driver.config.idle)),
            retry: Vec::new(),
            driver,
        }
    }

    pub(super) fn provider(&self) -> &'static str {
        self.driver.vendor.provider()
    }

    pub(super) fn emit(&self, event: Value) {
        self.idle().saw(&event, self.turn_active);
        self.sink.agent(self.turn, event);
    }

    fn idle(&self) -> std::sync::MutexGuard<'_, Idle> {
        self.idle
            .lock()
            .unwrap_or_else(|poison| poison.into_inner())
    }

    /// A start that resolved cancelled.
    fn cancelled_start(&self, turn: TurnId) {
        self.idle().cancelled(self.turn_active);
        self.sink.started(
            turn,
            json!({ "turnId": null, "steered": false, "cancelled": true }),
        );
    }

    /// `startTurn(request)`.
    async fn start_turn(&mut self, turn: TurnId, request: Value) {
        if self.closed {
            return self.retry.push((turn, request));
        }
        if self.turn_active {
            return self.enqueue(turn, request).await;
        }
        self.turn = turn;
        if self.driver.config.command.is_none() {
            self.emit(failed_with(missing_cli_message(self.provider()), None));
            return self
                .sink
                .started(turn, json!({ "turnId": null, "steered": false }));
        }
        self.turn_active = true;
        self.cancel_requested = false;
        let result = self.begin_turn(&request).await;
        if let Some(report) = &self.driver.config.antigravity_report {
            report.record(self.state.field("models"), self.state.field("model"));
        }
        self.sink.started(turn, result);
    }

    async fn enqueue(&mut self, turn: TurnId, request: Value) {
        if self.closed {
            return self.retry.push((turn, request));
        }
        if self.turn_active && self.driver.vendor.steers() && self.can_steer(&request) {
            return self.steer(turn, request).await;
        }
        let stops = if self.turn_active {
            for resolution in self.questions.dismiss_all() {
                self.reply_question(resolution).await;
            }
            Some(self.stops)
        } else {
            None
        };
        self.queued.push_back(Queued {
            turn,
            request,
            stops,
        });
    }

    fn can_steer(&self, request: &Value) -> bool {
        let compacting = request["prompt"].as_str().unwrap_or_default().trim() == "/compact"
            || self.state.field("compactRequested") == Some(&json!(true));
        !compacting && self.ready && !self.cancel_requested
    }

    /// `steer(request)`: ACP has no steer, so the running prompt is cancelled and the message follows as the next
    /// prompt of the same turn. An agent that holds the cancel past the grace is stopped and the message starts a
    /// fresh turn.
    async fn steer(&mut self, turn: TurnId, request: Value) {
        if let Some(mode) = request["permissionMode"]
            .as_str()
            .filter(|mode| !mode.is_empty())
        {
            for resolution in self.permissions.set_mode(mode) {
                self.reply_permission(resolution).await;
            }
        }
        let block =
            json!({ "type": "text", "text": request["prompt"].as_str().unwrap_or_default() });
        let steered = Queued {
            turn,
            request,
            stops: Some(self.stops),
        };
        self.continue_with(block, Some(steered)).await;
    }

    /// `continueWith(blocks)`: only a steered message stops the agent after the grace; a typed answer has no turn to
    /// fall back on, so it waits for the agent.
    async fn continue_with(&mut self, block: Value, steered: Option<Queued>) {
        let first = self.continuation.is_none();
        let continuation = self.continuation.get_or_insert_default();
        continuation.blocks.push(block);
        let starts_timer = steered.is_some() && !continuation.timed;
        continuation.timed |= starts_timer;
        continuation.steered.extend(steered);
        if first {
            self.settle_open().await;
            self.notify_cancel().await;
        }
        if starts_timer {
            self.interrupt_deadline = Some(Instant::now() + self.driver.config.interrupt_grace);
        }
    }

    /// `continueTurn()`.
    fn continue_turn(&mut self, turn_id: &str, continuation: Continuation) {
        self.interrupt_deadline = None;
        let has_text = self.state.field("hasText").cloned().unwrap_or(json!(false));
        self.state.set_field("textBreak", has_text);
        self.send_prompt(turn_id.to_owned(), continuation.blocks);
        for steered in continuation.steered {
            self.sink
                .started(steered.turn, json!({ "turnId": turn_id, "steered": true }));
        }
    }

    async fn notify_cancel(&mut self) {
        if let (Some(session_id), Some(rpc)) = (&self.session_id, &self.rpc) {
            let _ = rpc
                .notify("session/cancel", Some(json!({ "sessionId": session_id })))
                .await;
        }
    }

    async fn dequeue(&mut self, next: Queued) {
        if next.stops.is_some_and(|stops| stops != self.stops) {
            return self.cancelled_start(next.turn);
        }
        self.start_turn(next.turn, next.request).await;
    }

    async fn serve(&mut self) {
        loop {
            if self.closed && (self.rpc.is_none() || self.exit_seen) {
                return;
            }
            if self.commands_done {
                self.close(false).await;
                continue;
            }
            if !self.turn_active {
                if let Some(next) = self.queued.pop_front() {
                    self.dequeue(next).await;
                    continue;
                }
            }
            let idle_at = self.idle().deadline().map(Instant::from_std);
            tokio::select! {
                biased;
                (turn_id, result) = prompt_result(&mut self.prompt) => self.prompt_settled(turn_id, result).await,
                event = next_event(&mut self.events) => self.on_event(event).await,
                command = self.commands.recv(), if !self.commands_done => match command {
                    Some(Command::Start { turn, request }) if !self.turn_active && !self.closed => {
                        self.idle().starting();
                        self.start_turn(turn, request).await
                    }
                    other => self.handle(other).await,
                },
                () = until(self.interrupt_deadline) => self.stop_now().await,
                () = until(idle_at), if !self.closed => self.close(false).await,
            }
        }
    }

    /// A command that never begins a turn on its own: safe while a call waits.
    pub(super) async fn handle(&mut self, command: Option<Command>) {
        match command {
            None => self.commands_done = true,
            Some(Command::Start { turn, request }) => {
                self.idle().starting();
                self.enqueue(turn, request).await
            }
            Some(Command::Interrupt { .. }) => self.interrupt().await,
            Some(Command::Permission {
                request_id,
                decision,
                receipt,
                ..
            }) => {
                self.answer_permission(&request_id, &decision, receipt)
                    .await
            }
            Some(Command::Question {
                request_id,
                answers,
                receipt,
                ..
            }) => self.answer_question(&request_id, &answers, receipt).await,
            Some(Command::Close) => self.close(false).await,
        }
    }

    async fn answer_permission(&mut self, request_id: &str, decision: &str, receipt: Receipt) {
        match self.permissions.resolve(request_id, decision) {
            Some(resolution) => {
                self.reply_permission(resolution).await;
                receipt.settle_bool(true);
            }
            None => receipt.settle_bool(false),
        }
    }

    async fn answer_question(&mut self, request_id: &str, answers: &Value, receipt: Receipt) {
        match self.questions.answer(request_id, answers) {
            Some(resolution) => {
                let event = resolution.event.clone();
                if let Some(typed) = self.reply_choice(resolution).await {
                    self.continue_with(json!({ "type": "text", "text": typed }), None)
                        .await;
                }
                self.emit(event);
                receipt.settle_bool(true);
            }
            None => receipt.settle_bool(false),
        }
    }

    pub(super) async fn reply(&mut self, id: &RequestId, result: Value) {
        if let Some(rpc) = &self.rpc {
            let _ = rpc.respond(id, result).await;
        }
    }

    pub(super) async fn reply_permission(&mut self, resolution: Resolution<PermissionToken>) {
        let token = &resolution.token;
        let chosen = pick_option(&token.options, &resolution.decision, token.once);
        self.reply(&token.id, outcome(chosen)).await;
        self.emit(resolution.event);
    }

    pub(super) async fn reply_question(&mut self, resolution: Resolution<QuestionToken>) {
        let event = resolution.event.clone();
        self.reply_choice(resolution).await;
        self.emit(event);
    }

    /// Answers the agent with the option the user picked. ACP takes only one of the agent's options, so a typed answer
    /// cancels the question and comes back as the prompt that follows it.
    async fn reply_choice(&mut self, resolution: Resolution<QuestionToken>) -> Option<String> {
        let given: Vec<&str> = (resolution.decision == "answered")
            .then(|| resolution.answers.get("0"))
            .flatten()
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect();
        let token = &resolution.token;
        let picked = match given[..] {
            [label] => token
                .choices
                .iter()
                .find(|choice| str_trim(&choice["name"]) == label),
            _ => None,
        };
        self.reply(&token.id, outcome(picked)).await;
        (picked.is_none() && !given.is_empty() && self.turn_active && !self.cancel_requested)
            .then(|| typed_answer_prompt(&token.question, &given))
    }

    async fn settle_open(&mut self) {
        for resolution in self.permissions.cancel_all() {
            self.reply_permission(resolution).await;
        }
        for resolution in self.questions.cancel_all() {
            self.reply_question(resolution).await;
        }
    }

    pub(super) async fn on_event(&mut self, event: Option<ServerEvent>) {
        match event {
            Some(ServerEvent::Notification(notification)) => {
                self.on_notification(&notification.method, &notification.params)
            }
            Some(ServerEvent::Request(request)) => {
                self.ask_permission(request.id, request.params).await
            }
            Some(ServerEvent::ResponseBoundary { method }) => self.boundaries.push(method),
            Some(ServerEvent::Exit(info)) => self.on_exit(info).await,
            _ => {}
        }
    }

    /// `handleNotification(method, params)`.
    fn on_notification(&mut self, method: &str, params: &Value) {
        if method != "session/update" || self.replaying {
            return;
        }
        if let (Some(theirs), Some(ours)) = (
            params["sessionId"].as_str().filter(|id| !id.is_empty()),
            self.session_id.as_deref(),
        ) {
            if theirs != ours {
                return;
            }
        }
        let update = match &params["update"] {
            Value::Null => json!({}),
            update => update.clone(),
        };
        let kind = update["sessionUpdate"].as_str().unwrap_or_default();
        if !self.turn_active && !STATE_UPDATES.contains(&kind) {
            return;
        }
        let hidden = self.cancel_requested
            || (self.continuation.is_some() && self.is_cancel_notice(&update["content"]));
        if hidden && kind == "agent_message_chunk" {
            return;
        }
        let update = if kind == "tool_call" || kind == "tool_call_update" {
            self.driver.vendor.normalize_call(&update)
        } else {
            update
        };
        for event in map_acp_update(&update, &mut self.state, now_ms()) {
            self.emit(event);
        }
    }

    fn is_cancel_notice(&self, content: &Value) -> bool {
        content["type"] == "text"
            && self
                .driver
                .vendor
                .cancel_notice()
                .is_some_and(|notice| str_trim(&content["text"]) == notice)
    }

    async fn prompt_settled(&mut self, turn_id: String, result: Result<Value, RpcError>) {
        self.prompt = None;
        match result {
            Ok(value) => {
                self.await_boundary("session/prompt").await;
                self.prompt_ended(&turn_id, &value).await;
            }
            Err(RpcError::Exited { .. }) => {}
            Err(error) => {
                let server = error.is_server_error();
                let failure = self.failure_of("session/prompt", error);
                if server {
                    self.await_boundary("session/prompt").await;
                }
                self.prompt_failed(&turn_id, failure).await;
            }
        }
    }

    fn current_turn(&self, turn_id: &str) -> bool {
        self.turn_active && self.state.field("turnId").and_then(Value::as_str) == Some(turn_id)
    }

    /// `promptEnded(turnId, result)`.
    async fn prompt_ended(&mut self, turn_id: &str, result: &Value) {
        if !self.current_turn(turn_id) {
            return;
        }
        if !self.cancel_requested && !self.closed {
            if let Some(continuation) = self.continuation.take() {
                return self.continue_turn(turn_id, continuation);
            }
        }
        let end = if self.cancel_requested {
            json!({ "type": "turn-cancelled" })
        } else {
            milagre_acp::events::stop_reason_event(&result["stopReason"], self.driver.vendor.name())
        };
        let completed = end["type"] == "turn-completed";
        let mut events = if completed {
            milagre_acp::events::unreported_compaction(&self.state)
        } else {
            Vec::new()
        };
        let credits = self
            .state
            .field("turnCredits")
            .filter(|credits| credits.as_f64().is_some_and(f64::is_finite))
            .cloned();
        match (completed, credits, end) {
            (true, Some(credits), Value::Object(mut end)) => {
                end.insert("credits".into(), credits);
                events.push(Value::Object(end));
            }
            (_, _, end) => events.push(end),
        }
        self.finish_turn(events).await;
    }

    /// `promptFailed(turnId, error)`.
    async fn prompt_failed(&mut self, turn_id: &str, failure: Failure) {
        if failure.exited || !self.current_turn(turn_id) {
            return;
        }
        let login = !self.cancel_requested && self.is_login(&failure);
        let end = if self.cancel_requested {
            json!({ "type": "turn-cancelled" })
        } else {
            self.failure_event(&failure)
        };
        self.finish_turn(vec![end]).await;
        if login {
            self.close(false).await;
        }
    }

    /// `finishTurn(events)`.
    pub(super) async fn finish_turn(&mut self, events: Vec<Value>) {
        if !self.turn_active {
            return;
        }
        self.turn_active = false;
        self.interrupt_deadline = None;
        if let Some(continuation) = self.continuation.take() {
            self.queued.extend(continuation.steered);
        }
        self.settle_open().await;
        let mut ending = close_thinking(&mut self.state, now_ms());
        self.state.clear_turn();
        ending.extend(events);
        for event in ending {
            self.emit(event);
        }
    }

    /// `interrupt()`: ask the agent to stop, then stop the process tree after the grace.
    pub(super) async fn interrupt(&mut self) {
        if !self.turn_active {
            return;
        }
        if !self.cancel_requested {
            self.stops += 1;
        }
        self.cancel_requested = true;
        self.interrupt_deadline = Some(Instant::now() + self.driver.config.interrupt_grace);
        if self.ready && !self.closed {
            self.notify_cancel().await;
        }
        self.settle_open().await;
    }

    /// `stopNow()`.
    pub(super) async fn stop_now(&mut self) {
        self.interrupt_deadline = None;
        self.close(true).await;
        self.finish_turn(vec![json!({ "type": "turn-cancelled" })])
            .await;
    }

    /// `close({ descendants })`: the process tree stopped and reaped, its exit handled.
    pub(super) async fn close(&mut self, descendants: bool) {
        self.settle_open().await;
        if self.turn_active {
            self.cancel_requested = true;
        }
        self.closed = true;
        if let Some(rpc) = self.rpc.clone() {
            if !self.exit_seen {
                self.stopping = true;
                let escaped = match (descendants, rpc.pid()) {
                    (true, Some(pid)) => escaped_descendants(pid).await,
                    _ => Vec::new(),
                };
                signal_descendants(&escaped, libc::SIGTERM);
                rpc.close().await;
                signal_descendants(&escaped, libc::SIGKILL);
            }
            self.drain_until_exit().await;
        }
        self.remove_temp();
    }

    pub(super) async fn drain_until_exit(&mut self) {
        while !self.exit_seen {
            let Some(events) = self.events.as_mut() else {
                break;
            };
            match events.recv().await {
                Some(event) => self.on_event(Some(event)).await,
                None => self.events = None,
            }
        }
    }

    /// Handles events up to the answer to `method`, so whatever the agent sent before it comes first.
    pub(super) async fn await_boundary(&mut self, method: &str) {
        if let Some(index) = self.boundaries.iter().position(|seen| seen == method) {
            self.boundaries.remove(index);
            return;
        }
        loop {
            let Some(events) = self.events.as_mut() else {
                return;
            };
            match events.recv().await {
                Some(ServerEvent::ResponseBoundary { method: seen }) if seen == method => return,
                Some(event) => self.on_event(Some(event)).await,
                None => {
                    self.events = None;
                    return;
                }
            }
        }
    }

    async fn on_exit(&mut self, info: ExitInfo) {
        let stderr = self
            .rpc
            .as_ref()
            .map(AcpRpc::stderr_tail)
            .unwrap_or_default();
        let mut reason = self.driver.vendor.crash_detail(&stderr);
        if reason.is_empty() {
            if let Some(code) = info.code.filter(|code| *code != 0) {
                reason = format!("{} exited with code {code}", cli_name(self.provider()));
            }
        }
        self.exited(reason, info.signal.map(signal_name)).await;
    }

    /// `handleExit` once the reason is known.
    pub(super) async fn exited(&mut self, reason: String, signal: Option<String>) {
        if self.exit_seen {
            return;
        }
        self.exit_seen = true;
        self.closed = true;
        self.remove_temp();
        let message = crash_message(self.provider(), &reason, signal.as_deref());
        if !self.stopping {
            self.crashed = Some(message.clone());
        }
        let end = if self.cancel_requested {
            json!({ "type": "turn-cancelled" })
        } else {
            failed_with(message, None)
        };
        self.finish_turn(vec![end]).await;
    }

    pub(super) fn remove_temp(&mut self) {
        if let Some(directory) = self.tmpdir.take() {
            let _ = std::fs::remove_dir_all(directory);
        }
    }

    /// The session ends: a queued message a Stop came after ends cancelled, the rest start on the next session.
    async fn finish(&mut self) -> Retry {
        for queued in std::mem::take(&mut self.queued) {
            if queued.stops.is_some_and(|stops| stops != self.stops) {
                self.cancelled_start(queued.turn);
            } else {
                self.retry.push((queued.turn, queued.request));
            }
        }
        if let Some(rpc) = self.rpc.take() {
            if !self.exit_seen {
                rpc.close().await;
            }
        }
        self.remove_temp();
        if let Some(message) = self.crashed.take() {
            self.sink.exited(
                self.turn,
                ProviderError::new(ProviderErrorKind::Exited, message),
            );
        }
        std::mem::take(&mut self.retry)
    }
}
