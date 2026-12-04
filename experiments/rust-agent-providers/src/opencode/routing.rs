//! How the session follows OpenCode's events, ends its turns and closes: `handleEvent` through `close`.
use super::events;
use super::js::{self, str_of};
use super::session::{closed_error, Internal, Session, PROVIDER};
use super::start;
use crate::messages::{failed_with, now_ms};
use serde_json::{json, Map, Value};
use tokio::time::Instant;

impl Session {
    pub(super) fn handle_event(&mut self, event: Value) {
        let empty = json!({});
        let data = js::given(event.get("data")).unwrap_or(&empty).clone();
        let kind = str_of(event.get("type")).to_owned();
        let session = js::given(data.get("sessionID"))
            .or_else(|| js::given(data.get("form").and_then(|form| form.get("sessionID"))))
            .or_else(|| data.get("info").and_then(|info| info.get("id")))
            .and_then(Value::as_str)
            .map(str::to_owned);
        if kind == "session.created" {
            let parent = data.get("parentID").and_then(Value::as_str);
            if parent.is_some_and(|parent| self.ours(parent)) {
                if let Some(child) = data.get("sessionID").and_then(Value::as_str) {
                    self.children.insert(child.to_owned());
                }
            }
        }
        let Some(session) = session.filter(|session| self.ours(session)) else {
            return;
        };
        if kind == "permission.asked" {
            return self.ask_permission(&data);
        }
        if kind == "form.created" {
            return self.ask_form(data.get("form"));
        }
        if Some(session.as_str()) != self.state.session_id.as_deref() {
            return self.handle_child_event(&kind, &data, &session);
        }
        if !self.turn_active {
            return;
        }
        if kind == "session.execution.started" {
            self.running = true;
            self.wake_at = None;
            return;
        }
        if is_end(&kind) {
            return self.execution_ended(&kind, &data);
        }
        if kind == "session.tool.called"
            && self
                .escalation
                .as_mut()
                .is_some_and(super::permissions::Escalation::called)
        {
            self.interrupt();
        }
        if self.cancel_requested && kind.ends_with(".delta") {
            return;
        }
        for mapped in events::map_event(&event, &mut self.state, now_ms()) {
            self.emit(mapped);
        }
        if kind == "session.compaction.ended" || kind == "session.compaction.failed" {
            self.compaction_ended(&kind, &data);
        }
    }

    fn ours(&self, session: &str) -> bool {
        self.state.session_id.as_deref() == Some(session) || self.children.contains(session)
    }

    fn handle_child_event(&mut self, kind: &str, data: &Value, session: &str) {
        if self.state.subagent(session).is_none() {
            return;
        }
        if kind == "session.text.ended" {
            if let (Some(text), Some(subagent)) = (
                data.get("text").and_then(Value::as_str),
                self.state.subagent_mut(session),
            ) {
                subagent.text = text.to_owned();
            }
        }
        if !is_end(kind) {
            return;
        }
        let Some(subagent) = self.state.remove_subagent(session) else {
            return;
        };
        self.state.remove_call(&subagent.step_id);
        let status = if kind == "session.execution.succeeded" {
            "done"
        } else {
            "failed"
        };
        let detail = if !subagent.text.is_empty() {
            subagent.text.clone()
        } else if js::truthy(data.get("error")) {
            events::error_text(data.get("error"))
        } else {
            String::new()
        };
        let mut event =
            json!({ "type": "step-completed", "id": subagent.step_id, "status": status });
        if !detail.is_empty() {
            event["detail"] = json!(crate::messages::cap_text(&detail));
        }
        self.emit(event);
        if self.state.subagents.is_empty() && !self.running && self.turn_active {
            self.wake_at = Some(Instant::now() + self.config.wake_wait);
        }
    }

    fn execution_ended(&mut self, kind: &str, data: &Value) {
        self.running = false;
        if kind == "session.execution.succeeded"
            && !self.state.subagents.is_empty()
            && !self.cancel_requested
        {
            return;
        }
        self.settle(kind, data.get("error").cloned());
    }

    fn compaction_ended(&mut self, kind: &str, data: &Value) {
        if !self.state.compacting || self.running {
            return;
        }
        if kind == "session.compaction.failed" {
            self.settle("session.execution.failed", data.get("error").cloned());
        } else {
            self.settle("session.execution.succeeded", None);
        }
    }

    pub fn settle(&mut self, kind: &str, error: Option<Value>) {
        if !self.turn_active {
            return;
        }
        self.wake_at = None;
        let size = start::slug_of(self.model.as_ref())
            .and_then(|slug| start::entry(&self.catalog, &slug).cloned())
            .map(|model| js::number(model.get("limit").and_then(|limit| limit.get("context"))))
            .unwrap_or(f64::NAN);
        let usage = events::context_usage(&self.state, size);
        let end = if self.cancel_requested || kind == "session.execution.interrupted" {
            json!({ "type": "turn-cancelled" })
        } else if kind == "session.execution.failed" {
            failure(error.as_ref())
        } else {
            json!({ "type": "turn-completed" })
        };
        let mut ends: Vec<Value> = usage.into_iter().collect();
        ends.push(end);
        self.finish_turn(ends);
    }

    pub(super) fn reconcile(&mut self) {
        if !self.turn_active || !self.ready {
            return;
        }
        let Some(server) = self.lease.as_ref().map(|lease| lease.server.clone()) else {
            return;
        };
        let internal = self.internal.clone();
        tokio::spawn(async move {
            if let Ok(active) = server
                .request(
                    "GET",
                    "/api/session/active",
                    None,
                    &[],
                    Some(super::server::REQUEST_TIMEOUT),
                )
                .await
            {
                let _ = internal.send(Internal::Active(active));
            }
        });
    }

    pub(super) fn reconcile_active(&mut self, active: Value) {
        if !self.turn_active || !self.ready {
            return;
        }
        let session = self.state.session_id.clone().unwrap_or_default();
        let busy = js::truthy(active.get(&session))
            || js::truthy(active.get("data").and_then(|data| data.get(&session)))
            || !self.state.subagents.is_empty();
        if busy {
            return;
        }
        let Some(server) = self.lease.as_ref().map(|lease| lease.server.clone()) else {
            return;
        };
        let internal = self.internal.clone();
        tokio::spawn(async move {
            let query = vec![
                ("limit".to_owned(), "5".to_owned()),
                ("order".to_owned(), "desc".to_owned()),
                ("type".to_owned(), "idle".to_owned()),
            ];
            if let Ok(history) = server
                .request(
                    "GET",
                    &format!("/api/session/{session}/message"),
                    None,
                    &query,
                    Some(super::server::REQUEST_TIMEOUT),
                )
                .await
            {
                let _ = internal.send(Internal::History(history));
            }
        });
    }

    pub(super) fn reconcile_history(&mut self, history: Value) {
        let idle = history
            .get("data")
            .and_then(Value::as_array)
            .and_then(|messages| {
                messages
                    .iter()
                    .find(|message| message.get("type").and_then(Value::as_str) == Some("idle"))
            });
        let kind = match idle
            .and_then(|idle| idle.get("outcome"))
            .and_then(Value::as_str)
        {
            Some("failed") => "session.execution.failed",
            Some("interrupted") => "session.execution.interrupted",
            _ => "session.execution.succeeded",
        };
        self.running = false;
        self.settle(kind, None);
    }

    pub fn interrupt(&mut self) {
        if !self.turn_active {
            return;
        }
        if !self.cancel_requested {
            self.stops += 1;
        }
        self.cancel_requested = true;
        self.interrupt_at = Some(Instant::now() + self.config.interrupt_grace);
        for resolution in self.permissions.cancel_all() {
            self.permission_settled(resolution);
        }
        for resolution in self.questions.cancel_all() {
            self.question_settled(resolution);
        }
        if !self.ready {
            return;
        }
        let Some(server) = self.lease.as_ref().map(|lease| lease.server.clone()) else {
            return;
        };
        let mut sessions: Vec<String> = self.state.session_id.iter().cloned().collect();
        sessions.extend(self.state.subagents.iter().map(|(id, _)| id.clone()));
        let internal = self.internal.clone();
        tokio::spawn(async move {
            let calls = sessions.iter().map(|id| {
                let server = server.clone();
                let path = format!("/api/session/{id}/interrupt");
                async move {
                    let _ = server
                        .request(
                            "POST",
                            &path,
                            Some(&json!({})),
                            &[],
                            Some(super::server::REQUEST_TIMEOUT),
                        )
                        .await;
                }
            });
            join_all(calls.collect()).await;
            let _ = internal.send(Internal::Interrupted);
        });
    }

    pub fn finish_turn(&mut self, ends: Vec<Value>) {
        if !self.turn_active {
            return;
        }
        self.turn_active = false;
        self.escalation = None;
        self.interrupt_at = None;
        self.wake_at = None;
        for resolution in self.permissions.cancel_all() {
            self.permission_settled(resolution);
        }
        for resolution in self.questions.cancel_all() {
            self.question_settled(resolution);
        }
        let mut out = events::close_thinking(&mut self.state, now_ms());
        out.extend(
            events::open_calls(&self.state)
                .into_iter()
                .map(|id| json!({ "type": "step-completed", "id": id, "status": "failed" })),
        );
        self.state.calls.clear();
        self.state.names.clear();
        self.state.subagents.clear();
        self.state.compacting = false;
        out.extend(ends);
        for event in out {
            self.emit(event);
        }
    }

    /// The Starts that waited for the turn to end (`await this.turnEnded`), in order, once the handler that ended
    /// it is done.
    pub(super) fn resume_waiters(&mut self) {
        if self.waiters.is_empty() {
            return;
        }
        if self.turn_active || self.awaiting.is_some() {
            return;
        }
        for waiter in std::mem::take(&mut self.waiters) {
            if waiter.stops.is_some_and(|stops| stops != self.stops) {
                self.sink.started(
                    waiter.turn,
                    json!({ "turnId": null, "steered": false, "cancelled": true }),
                );
            } else if self.closed {
                self.sink.start_failed(waiter.turn, closed_error());
            } else {
                self.start_turn(waiter.turn, waiter.request);
            }
        }
    }

    pub(super) fn disconnect(&mut self) {
        if let Some((id, _)) = self.subscription.take() {
            if let Some(lease) = &self.lease {
                lease.server.unsubscribe(id);
            }
        }
        self.liveness
            .attempt
            .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        self.ready = false;
        self.started = false;
        if let Some(task) = self.starting.take() {
            task.abort();
        }
        self.running = false;
        if let Some(lease) = self.lease.take() {
            lease.release();
        }
    }

    /// `close()` from inside a handler: no interrupt request, the turn is over already.
    pub(super) fn close_now(&mut self) {
        for resolution in self.permissions.cancel_all() {
            self.permission_settled(resolution);
        }
        for resolution in self.questions.cancel_all() {
            self.question_settled(resolution);
        }
        self.closed = true;
        self.liveness
            .closed
            .store(true, std::sync::atomic::Ordering::SeqCst);
        self.disconnect();
    }

    pub(super) async fn close(&mut self) {
        for resolution in self.permissions.cancel_all() {
            self.permission_settled(resolution);
        }
        for resolution in self.questions.cancel_all() {
            self.question_settled(resolution);
        }
        if self.turn_active {
            self.cancel_requested = true;
            if let (Some(server), Some(session)) = (
                self.lease.as_ref().map(|lease| lease.server.clone()),
                self.state.session_id.clone(),
            ) {
                let _ = server
                    .request(
                        "POST",
                        &format!("/api/session/{session}/interrupt"),
                        Some(&json!({})),
                        &[],
                        Some(super::server::REQUEST_TIMEOUT),
                    )
                    .await;
            }
            self.finish_turn(vec![json!({ "type": "turn-cancelled" })]);
        }
        self.closed = true;
        self.liveness
            .closed
            .store(true, std::sync::atomic::Ordering::SeqCst);
        self.disconnect();
        if let Some(awaiting) = self.awaiting.take() {
            self.settle_watch(false);
            self.sink
                .started(awaiting.turn, json!({ "turnId": null, "steered": false }));
        }
    }
}

async fn join_all(calls: Vec<impl std::future::Future<Output = ()> + Send + 'static>) {
    let handles: Vec<_> = calls.into_iter().map(tokio::spawn).collect();
    for handle in handles {
        let _ = handle.await;
    }
}

fn is_end(kind: &str) -> bool {
    matches!(
        kind,
        "session.execution.succeeded"
            | "session.execution.failed"
            | "session.execution.interrupted"
    )
}

fn failure(error: Option<&Value>) -> Value {
    if events::is_login_error(error) {
        let mut extra = Map::new();
        extra.insert("login".into(), json!(true));
        return failed_with(crate::messages::login_message(PROVIDER), Some(extra));
    }
    if events::is_usage_limit(error) {
        let reset = events::limit_reset(error, now_ms());
        let mut extra = Map::new();
        extra.insert(
            "limit".into(),
            crate::messages::usage_limit(PROVIDER, None, reset.as_deref()),
        );
        return failed_with(events::error_text(error), Some(extra));
    }
    failed_with(events::error_text(error), None)
}
