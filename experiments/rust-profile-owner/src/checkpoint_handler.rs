//! checkpoint-runtime.cjs `registerCheckpoints`: the `checkpoint:*` commands, a checkpoint before each new task and
//! its end capture when the turn ends. The store's work runs on its serial queue (checkpoint_queue.rs), off the
//! profile lock: a send waits for its start capture without holding it, and its turn starts once the capture is done.
use super::*;
use crate::checkpoint_queue::{Gate, Opens, Queue};
use crate::checkpoints::{Guard, Store};
use crate::sessions::{Gates, Sessions};
use milagre_owner_store::agent_runs::{chat_key, project_of_key};
use milagre_owner_wire::Publication;
use std::cell::RefCell;

pub const METHODS: &[&str] = &[
    "checkpoint:list",
    "checkpoint:preview",
    "checkpoint:restore",
    "checkpoint:rewind",
];

thread_local! {
    /// The start captures asked for by the command running on this thread, which it waits for before it answers.
    static CAPTURES: RefCell<Vec<Arc<Gate>>> = const { RefCell::new(Vec::new()) };
}

type Job = Box<dyn FnOnce(&mut Store) -> Result<Value, String> + Send>;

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
    /// ChatHost `beforeTask`: the Chat's Worktree as it is before the task starts, captured on the checkpoint queue.
    /// The task's turn waits for the capture (`gates`), and so does the command that asked for it.
    pub(super) fn checkpoint_hook(
        &self,
        gates: Gates,
    ) -> milagre_owner_store::chat_host::BeforeTask {
        let queue = self.checkpoints.clone();
        Box::new(move |request| {
            let Some(chat) = request["chatId"].as_str().map(str::to_string) else {
                return;
            };
            let gate = Arc::new(Gate::default());
            Sessions::wait_for(&gates, &chat, gate.clone());
            CAPTURES.with(|captures| captures.borrow_mut().push(gate.clone()));
            let root = request["cwd"].as_str().map(str::to_string);
            let field = |name: &str| request.get(name).cloned();
            let (mode, message, body) =
                (field("permissionMode"), field("messageId"), field("body"));
            queue.submit(move |store| {
                let _opens = Opens(gate);
                let Some(root) = root else {
                    eprintln!("Checkpoint start capture failed: The Chat has no Worktree");
                    return;
                };
                if let Err(error) = store.begin(
                    &chat,
                    &[root],
                    mode.as_ref(),
                    message.as_ref(),
                    body.as_ref(),
                ) {
                    eprintln!("Checkpoint start capture failed: {error}");
                }
            });
        })
    }

    /// runtime.cjs `publishAgentEvent`: a turn's end closes its checkpoint, before a message queued behind it begins
    /// its own (both go through the checkpoint queue in that order).
    pub(super) fn checkpoint_turn_ended(&self) -> milagre_owner_store::chat_host::TurnEnded {
        let queue = self.checkpoints.clone();
        Box::new(move |chat| {
            let chat = chat.to_string();
            queue.submit(move |store| {
                if let Err(error) = store.finish(&chat) {
                    eprintln!("Checkpoint end capture failed: {error}");
                }
            });
        })
    }

    /// runtime.cjs `publishAgentEvent`: an aborted usage-limit continuation's message is gone, and so is its checkpoint.
    pub(super) fn discard_aborted_checkpoint(&self, chat: &str, event: &Value) {
        if !milagre_owner_store::jsjson::truthy(event.get("limitResumeAborted")) {
            return;
        }
        let (chat, message) = (
            chat.to_string(),
            event
                .get("messageId")
                .cloned()
                .unwrap_or_else(milagre_owner_store::jsjson::undefined),
        );
        self.checkpoints.submit(move |store| {
            if let Err(error) = store.discard(&chat, &message) {
                eprintln!(
                    "Milagre couldn't discard a cancelled continuation's checkpoint: {error}"
                );
            }
        });
    }

    /// After a command: waits, off the profile lock, for the start captures it asked for, then starts their turns, so
    /// it answers once its turn started, as Node's send does after awaiting `beforeTask`.
    pub(super) fn settle_starts(&self, context: &ClientContext) {
        let captures = CAPTURES.with(|captures| std::mem::take(&mut *captures.borrow_mut()));
        if captures.is_empty() {
            return;
        }
        for gate in &captures {
            gate.wait();
        }
        let _ = context.events.transaction(|publication| {
            self.check_owned()?;
            let mut core = locked(&self.core);
            if core.closed {
                return Ok(());
            }
            core.sessions.start_ready();
            for error in core.host.pump() {
                eprintln!("profile ChatHost pump: {error}");
            }
            self.publish_chat_notices(&mut core, publication)
        });
        Self::forget_captures();
    }

    /// The pump's own captures (a queued message it started) start with a later pump; nothing waits for them here.
    pub(super) fn forget_captures() {
        CAPTURES.with(|captures| captures.borrow_mut().clear());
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

    /// A `checkpoint:*` command: checked and its Chat's folders read under the profile lock, the store's work done on
    /// the checkpoint queue without it (after every capture asked for before), then a restore's note under the lock.
    pub(super) fn checkpoint_invoke(
        &self,
        method: &str,
        args: &[Value],
        context: &ClientContext,
    ) -> RpcResult {
        let (job, restored) = context.events.transaction(|publication| {
            self.check_owned()?;
            let mut core = locked(&self.core);
            if core.closed {
                return Err(RpcError::new("CLOSING", "The daemon is closing"));
            }
            Self::check_chat_projects(&mut core);
            self.publish_chat_notices(&mut core, publication)?;
            core.host.states.advance(now_ms());
            self.checkpoint_job(&mut core, method, args)
        })?;
        let result = self
            .checkpoints
            .run(job)
            .unwrap_or_else(|| Err("Checkpoint work failed".into()))
            .map_err(checkpoint_error)?;
        if let Some(chat) = restored {
            context.events.transaction(|publication| {
                self.check_owned()?;
                let mut core = locked(&self.core);
                if core.closed {
                    return Ok(());
                }
                self.note_restore(&mut core, &chat, &result, publication)
            })?;
        }
        Ok(result)
    }

    /// What a command asks of the store, and the Chat a restore notes.
    fn checkpoint_job(
        &self,
        core: &mut Core,
        method: &str,
        args: &[Value],
    ) -> Result<(Job, Option<String>), RpcError> {
        let request = match args.first() {
            None => json!({}),
            Some(Value::Null) => {
                return Err(failed("Cannot read properties of null (reading 'chatId')"))
            }
            Some(request) => request.clone(),
        };
        let message = if method == "checkpoint:rewind" {
            Some(
                request["messageId"]
                    .as_i64()
                    .filter(|m| m.abs() < (1 << 53))
                    .ok_or_else(|| failed("Choose a message of this Chat"))?,
            )
        } else {
            None
        };
        let roots = self.checkpoint_roots(core, request.get("chatId"))?;
        let chat = request["chatId"].as_str().unwrap_or("").to_string();
        let guard = Guard {
            roots: Ok(roots.clone()),
            busy: Self::busy_roots(core),
        };
        let job: Job = match (method, message) {
            (_, Some(message)) => {
                Box::new(move |store| store.rewind(&chat, message, &roots, &guard))
            }
            ("checkpoint:list", _) => Box::new(move |store| store.list(&chat)),
            ("checkpoint:preview", _) => {
                Box::new(move |store| store.preview(&chat, &request["id"], &guard))
            }
            _ => {
                Self::assert_writable(core, &chat)?;
                let noted = chat.clone();
                return Ok((
                    Box::new(move |store| store.restore(&chat, &request, &guard)),
                    Some(noted),
                ));
            }
        };
        Ok((job, None))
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

pub(super) fn new_store(data_dir: &Path) -> Arc<Queue> {
    Queue::new(Store::new(data_dir.join("checkpoints")))
}
