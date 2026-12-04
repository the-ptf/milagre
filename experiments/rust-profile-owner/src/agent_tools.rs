//! A Chat's agent tools through Node's shared dispatcher (runtime.cjs `command:list`, `command:describe`,
//! `command:run` over command-dispatcher.cjs and linked-worktrees.cjs `forChat(chatId).tools`): the tools in
//! `agent_tools.json`, generated from Node's own definitions by tests/agent-tool-contract.cjs.
use super::lifecycle::{background_work, chat_parts, retire_gate};
use super::*;
use milagre_owner_store::agent_runs::{project_of_key, session_of_key, with_session};
use milagre_owner_wire::Publication;
use std::sync::OnceLock;

pub(super) const METHODS: &[&str] = &["command:list", "command:describe", "command:run"];

const OUTSIDE: &str = "Project is outside scope until opened in Milagre (or registered with project_add); its canonical path is required";
const WAITS_ON_THE_USER: &str = "This Subchat is waiting on the user, so only they can";

struct Contract {
    tools: Vec<Value>,
    parsing: Map<String, Value>,
}

fn contract() -> &'static Contract {
    static CONTRACT: OnceLock<Contract> = OnceLock::new();
    CONTRACT.get_or_init(|| {
        let value: Value =
            serde_json::from_str(include_str!("agent_tools.json")).expect("agent tool contract");
        Contract {
            tools: value["tools"].as_array().cloned().unwrap_or_default(),
            parsing: value["parsing"].as_object().cloned().unwrap_or_default(),
        }
    })
}

/// A tool's failure: the text its caller gets with `isError`.
struct ToolError(String);

impl From<RpcError> for ToolError {
    fn from(error: RpcError) -> Self {
        Self(error.message)
    }
}

impl From<String> for ToolError {
    fn from(message: String) -> Self {
        Self(message)
    }
}

impl From<&str> for ToolError {
    fn from(message: &str) -> Self {
        Self(message.into())
    }
}

type Tool<T = String> = Result<T, ToolError>;

fn present(value: Option<&Value>) -> Option<&Value> {
    value.filter(|value| !jsjson::is_undefined(value))
}

fn picked(source: &Value, fields: &[&str]) -> Map<String, Value> {
    let mut out = Map::new();
    for field in fields {
        if let Some(value) = present(source.get(*field)) {
            out.insert((*field).into(), value.clone());
        }
    }
    out
}

fn count(run: Option<&Value>, key: &str) -> usize {
    run.and_then(|run| run[key].as_array()).map_or(0, Vec::len)
}

fn active_advisors(session: &Value) -> impl Iterator<Item = &Value> {
    session["subagents"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|agent| {
            agent["source"] == "milagre-advisor"
                && matches!(
                    agent["status"].as_str(),
                    Some("initializing" | "running" | "waiting")
                )
        })
}

/// shared/chat-activity.mjs chatActivity: the activity and how much background work goes on.
fn chat_activity(session: &Value, run: Option<&Value>) -> (&'static str, usize) {
    let work = background_work(session) + active_advisors(session).count();
    let asks = active_advisors(session).any(|agent| {
        agent["approvals"]
            .as_array()
            .is_some_and(|list| !list.is_empty())
    });
    let running = run.is_some() || asks;
    let waiting = count(run, "approvals") > 0 || count(run, "questions") > 0 || asks;
    let activity = if running && waiting {
        "waiting"
    } else if running {
        "working"
    } else if session["summary"]["lastOutcome"] == "failed" {
        "failed"
    } else if work > 0 {
        "background"
    } else {
        "idle"
    };
    (activity, work)
}

fn title_of(session: &Value) -> Value {
    ["title", "generatedTitle"]
        .into_iter()
        .find(|key| jsjson::truthy(session.get(*key)))
        .map_or_else(|| json!("Chat"), |key| session[key].clone())
}

/// local-mcp-host.cjs progress.
fn progress(chat: &str, session: &Value, run: Option<&Value>) -> Map<String, Value> {
    let (activity, background) = chat_activity(session, run);
    let mut out = Map::new();
    out.insert("chatId".into(), json!(chat));
    if let Some(id) = present(session.get("id")) {
        out.insert("id".into(), id.clone());
    }
    if let Some(worktree) = present(session.get("worktree_id")) {
        out.insert("worktreeId".into(), worktree.clone());
    }
    out.insert("title".into(), title_of(session));
    out.insert(
        "archived".into(),
        json!(jsjson::truthy(session.get("archived"))),
    );
    if let Some(provider) = present(session.get("provider")) {
        out.insert("provider".into(), provider.clone());
    }
    if run.is_some() {
        out.insert("status".into(), json!("running"));
    } else if let Some(status) = present(session.get("status")) {
        out.insert("status".into(), status.clone());
    }
    out.insert("activity".into(), json!(activity));
    out.insert("backgroundWork".into(), json!(background));
    out.insert("approvals".into(), json!(count(run, "approvals")));
    out.insert("questions".into(), json!(count(run, "questions")));
    out.insert(
        "queued".into(),
        json!(session["queued"].as_array().map_or(0, Vec::len)),
    );
    out
}

/// local-mcp-host.cjs pending.
fn pending(run: Option<&Value>) -> Map<String, Value> {
    let approvals: Vec<Value> = run
        .and_then(|run| run["approvals"].as_array())
        .into_iter()
        .flatten()
        .map(|approval| {
            let mut item = picked(approval, &["requestId", "kind", "tool", "title"]);
            for key in ["description", "command", "cwd"] {
                if jsjson::truthy(approval.get(key)) {
                    item.insert(key.into(), approval[key].clone());
                }
            }
            if approval["files"]
                .as_array()
                .is_some_and(|files| !files.is_empty())
            {
                item.insert("files".into(), approval["files"].clone());
            }
            if jsjson::truthy(approval.get("reason")) {
                item.insert("reason".into(), approval["reason"].clone());
            }
            Value::Object(item)
        })
        .collect();
    let mut out = Map::new();
    out.insert("approvals".into(), Value::Array(approvals));
    out.insert(
        "questions".into(),
        run.and_then(|run| present(run.get("questions")))
            .filter(|questions| !questions.is_null())
            .cloned()
            .unwrap_or_else(|| json!([])),
    );
    out
}

/// shared/queued-messages.mjs queueStatus.
fn queue_status(count: usize, held: bool, running: bool) -> &'static str {
    match (held, running, count) {
        (true, _, _) => "on hold since the last turn stopped",
        (false, true, 1) => "sends when this turn ends",
        (false, true, _) => "each sends in its own turn, in order, after this one",
        (false, false, _) => "starting next",
    }
}

/// local-mcp-store.cjs privateJson read: `{}` for a missing file.
fn private_json(core: &Core, name: &str) -> Tool<Value> {
    match core.settings.files.read(name) {
        Ok(bytes) => jsjson::parse_bytes(&bytes).map_err(ToolError),
        Err(error) if error.code == "ENOENT" => Ok(json!({})),
        Err(error) => Err(error.into()),
    }
}

/// local-mcp-operations.cjs canonical: objects with their keys sorted (by UTF-16 code units, as Array.sort does).
fn canonical(value: &Value) -> Value {
    match value {
        Value::Array(items) => Value::Array(items.iter().map(canonical).collect()),
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
            Value::Object(
                keys.into_iter()
                    .map(|key| (key.clone(), canonical(&map[key])))
                    .collect(),
            )
        }
        other => other.clone(),
    }
}

/// shared/subchat-escalation.mjs ancestorChats.
fn ancestors(sessions: &Value, id: i64) -> Vec<Value> {
    let mut seen = vec![json!(id)];
    let mut chain = Vec::new();
    let mut parent = present(sessions[id.to_string()].get("parent")).cloned();
    while let Some(current) = parent {
        if seen.contains(&current) {
            break;
        }
        seen.push(current.clone());
        chain.push(current.clone());
        let key = jsjson::property_key(Some(&current));
        parent = present(sessions.get(&key).and_then(|session| session.get("parent"))).cloned();
    }
    chain
}

impl Profile {
    pub(super) fn agent_command(
        &self,
        core: &mut Core,
        method: &str,
        args: &[Value],
        publication: &Publication<'_>,
    ) -> RpcResult {
        let request = args.first().cloned().unwrap_or(Value::Null);
        let (path, id) = self.command_chat(core, request.get("chatId"))?;
        let chat = format!("{}#{id}", path.display());
        let state = self.state(core, &path, &path.to_string_lossy())?;
        let archived = jsjson::truthy(state["sessions"][id.to_string()].get("archived"));
        let tools = || -> Result<&'static [Value], RpcError> {
            if archived {
                return Err(failed("Chat is unavailable or archived"));
            }
            Ok(&contract().tools)
        };
        if method == "command:list" {
            return Ok(Value::Array(tools()?.to_vec()));
        }
        let name = request
            .get("name")
            .and_then(Value::as_str)
            .filter(|name| !name.is_empty())
            .ok_or_else(|| failed("A command name is required"))?;
        let unavailable = || format!("Command unavailable for this caller: {name}");
        if method == "command:describe" {
            return tools()?
                .iter()
                .find(|tool| tool["name"] == name)
                .cloned()
                .ok_or_else(|| failed(unavailable()));
        }
        let outcome = match tools() {
            Err(error) => Err(ToolError::from(error)),
            Ok(tools) if !tools.iter().any(|tool| tool["name"] == name) => {
                Err(ToolError(unavailable()))
            }
            Ok(_) => {
                let input = present(request.get("input"))
                    .filter(|input| !input.is_null())
                    .cloned()
                    .unwrap_or_else(|| json!({}));
                milagre_tools::schema::parse(&contract().parsing[name], &input)
                    .map_err(ToolError)
                    .and_then(|input| self.run_tool(core, &chat, name, &input, publication))
                    .and_then(|text| self.still_active(core, &path, id, name).map(|()| text))
            }
        };
        let (text, error) = match outcome {
            Ok(text) => (text, false),
            Err(ToolError(text)) => (text, true),
        };
        Ok(json!({"text": text, "images": [], "isError": error}))
    }

    /// runtime.cjs existingChat("using commands"): a Chat of a Project open here.
    fn command_chat(
        &self,
        core: &mut Core,
        chat: Option<&Value>,
    ) -> Result<(PathBuf, i64), RpcError> {
        let refused = || failed("Open an existing Chat before using commands.");
        match chat {
            Some(Value::String(_)) => {}
            None => {
                return Err(failed(
                    "Cannot read properties of undefined (reading 'lastIndexOf')",
                ))
            }
            Some(Value::Null) => {
                return Err(failed(
                    "Cannot read properties of null (reading 'lastIndexOf')",
                ))
            }
            Some(_) => return Err(failed("key.lastIndexOf is not a function")),
        }
        let (project, id) = chat.and_then(chat_parts).ok_or_else(refused)?;
        let path = PathBuf::from(&project);
        if !core
            .loaded
            .get_key_value(&path)
            .is_some_and(|(key, _)| key.as_os_str() == project.as_str())
        {
            return Err(refused());
        }
        let state = self.state(core, &path, &project)?;
        if !jsjson::truthy(state["sessions"].get(id.to_string())) {
            return Err(refused());
        }
        Ok((path, id))
    }

    /// local-mcp-registry.cjs: a management tool checks its caller's Chat again once it has run.
    fn still_active(&self, core: &mut Core, path: &Path, id: i64, name: &str) -> Tool<()> {
        if matches!(
            name,
            "linked_overview" | "tasks_read" | "tasks_set" | "task_update" | "phase_set"
        ) {
            return Ok(());
        }
        let state = self.state(core, path, &path.to_string_lossy())?;
        let session = state["sessions"].get(id.to_string());
        if !jsjson::truthy(session) || jsjson::truthy(session.and_then(|s| s.get("archived"))) {
            return Err("Chat is unavailable or archived".into());
        }
        Ok(())
    }

    fn run_tool(
        &self,
        core: &mut Core,
        chat: &str,
        name: &str,
        input: &Value,
        publication: &Publication<'_>,
    ) -> Tool {
        if let Some(project) = input.get("projectPath").and_then(Value::as_str) {
            self.permit(core, chat, project)?;
        }
        let project = input["projectPath"].as_str().unwrap_or_default();
        let text = |value: Value| Ok(jsjson::to_string(&value));
        match name {
            "linked_overview" => self.linked_overview(chat),
            "tasks_read" => {
                let own = project_of_key(chat);
                let state = self.state(core, Path::new(own), own)?;
                let id = session_of_key(chat).unwrap_or_default();
                Ok(crate::chat_plan::format_plan(
                    state["sessions"][id.to_string()].get("plan"),
                ))
            }
            "tasks_set" | "task_update" | "phase_set" => {
                let now = now_ms();
                self.update_plan(core, chat, publication, |plan| match name {
                    "tasks_set" => crate::chat_plan::set_tasks(
                        plan,
                        input["tasks"].as_array().map_or(&[], Vec::as_slice),
                        now,
                    ),
                    "task_update" => crate::chat_plan::update_task(plan, input, now),
                    _ => Ok(crate::chat_plan::set_phase(
                        plan,
                        input["phase"].as_str().unwrap_or_default(),
                        now,
                    )),
                })
            }
            "project_list" => {
                let scope = self.scope_paths(core, chat)?;
                let projects = self
                    .listed_projects()?
                    .into_iter()
                    .map(|entry| {
                        let mut item = picked(&entry, &["id", "path", "name"]);
                        let path = entry["path"].as_str().unwrap_or_default();
                        item.insert(
                            "inScope".into(),
                            json!(scope.iter().any(|known| known == path)),
                        );
                        Value::Object(item)
                    })
                    .collect();
                text(Value::Array(projects))
            }
            "worktree_list" => {
                let state = self.tool_project(core, project, publication)?;
                let empty = Map::new();
                let worktrees = state["worktrees"].as_object().unwrap_or(&empty);
                text(Value::Array(
                    jsjson::js_entries(worktrees)
                        .into_iter()
                        .map(|(_, worktree)| {
                            Value::Object(picked(worktree, &["id", "name", "path", "base"]))
                        })
                        .collect(),
                ))
            }
            "chat_list" => {
                let state = self.tool_project(core, project, publication)?;
                let empty = Map::new();
                let sessions = state["sessions"].as_object().unwrap_or(&empty);
                let runs = core.host.runs();
                let wanted = present(input.get("worktreeId"));
                text(Value::Array(
                    jsjson::js_entries(sessions)
                        .into_iter()
                        .filter(|(_, session)| {
                            wanted.is_none_or(|wanted| {
                                session
                                    .get("worktree_id")
                                    .is_some_and(|id| jsjson::strict_equals(id, wanted))
                            })
                        })
                        .map(|(_, session)| {
                            let key =
                                format!("{project}#{}", jsjson::property_key(session.get("id")));
                            Value::Object(progress(&key, session, runs.get(&key)))
                        })
                        .collect(),
                ))
            }
            "chat_read" => {
                let (_, target, session) = self.tool_chat(core, input, publication)?;
                let key = input["chatId"].as_str().unwrap_or_default();
                let run = core.host.runs().get(key).cloned();
                let mut out = progress(key, &session, run.as_ref());
                out.extend(pending(run.as_ref()));
                if let Some(queued) = session["queued"].as_array().filter(|q| !q.is_empty()) {
                    let status = queue_status(
                        queued.len(),
                        jsjson::truthy(session.get("queueHeld")),
                        run.is_some(),
                    );
                    let messages: Vec<Value> = queued
                        .iter()
                        .map(|entry| {
                            Value::Object(picked(
                                entry,
                                &["id", "body", "provider", "model", "queuedAt"],
                            ))
                        })
                        .collect();
                    out.insert(
                        "queue".into(),
                        json!({"status": status, "messages": messages}),
                    );
                }
                let all = self.chat_messages_of(core, project, target)?;
                let limit = input["limit"].as_u64().unwrap_or(30) as usize;
                let messages = all[all.len().saturating_sub(limit)..]
                    .iter()
                    .map(|message| Value::Object(picked(message, &["id", "role", "body"])))
                    .collect();
                out.insert("messages".into(), Value::Array(messages));
                text(Value::Object(out))
            }
            "chat_search" => {
                let state = self.tool_project(core, project, publication)?;
                let found = self.search_project(core, project, input)?;
                text(Value::Array(
                    found
                        .as_array()
                        .into_iter()
                        .flatten()
                        .map(|hit| {
                            let chat_key = jsjson::property_key(hit["message"].get("session_id"));
                            let session = &state["sessions"][&chat_key];
                            let mut item = json!({
                                "chatId": format!("{project}#{chat_key}"),
                                "title": title_of(session),
                                "messageId": hit["message"]["id"],
                                "snippet": hit["snippet"],
                            });
                            if jsjson::truthy(session.get("archived")) {
                                item["archived"] = json!(true);
                            }
                            item
                        })
                        .collect(),
                ))
            }
            "chat_stop" => {
                let (state, target, _) = self.tool_chat(core, input, publication)?;
                let key = input["chatId"].as_str().unwrap_or_default().to_owned();
                self.assert_not_waiting(core, &state, chat, &key, target, "stop")?;
                let running = core.host.runs().contains_key(&key);
                retire_gate(core, &key, false)?;
                self.admit_chat_project(core, project)?;
                self.cancel_limit_resume(core, Path::new(project), target, None, publication)?;
                if core.host.is_busy(&key) {
                    core.host.interrupt(&key).map_err(store)?;
                    self.publish_chat_notices(core, publication)?;
                }
                text(json!({"chatId": key, "stopped": running}))
            }
            "chat_update" => self.update_chat(core, input, publication),
            "chat_create" => {
                let result = self.operation(
                    core,
                    chat,
                    name,
                    input,
                    publication,
                    |profile, core, operation| {
                        profile.tool_project(core, project, publication)?;
                        profile.admit_chat_project(core, project)?;
                        let made = core
                            .host
                            .empty_chat(Path::new(project), &input["worktreeId"], Some(operation))
                            .map_err(store);
                        profile.publish_chat_notices(core, publication)?;
                        Ok(json!({"chatId": format!("{project}#{}", made?)}))
                    },
                )?;
                text(result)
            }
            other => Err(format!("Command unavailable for this caller: {other}").into()),
        }
    }

    /// local-mcp-operations.cjs run for the Chat's agent (connection `agent:<chat>`): a request id runs its change
    /// once, and a retry with the same arguments gets the first result back.
    fn operation(
        &self,
        core: &mut Core,
        chat: &str,
        name: &str,
        input: &Value,
        publication: &Publication<'_>,
        execute: impl FnOnce(&Self, &mut Core, &str) -> Tool<Value>,
    ) -> Tool<Value> {
        use sha2::Digest;
        let hash = |text: String| hex::encode(sha2::Sha256::digest(text.as_bytes()));
        let requested = input["requestId"].as_str().unwrap_or_default();
        let mut args = input.as_object().cloned().unwrap_or_default();
        args.shift_remove("requestId");
        let id = hash(jsjson::to_string(&json!([
            format!("agent:{chat}"),
            requested
        ])));
        let fingerprint = hash(jsjson::to_string(&canonical(
            &json!({"operation": name, "input": args}),
        )));
        const FILE: &str = "local-mcp/operations.json";
        let records = private_json(core, FILE)?;
        let save = |core: &Core, record: Value| -> Tool<()> {
            let mut next = records.as_object().cloned().unwrap_or_default();
            next.insert(id.clone(), record);
            core.settings
                .files
                .save(FILE, &Value::Object(next), true)
                .map_err(ToolError::from)
        };
        let previous = present(records.get(&id)).filter(|record| !record.is_null());
        if previous.is_some_and(|record| record["fingerprint"] != fingerprint.as_str()) {
            return Err("requestId was already used with different arguments".into());
        }
        if let Some(record) = previous.filter(|record| record["status"] == "complete") {
            return Ok(record["result"].clone());
        }
        if previous.is_some() {
            let project = input["projectPath"].as_str().unwrap_or_default();
            let state = self.tool_project(core, project, publication)?;
            let found = jsjson::js_entries(state["sessions"].as_object().unwrap_or(&Map::new()))
                .into_iter()
                .find(|(_, session)| {
                    session["localMcpOperations"]
                        .as_array()
                        .is_some_and(|ids| ids.iter().any(|known| known == id.as_str()))
                })
                .map(|(_, session)| {
                    json!({"chatId": format!("{project}#{}", jsjson::property_key(session.get("id")))})
                });
            let Some(result) = found.filter(|_| name == "chat_create") else {
                return Err("Operation outcome is uncertain. Inspect progress in Milagre before taking further action; this request was not replayed.".into());
            };
            save(
                core,
                json!({"fingerprint": fingerprint, "status": "complete", "result": result}),
            )?;
            return Ok(result);
        }
        save(
            core,
            json!({"fingerprint": fingerprint, "status": "pending"}),
        )?;
        let result = execute(self, core, &id)?;
        save(
            core,
            json!({"fingerprint": fingerprint, "status": "complete", "result": result}),
        )?;
        Ok(result)
    }

    /// local-mcp.cjs agentScope: the Chat's own Project and the Projects granted to it.
    fn scope_paths(&self, core: &Core, chat: &str) -> Tool<Vec<String>> {
        let mut paths = vec![project_of_key(chat).to_owned()];
        let grants = private_json(core, "local-mcp/chat-grants.json")?;
        for granted in grants[chat].as_array().into_iter().flatten() {
            if let Some(path) = granted
                .as_str()
                .filter(|path| !paths.iter().any(|known| known == path))
            {
                paths.push(path.to_owned());
            }
        }
        Ok(paths)
    }

    /// local-mcp-wiring.cjs projects(): the registered Projects without the Chats home.
    fn listed_projects(&self) -> Result<Vec<Value>, RpcError> {
        let snapshot = self.registry.snapshot().map_err(failed)?;
        Ok(snapshot.value()["projects"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|entry| !self.is_chats_home(entry["path"].as_str().unwrap_or_default()))
            .cloned()
            .collect())
    }

    /// local-mcp-tools.cjs reachProject for the Chat's own agent.
    fn permit(&self, core: &mut Core, chat: &str, project: &str) -> Tool<()> {
        let in_scope = self
            .scope_paths(core, chat)?
            .iter()
            .any(|path| path == project);
        self.validate_project(project)?;
        if in_scope || self.caller_mode(core, chat) == "full" {
            return Ok(());
        }
        Err("Asking the user to let this Chat reach another Project isn't supported by the Rust owner yet.".into())
    }

    /// local-mcp-host.cjs validateProject.
    fn validate_project(&self, project: &str) -> Tool<()> {
        let registered = self
            .listed_projects()?
            .iter()
            .any(|entry| entry["path"] == project);
        match std::fs::canonicalize(project) {
            Ok(real) if registered && real.as_os_str() == project => Ok(()),
            _ => Err(OUTSIDE.into()),
        }
    }

    /// local-mcp-host.cjs callerMode: the caller's latest turn settings, else its saved mode.
    fn caller_mode(&self, core: &mut Core, chat: &str) -> &'static str {
        let latest = core
            .host
            .turn_settings(chat)
            .and_then(|settings| present(settings.get("permissionMode")).cloned());
        let mode = latest.or_else(|| {
            let project = project_of_key(chat);
            let id = session_of_key(chat)?;
            let state = self.state(core, Path::new(project), project).ok()?;
            present(state["sessions"][id.to_string()].get("permissionMode")).cloned()
        });
        match mode.as_ref().and_then(Value::as_str) {
            Some("auto") => "auto",
            Some("full") => "full",
            _ => "ask",
        }
    }

    /// local-mcp-host.cjs project: readProject's state.
    fn tool_project(
        &self,
        core: &mut Core,
        project: &str,
        publication: &Publication<'_>,
    ) -> Tool<Value> {
        self.validate_project(project)?;
        let read = self.project_read(core, &[json!(project)], publication)?;
        Ok(read["state"].clone())
    }

    /// local-mcp-host.cjs chat: the state, id and session `chatId` names in `projectPath`.
    fn tool_chat(
        &self,
        core: &mut Core,
        input: &Value,
        publication: &Publication<'_>,
    ) -> Tool<(Value, i64, Value)> {
        let project = input["projectPath"].as_str().unwrap_or_default();
        let key = input["chatId"].as_str().unwrap_or_default();
        let id = session_of_key(key)
            .filter(|id| id.unsigned_abs() <= 9_007_199_254_740_991)
            .filter(|_| project_of_key(key) == project)
            .ok_or("Chat is outside this Project's scope")?;
        let state = self.tool_project(core, project, publication)?;
        let session = state["sessions"]
            .get(id.to_string())
            .filter(|session| jsjson::truthy(Some(session)))
            .cloned()
            .ok_or("Chat is unavailable")?;
        Ok((state, id, session))
    }

    /// local-mcp-host.cjs assertNotWaiting: an ancestor's agent can't act for a Subchat that waits on the user.
    fn assert_not_waiting(
        &self,
        core: &Core,
        state: &Value,
        caller: &str,
        key: &str,
        target: i64,
        action: &str,
    ) -> Tool<()> {
        let ancestor = project_of_key(caller) == project_of_key(key)
            && session_of_key(caller)
                .is_some_and(|id| ancestors(&state["sessions"], target).contains(&json!(id)));
        let run = core.host.runs().get(key);
        if ancestor && (count(run, "approvals") > 0 || count(run, "questions") > 0) {
            return Err(format!("{WAITS_ON_THE_USER} {action} it. Tell them instead.").into());
        }
        Ok(())
    }

    /// scopeStates.chatMessages(projectPath, [id]).
    fn chat_messages_of(&self, core: &mut Core, project: &str, id: i64) -> Tool<Vec<Value>> {
        if core
            .loaded
            .get(Path::new(project))
            .is_some_and(|loaded| loaded.unsaved.is_some())
        {
            return Ok(Vec::new());
        }
        let key = Path::new(project);
        core.host.states.assert_owned(key).map_err(store)?;
        let state = core.host.states.load(key, &[id]).map_err(store)?;
        Ok(state
            .message_list()
            .iter()
            .map(|message| message.value())
            .filter(|message| message.get("session_id").and_then(Value::as_f64) == Some(id as f64))
            .cloned()
            .collect())
    }

    /// projects.cjs chat:search with `{ limit, archived }`.
    fn search_project(&self, core: &mut Core, project: &str, input: &Value) -> Tool<Value> {
        if core
            .loaded
            .get(Path::new(project))
            .is_some_and(|loaded| loaded.unsaved.is_some())
        {
            return Ok(json!([]));
        }
        core.host
            .states
            .assert_owned(Path::new(project))
            .map_err(store)?;
        let options = json!({"limit": input["limit"], "archived": input["archived"]});
        Ok(core
            .host
            .states
            .call(
                "chat:search",
                &[json!(project), input["query"].clone(), options],
            )
            .map_err(store)?)
    }

    /// ChatHost.updatePlan, answered with chat-plan-tools.cjs formatPlan.
    fn update_plan(
        &self,
        core: &mut Core,
        chat: &str,
        publication: &Publication<'_>,
        change: impl FnOnce(Option<&Value>) -> Result<Value, String>,
    ) -> Tool {
        self.admit_chat_project(core, project_of_key(chat))?;
        let plan = core.host.update_plan(chat, change).map_err(store);
        self.publish_chat_notices(core, publication)?;
        Ok(crate::chat_plan::format_plan(Some(&plan?)))
    }

    /// local-mcp-host.cjs updateChat: a new title, or archived as chat-lifecycle.cjs patchChat archives.
    fn update_chat(&self, core: &mut Core, input: &Value, publication: &Publication<'_>) -> Tool {
        let (_, target, _) = self.tool_chat(core, input, publication)?;
        let key = input["chatId"].as_str().unwrap_or_default().to_owned();
        let title = input["title"]
            .as_str()
            .map(|title| milagre_tools::schema::js_trim(title).to_owned());
        let archived = input["archived"].as_bool();
        if title.is_none() && archived.is_none() {
            return Err("Give a title, archived, or both.".into());
        }
        if archived == Some(true) && core.host.runs().contains_key(&key) {
            return Err("Stop the Chat before archiving it.".into());
        }
        let path = PathBuf::from(input["projectPath"].as_str().unwrap_or_default());
        self.admit_chat_project(core, &path.to_string_lossy())?;
        let mut patch: Vec<(&str, Value)> = Vec::new();
        if let Some(title) = &title {
            patch.push(("title", json!(title)));
        }
        match archived {
            Some(true) => patch.extend([("archived", json!(true)), ("snoozed_until", Value::Null)]),
            Some(false) => patch.extend([
                ("archived", json!(false)),
                ("done_at", Value::Null),
                ("snoozed_until", Value::Null),
            ]),
            None => {}
        }
        if archived == Some(true) {
            retire_gate(core, &key, false)?;
            if self.has_heartbeat(core, &key) {
                return Err(store(milagre_owner_store::chat_host::gate(
                    "Archiving a Chat with a Heartbeat",
                ))
                .into());
            }
            self.cancel_limit_resume(core, &path, target, None, publication)?;
            core.sessions.close(&key).map_err(failed)?;
        }
        self.edit(core, &path, &[], true, publication, |state| {
            let Some(Value::Object(session)) =
                state.sessions().and_then(|s| s.get(&target.to_string()))
            else {
                return Ok(None);
            };
            let mut next = session.clone();
            for (field, value) in &patch {
                if jsjson::truthy(Some(value)) {
                    next.insert((*field).into(), value.clone());
                } else {
                    next.shift_remove(*field);
                }
            }
            Ok((&next != session).then(|| with_session(state, target, next)))
        })?;
        let mut out = json!({"chatId": key});
        if let Some(title) = title {
            out["title"] = json!(title);
        }
        if let Some(archived) = archived {
            out["archived"] = json!(archived);
        }
        Ok(jsjson::to_string(&out))
    }

    /// A Heartbeat on the Chat that archiving ends (routines.cjs chatArchived), which this owner doesn't write yet.
    fn has_heartbeat(&self, core: &Core, chat: &str) -> bool {
        let files = &core.settings.files;
        let routines = files.value("routines.json");
        let live = routines["routines"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|routine| {
                routine["target"]["kind"] == "chat"
                    && routine["target"]["chatId"] == chat
                    && !jsjson::truthy(routine.get("completedAt"))
            });
        live || (routines.is_null() && !files.missing("routines.json"))
    }

    /// linked-tools.cjs overview for a Chat no Link reaches.
    fn linked_overview(&self, chat: &str) -> Tool {
        let snapshot = self.registry.snapshot().map_err(failed)?;
        let project = project_of_key(chat);
        let own = snapshot.value()["projects"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|entry| entry["path"] == project)
            .map(|entry| entry["id"].clone());
        let linked = own.is_some_and(|id| {
            snapshot.value()["links"]
                .as_array()
                .into_iter()
                .flatten()
                .any(|link| link["a"]["project_id"] == id || link["b"]["project_id"] == id)
        });
        if linked {
            return Err("Linked Worktrees aren't served by the Rust owner yet.".into());
        }
        Ok("No Worktrees are linked to this Chat.".into())
    }
}
