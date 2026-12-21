//! Starting a turn: `beginTurn`, `start`, resume, the model, effort and mode, and the calls they wait on.
use super::{
    models::truthy,
    permission::workspace_note,
    process::{make_temp_dir, uuid},
    session::{next_event, until, Prompt, RpcFuture, Session, CLOSED_MESSAGE},
    vendor::AgentError,
};
use crate::messages::{
    cli_name, failed_with, login_message, now_ms, usage_limit, RESUME_FAILED_MESSAGE,
};
use milagre_acp::{events::read_config_options, AcpRpc, RpcError, SpawnError, SpawnOptions};
use regex::Regex;
use serde_json::{json, Map, Value};
use std::{sync::OnceLock, time::Duration};
use tokio::time::Instant;

const INITIALIZE_TIMEOUT: Duration = Duration::from_secs(120);
const SESSION_TIMEOUT: Duration = Duration::from_secs(120);
const CONFIG_TIMEOUT: Duration = Duration::from_secs(15);
const SLOW_START: Duration = Duration::from_secs(10);
const START_LIMIT: Duration = Duration::from_secs(5 * 60);

/// A rejected step of a start, as Node's error: its message, the agent's `rpcError` and the flags callers test.
#[derive(Clone, Debug, Default)]
pub(super) struct Failure {
    pub message: String,
    pub agent: Option<(i64, Option<Value>)>,
    pub exited: bool,
    pub start_timed_out: bool,
    pub resume_failed: bool,
}

impl Failure {
    fn plain(message: impl Into<String>) -> Self {
        Failure {
            message: message.into(),
            ..Failure::default()
        }
    }
}

/// `watchStart`: the step a slow start shows, and when it gives up.
pub(super) struct StartWatch {
    id: String,
    started_at: i64,
    slow_at: Instant,
    limit_at: Instant,
    visible: bool,
    resuming: bool,
}

enum Setup {
    Cancelled,
    Failed(Failure),
}

fn without_request_id(message: &str) -> String {
    static ID: OnceLock<Regex> = OnceLock::new();
    ID.get_or_init(|| {
        Regex::new(r"\s*\(Request ID: [^)]*\)\s*$").expect("the request id pattern compiles")
    })
    .replace(message, "")
    .into_owned()
}

impl Session {
    fn cli(&self) -> &'static str {
        cli_name(self.provider())
    }

    /// Node's error for a failed request (acp-rpc.cjs wording).
    pub(super) fn failure_of(&self, method: &str, error: RpcError) -> Failure {
        match error {
            RpcError::Server {
                method: answered,
                code,
                message,
                data,
            } => {
                let message = if message == format!("ACP agent {answered} failed.") {
                    format!("{} couldn't answer {answered}.", self.cli())
                } else {
                    message
                };
                Failure {
                    message,
                    agent: Some((code, data.map(|data| *data))),
                    ..Failure::default()
                }
            }
            RpcError::Timeout { after, .. } => Failure::plain(format!(
                "{} did not answer {method} within {} s.",
                self.cli(),
                after.as_secs_f64().round()
            )),
            RpcError::Exited { detail } => Failure {
                message: detail,
                exited: true,
                ..Failure::default()
            },
            RpcError::NotRunning => Failure::plain(format!("{} is not running.", self.cli())),
            other => Failure::plain(other.to_string()),
        }
    }

    fn agent_error<'a>(failure: &'a Failure) -> Option<AgentError<'a>> {
        failure.agent.as_ref().map(|(code, data)| AgentError {
            code: *code,
            message: &failure.message,
            data: data.as_ref(),
        })
    }

    pub(super) fn is_login(&self, failure: &Failure) -> bool {
        Self::agent_error(failure).is_some_and(|error| self.driver.vendor.is_login_error(&error))
    }

    /// `fatal(error)`: nothing a retry or another resume call can fix.
    fn fatal(&self, failure: &Failure) -> bool {
        let vendor = self.driver.vendor;
        match Self::agent_error(failure) {
            None => true,
            Some(error) => {
                vendor.is_login_error(&error)
                    || vendor.is_subscription_error(&error)
                    || vendor.is_usage_limit(&error)
            }
        }
    }

    /// `failure(error)`: the event a failed start or prompt ends the turn with.
    pub(super) fn failure_event(&self, failure: &Failure) -> Value {
        let vendor = self.driver.vendor;
        if failure.start_timed_out {
            return failed_with(failure.message.clone(), None);
        }
        if let Some(error) = Self::agent_error(failure) {
            if vendor.is_login_error(&error) {
                let mut extra = Map::new();
                extra.insert("login".into(), json!(true));
                return failed_with(login_message(self.provider()), Some(extra));
            }
            if vendor.is_subscription_error(&error) {
                return failed_with(vendor.subscription_message(), None);
            }
            if vendor.is_usage_limit(&error) {
                let mut extra = Map::new();
                extra.insert("limit".into(), usage_limit(self.provider(), None, None));
                return failed_with(without_request_id(&failure.message), Some(extra));
            }
        }
        let message = if failure.message.is_empty() {
            format!("{} could not finish this turn.", vendor.name())
        } else {
            failure.message.clone()
        };
        json!({ "type": "turn-failed", "message": message })
    }

    /// One request, handling the agent's events, the host's commands and the timers while it waits. Its answer is
    /// taken only after everything the agent sent before it.
    pub(super) async fn call(
        &mut self,
        method: &str,
        params: Value,
        timeout: Option<Duration>,
    ) -> Result<Value, Failure> {
        let Some(rpc) = self.rpc.clone() else {
            return Err(Failure::plain(format!("{} is not running.", self.cli())));
        };
        let owned = method.to_owned();
        let mut future: RpcFuture =
            Box::pin(async move { rpc.request_with_timeout(&owned, params, timeout).await });
        loop {
            let slow = self
                .watch
                .as_ref()
                .filter(|watch| !watch.visible)
                .map(|watch| watch.slow_at);
            let limit = self.watch.as_ref().map(|watch| watch.limit_at);
            tokio::select! {
                biased;
                result = &mut future => return self.settle(method, result).await,
                event = next_event(&mut self.events) => self.on_event(event).await,
                command = self.commands.recv(), if !self.commands_done => self.handle(command).await,
                () = until(self.interrupt_deadline) => self.stop_now().await,
                () = until(slow) => self.show_watch(),
                () = until(limit) => return Err(self.watch_expired()),
            }
        }
    }

    async fn settle(
        &mut self,
        method: &str,
        result: Result<Value, RpcError>,
    ) -> Result<Value, Failure> {
        match result {
            Ok(value) => {
                self.await_boundary(method).await;
                Ok(value)
            }
            Err(error) => {
                let server = error.is_server_error();
                let failure = self.failure_of(method, error);
                if server {
                    self.await_boundary(method).await;
                } else if failure.exited {
                    self.drain_until_exit().await;
                }
                Err(failure)
            }
        }
    }

    fn show_watch(&mut self) {
        let name = self.driver.vendor.name();
        let Some(watch) = self.watch.as_mut() else {
            return;
        };
        watch.visible = true;
        let title = if watch.resuming {
            format!("Waiting for {name} to load this conversation")
        } else {
            format!("Waiting for {name} to start")
        };
        let event = json!({
            "type": "step-started",
            "step": { "id": watch.id, "kind": "other", "title": title, "startedAt": watch.started_at },
        });
        self.emit(event);
    }

    fn watch_expired(&self) -> Failure {
        let resuming = self.watch.as_ref().is_some_and(|watch| watch.resuming);
        let what = if resuming {
            "load this conversation"
        } else {
            "start"
        };
        Failure {
            message: format!(
                "{} didn't {what} within 5 minutes, so Milagre stopped waiting. Send your message again to retry; if it happens again, start a new Chat.",
                self.driver.vendor.name()
            ),
            start_timed_out: true,
            ..Failure::default()
        }
    }

    fn settle_watch(&mut self, done: bool) {
        let name = self.driver.vendor.name();
        let Some(watch) = self.watch.take().filter(|watch| watch.visible) else {
            return;
        };
        let ended_at = now_ms();
        let mut event = json!({ "type": "step-completed", "id": watch.id, "status": if done { "done" } else { "failed" } });
        if done {
            event["title"] = json!(if watch.resuming {
                format!("Loaded this conversation in {name}")
            } else {
                format!("Started {name}")
            });
        }
        event["endedAt"] = json!(ended_at);
        event["durationMs"] = json!(ended_at - watch.started_at);
        self.emit(event);
    }

    /// `beginTurn(request)`: what startTurn resolves with.
    pub(super) async fn begin_turn(&mut self, request: &Value) -> Value {
        let turn_id = uuid();
        let prompt = request["prompt"].as_str().unwrap_or_default().to_owned();
        let compacting = prompt.trim() == "/compact";
        self.state.begin_turn(&turn_id, compacting);
        if let Some(mode) = request["permissionMode"]
            .as_str()
            .filter(|mode| !mode.is_empty())
        {
            for resolution in self.permissions.set_mode(mode) {
                self.reply_permission(resolution).await;
            }
        }
        match self.setup(request).await {
            Ok(()) => {}
            Err(Setup::Cancelled) => {
                self.finish_turn(vec![json!({ "type": "turn-cancelled" })])
                    .await;
                return json!({ "turnId": null, "steered": false });
            }
            Err(Setup::Failed(failure)) => {
                self.fail_start(failure).await;
                return json!({ "turnId": null, "steered": false });
            }
        }
        if self.cancel_requested || self.closed {
            self.finish_turn(vec![json!({ "type": "turn-cancelled" })])
                .await;
            return json!({ "turnId": null, "steered": false, "cancelled": true });
        }
        let mut blocks = Vec::new();
        if !self.instructions_sent && !compacting {
            let note = workspace_note(&self.cwd, self.roots.as_deref().unwrap_or_default());
            let text = format!(
                "<milagre_instructions>\n{}\n\n{note}\n</milagre_instructions>",
                self.driver.config.instructions
            );
            blocks.push(json!({ "type": "text", "text": text }));
        }
        blocks.push(json!({ "type": "text", "text": prompt }));
        if !compacting {
            self.instructions_sent = true;
        }
        self.state.mark_compact_before();
        self.emit(json!({ "type": "turn-started", "turnId": turn_id }));
        self.send_prompt(turn_id.clone(), blocks);
        json!({ "turnId": turn_id, "steered": false })
    }

    pub(super) fn send_prompt(&mut self, turn_id: String, blocks: Vec<Value>) {
        let params = json!({ "sessionId": self.session_id, "prompt": blocks });
        let future: RpcFuture = match self.rpc.clone() {
            Some(rpc) => Box::pin(async move {
                rpc.request_with_timeout("session/prompt", params, None)
                    .await
            }),
            None => Box::pin(std::future::ready(Err(RpcError::NotRunning))),
        };
        let mut future = future;
        let waker = std::task::Waker::noop();
        let mut context = std::task::Context::from_waker(waker);
        let future = match future.as_mut().poll(&mut context) {
            std::task::Poll::Ready(result) => Box::pin(std::future::ready(result)) as RpcFuture,
            std::task::Poll::Pending => future,
        };
        self.prompt = Some(Prompt { turn_id, future });
    }

    async fn setup(&mut self, request: &Value) -> Result<(), Setup> {
        if !self.started {
            self.started = true;
            self.watch = Some(StartWatch {
                id: format!("agent-start-{}", uuid()),
                started_at: now_ms(),
                slow_at: Instant::now() + SLOW_START,
                limit_at: Instant::now() + START_LIMIT,
                visible: false,
                resuming: self.session_id.is_some(),
            });
            let result = self.start().await;
            self.settle_watch(result.is_ok());
            if let Err(failure) = result {
                self.start_error = Some(failure.clone());
                return Err(Setup::Failed(failure));
            }
        } else if let Some(failure) = self.start_error.clone() {
            return Err(Setup::Failed(failure));
        }
        if self.cancel_requested || self.closed {
            return Err(Setup::Cancelled);
        }
        let vendor = self.driver.vendor;
        let models = self.state.field("models").cloned().unwrap_or(Value::Null);
        let effort = request["effort"].as_str();
        let model = vendor.resolve_model(request["model"].as_str(), effort, &models);
        if let Some(model) = model.as_deref().filter(|model| !model.is_empty()) {
            if self.state.field("model").and_then(Value::as_str) != Some(model) {
                if let Err(mut failure) = self.set_config("model", json!(model)).await {
                    if failure.agent.is_some() {
                        failure.message = format!(
                            "{} couldn't switch to {model}: {}",
                            vendor.name(),
                            failure.message
                        );
                    }
                    return Err(Setup::Failed(failure));
                }
            }
        }
        let current = model.or_else(|| {
            self.state
                .field("model")
                .and_then(Value::as_str)
                .map(str::to_owned)
        });
        self.apply_effort(current.as_deref(), effort)
            .await
            .map_err(Setup::Failed)?;
        self.apply_mode().await.map_err(Setup::Failed)
    }

    /// `failStart(error)`.
    async fn fail_start(&mut self, failure: Failure) {
        if failure.resume_failed {
            self.finish_turn(vec![
                json!({ "type": "session-reset" }),
                failed_with(RESUME_FAILED_MESSAGE, None),
            ])
            .await;
            self.close(false).await;
            return;
        }
        let end = if self.cancel_requested {
            json!({ "type": "turn-cancelled" })
        } else {
            self.failure_event(&failure)
        };
        self.finish_turn(vec![end]).await;
        if !self.ready || self.is_login(&failure) {
            self.close(false).await;
        }
    }

    /// `start()`: launch the agent, initialize it and open or resume the session.
    async fn start(&mut self) -> Result<(), Failure> {
        let config = &self.driver.config;
        let vendor = self.driver.vendor;
        if let (true, Some(root)) = (vendor.uses_temp_root(), config.temp_root.as_ref()) {
            self.tmpdir = Some(
                make_temp_dir(root, "run").map_err(|error| Failure::plain(error.to_string()))?,
            );
        }
        if self.closed {
            return Err(Failure::plain(CLOSED_MESSAGE));
        }
        let tmpdir = self
            .tmpdir
            .as_ref()
            .map(|dir| dir.to_string_lossy().into_owned());
        let launch = vendor.spawn(
            config.command.as_deref().unwrap_or_default(),
            config.args.as_deref(),
            config.harness.as_deref(),
            &config.env,
            tmpdir.as_deref(),
            config.platform,
        );
        self.process_count += 1;
        let mut options = SpawnOptions::new(launch.command)
            .args(launch.args)
            .cwd(&self.cwd)
            .env(launch.env)
            .owned_server_methods(["session/request_permission"]);
        options.response_boundaries = true;
        match AcpRpc::spawn(options) {
            Ok((rpc, events)) => {
                self.rpc = Some(rpc);
                self.events = Some(events);
            }
            Err(SpawnError::NotFound { detail } | SpawnError::Io(detail)) => {
                self.exited(detail.clone(), None).await;
                return Err(Failure {
                    message: detail,
                    exited: true,
                    ..Failure::default()
                });
            }
        }
        let version = self.driver.config.client_version.clone();
        let init = self
            .call(
                "initialize",
                json!({
                    "protocolVersion": 1,
                    "clientCapabilities": {
                        "fs": { "readTextFile": false, "writeTextFile": false },
                        "terminal": false,
                        "session": { "compaction": {} },
                    },
                    "clientInfo": { "name": "milagre", "title": "Milagre", "version": version },
                }),
                Some(INITIALIZE_TIMEOUT),
            )
            .await?;
        self.agent_capabilities = match &init["agentCapabilities"] {
            Value::Null => json!({}),
            capabilities => capabilities.clone(),
        };
        let result = if self.session_id.is_some() {
            self.resume().await?
        } else {
            let params = json!({ "cwd": self.cwd, "mcpServers": [] });
            self.call("session/new", params, Some(SESSION_TIMEOUT))
                .await?
        };
        if let Some(mode) = result["modes"]["currentModeId"].as_str() {
            self.state.set_field("mode", json!(mode));
        }
        read_config_options(&result["configOptions"], &mut self.state);
        let id = result["sessionId"]
            .as_str()
            .map(str::to_owned)
            .or_else(|| self.session_id.clone());
        if let Some(id) = id.filter(|id| !id.is_empty() && Some(id) != self.session_id.as_ref()) {
            self.session_id = Some(id.clone());
            self.emit(json!({ "type": "session-started", "nativeId": id }));
        }
        self.instructions_sent = false;
        self.ready = true;
        Ok(())
    }

    /// `resume(mcpServers)`: session/resume, else session/load, else the resume-failed notice.
    async fn resume(&mut self) -> Result<Value, Failure> {
        let params = json!({ "sessionId": self.session_id, "cwd": self.cwd, "mcpServers": [] });
        if truthy(&self.agent_capabilities["sessionCapabilities"]["resume"]) {
            match self
                .call("session/resume", params.clone(), Some(SESSION_TIMEOUT))
                .await
            {
                Ok(result) => return Ok(result),
                Err(failure) if self.fatal(&failure) => return Err(failure),
                Err(_) => {}
            }
        }
        if truthy(&self.agent_capabilities["loadSession"]) {
            self.replaying = true;
            let loaded = self
                .call("session/load", params, Some(SESSION_TIMEOUT))
                .await;
            self.replaying = false;
            match loaded {
                Ok(result) => return Ok(result),
                Err(failure) if self.fatal(&failure) => return Err(failure),
                Err(_) => {}
            }
        }
        Err(Failure {
            message: RESUME_FAILED_MESSAGE.into(),
            resume_failed: true,
            ..Failure::default()
        })
    }

    /// `setConfig(configId, value)`.
    async fn set_config(&mut self, config_id: &str, value: Value) -> Result<(), Failure> {
        let params = json!({ "sessionId": self.session_id, "configId": config_id, "value": value });
        let result = self
            .call("session/set_config_option", params, Some(CONFIG_TIMEOUT))
            .await?;
        self.state.set_field(config_id, value);
        read_config_options(&result["configOptions"], &mut self.state);
        Ok(())
    }

    /// `applyEffort(model, effort)`.
    async fn apply_effort(
        &mut self,
        model: Option<&str>,
        effort: Option<&str>,
    ) -> Result<(), Failure> {
        let vendor = self.driver.vendor;
        let Some(option) = vendor.effort_option() else {
            return Ok(());
        };
        let models = self.state.field("models").cloned().unwrap_or(Value::Null);
        let Some(value) = vendor
            .resolve_effort(model, effort, &models)
            .filter(|value| !value.is_empty())
        else {
            return Ok(());
        };
        if self.state.field(option).and_then(Value::as_str) == Some(value.as_str()) {
            return Ok(());
        }
        match self.set_config(option, json!(value)).await {
            Err(failure) if failure.agent.is_none() => Err(failure),
            _ => Ok(()),
        }
    }

    /// `applyMode()`: the agent's own mode for Milagre's.
    async fn apply_mode(&mut self) -> Result<(), Failure> {
        let vendor = self.driver.vendor;
        let Some(target) = vendor
            .mode(self.permissions.mode())
            .or_else(|| vendor.mode("ask"))
        else {
            return Ok(());
        };
        let option = vendor.mode_option();
        if self.state.field(option).and_then(Value::as_str) == Some(target)
            || self.rpc.is_none()
            || self.closed
        {
            return Ok(());
        }
        match self.set_config(option, json!(target)).await {
            Ok(()) => Ok(()),
            Err(failure) if failure.agent.is_none() || option != "mode" => Err(failure),
            Err(_) => {
                let params = json!({ "sessionId": self.session_id, "modeId": target });
                match self
                    .call("session/set_mode", params, Some(CONFIG_TIMEOUT))
                    .await
                {
                    Ok(_) => {
                        self.state.set_field("mode", json!(target));
                        Ok(())
                    }
                    Err(failure) if failure.agent.is_none() => Err(failure),
                    Err(_) => Ok(()),
                }
            }
        }
    }
}
