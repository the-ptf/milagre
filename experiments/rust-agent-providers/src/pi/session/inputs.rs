//! What Pi sends: replies, session events, tool-call permissions and its exit.
use super::super::events::{assistant_error, TurnMetrics};
use super::super::js::{finite, js_number, js_string, number_of, truthy};
use super::super::models::pi_provider_label;
use super::super::profile::tool_call_request;
use super::super::rpc::{Exit, RpcInput};
use super::super::tools::{
    access_answer, access_request, as_claude_tool, claude_request, files_of, inside_workspace,
};
use super::{Answer, Core, Reply, RpcError, STATS_TIMEOUT, STOPPED_MESSAGE};
use crate::messages::{crash_message, failed_with};
use crate::opencode::permissions::Escalation;
use crate::pending::Added;
use serde_json::{json, Map, Value};
use std::rc::Rc;

impl Core {
    pub(super) fn handle_input(self: &Rc<Self>, generation: u64, input: RpcInput) {
        let current = self
            .state
            .borrow()
            .process
            .as_ref()
            .map(|process| process.generation);
        match input {
            RpcInput::Lines(records) => {
                for record in records {
                    if record.get("type") == Some(&json!("response")) {
                        self.respond(generation, &record);
                    } else if current == Some(generation) {
                        if record.get("type") == Some(&json!("extension_ui_request")) {
                            self.handle_ui(&record);
                        } else {
                            self.handle_event(&record);
                        }
                    }
                }
            }
            RpcInput::Exit(exit) => {
                let waiters: Vec<(Reply, String)> = {
                    let mut state = self.state.borrow_mut();
                    let keys: Vec<(u64, String)> = state
                        .pending
                        .keys()
                        .filter(|(owner, _)| *owner == generation)
                        .cloned()
                        .collect();
                    keys.iter()
                        .filter_map(|key| state.pending.remove(key))
                        .collect()
                };
                for (reply, _) in waiters {
                    let _ = reply.send(Err(RpcError::Exited(exit.detail.clone())));
                }
                if current == Some(generation) {
                    self.handle_exit(exit);
                }
            }
        }
    }

    pub(super) fn respond(&self, generation: u64, record: &Value) {
        let id = js_string(record.get("id"));
        let Some((reply, kind)) = self.state.borrow_mut().pending.remove(&(generation, id)) else {
            return;
        };
        let answer = if record.get("success") == Some(&json!(false)) {
            let error = record
                .get("error")
                .filter(|error| truthy(Some(error)))
                .map(|error| js_string(Some(error)))
                .unwrap_or_else(|| format!("Pi couldn't run {kind}."));
            Err(RpcError::Refused(error))
        } else {
            Ok(record
                .get("data")
                .filter(|data| !data.is_null())
                .cloned()
                .unwrap_or_else(|| json!({})))
        };
        let _ = reply.send(answer);
    }

    pub(super) fn handle_event(self: &Rc<Self>, event: &Value) {
        let mut state = self.state.borrow_mut();
        if !state.turn_active {
            return;
        }
        if let Some(metrics) = state.metrics.as_mut() {
            metrics.event(event);
        }
        match event.get("type").and_then(Value::as_str) {
            Some("agent_end") => {
                state.last_messages = event
                    .get("messages")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                return;
            }
            Some("auto_retry_end") if event.get("success") == Some(&json!(false)) => {
                state.retry_error = event
                    .get("finalError")
                    .and_then(Value::as_str)
                    .map(str::to_owned);
                return;
            }
            Some("agent_settled") => {
                let turn_id = state.turn.turn_id.clone();
                let aborted = truthy(event.get("aborted"));
                drop(state);
                let core = self.clone();
                self.spawn(async move { core.settled(&turn_id, aborted).await });
                return;
            }
            Some("message_update") if state.cancel_requested => return,
            _ => {}
        }
        let spent = event.get("type") == Some(&json!("tool_execution_start"))
            && state.escalation.as_mut().is_some_and(Escalation::called);
        if spent {
            drop(state);
            if self.begin_interrupt() {
                let core = self.clone();
                self.spawn(async move { core.send_abort().await });
            }
            state = self.state.borrow_mut();
        }
        let mapped = state.turn.map(event, self.skills.as_ref());
        drop(state);
        for event in mapped {
            self.emit(event);
        }
    }

    pub(super) async fn settled(self: &Rc<Self>, turn_id: &str, aborted: bool) {
        let current = |core: &Core| {
            let state = core.state.borrow();
            state.turn.turn_id == turn_id && state.turn_active
        };
        if !current(self) {
            return;
        }
        let usage = self.context_usage().await;
        if !current(self) {
            return;
        }
        let end = {
            let state = self.state.borrow();
            let error = assistant_error(&state.last_messages).or_else(|| state.retry_error.clone());
            if aborted || state.cancel_requested {
                json!({ "type": "turn-cancelled" })
            } else if let Some(error) = error {
                let provider = state
                    .model
                    .as_deref()
                    .map(|model| model.split('/').next().unwrap_or("").to_owned())
                    .unwrap_or_else(|| "pi".into());
                json!({ "type": "turn-failed", "message": format!("{}: {error}", pi_provider_label(&provider)) })
            } else {
                match state.metrics.as_ref().and_then(TurnMetrics::result) {
                    Some(metrics) => json!({ "type": "turn-completed", "metrics": metrics }),
                    None => json!({ "type": "turn-completed" }),
                }
            }
        };
        self.finish_turn(usage.into_iter().chain([end]).collect());
    }

    pub(super) async fn context_usage(self: &Rc<Self>) -> Option<Value> {
        let stats = self
            .request("get_session_stats", json!({}), Some(STATS_TIMEOUT))
            .await
            .ok()?;
        let usage = stats.get("contextUsage");
        let tokens = finite(usage.and_then(|usage| usage.get("tokens")))?;
        let window = finite(usage.and_then(|usage| usage.get("contextWindow")))?;
        if window <= 0.0 {
            return None;
        }
        let cost = number_of(stats.get("cost"));
        let mut event = Map::new();
        event.insert("type".into(), json!("context-usage"));
        event.insert("used".into(), js_number(tokens));
        event.insert("size".into(), js_number(window));
        if cost > 0.0 {
            event.insert("cost".into(), js_number(cost));
        }
        Some(Value::Object(event))
    }

    pub(super) fn handle_ui(self: &Rc<Self>, request: &Value) {
        let method = request.get("method").and_then(Value::as_str).unwrap_or("");
        if !["select", "confirm", "input", "editor"].contains(&method) {
            return;
        }
        let id = request.get("id").cloned().unwrap_or(Value::Null);
        match tool_call_request(request) {
            None => self.answer_ui(&id, json!({ "cancelled": true })),
            Some(call) => self.ask_permission(id, &call),
        }
    }

    pub(super) fn ask_permission(self: &Rc<Self>, id: Value, call: &Value) {
        if !self.state.borrow().turn_active || self.stopping() {
            self.decide(&id, "deny", Some(STOPPED_MESSAGE));
            return;
        }
        let (cwd, process_count, mode) = {
            let state = self.state.borrow();
            (
                state.cwd.clone(),
                state.process_count,
                state.permissions.mode().to_owned(),
            )
        };
        let name = js_string(call.get("toolName"));
        let input = call
            .get("input")
            .filter(|input| !input.is_null())
            .cloned()
            .unwrap_or_else(|| json!({}));
        let tool = as_claude_tool(&name, &input, &cwd);
        let refused = self
            .state
            .borrow()
            .escalation
            .as_ref()
            .map(|escalation| escalation.denial(&tool.name, &tool.input));
        if let Some(refused) = refused {
            let decision = if refused.is_some() { "deny" } else { "allow" };
            self.decide(&id, decision, refused);
            return;
        }
        let request_id = format!("{process_count}:{}", js_string(Some(&id)));
        let mut card = claude_request(&tool.name, &tool.input, &request_id, call.get("toolCallId"));
        let guard = self.state.borrow().guard.clone();
        if let Some(guard) = guard.filter(|_| card.get("kind") == Some(&json!("command"))) {
            let command = js_string(card.get("command"));
            let reason = match self.config.commands.as_ref() {
                Some(policy) => policy.babysit_denial(&command, &guard),
                None => Some(crate::opencode::permissions::UNCHECKED_BABYSIT.to_owned()),
            };
            if let Some(reason) = reason {
                self.decide(&id, "deny", Some(&reason));
                return;
            }
        }
        let (kind, files) = access_request(&tool.name, &tool.input, &card);
        if let Some((decision, message)) =
            access_answer(&kind, &files, &cwd, self.config.skills.as_deref(), &[])
        {
            self.decide(&id, decision, message);
            return;
        }
        let command =
            (card.get("kind") == Some(&json!("command"))).then(|| js_string(card.get("command")));
        let rule = match &command {
            Some(command) => format!("command:{command}"),
            None => format!("tool:{}", tool.name),
        };
        if self.state.borrow().chat_allowed.contains(&rule) {
            self.decide(&id, "allow", None);
            return;
        }
        let roots = [cwd.clone()];
        let edit_files = files_of(&card);
        let in_workspace = card.get("kind") == Some(&json!("edit"))
            && !edit_files.is_empty()
            && inside_workspace(&roots, &edit_files, &cwd);
        if in_workspace && mode == "auto" {
            self.decide(&id, "allow", None);
            return;
        }
        let policy = self.config.commands.as_ref();
        let risk = command
            .as_ref()
            .and_then(|command| policy.map(|policy| policy.risk(command, &cwd, &roots)));
        if mode == "auto" {
            match &risk {
                Some(None) => {
                    self.decide(&id, "allow", None);
                    return;
                }
                Some(Some(risk)) => {
                    let mut chars = risk.chars();
                    let reason = chars
                        .next()
                        .map(|first| format!("{}{}.", first.to_uppercase(), chars.as_str()))
                        .unwrap_or_else(|| ".".into());
                    card.insert("reason".into(), json!(reason));
                }
                None => {}
            }
        }
        let remote = match (&command, policy) {
            (Some(command), Some(policy)) => policy.writes_remote(command),
            (Some(_), None) => true,
            (None, _) => false,
        };
        card.insert("allowForChat".into(), json!(!remote));
        let answer = Answer { ui: id, rule };
        let added = self.state.borrow_mut().permissions.add(
            card,
            answer,
            in_workspace,
            matches!(risk, Some(None)),
        );
        match added {
            Added::Allow(answer) => self.decide(&answer.ui, "allow", None),
            Added::Ask(event) => self.emit(event),
        }
    }

    /// `respondToPermission(requestId, decision)`: whether a request waited on it.
    pub(super) fn respond_to_permission(self: &Rc<Self>, request_id: &str, decision: &str) -> bool {
        let resolution = self
            .state
            .borrow_mut()
            .permissions
            .resolve(request_id, decision);
        let taken = resolution.is_some();
        self.resolved(resolution.into_iter().collect());
        taken
    }

    pub(super) fn handle_exit(self: &Rc<Self>, exit: Exit) {
        let mut state = self.state.borrow_mut();
        state.closed = true;
        if let Some(process) = state.process.as_mut() {
            process.rpc.exited = true;
        }
        if !state.ready {
            return;
        }
        let reason = if exit.spawn_error {
            exit.detail.clone()
        } else {
            match exit.code.filter(|code| *code != 0) {
                Some(code) => format!("Pi exited with code {code}"),
                None => String::new(),
            }
        };
        let end = if state.cancel_requested {
            json!({ "type": "turn-cancelled" })
        } else {
            failed_with(crash_message("pi", &reason, exit.signal.as_deref()), None)
        };
        drop(state);
        self.finish_turn(vec![end]);
    }
}
