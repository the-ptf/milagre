//! Chat lifecycle and account commands of the synthetic-provider composition, in Node's shapes: delete, reload,
//! fork, detach, stopping a subagent, account choices and usage-limit switch/continuation. Commands that stop a
//! running turn first interrupt it, wait for its end outside the publication lock, then finish in a second step.
use super::*;
use milagre_owner_store::{
    agent_runs::{project_of_key, session_of_key},
    StoreError,
};
use milagre_owner_wire::Publication;

const LIMIT_PROMPT: &str = "Your last turn stopped because the account hit its plan's usage limit, and Milagre switched this chat to another account. Continue where you left off; if the last request has no answer yet, answer it now. Check what is already done before repeating any of it.";
const MAX_SAFE: f64 = 9_007_199_254_740_991.0;
const KEEP: usize = 200;
/// chat-host.cjs's saved turn: its provider and model, then turnOptions.
const SAVED_TURN_FIELDS: &[&str] = &[
    "provider",
    "model",
    "permissionMode",
    "effort",
    "ultracode",
    "fastMode",
    "replies",
    "tldrEnabled",
];

struct Continuation {
    id: i64,
    turn: Value,
    prompt: Value,
}

pub(super) enum Step {
    Done(Value),
    Wait(String),
}

fn safe_integer(value: Option<&Value>) -> Option<i64> {
    let number = value?.as_f64()?;
    (number.fract() == 0.0 && number.abs() <= MAX_SAFE).then_some(number as i64)
}

fn positive(value: Option<&Value>) -> Option<i64> {
    safe_integer(value).filter(|id| *id >= 1)
}

pub(super) fn chat_parts(key: &Value) -> Option<(String, i64)> {
    let key = key.as_str()?;
    let id = session_of_key(key).filter(|id| *id >= 1 && (*id as f64) <= MAX_SAFE)?;
    let project = project_of_key(key);
    (!project.is_empty()).then(|| (project.to_owned(), id))
}

fn of_chat(message: &Value, id: i64) -> bool {
    message.get("session_id").and_then(Value::as_f64) == Some(id as f64)
}

fn invalid(message: impl Into<String>) -> StoreError {
    StoreError::Invalid(message.into())
}

pub(super) fn background_work(session: &Value) -> usize {
    if !matches!(session.get("provider"), None | Some(Value::Null))
        && session.get("provider") != Some(&json!("claude"))
    {
        return 0;
    }
    let native = session.get("native_session_id");
    let agents = session["subagents"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|agent| {
            jsjson::truthy(agent.get("background"))
                && matches!(
                    agent["status"].as_str(),
                    Some("initializing" | "running" | "waiting")
                )
                && agent.get("id") != native
        })
        .count();
    agents + session["backgroundTasks"].as_array().map_or(0, Vec::len)
}

fn background_busy(count: usize) -> String {
    if count == 1 {
        "A background task is still running in this Chat. Reloading would stop it. Ask the agent to stop it, or reload once it finishes.".into()
    } else {
        format!("{count} background tasks are still running in this Chat. Reloading would stop them. Ask the agent to stop them, or reload once they finish.")
    }
}

impl Profile {
    /// The command prologue every step runs: owner checked, Project readiness and pending notices current.
    pub(super) fn begin(
        &self,
        publication: &Publication<'_>,
    ) -> Result<MutexGuard<'_, Core>, RpcError> {
        self.check_owned()?;
        let mut core = locked(&self.core);
        if core.closed {
            return Err(RpcError::new("CLOSING", "The daemon is closing"));
        }
        Self::check_chat_projects(&mut core);
        self.publish_chat_notices(&mut core, publication)?;
        core.host.states.advance(now_ms());
        Ok(core)
    }

    /// A lifecycle command, possibly in steps: an interrupted turn is waited for outside the publication lock.
    pub(super) fn lifecycle_invoke(
        &self,
        method: &str,
        args: &[Value],
        context: &ClientContext,
    ) -> RpcResult {
        for _ in 0..3 {
            let step = context.events.transaction(|publication| {
                let mut core = self.begin(publication)?;
                self.lifecycle(&mut core, method, args, publication)
            })?;
            let chat = match step {
                Step::Done(value) => return Ok(value),
                Step::Wait(chat) => chat,
            };
            let deadline = std::time::Instant::now()
                + std::time::Duration::from_millis(
                    milagre_owner_store::chat_host::INTERRUPT_GRACE_MS as u64 + 5_000,
                );
            loop {
                std::thread::sleep(std::time::Duration::from_millis(20));
                let busy = context.events.transaction(|publication| {
                    let core = self.begin(publication)?;
                    Ok(core.host.is_busy(&chat))
                })?;
                if !busy {
                    break;
                }
                if std::time::Instant::now() > deadline {
                    return Err(failed("The Chat's turn didn't stop. Try again."));
                }
            }
        }
        Err(failed("The Chat kept starting new turns. Try again."))
    }

    pub(super) fn lifecycle(
        &self,
        core: &mut Core,
        method: &str,
        args: &[Value],
        publication: &Publication<'_>,
    ) -> Result<Step, RpcError> {
        let arg = |index: usize| args.get(index);
        let done = |value: Value| Ok(Step::Done(value));
        match method {
            "chat:delete" => {
                let id =
                    positive(arg(1)).ok_or_else(|| failed("Choose an existing Chat to delete."))?;
                let project = arg(0).map(js_text).unwrap_or_default();
                let chat = format!("{project}#{id}");
                let path = self.existing_chat(core, &chat, "deleting it")?;
                retire_gate(core, &chat, true)?;
                self.cancel_limit_resume(core, &path, id, None, publication)?;
                if core.host.is_busy(&chat) {
                    core.host.interrupt(&chat).map_err(store)?;
                    self.publish_chat_notices(core, publication)?;
                    return Ok(Step::Wait(chat));
                }
                core.sessions.close(&chat).map_err(failed)?;
                self.edit(core, &path, &[id], true, publication, |state| {
                    let Some(sessions) =
                        state.sessions().filter(|s| s.contains_key(&id.to_string()))
                    else {
                        return Ok(None);
                    };
                    let mut sessions = sessions.clone();
                    sessions.shift_remove(&id.to_string());
                    let messages = state
                        .message_list()
                        .iter()
                        .filter(|m| !of_chat(m.value(), id))
                        .cloned()
                        .collect();
                    Ok(Some(
                        state
                            .with_field("sessions", Value::Object(sessions))
                            .with_messages(messages),
                    ))
                })?;
                done(Value::Null)
            }
            "chat:reload" => {
                let chat = arg(0).map(js_text).unwrap_or_default();
                let path = self.existing_chat(core, &chat, "reloading it")?;
                let id = session_of_key(&chat).expect("existing");
                let session = self.session(core, &path, id)?;
                if jsjson::truthy(session.get("readOnlyReason")) {
                    return Err(failed(js_text(&session["readOnlyReason"])));
                }
                if core.host.is_busy(&chat) {
                    retire_gate(core, &chat, false)?;
                }
                self.cancel_limit_resume(core, &path, id, None, publication)?;
                let session = self.session(core, &path, id)?;
                let background = background_work(&session);
                if background > 0 {
                    return Err(failed(background_busy(background)));
                }
                if core.host.is_busy(&chat) {
                    core.host.interrupt(&chat).map_err(store)?;
                    self.publish_chat_notices(core, publication)?;
                    return Ok(Step::Wait(chat));
                }
                let state = core.host.states.get(&path).map_err(store)?;
                let count = session["summary"]["count"].as_f64().unwrap_or(0.0);
                if count > 0.0 || state.message_list().iter().any(|m| of_chat(m.value(), id)) {
                    self.edit(core, &path, &[id], false, publication, |latest| {
                        if !latest.has_session(id) {
                            return Err(invalid(
                                "That Chat no longer exists, so the note was not saved.",
                            ));
                        }
                        let next = latest.get("next_id").cloned().unwrap_or(Value::Null);
                        let next_number = next.as_f64().unwrap_or(f64::NAN);
                        let mut messages = latest.message_list().to_vec();
                        messages.push(ProjectStates::message(json!({
                            "id": next,
                            "session_id": id,
                            "body": "Chat reloaded",
                            "context": {"kind": "reload"},
                            "role": "assistant",
                        })));
                        Ok(Some(
                            latest
                                .with_field("next_id", js_number(next_number + 1.0))
                                .with_messages(messages),
                        ))
                    })?;
                }
                core.sessions.close(&chat).map_err(failed)?;
                self.edit(core, &path, &[], true, publication, |latest| {
                    let Some(Value::Object(session)) =
                        latest.sessions().and_then(|s| s.get(&id.to_string()))
                    else {
                        return Ok(None);
                    };
                    if !session.contains_key("suggestion")
                        && !session.contains_key("suggestionTurnId")
                    {
                        return Ok(None);
                    }
                    let mut session = session.clone();
                    session.shift_remove("suggestion");
                    session.shift_remove("suggestionTurnId");
                    Ok(Some(milagre_owner_store::agent_runs::with_session(
                        latest, id, session,
                    )))
                })?;
                core.host.states.flush(Some(&path)).map_err(store)?;
                done(Value::Null)
            }
            "subagent:stop" => {
                let chat = arg(0).map(js_text).unwrap_or_default();
                let path = self.existing_chat(core, &chat, "stopping a subagent")?;
                let id = session_of_key(&chat).expect("existing");
                let agent = arg(1)
                    .and_then(Value::as_str)
                    .filter(|a| !a.is_empty() && jsjson::utf16_len(a) <= 200);
                let stop_session = match arg(2) {
                    None => Some(false),
                    Some(value) if jsjson::is_undefined(value) => Some(false),
                    Some(Value::Bool(flag)) => Some(*flag),
                    _ => None,
                };
                let (Some(agent), Some(stop_session)) = (agent, stop_session) else {
                    return Err(failed("That subagent isn't valid."));
                };
                let session = self.session(core, &path, id)?;
                let found = session["subagents"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .find(|item| item.get("id").and_then(Value::as_str) == Some(agent));
                if !found.is_some_and(|item| {
                    matches!(
                        item["status"].as_str(),
                        Some("initializing" | "running" | "waiting")
                    ) && item.get("source").and_then(Value::as_str) != Some("milagre-advisor")
                }) {
                    return Err(failed("That subagent is no longer running."));
                }
                if !stop_session {
                    return done(json!({"stopped": false, "requiresSessionStop": true}));
                }
                retire_gate(core, &chat, false)?;
                self.cancel_limit_resume(core, &path, id, None, publication)?;
                core.host.interrupt(&chat).map_err(store)?;
                core.sessions.close(&chat).map_err(failed)?;
                self.publish_chat_notices(core, publication)?;
                done(json!({"stopped": true, "requiresSessionStop": false}))
            }
            "chat:fork" => {
                let id =
                    positive(arg(1)).ok_or_else(|| failed("Choose an existing Chat to fork."))?;
                let project = arg(0).map(js_text).unwrap_or_default();
                let chat = format!("{project}#{id}");
                let path = self.existing_chat(core, &chat, "forking it")?;
                self.fork(core, &path, &chat, id, arg(2), publication)
                    .map(Step::Done)
            }
            "chat:detach" => {
                let (Some(project), Some(id)) =
                    (arg(0).and_then(Value::as_str), safe_integer(arg(1)))
                else {
                    return Err(failed("Choose a Chat to detach."));
                };
                self.detach(core, project, id, publication).map(Step::Done)
            }
            "chat:limit-resume" | "chat:limit-resume:cancel" => {
                let key = arg(0).and_then(Value::as_str).unwrap_or_default();
                let path = PathBuf::from(key);
                let id = positive(arg(1));
                let (Some(id), true) = (id, core.loaded.contains_key(&path)) else {
                    return Err(failed("Open this Chat before changing its continuation."));
                };
                if method == "chat:limit-resume" {
                    if positive(arg(2)).is_none() {
                        return Err(failed("Choose a usage-limited reply."));
                    }
                    let state = self.state(core, &path, key)?;
                    if !jsjson::truthy(state["sessions"][id.to_string()].get("limitTurn")) {
                        return Err(failed(
                            "This Chat no longer has a usage-limited turn to continue.",
                        ));
                    }
                    return Err(store(milagre_owner_store::chat_host::gate(
                        "Continuing a usage-limited turn at its reset",
                    )));
                }
                let send = arg(2)
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| failed("Choose a pending continuation."))?;
                self.cancel_limit_resume(core, &path, id, Some(send), publication)
                    .map(|changed| Step::Done(json!(changed)))
            }
            "chat:limit-switch" => {
                let key = arg(0).and_then(Value::as_str).unwrap_or_default();
                if !core.loaded.contains_key(Path::new(key)) {
                    return Err(failed("Open the project before switching its account."));
                }
                let account = arg(3)
                    .filter(|a| a.as_str().is_some_and(|a| !a.is_empty()))
                    .ok_or_else(|| failed("Choose an account."))?
                    .clone();
                self.limit_switch(core, key, arg(1), arg(2), &account, publication)
                    .map(Step::Done)
            }
            "accounts:list" => {
                let refresh = arg(0) == Some(&Value::Bool(true));
                let core = &mut *core;
                done(core.accounts.list(&core.settings.files, refresh)?)
            }
            "accounts:scope" => {
                let key = self.account_scope(core, arg(0))?;
                let refresh = arg(1) == Some(&Value::Bool(true));
                let core = &mut *core;
                done(core.accounts.scope(&core.settings.files, &key, refresh)?)
            }
            "accounts:assign" => {
                let undefined = jsjson::undefined();
                let id = arg(2).unwrap_or(&undefined).clone();
                let key = arg(0).cloned().unwrap_or(Value::Null);
                let provider = arg(1).cloned().unwrap_or_else(jsjson::undefined);
                self.assign_account(core, &key, &provider, &id, publication)
                    .map(Step::Done)
            }
            "accounts:select" => {
                let undefined = jsjson::undefined();
                let core = &mut *core;
                let snapshot = core.accounts.select(
                    &core.settings.files,
                    arg(0).unwrap_or(&undefined),
                    arg(1).unwrap_or(&undefined),
                )?;
                publication.emit("accounts:changed", json!({}))?;
                done(snapshot)
            }
            other => Err(failed(format!("Unknown command: {other}"))),
        }
    }

    /// runtime existingChat: an open Project holding the Chat, then owned by the shared host for changes.
    pub(super) fn existing_chat(
        &self,
        core: &mut Core,
        chat: &str,
        action: &str,
    ) -> Result<PathBuf, RpcError> {
        let refused = || failed(format!("Open an existing Chat before {action}."));
        let (project, id) = chat_parts(&json!(chat)).ok_or_else(refused)?;
        let path = PathBuf::from(&project);
        if !core.loaded.contains_key(&path) {
            return Err(refused());
        }
        let state = self.state(core, &path, &project)?;
        if !jsjson::truthy(state["sessions"].get(id.to_string())) {
            return Err(refused());
        }
        self.admit_chat_project(core, &project)?;
        Ok(path)
    }

    pub(super) fn session(&self, core: &mut Core, path: &Path, id: i64) -> Result<Value, RpcError> {
        let state = core.host.states.get(path).map_err(store)?;
        Ok(state
            .sessions()
            .and_then(|sessions| sessions.get(&id.to_string()))
            .cloned()
            .unwrap_or(Value::Null))
    }

    pub(super) fn broadcast(
        &self,
        core: &mut Core,
        path: &Path,
        publication: &Publication<'_>,
    ) -> Result<(), RpcError> {
        use milagre_owner_store::chat_host::Notice;
        let taken = core.host.take_notices();
        core.notices.extend(taken);
        core.notices.retain(|notice| {
            !matches!(notice, Notice::Broadcast { project } | Notice::ProjectReady { project } if project == path)
        });
        self.publish_chat_notices(core, publication)?;
        let state = core.host.states.whole_state(path).map_err(store)?;
        let version = Self::chat_version(core, path, &state);
        publication.emit(
            "project:state",
            json!({"path": path, "state": state, "version": version, "epoch": self.epoch}),
        )?;
        Ok(())
    }

    /// updateProject (then editProject's flush when `flush`): a changed state is sent to every client.
    pub(super) fn edit(
        &self,
        core: &mut Core,
        path: &Path,
        chats: &[i64],
        flush: bool,
        publication: &Publication<'_>,
        change: impl FnOnce(&ProjectState) -> Result<Option<ProjectState>, StoreError>,
    ) -> Result<bool, RpcError> {
        let (_, changed) = core
            .host
            .states
            .try_update(path, Some(chats), true, change)
            .map_err(store)?;
        if changed {
            self.broadcast(core, path, publication)?;
        }
        if flush {
            core.host.states.flush(Some(path)).map_err(store)?;
        }
        Ok(changed)
    }

    /// ChatHost.cancelLimitResume: drops a pending continuation and stops automatic resume of the limited turn.
    pub(super) fn cancel_limit_resume(
        &self,
        core: &mut Core,
        path: &Path,
        id: i64,
        expected: Option<&str>,
        publication: &Publication<'_>,
    ) -> Result<bool, RpcError> {
        let state = self.state(core, path, &path.to_string_lossy())?;
        let session = &state["sessions"][id.to_string()];
        let wanted = match expected {
            Some(send) => session["limitResume"]["sendId"].as_str() == Some(send),
            None => {
                jsjson::truthy(session.get("limitResume"))
                    || (jsjson::truthy(session.get("limitTurn"))
                        && session["limitTurn"].get("automatic") != Some(&Value::Bool(false)))
            }
        };
        if !wanted {
            return Ok(false);
        }
        self.admit_chat_project(core, &path.to_string_lossy())?;
        let (_, changed) = core
            .host
            .states
            .try_update(path, Some(&[]), true, |latest| {
                let Some(Value::Object(session)) =
                    latest.sessions().and_then(|s| s.get(&id.to_string()))
                else {
                    return Ok(None);
                };
                if expected
                    .is_some_and(|send| session["limitResume"]["sendId"].as_str() != Some(send))
                {
                    return Ok(None);
                }
                let turn = session.get("limitTurn").filter(|t| jsjson::truthy(Some(t)));
                if !jsjson::truthy(session.get("limitResume"))
                    && turn.is_none_or(|t| t.get("automatic") == Some(&Value::Bool(false)))
                {
                    return Ok(None);
                }
                let mut next = session.clone();
                next.shift_remove("limitResume");
                if let Some(turn) = turn {
                    let mut turn = crate::settings::spread(turn);
                    turn.insert("automatic".into(), json!(false));
                    next.insert("limitTurn".into(), Value::Object(turn));
                }
                Ok(Some(milagre_owner_store::agent_runs::with_session(
                    latest, id, next,
                )))
            })
            .map_err(store)?;
        if changed {
            core.host.states.flush(Some(path)).map_err(store)?;
            self.broadcast(core, path, publication)?;
        }
        Ok(changed)
    }

    /// chat-fork.cjs forkChat: a new Chat with the messages up to `messageId`, then a fork divider.
    pub(super) fn fork(
        &self,
        core: &mut Core,
        path: &Path,
        chat: &str,
        id: i64,
        options: Option<&Value>,
        publication: &Publication<'_>,
    ) -> RpcResult {
        let message_id = options
            .and_then(|o| o.as_object())
            .and_then(|o| o.get("messageId"))
            .filter(|m| !m.is_null() && !jsjson::is_undefined(m));
        let operation = options
            .and_then(|o| o.as_object())
            .and_then(|o| o.get("operationId"))
            .filter(|o| jsjson::truthy(Some(o)))
            .cloned();
        let picked_message = match message_id {
            None => None,
            Some(value) => Some(
                positive(Some(value))
                    .ok_or_else(|| failed("Choose an existing message to fork from."))?,
            ),
        };
        let busy = core.host.is_busy(chat);
        let mut forked = Value::Null;
        core.host
            .states
            .try_update(path, Some(&[id]), true, |latest| {
                if let Some(operation) = &operation {
                    let existing =
                        latest
                            .sessions()
                            .into_iter()
                            .flat_map(|s| s.values())
                            .find(|s| {
                                s["localMcpOperations"]
                                    .as_array()
                                    .is_some_and(|ops| ops.contains(operation))
                            });
                    if let Some(existing) = existing {
                        forked = existing["id"].clone();
                        return Ok(None);
                    }
                }
                let session = latest
                    .sessions()
                    .and_then(|s| s.get(&id.to_string()))
                    .filter(|s| jsjson::truthy(Some(s)))
                    .cloned()
                    .ok_or_else(|| invalid("That chat is no longer in the project."))?;
                if jsjson::truthy(session.get("formerWorktree")) {
                    return Err(invalid("This Chat's Worktree is unavailable."));
                }
                if jsjson::truthy(session.get("archived")) {
                    return Err(invalid("This Chat is archived."));
                }
                let worktree = if jsjson::truthy(session.get("workspacePath")) {
                    json!({"path": session["workspacePath"]})
                } else {
                    let key = jsjson::property_key(session.get("worktree_id"));
                    latest
                        .get("worktrees")
                        .and_then(|w| w.get(&key))
                        .cloned()
                        .unwrap_or(Value::Null)
                };
                if !jsjson::truthy(Some(&worktree)) {
                    return Err(invalid("That worktree is no longer in the project."));
                }
                if jsjson::truthy(session.get("readOnlyReason")) {
                    return Err(invalid(js_text(&session["readOnlyReason"])));
                }
                if jsjson::truthy(latest.get("adoptionPending"))
                    || jsjson::truthy(latest.get("releasedAt"))
                {
                    return Err(invalid(
                        "This Link is changing Chat mode or has returned to separate Chats.",
                    ));
                }
                if jsjson::truthy(worktree.get("sharedChat")) {
                    return Err(invalid(
                        "This Worktree belongs to a shared Link Chat. Open its Link instead.",
                    ));
                }
                let all: Vec<&Value> = latest
                    .message_list()
                    .iter()
                    .map(|m| m.value())
                    .filter(|m| of_chat(m, id))
                    .collect();
                let picked = match picked_message {
                    None => all.clone(),
                    Some(message) => {
                        let index = all
                            .iter()
                            .position(|m| {
                                m.get("id").and_then(Value::as_f64) == Some(message as f64)
                            })
                            .ok_or_else(|| invalid("That message is no longer in the chat."))?;
                        all[..=index].to_vec()
                    }
                };
                let at_head = !picked.is_empty() && picked.len() == all.len() && !busy;
                let new_id = latest
                    .get("next_id")
                    .and_then(Value::as_f64)
                    .unwrap_or(f64::NAN);
                let mut next = new_id + 1.0;
                let mut messages = latest.message_list().to_vec();
                for item in picked {
                    let mut copy = item.as_object().cloned().unwrap_or_default();
                    copy.shift_remove("clientMessageId");
                    copy.shift_remove("operationId");
                    copy.insert("id".into(), js_number(next));
                    copy.insert("session_id".into(), js_number(new_id));
                    next += 1.0;
                    messages.push(ProjectStates::message(Value::Object(copy)));
                }
                let title = [session.get("title"), session.get("generatedTitle")]
                    .into_iter()
                    .flatten()
                    .find(|t| jsjson::truthy(Some(t)))
                    .cloned()
                    .unwrap_or(json!("Chat"));
                let mut context = json!({"kind": "chat-fork", "from": chat, "title": title});
                if let Some(message) = picked_message {
                    context["messageId"] = json!(message);
                }
                messages.push(ProjectStates::message(json!({
                    "id": js_number(next),
                    "session_id": js_number(new_id),
                    "role": "assistant",
                    "body": "",
                    "context": context,
                })));
                next += 1.0;
                let provider = last_turn_provider(latest, id, &session);
                let mut fork = Map::new();
                fork.insert("id".into(), js_number(new_id));
                if let Some(operation) = &operation {
                    fork.insert("localMcpOperations".into(), json!([operation]));
                }
                if let Some(worktree) = session
                    .get("worktree_id")
                    .filter(|w| !jsjson::is_undefined(w))
                {
                    fork.insert("worktree_id".into(), worktree.clone());
                }
                if jsjson::truthy(session.get("workspacePath")) {
                    fork.insert("workspacePath".into(), session["workspacePath"].clone());
                }
                if jsjson::truthy(session.get("worktrees")) {
                    fork.insert("worktrees".into(), session["worktrees"].clone());
                }
                if let Some(agent) = session.get("agent_name") {
                    fork.insert("agent_name".into(), agent.clone());
                }
                fork.insert("status".into(), json!("Created"));
                if let Some(provider) = provider.filter(|p| jsjson::truthy(Some(p))) {
                    fork.insert("provider".into(), provider);
                }
                if jsjson::truthy(session.get("permissionMode")) {
                    fork.insert("permissionMode".into(), session["permissionMode"].clone());
                }
                fork.insert("title".into(), json!(format!("{} (fork)", js_text(&title))));
                if jsjson::truthy(session.get("plan")) && at_head {
                    fork.insert("plan".into(), session["plan"].clone());
                }
                let mut from = json!({"sessionId": id});
                if let Some(message) = picked_message {
                    from["messageId"] = json!(message);
                }
                fork.insert("forkedFrom".into(), from);
                forked = js_number(new_id);
                let mut sessions = latest.sessions().cloned().unwrap_or_default();
                sessions.insert(
                    jsjson::property_key(Some(&js_number(new_id))),
                    Value::Object(fork),
                );
                Ok(Some(
                    latest
                        .with_field("next_id", js_number(next))
                        .with_field("sessions", Value::Object(sessions))
                        .with_messages(messages),
                ))
            })
            .map_err(store)?;
        core.host.states.flush(Some(path)).map_err(store)?;
        self.broadcast(core, path, publication)?;
        Ok(json!({"sessionId": forked}))
    }

    /// delegations.detach for a Chat with no open Delegation here: un-nests a Subchat and saves Delegations.
    fn detach(
        &self,
        core: &mut Core,
        project: &str,
        id: i64,
        publication: &Publication<'_>,
    ) -> RpcResult {
        let files = &core.settings.files;
        let data = match files.read("delegations.json") {
            Ok(bytes) => jsjson::parse_bytes(&bytes).unwrap_or(Value::Null),
            Err(error) if error.code == "ENOENT" => Value::Null,
            Err(error) => return Err(error),
        };
        let list = |name: &str| {
            data.get(name)
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
        };
        let (delegations, negotiations, grants) =
            (list("delegations"), list("negotiations"), list("grants"));
        if delegations
            .iter()
            .any(|d| matches!(d["status"].as_str(), Some("queued" | "running")))
            || negotiations.iter().any(|n| n["status"] == "running")
        {
            return Err(store(milagre_owner_store::chat_host::gate(
                "Detaching while Delegations are open",
            )));
        }
        let path = PathBuf::from(project);
        let chat = format!("{project}#{id}");
        let mut unnested = false;
        if let (true, Some(child)) = (core.loaded.contains_key(&path), session_of_key(&chat)) {
            let state = self.state(core, &path, project)?;
            if state["sessions"]
                .get(child.to_string())
                .and_then(|s| s.get("parent"))
                .is_some_and(|p| !jsjson::is_undefined(p))
            {
                self.admit_chat_project(core, project)?;
                unnested = self.edit(core, &path, &[], false, publication, |latest| {
                    let Some(Value::Object(session)) =
                        latest.sessions().and_then(|s| s.get(&child.to_string()))
                    else {
                        return Ok(None);
                    };
                    if !session.contains_key("parent") {
                        return Ok(None);
                    }
                    let mut session = session.clone();
                    session.shift_remove("parent");
                    Ok(Some(milagre_owner_store::agent_runs::with_session(
                        latest, child, session,
                    )))
                })?;
            }
        }
        if !unnested {
            return Err(failed(
                "That Chat isn't nested under this one and has no open Delegation from it.",
            ));
        }
        let keep = |items: Vec<Value>| -> Vec<Value> {
            let start = items.len().saturating_sub(KEEP);
            items.into_iter().skip(start).collect()
        };
        let saved = json!({
            "delegations": keep(delegations),
            "negotiations": keep(negotiations),
            "grants": grants,
        });
        publication.emit(
            "linked:changed",
            json!({"delegations": [], "negotiations": [], "receiveOnly": []}),
        )?;
        core.settings.files.write(
            "delegations.json",
            crate::settings::pretty(&saved, 0).as_bytes(),
            false,
        )?;
        Ok(json!("Detached. It lists as a Chat of its own now."))
    }

    /// The account scopes (accounts-wiring accountScopes): registered Projects, then Links.
    fn account_scope(&self, core: &mut Core, key: Option<&Value>) -> Result<String, RpcError> {
        let key = match key {
            None | Some(Value::Null) => return Err(failed("Choose a Project or Link.")),
            Some(key) if jsjson::is_undefined(key) => {
                return Err(failed("Choose a Project or Link."))
            }
            Some(Value::String(key)) if !key.is_empty() => key.clone(),
            _ => return Err(failed("Choose a valid Project or Link.")),
        };
        Self::scope_gate(core)?;
        let snapshot = self.registry.snapshot().map_err(failed)?;
        let registered = snapshot.value()["projects"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|p| p["path"].as_str() == Some(&key));
        let linked = snapshot.value()["projectGroups"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|group| {
                scopes::scope_key(&json!({"kind": "link", "linkId": group["id"]})).ok()
            })
            .any(|link| link == key);
        if registered || linked {
            return Ok(key);
        }
        if self.is_chats_home(&key) && self.chats_home.exists() {
            return Err(store(milagre_owner_store::chat_host::gate(
                "Accounts for Chats without a Project",
            )));
        }
        Err(failed(
            "Project or Link is no longer available. Refresh and choose another.",
        ))
    }

    fn scope_gate(core: &Core) -> Result<(), RpcError> {
        if core.settings.files.value("project-registry.json")["scanned"] != Value::Bool(true) {
            return Err(store(milagre_owner_store::chat_host::gate(
                "Discovering Projects for account scopes",
            )));
        }
        Ok(())
    }

    /// accounts-wiring assignAccount: pending continuations on that provider end first, then the scope's account.
    /// A scope this owner can't validate yet is refused before anything changes.
    fn assign_account(
        &self,
        core: &mut Core,
        key: &Value,
        provider: &Value,
        id: &Value,
        publication: &Publication<'_>,
    ) -> RpcResult {
        Self::scope_gate(core)?;
        if let Some(project) = key
            .as_str()
            .filter(|k| core.loaded.contains_key(Path::new(k)))
        {
            let path = PathBuf::from(project);
            let state = self.state(core, &path, project)?;
            let ids: Vec<i64> = state["sessions"]
                .as_object()
                .into_iter()
                .flat_map(|s| s.values())
                .filter(|s| {
                    s["limitTurn"].get("provider") == Some(provider)
                        || s["limitResume"].get("provider") == Some(provider)
                })
                .filter_map(|s| safe_integer(s.get("id")))
                .collect();
            for id in ids {
                self.cancel_limit_resume(core, &path, id, None, publication)?;
            }
        }
        let scope = self.account_scope(core, Some(key))?;
        let snapshot = {
            let core = &mut *core;
            core.accounts
                .assign(&core.settings.files, &scope, provider, id)?
        };
        publication.emit("accounts:changed", json!({}))?;
        Ok(snapshot)
    }

    /// limit-switch.cjs switchTo without a token: the Project's account, then the limited turn continues on it.
    fn limit_switch(
        &self,
        core: &mut Core,
        project: &str,
        session: Option<&Value>,
        provider: Option<&Value>,
        account: &Value,
        publication: &Publication<'_>,
    ) -> RpcResult {
        let provider = provider.cloned().unwrap_or_else(jsjson::undefined);
        let plan = self.continuation(core, project, session)?;
        let snapshot =
            self.assign_account(core, &json!(project), &provider, account, publication)?;
        let entry = snapshot["providers"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|g| g["provider"] == provider)
            .and_then(|g| g["accounts"].as_array())
            .into_iter()
            .flatten()
            .find(|a| &a["id"] == account);
        let label = entry
            .and_then(|a| {
                [a.get("email"), a.get("label")]
                    .into_iter()
                    .flatten()
                    .find(|v| jsjson::truthy(Some(v)))
                    .cloned()
            })
            .unwrap_or(json!("another account"));
        let continued = match plan {
            Some(plan) => {
                self.continue_after_limit(core, project, plan, &provider, &label, publication)?
            }
            None => false,
        };
        Ok(json!({"continued": continued, "label": label}))
    }

    /// chat-host.cjs continueAfterLimit's turn, decided before anything is written: `None` when Node continues
    /// nothing, a refusal for a turn this owner can't send yet.
    fn continuation(
        &self,
        core: &mut Core,
        project: &str,
        session: Option<&Value>,
    ) -> Result<Option<Continuation>, RpcError> {
        let Some(id) = milagre_owner_store::message_store::chat_number(session) else {
            return Ok(None);
        };
        let path = PathBuf::from(project);
        let state = self.state(core, &path, project)?;
        let saved = state["sessions"]
            .get(id.to_string())
            .cloned()
            .unwrap_or(Value::Null);
        let chat = format!("{project}#{id}");
        if !jsjson::truthy(Some(&saved)) || core.host.is_busy(&chat) {
            return Ok(None);
        }
        let native = jsjson::truthy(saved.get("native_session_id"));
        let (turn, prompt) = match core.host.turn_settings(&chat) {
            Some(turn) if native => (turn, json!(LIMIT_PROMPT)),
            Some(_) => {
                return Err(store(milagre_owner_store::chat_host::gate(
                    "Continuing a limited turn without its agent session",
                )))
            }
            None => match saved["limitTurn"]
                .get("turn")
                .filter(|t| jsjson::truthy(Some(t)))
            {
                None => return Ok(None),
                Some(turn) => {
                    let mut turn = crate::settings::spread(turn);
                    let prompt = turn
                        .shift_remove("prompt")
                        .unwrap_or_else(jsjson::undefined);
                    let plain = turn
                        .keys()
                        .all(|key| SAVED_TURN_FIELDS.contains(&key.as_str()));
                    let last = last_turn_provider(&ProjectState::from_value(&state), id, &saved);
                    if !plain
                        || !turn.get("provider").is_some_and(Value::is_string)
                        || turn.get("provider") != last.as_ref()
                    {
                        return Err(store(milagre_owner_store::chat_host::gate(
                            "Continuing a limited turn saved with routing, guards or another provider",
                        )));
                    }
                    (
                        Value::Object(turn),
                        if native { json!(LIMIT_PROMPT) } else { prompt },
                    )
                }
            },
        };
        Ok(Some(Continuation { id, turn, prompt }))
    }

    fn continue_after_limit(
        &self,
        core: &mut Core,
        project: &str,
        plan: Continuation,
        provider: &Value,
        label: &Value,
        publication: &Publication<'_>,
    ) -> Result<bool, RpcError> {
        let Continuation {
            id,
            mut turn,
            prompt,
        } = plan;
        let context = json!({"kind": "account-switch", "provider": provider, "label": label});
        let fields = turn.as_object_mut().expect("turn settings");
        fields.insert("projectPath".into(), json!(project));
        fields.insert("sessionId".into(), json!(id));
        fields.insert(
            "body".into(),
            json!(format!(
                "Switched to {} after the usage limit",
                js_text(label)
            )),
        );
        fields.insert("context".into(), context);
        fields.insert("prompt".into(), prompt);
        fields.insert("images".into(), json!([]));
        fields.insert("files".into(), json!([]));
        let request = jsjson::strip_undefined(&turn);
        self.admit_chat_project(core, project)?;
        let sent = core.host.send(&request).map_err(store);
        self.publish_chat_notices(core, publication)?;
        sent?;
        Ok(true)
    }
}

/// What Node's stopChat and retireChat change outside the Project state and this owner doesn't yet: a running
/// Negotiation the Chat is in (ended by delegations.cjs stop), and for a deleted Chat its Heartbeats (completed),
/// Designs (`artifacts/<hash>/`) and page comments (`page-comments/<hash>.json`). Refused before any write.
pub(super) fn retire_gate(core: &Core, chat: &str, deleting: bool) -> Result<(), RpcError> {
    let files = &core.settings.files;
    let negotiations = files.value("delegations.json");
    if negotiations["negotiations"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|n| {
            n["status"] == "running"
                && n["chats"]
                    .as_array()
                    .is_some_and(|chats| chats.iter().any(|c| c == chat))
        })
    {
        return Err(store(milagre_owner_store::chat_host::gate(
            "Stopping a Chat in a running Negotiation",
        )));
    }
    if !deleting {
        return Ok(());
    }
    let routines = files.value("routines.json");
    let heartbeat = routines["routines"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|r| {
            r["target"]["kind"] == "chat"
                && r["target"]["chatId"] == chat
                && !jsjson::truthy(r.get("completedAt"))
        });
    if heartbeat || (routines.is_null() && !files.missing("routines.json")) {
        return Err(store(milagre_owner_store::chat_host::gate(
            "Deleting a Chat with a Heartbeat",
        )));
    }
    use sha2::Digest;
    let hash = &hex::encode(sha2::Sha256::digest(chat.as_bytes()))[..32];
    let kept = [
        files.path("artifacts").join(hash),
        files.path("page-comments").join(format!("{hash}.json")),
    ];
    if kept
        .iter()
        .any(|path| !matches!(std::fs::symlink_metadata(path), Err(e) if e.kind() == std::io::ErrorKind::NotFound))
    {
        return Err(store(milagre_owner_store::chat_host::gate(
            "Deleting a Chat's Designs and page comments",
        )));
    }
    Ok(())
}

/// handoff.mjs lastTurnProvider.
fn last_turn_provider(state: &ProjectState, id: i64, session: &Value) -> Option<Value> {
    let messages: Vec<&Value> = state
        .message_list()
        .iter()
        .map(|m| m.value())
        .filter(|m| of_chat(m, id))
        .collect();
    let divider = messages.iter().rev().find(|m| {
        m["context"]["kind"] == "handoff" && m["context"].get("status") != Some(&json!("failed"))
    });
    divider
        .and_then(|d| d["context"]["to"].get("provider"))
        .filter(|p| !p.is_null() && !jsjson::is_undefined(p))
        .or_else(|| session.get("provider"))
        .cloned()
}

fn js_text(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        other if jsjson::is_undefined(other) => "undefined".into(),
        other => jsjson::property_key(Some(other)),
    }
}

fn js_number(number: f64) -> Value {
    if number.fract() == 0.0 && number.abs() <= MAX_SAFE {
        json!(number as i64)
    } else {
        serde_json::Number::from_f64(number).map_or(Value::Null, Value::Number)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn background_work_reads_a_missing_or_null_provider_as_claude() {
        let work = json!({"subagents": [{"id": "a", "background": true, "status": "running"}], "backgroundTasks": [{"id": "t"}]});
        for provider in [None, Some(Value::Null), Some(json!("claude"))] {
            let mut session = work.clone();
            if let Some(provider) = provider {
                session["provider"] = provider;
            }
            assert_eq!(background_work(&session), 2, "{session}");
        }
        for provider in [json!("codex"), json!(5)] {
            let mut session = work.clone();
            session["provider"] = provider;
            assert_eq!(background_work(&session), 0, "{session}");
        }
    }
}
