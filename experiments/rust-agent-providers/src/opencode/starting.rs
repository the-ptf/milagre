//! How a turn waits for the session to start: `beginTurn`'s `watchStart`, `start` and `pickModel`.
use super::js::{self, str_of};
use super::session::{prompt_body, workspace_note, Internal, Session, Watch, COMPACT_COMMAND};
use super::start::{self, Pick, Progress, Start, StartError};
use crate::messages::{failed_with, now_ms, RESUME_FAILED_MESSAGE};
use milagre_owner_store::chat_host::TurnId;
use serde_json::{json, Map, Value};
use tokio::time::Instant;

impl Session {
    pub(super) fn launch_start(&mut self) {
        let Some(awaiting) = &self.awaiting else {
            return;
        };
        let request = &awaiting.request;
        let config = &self.config;
        let mut env: Vec<(String, String)> = config.env.clone();
        if let Some(extra) = request.get("env").and_then(Value::as_object) {
            for (key, value) in extra {
                if let Some(value) = value.as_str() {
                    env.retain(|(name, _)| name != key);
                    env.push((key.clone(), value.to_owned()));
                }
            }
        }
        let environment: Map<String, Value> = env
            .iter()
            .map(|(key, value)| (key.clone(), Value::String(value.clone())))
            .collect();
        let Some(mut launch) = config.launch() else {
            return;
        };
        launch.env = env
            .iter()
            .filter(|(key, _)| key != "MILAGRE_BROWSER_OWNER" && key != "AGENT_BROWSER_SESSION")
            .cloned()
            .collect();
        let instructions = request
            .get("sessionInstructions")
            .and_then(Value::as_str)
            .unwrap_or(&config.instructions);
        let instructions = format!(
            "{instructions}\n\n{}",
            workspace_note(&self.cwd, &self.roots)
        );
        let attempt = self
            .liveness
            .attempt
            .load(std::sync::atomic::Ordering::SeqCst);
        let start = Start {
            servers: config.servers.clone(),
            launch,
            cwd: self.cwd.clone(),
            resume: self.state.session_id.clone(),
            wanted: super::models::resolve_model(request.get("model")),
            effort: request
                .get("effort")
                .and_then(Value::as_str)
                .map(str::to_owned),
            instructions,
            environment: Value::Object(environment),
            catalog_wait: config.catalog_wait,
            liveness: self.liveness.clone(),
            attempt,
            report: self.progress.clone(),
        };
        let now = Instant::now();
        self.watch = Some(Watch {
            id: format!("agent-start-{}", js::uuid()),
            started_at: now_ms(),
            slow_at: Some(now + config.start_slow),
            limit_at: now + config.start_limit,
            visible: false,
            resuming: self.state.session_id.is_some(),
        });
        self.starting = Some(tokio::spawn(start.run()));
    }

    pub(super) fn watch_tick(&mut self) {
        let now = Instant::now();
        let Some(watch) = self.watch.as_mut() else {
            return;
        };
        if watch.slow_at.is_some_and(|slow| slow <= now) {
            watch.slow_at = None;
            watch.visible = true;
            let title = if watch.resuming {
                "Waiting for OpenCode to load this conversation"
            } else {
                "Waiting for OpenCode to start"
            };
            let step = json!({ "id": watch.id, "kind": "other", "title": title, "startedAt": watch.started_at });
            self.emit(json!({ "type": "step-started", "step": step }));
        }
        let Some(watch) = self.watch.as_ref() else {
            return;
        };
        if watch.limit_at <= now {
            let what = if watch.resuming {
                "load this conversation"
            } else {
                "start"
            };
            let limit = self.config.start_limit.as_millis() as f64;
            let span = if limit >= 60_000.0 {
                format!("{} minutes", (limit / 60_000.0).round())
            } else {
                format!("{} seconds", (limit / 1000.0).round())
            };
            let message = format!(
                "OpenCode didn't {what} within {span}, so Milagre stopped waiting. Send your message again to retry; if it happens again, start a new Chat."
            );
            if let Some(task) = self.starting.take() {
                task.abort();
            }
            self.start_finished(Err(StartError {
                message,
                resume_failed: false,
            }));
        }
    }

    pub(super) fn settle_watch(&mut self, done: bool) {
        let Some(watch) = self.watch.take() else {
            return;
        };
        if !watch.visible {
            return;
        }
        let ended_at = now_ms();
        let mut event = json!({ "type": "step-completed", "id": watch.id, "status": if done { "done" } else { "failed" } });
        if done {
            event["title"] = json!(if watch.resuming {
                "Loaded this conversation in OpenCode"
            } else {
                "Started OpenCode"
            });
        }
        event["endedAt"] = json!(ended_at);
        event["durationMs"] = json!(ended_at - watch.started_at);
        self.emit(event);
    }

    pub(super) fn progress(&mut self, attempt: u64, step: Progress) {
        if attempt
            != self
                .liveness
                .attempt
                .load(std::sync::atomic::Ordering::SeqCst)
            || self.starting.is_none()
        {
            if let Progress::Leased(lease, id, _) = step {
                lease.server.unsubscribe(id);
                lease.release();
            }
            return;
        }
        match step {
            Progress::Leased(lease, id, signals) => {
                self.lease = Some(lease);
                self.subscription = Some((id, signals));
                self.process_count += 1;
            }
            Progress::Catalog(models) => self.catalog = start::catalog_of(&models),
            Progress::Model(model) => self.model = model,
            Progress::Created(session, model) => {
                self.state.session_id = Some(session.clone());
                self.model = model;
                self.emit(json!({ "type": "session-started", "nativeId": session }));
            }
            Progress::Done(outcome) => {
                self.starting = None;
                self.start_finished(outcome);
            }
        }
    }

    pub(super) fn start_finished(&mut self, outcome: Result<(), StartError>) {
        self.settle_watch(outcome.is_ok());
        match outcome {
            Ok(()) => {
                self.ready = true;
                self.started = true;
                self.started_ok();
            }
            Err(error) => {
                let awaiting = self.awaiting.take();
                self.fail_start(error);
                if let Some(awaiting) = awaiting {
                    self.sink
                        .started(awaiting.turn, json!({ "turnId": null, "steered": false }));
                }
            }
        }
    }

    /// `beginTurn` after `await this.starting`.
    pub(super) fn started_ok(&mut self) {
        let Some(awaiting) = self.awaiting.take() else {
            return;
        };
        if self.cancel_requested || self.closed {
            self.finish_turn(vec![json!({ "type": "turn-cancelled" })]);
            self.sink
                .started(awaiting.turn, json!({ "turnId": null, "steered": false }));
            return;
        }
        let wanted = super::models::resolve_model(awaiting.request.get("model"));
        let effort = awaiting
            .request
            .get("effort")
            .and_then(Value::as_str)
            .map(str::to_owned);
        let pick = start::pick_model(
            &self.catalog,
            self.model.as_ref(),
            wanted.as_deref(),
            effort.as_deref(),
        );
        let (turn, request) = (awaiting.turn, awaiting.request);
        match pick {
            Err(error) => {
                let _ = self.internal.send(Internal::Picked {
                    turn,
                    request,
                    outcome: Err(error),
                });
            }
            Ok(Pick::Keep) => {
                let _ = self.internal.send(Internal::Picked {
                    turn,
                    request,
                    outcome: Ok(None),
                });
            }
            Ok(Pick::Switch(model)) => {
                let server = self.lease.as_ref().map(|lease| lease.server.clone());
                let session = self.state.session_id.clone().unwrap_or_default();
                let internal = self.internal.clone();
                tokio::spawn(async move {
                    let outcome = match server {
                        Some(server) => server
                            .request(
                                "POST",
                                &format!("/api/session/{session}/model"),
                                Some(&json!({ "model": model })),
                                &[],
                                Some(super::server::REQUEST_TIMEOUT),
                            )
                            .await
                            .map(|_| Some(model))
                            .map_err(StartError::from),
                        None => Err(StartError {
                            message: start::SESSION_CLOSED.into(),
                            resume_failed: false,
                        }),
                    };
                    let _ = internal.send(Internal::Picked {
                        turn,
                        request,
                        outcome,
                    });
                });
            }
        }
    }

    pub(super) fn picked(
        &mut self,
        turn: TurnId,
        request: Value,
        outcome: Result<Option<Value>, StartError>,
    ) {
        match outcome {
            Err(error) => {
                self.fail_start(error);
                self.sink
                    .started(turn, json!({ "turnId": null, "steered": false }));
                return;
            }
            Ok(Some(model)) => self.model = Some(model),
            Ok(None) => {}
        }
        if self.cancel_requested || self.closed {
            self.finish_turn(vec![json!({ "type": "turn-cancelled" })]);
            self.sink.started(
                turn,
                json!({ "turnId": null, "steered": false, "cancelled": true }),
            );
            return;
        }
        let turn_id = self.state.turn_id.clone().unwrap_or_default();
        self.emit(json!({ "type": "turn-started", "turnId": turn_id }));
        let prompt = str_of(request.get("prompt"));
        let compacting = prompt.trim() == COMPACT_COMMAND;
        self.state.compacting = compacting;
        let session = self.state.session_id.clone().unwrap_or_default();
        let (path, body) = if compacting {
            (format!("/api/session/{session}/compact"), json!({}))
        } else {
            let mut body = Map::new();
            body.insert("id".into(), json!(format!("msg_milagre_{turn_id}")));
            body.extend(prompt_body(&request));
            (
                format!("/api/session/{session}/prompt"),
                Value::Object(body),
            )
        };
        let server = self.lease.as_ref().map(|lease| lease.server.clone());
        let internal = self.internal.clone();
        let sent_turn = turn_id.clone();
        tokio::spawn(async move {
            let failure = match server {
                Some(server) => server
                    .request(
                        "POST",
                        &path,
                        Some(&body),
                        &[],
                        Some(super::server::REQUEST_TIMEOUT),
                    )
                    .await
                    .err()
                    .map(|error| error.message),
                None => Some(start::SESSION_CLOSED.to_owned()),
            };
            if let Some(message) = failure {
                let _ = internal.send(Internal::SendFailed {
                    turn_id: sent_turn,
                    message,
                });
            }
        });
        self.sink
            .started(turn, json!({ "turnId": turn_id, "steered": false }));
    }

    pub(super) fn fail_start(&mut self, error: StartError) {
        if error.resume_failed {
            self.finish_turn(vec![
                json!({ "type": "session-reset" }),
                failed_with(RESUME_FAILED_MESSAGE, None),
            ]);
            self.close_now();
            return;
        }
        let end = if self.cancel_requested {
            json!({ "type": "turn-cancelled" })
        } else if error.message.is_empty() {
            failed_with("OpenCode could not start this turn.", None)
        } else {
            failed_with(error.message, None)
        };
        self.finish_turn(vec![end]);
        if !self.ready {
            self.disconnect();
        }
    }
}
