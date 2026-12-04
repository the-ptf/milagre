//! checkpoint-runtime.cjs `registerCheckpoints`: the `checkpoint:*` commands, a checkpoint before each new task and
//! its end capture when the turn ends.
use super::*;
use crate::checkpoints::{Guard, Store};
use milagre_owner_store::agent_runs::{chat_key, project_of_key};
use milagre_owner_wire::Publication;

pub const METHODS: &[&str] = &[
    "checkpoint:list",
    "checkpoint:preview",
    "checkpoint:restore",
    "checkpoint:rewind",
];

fn key_text(value: &Value) -> Option<String> {
    match value {
        Value::String(text) => Some(text.clone()),
        Value::Number(number) => Some(number.to_string()),
        _ => None,
    }
}

/// A store failure as Node's command error: a file-system error keeps its errno as the code.
fn checkpoint_error(message: String) -> RpcError {
    let code = message
        .split_once(": ")
        .map(|(code, _)| code)
        .filter(|code| {
            code.len() > 1 && code.starts_with('E') && code.bytes().all(|b| b.is_ascii_uppercase())
        });
    match code {
        Some(code) => RpcError::new(code, message.clone()),
        None => failed(message),
    }
}

impl Profile {
    /// ChatHost `beforeTask`: the Chat's Worktree as it is before the task starts.
    pub(super) fn checkpoint_hook(&self) -> milagre_owner_store::chat_host::BeforeTask {
        let store = self.checkpoints.clone();
        Box::new(move |request| {
            let Some(chat) = request["chatId"].as_str() else {
                return;
            };
            let Some(root) = request["cwd"].as_str() else {
                eprintln!("Checkpoint start capture failed: The Chat has no Worktree");
                return;
            };
            if let Err(error) = locked(&store).begin(
                chat,
                &[root.to_string()],
                request.get("permissionMode"),
                request.get("messageId"),
                request.get("body"),
            ) {
                eprintln!("Checkpoint start capture failed: {error}");
            }
        })
    }

    /// runtime.cjs `publishAgentEvent`: a turn's end closes its checkpoint, before a message queued behind it begins
    /// its own (Node's checkpoint queue runs them in that order).
    pub(super) fn checkpoint_turn_ended(&self) -> milagre_owner_store::chat_host::TurnEnded {
        let store = self.checkpoints.clone();
        Box::new(move |chat| {
            if let Err(error) = locked(&store).finish(chat) {
                eprintln!("Checkpoint end capture failed: {error}");
            }
        })
    }

    /// `rootsFor(chatId)`: the Worktree an open Project's Chat works in.
    fn checkpoint_roots(
        &self,
        core: &mut Core,
        chat: Option<&Value>,
    ) -> Result<Vec<String>, RpcError> {
        let chat = match chat {
            Some(Value::String(chat)) => chat,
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
        };
        let refused = || failed("Open an existing Chat to use checkpoints");
        let project = project_of_key(chat);
        let session = chat
            .rsplit_once('#')
            .map(|(_, id)| id)
            .filter(|id| !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit()))
            .and_then(|id| id.parse::<i64>().ok())
            .filter(|id| *id < (1 << 53))
            .ok_or_else(refused)?;
        if project.is_empty() || !core.loaded.contains_key(Path::new(project)) {
            return Err(refused());
        }
        self.admit_chat_project(core, project)?;
        let state = core.host.states.get(Path::new(project)).map_err(store)?;
        let Some(found) = state.rest["sessions"].get(session.to_string()) else {
            return Err(failed("Chat no longer exists"));
        };
        let path = key_text(&found["worktree_id"])
            .and_then(|id| state.rest["worktrees"].get(&id))
            .and_then(|worktree| worktree["path"].as_str());
        match path {
            Some(path) => Ok(vec![path.to_string()]),
            None => Err(failed("The Chat has no Worktree")),
        }
    }

    /// runtime.cjs `assertWritable` before a restore: canvas-chat-mode.cjs refuses a read-only shared Chat and a Link
    /// changing Chat mode. The Worktree checks need Links, which this owner doesn't serve.
    fn assert_writable(core: &mut Core, chat: &str) -> Result<(), RpcError> {
        let project = project_of_key(chat);
        let state = core.host.states.get(Path::new(project)).map_err(store)?;
        let session = chat
            .rsplit_once('#')
            .and_then(|(_, id)| state.rest["sessions"].get(id));
        if let Some(reason) = session.and_then(|session| session.get("readOnlyReason")) {
            if jsjson::truthy(Some(reason)) {
                return Err(failed(match reason {
                    Value::String(reason) => reason.clone(),
                    other => other.to_string(),
                }));
            }
        }
        if jsjson::truthy(state.rest.get("adoptionPending"))
            || jsjson::truthy(state.rest.get("releasedAt"))
        {
            return Err(failed(
                "This Link is changing Chat mode or has returned to separate Chats.",
            ));
        }
        Ok(())
    }

    /// `assertIdle`: the folders a running Chat works in.
    fn busy_roots(core: &mut Core) -> Vec<String> {
        let mut busy = Vec::new();
        for project in core.host.states.projects() {
            let Ok(state) = core.host.states.get(&project) else {
                continue;
            };
            let text = project.display().to_string();
            for session in state.rest["sessions"]
                .as_object()
                .into_iter()
                .flat_map(|s| s.values())
            {
                if !core.host.is_busy(&chat_key(&text, &session["id"])) {
                    continue;
                }
                match session["worktrees"].as_array() {
                    Some(members) => busy.extend(
                        members
                            .iter()
                            .filter_map(|m| m["worktreePath"].as_str().map(str::to_string)),
                    ),
                    None => busy.extend(
                        key_text(&session["worktree_id"])
                            .and_then(|id| state.rest["worktrees"][id]["path"].as_str())
                            .map(str::to_string),
                    ),
                }
            }
        }
        busy
    }

    pub(super) fn checkpoint_command(
        &self,
        core: &mut Core,
        method: &str,
        args: &[Value],
        publication: &Publication<'_>,
    ) -> RpcResult {
        let request = match args.first() {
            None => json!({}),
            Some(Value::Null) => {
                return Err(failed("Cannot read properties of null (reading 'chatId')"))
            }
            Some(request) => request.clone(),
        };
        if method == "checkpoint:rewind" {
            let message = request["messageId"]
                .as_i64()
                .filter(|m| m.abs() < (1 << 53))
                .ok_or_else(|| failed("Choose a message of this Chat"))?;
            let roots = self.checkpoint_roots(core, request.get("chatId"))?;
            let guard = Guard {
                roots: Ok(roots.clone()),
                busy: Self::busy_roots(core),
            };
            let chat = request["chatId"].as_str().unwrap_or("");
            return locked(&self.checkpoints)
                .rewind(chat, message, &roots, &guard)
                .map_err(checkpoint_error);
        }
        let roots = self.checkpoint_roots(core, request.get("chatId"))?;
        let chat = request["chatId"].as_str().unwrap_or("").to_string();
        let guard = Guard {
            roots: Ok(roots),
            busy: Self::busy_roots(core),
        };
        let mut checkpoints = locked(&self.checkpoints);
        match method {
            "checkpoint:list" => checkpoints.list(&chat).map_err(checkpoint_error),
            "checkpoint:preview" => checkpoints
                .preview(&chat, &request["id"], &guard)
                .map_err(checkpoint_error),
            _ => {
                Self::assert_writable(core, &chat)?;
                let result = checkpoints
                    .restore(&chat, &request, &guard)
                    .map_err(checkpoint_error)?;
                drop(checkpoints);
                self.note_restore(core, &chat, &result, publication)?;
                Ok(result)
            }
        }
    }

    /// The `checkpoint-restore` note a restore that wrote files leaves in the Chat.
    fn note_restore(
        &self,
        core: &mut Core,
        chat: &str,
        result: &Value,
        publication: &Publication<'_>,
    ) -> Result<(), RpcError> {
        let restored = result["restored"].as_i64().unwrap_or(0);
        if restored <= 0 || !jsjson::truthy(result.get("recoveryId")) {
            return Ok(());
        }
        let redo = result["redo"] == true;
        let body = format!(
            "{} {restored} {}",
            if redo { "Redid" } else { "Undid" },
            if restored == 1 { "file" } else { "files" }
        );
        let context = json!({
            "kind": "checkpoint-restore",
            "checkpointId": result["checkpointId"],
            "recoveryId": result["recoveryId"],
            "restored": restored,
            "kept": result["kept"],
            "redo": redo,
        });
        if let Err(error) = core.host.add_note(chat, &body, context) {
            eprintln!("Checkpoint note failed: {error}");
        }
        let files = format!(
            "{restored} {}",
            if restored == 1 { "file" } else { "files" }
        );
        let what = if redo {
            format!("redid this Chat's changes to {files} with Redo (putting back what Undo changes had undone)")
        } else {
            format!("undid this Chat's changes to {files} with Undo changes")
        };
        core.sessions.tell(
            chat,
            format!("<milagre_note>The user {what}. Re-read files before editing.</milagre_note>"),
        );
        self.publish_chat_notices(core, publication)
    }
}

pub(super) fn new_store(data_dir: &Path) -> Arc<Mutex<Store>> {
    Arc::new(Mutex::new(Store::new(data_dir.join("checkpoints"))))
}
