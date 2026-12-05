//! Starting Pi for a turn: the model, the process, the session it loads and the effort.
use super::super::js::{js_string, truthy};
use super::super::models::{resolve_pi_model, PiModel, LOCAL_PROVIDER};
use super::super::profile::{without_host_variables, workspace_note, write_extension};
use super::super::rpc::Rpc;
use super::super::ModelQuery;
use super::{
    resume_failed, span, uuid, Core, Process, RpcError, StartError, CLOSED_MESSAGE,
    COMMAND_TIMEOUT, HIDDEN_MODEL_MESSAGE, NO_MODELS_MESSAGE, START_TIMEOUT,
};
use crate::messages::{failed_with, OLLAMA_DOWN_MESSAGE, RESUME_FAILED_MESSAGE};
use serde_json::{json, Map, Value};
use std::rc::Rc;

impl Core {
    pub(super) async fn apply_effort(
        self: &Rc<Self>,
        effort: Option<String>,
    ) -> Result<(), StartError> {
        let level = effort.unwrap_or_else(|| "off".into());
        if self.state.borrow().thinking_level == Some(json!(level)) {
            return Ok(());
        }
        match self
            .request(
                "set_thinking_level",
                json!({ "level": level }),
                Some(COMMAND_TIMEOUT),
            )
            .await
        {
            Ok(_) => {
                self.state.borrow_mut().thinking_level = Some(json!(level));
                Ok(())
            }
            Err(RpcError::Refused(_)) => Ok(()),
            Err(error) => Err(error.message().into()),
        }
    }

    pub(super) async fn fail_start(self: &Rc<Self>, error: StartError) {
        if error.resume_failed {
            self.finish_turn(vec![
                json!({ "type": "session-reset" }),
                failed_with(RESUME_FAILED_MESSAGE, None),
            ]);
            self.clone().close().await;
            return;
        }
        let end = if self.state.borrow().cancel_requested {
            json!({ "type": "turn-cancelled" })
        } else if error.message.is_empty() {
            failed_with("Pi could not start this turn.", None)
        } else {
            failed_with(error.message, None)
        };
        self.finish_turn(vec![end]);
        if !self.state.borrow().ready {
            self.clone().close().await;
        }
    }

    /// Restarts Pi on the same session, for a switch between a local and a hosted model.
    pub(super) async fn restart(self: &Rc<Self>) {
        let process = {
            let mut state = self.state.borrow_mut();
            state.ready = false;
            state.started = false;
            state.process.take()
        };
        if let Some(mut process) = process {
            let _ = process.rpc.close(false).await;
        }
    }

    /// `watchStart(this.start(model), …)`.
    pub(super) async fn watch_start(
        self: &Rc<Self>,
        model: Option<PiModel>,
    ) -> Result<(), StartError> {
        let id = format!("agent-start-{}", uuid());
        let resuming = self.state.borrow().session_id.is_some();
        let started_at = crate::messages::now_ms();
        let begun = std::time::Instant::now();
        let mut visible = false;
        let starting = self.start(model);
        tokio::pin!(starting);
        let shown = tokio::time::sleep(self.config.start_slow);
        tokio::pin!(shown);
        let limit = tokio::time::sleep(self.config.start_limit);
        tokio::pin!(limit);
        let result = loop {
            tokio::select! {
                result = &mut starting => break result,
                _ = &mut shown, if !visible => {
                    visible = true;
                    let title = if resuming { "Waiting for Pi to load this conversation" } else { "Waiting for Pi to start" };
                    self.emit(json!({ "type": "step-started", "step": { "id": id, "kind": "other", "title": title, "startedAt": started_at } }));
                }
                _ = &mut limit => {
                    let what = if resuming { "load this conversation" } else { "start" };
                    break Err(format!(
                        "Pi didn't {what} within {}, so Milagre stopped waiting. Send your message again to retry; if it happens again, start a new Chat.",
                        span(self.config.start_limit)
                    ).into());
                }
            }
        };
        if visible {
            let status = if result.is_ok() { "done" } else { "failed" };
            let mut end = Map::new();
            end.insert("type".into(), json!("step-completed"));
            end.insert("id".into(), json!(id));
            end.insert("status".into(), json!(status));
            if result.is_ok() {
                let title = if resuming {
                    "Loaded this conversation in Pi"
                } else {
                    "Started Pi"
                };
                end.insert("title".into(), json!(title));
            }
            end.insert("endedAt".into(), json!(crate::messages::now_ms()));
            end.insert(
                "durationMs".into(),
                json!(begun.elapsed().as_millis() as u64),
            );
            self.emit(Value::Object(end));
        }
        result
    }

    pub(super) async fn pick_model(
        self: &Rc<Self>,
        model: Option<PiModel>,
    ) -> Result<PiModel, StartError> {
        let query = ModelQuery {
            program: self.config.program.clone().unwrap_or_default(),
            profile: self.config.profile.clone(),
            env: self.env.clone(),
        };
        let source = self.config.models.clone();
        let cancel = self.cancel();
        let listed = tokio::task::spawn_blocking(move || source(&query, &cancel))
            .await
            .map_err(|error| error.to_string())??;
        if let Some(model) = &model {
            if listed.hidden.contains(&model.provider) {
                return Err(HIDDEN_MODEL_MESSAGE.to_owned().into());
            }
            if model.provider == LOCAL_PROVIDER && listed.local.is_none() {
                return Err(OLLAMA_DOWN_MESSAGE.to_owned().into());
            }
            return Ok(model.clone());
        }
        let first = listed
            .models
            .iter()
            .find(|entry| truthy(entry.get("recommended")))
            .or_else(|| listed.models.first())
            .ok_or_else(|| NO_MODELS_MESSAGE.to_owned())?;
        resolve_pi_model(first.get("id").and_then(Value::as_str))
            .ok_or_else(|| NO_MODELS_MESSAGE.to_owned().into())
    }

    pub(super) async fn start(self: &Rc<Self>, wanted: Option<PiModel>) -> Result<(), StartError> {
        let profile = self.config.profile.clone();
        let model = self.pick_model(wanted).await?;
        let local = model.local();
        let extension = write_extension(&profile).map_err(|error| error.to_string())?;
        if self.state.borrow().closed {
            return Err(CLOSED_MESSAGE.to_owned().into());
        }
        let (cwd, session) = {
            let state = self.state.borrow();
            (state.cwd.clone(), state.session_id.clone())
        };
        let instructions = if local {
            &self.config.instructions.local
        } else {
            &self.config.instructions.hosted
        };
        let instructions = format!("{instructions}\n\n{}", workspace_note(&cwd, &[]));
        let mut args = self.config.args.clone();
        args.extend(["--mode", "rpc", "--no-extensions"].map(String::from));
        if local {
            args.push("--no-skills".into());
        }
        args.extend([
            "-e".into(),
            extension.to_string_lossy().into_owned(),
            "--session-dir".into(),
            profile.join("sessions").to_string_lossy().into_owned(),
        ]);
        if let Some(session) = &session {
            args.extend(["--session".into(), session.clone()]);
        }
        args.extend([
            "--provider".into(),
            model.provider.clone(),
            "--model".into(),
            model.id.clone(),
            "--append-system-prompt".into(),
            instructions,
        ]);
        let mut env = self.env.clone();
        env.insert("MILAGRE_PI_MCP".into(), "[]".into());
        let program = self.config.program.clone().unwrap_or_default();
        {
            let mut state = self.state.borrow_mut();
            state.process_count += 1;
            state.generation += 1;
            let generation = state.generation;
            let rpc = Rpc::start(
                &program,
                &args,
                &cwd,
                &without_host_variables(&env),
                self.deliver(generation),
            );
            state.process = Some(Process { rpc, generation });
        }
        let reply = match self
            .request("get_state", json!({}), Some(START_TIMEOUT))
            .await
        {
            Ok(reply) => reply,
            Err(RpcError::Exited(_)) if session.is_some() => return Err(resume_failed()),
            Err(error) => return Err(error.message().into()),
        };
        let _ = self
            .request(
                "set_auto_compaction",
                json!({ "enabled": true }),
                Some(COMMAND_TIMEOUT),
            )
            .await;
        let current = reply.get("model");
        let provider = current.and_then(|model| model.get("provider"));
        let id = current.and_then(|model| model.get("id"));
        let key = if truthy(provider) && truthy(id) {
            format!("{}/{}", js_string(provider), js_string(id))
        } else {
            model.key()
        };
        let native = reply
            .get("sessionId")
            .and_then(Value::as_str)
            .filter(|id| !id.is_empty())
            .map(str::to_owned);
        let mut state = self.state.borrow_mut();
        state.model = Some(key);
        state.running_local = Some(local);
        state.thinking_level = reply
            .get("thinkingLevel")
            .filter(|level| !level.is_null())
            .cloned();
        if session.is_some() && native.is_some() && native != state.session_id {
            return Err(resume_failed());
        }
        if native.is_some() && native != state.session_id {
            state.session_id = native.clone();
            drop(state);
            self.emit(json!({ "type": "session-started", "nativeId": native }));
            state = self.state.borrow_mut();
        }
        state.ready = true;
        Ok(())
    }
}
