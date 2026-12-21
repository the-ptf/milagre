//! A Chat's agent tools through Node's shared dispatcher (runtime.cjs `command:list`, `command:describe`,
//! `command:run` over command-dispatcher.cjs and linked-worktrees.cjs `forChat(chatId).tools`): the tools in
//! `agent_tools.json`, generated from Node's own definitions by tests/agent-tool-contract.cjs.
use super::lifecycle::{chat_parts, retire_gate};
use super::*;
use milagre_owner_store::agent_runs::{project_of_key, session_of_key, with_session};
use milagre_owner_store::tool_results::fit_tool_result;
use milagre_owner_wire::Publication;
use std::sync::OnceLock;

pub(super) const METHODS: &[&str] = &["command:list", "command:describe", "command:run"];

struct Contract {
    tools: Vec<Value>,
    parsing: Map<String, Value>,
}

fn contract() -> &'static Contract {
    static CONTRACT: OnceLock<Contract> = OnceLock::new();
    CONTRACT.get_or_init(|| {
        let value: Value =
            serde_json::from_str(include_str!("../agent_tools.json")).expect("agent tool contract");
        Contract {
            tools: value["tools"].as_array().cloned().unwrap_or_default(),
            parsing: value["parsing"].as_object().cloned().unwrap_or_default(),
        }
    })
}

/// A tool's failure: the text its caller gets with `isError`, or the approval card it waits on.
enum ToolError {
    Failed(String),
    Waits,
}

impl From<RpcError> for ToolError {
    fn from(error: RpcError) -> Self {
        Self::Failed(error.message)
    }
}

impl From<String> for ToolError {
    fn from(message: String) -> Self {
        Self::Failed(message)
    }
}

impl From<&str> for ToolError {
    fn from(message: &str) -> Self {
        Self::Failed(message.into())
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

fn count_of(input: &Value, key: &str, fallback: usize) -> usize {
    input[key]
        .as_f64()
        .map_or(fallback, |count| count.max(0.0) as usize)
}

/// Items by id, highest first.
fn newest<'a>(
    items: impl Iterator<Item = &'a Value>,
    show: impl Fn(&Value) -> Map<String, Value>,
) -> Vec<Value> {
    let mut items: Vec<&Value> = items.collect();
    let id = |item: &Value| item["id"].as_f64().unwrap_or_default();
    items.sort_by(|a, b| id(b).total_cmp(&id(a)));
    items
        .into_iter()
        .map(|item| Value::Object(show(item)))
        .collect()
}

/// local-mcp-tools.cjs newestChats and newestWorktrees: one page, with a count of what follows it.
fn page(key: &str, all: Vec<Value>, offset: usize, limit: usize) -> Value {
    let rest = all.len().saturating_sub(offset.saturating_add(limit));
    let mut out = Map::new();
    out.insert(
        key.into(),
        Value::Array(all.into_iter().skip(offset).take(limit).collect()),
    );
    if rest > 0 {
        out.insert("more".into(), json!(rest));
    }
    Value::Object(out)
}

#[path = "approvals.rs"]
mod approvals;
pub(crate) use approvals::Replay;
#[path = "linked.rs"]
mod linked;
#[path = "management.rs"]
mod management;
#[path = "operations.rs"]
mod operations;
#[path = "progress.rs"]
mod progress;
#[path = "scope.rs"]
mod scope;
#[path = "start.rs"]
mod start;
#[path = "steering.rs"]
mod steering;
use progress::*;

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
                Err(ToolError::Failed(unavailable()))
            }
            Ok(_) => {
                let input = present(request.get("input"))
                    .filter(|input| !input.is_null())
                    .cloned()
                    .unwrap_or_else(|| json!({}));
                milagre_tools::schema::parse(&contract().parsing[name], &input)
                    .map_err(ToolError::Failed)
                    .and_then(|input| self.run_tool(core, &chat, name, &input, publication))
                    .and_then(|text| self.still_active(core, &path, id, name).map(|()| text))
            }
        };
        let (text, error) = match outcome {
            Ok(text) => (text, false),
            Err(ToolError::Failed(text)) => (text, true),
            Err(ToolError::Waits) => (String::new(), true),
        };
        let text = fit_tool_result(name, text);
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
            "linked_overview"
                | "read_linked_chat"
                | "linked_git"
                | "read_linked_file"
                | "search_linked_files"
                | "tasks_read"
                | "tasks_set"
                | "task_update"
                | "phase_set"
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
            "linked_overview" => self.linked_overview(core, chat, publication),
            "read_linked_chat" => self.read_linked_chat(core, chat, input, publication),
            "linked_git" => self.linked_git(core, chat, input, publication),
            "read_linked_file" => self.read_linked_file(core, chat, input, publication),
            "search_linked_files" => self.search_linked_files(core, chat, input, publication),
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
                let plan = self.update_plan(core, chat, publication, |plan| match name {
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
                })?;
                Ok(match name {
                    "tasks_set" => crate::chat_plan::format_plan(Some(&plan)),
                    "task_update" => crate::chat_plan::format_task(
                        Some(&plan),
                        input["id"].as_str().unwrap_or_default(),
                    ),
                    _ => format!(
                        "Phase: {}",
                        crate::chat_plan::current_phase(Some(&plan)).unwrap_or("null")
                    ),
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
                let all = newest(worktrees.values(), |worktree| {
                    picked(worktree, &["id", "name", "path", "base"])
                });
                text(page(
                    "worktrees",
                    all,
                    count_of(input, "offset", 0),
                    count_of(input, "limit", 50),
                ))
            }
            "chat_list" => {
                let state = self.tool_project(core, project, publication)?;
                let empty = Map::new();
                let sessions = state["sessions"].as_object().unwrap_or(&empty);
                let runs = core.host.runs();
                let wanted = present(input.get("worktreeId"));
                let archived = input["archived"].as_bool().unwrap_or(false);
                let shown = sessions.values().filter(|session| {
                    let here = wanted.is_none_or(|wanted| {
                        session
                            .get("worktree_id")
                            .is_some_and(|id| jsjson::strict_equals(id, wanted))
                    });
                    here && (archived || !jsjson::truthy(session.get("archived")))
                });
                let all = newest(shown, |session| {
                    let key = format!("{project}#{}", jsjson::property_key(session.get("id")));
                    progress(&key, session, runs.get(&key))
                });
                text(page("chats", all, 0, count_of(input, "limit", 50)))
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
            "chat_set_mode" => text(self.set_chat_mode(core, chat, input, publication)?),
            "chat_respond" => text(self.respond(core, chat, input, publication)?),
            "chat_start" => {
                let result = self.operation(
                    core,
                    chat,
                    name,
                    input,
                    publication,
                    |profile, core, operation| {
                        profile.start_chat(core, chat, input, operation, publication)
                    },
                )?;
                text(result)
            }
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
            "chat_fork" => {
                let result = self.operation(
                    core,
                    chat,
                    name,
                    input,
                    publication,
                    |profile, core, operation| {
                        let (_, target, _) = profile.tool_chat(core, input, publication)?;
                        let key = input["chatId"].as_str().unwrap_or_default();
                        let mut options = json!({"operationId": operation});
                        if let Some(message) = present(input.get("messageId")) {
                            options["messageId"] = message.clone();
                        }
                        let path = profile.existing_chat(core, key, "forking it")?;
                        let forked = profile.fork(
                            core,
                            &path,
                            key,
                            target,
                            Some(&options),
                            publication,
                        )?;
                        Ok(json!({"chatId": format!("{project}#{}", jsjson::to_string(&forked["sessionId"]))}))
                    },
                )?;
                text(result)
            }
            other => Err(format!("Command unavailable for this caller: {other}").into()),
        }
    }
}
