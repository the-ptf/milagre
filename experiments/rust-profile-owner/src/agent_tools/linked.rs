//! What a Project Chat's Worktree reaches through canvas Links (linked-worktrees.cjs `sides`) and the reads there
//! (linked-tools.cjs createLinkedReads, linked-summary.cjs buildLinkedSummary).
use super::*;
use milagre_owner_store::handover::{chat_title_text, neutralize_tags, provider_name};
use std::process::{Command, Stdio};

const MAX_OUTPUT: usize = 40_000;
const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
const DEFAULT_MESSAGES: i64 = 30;
const PER_WORKTREE: usize = 4096;
const TOTAL: usize = 16384;
const REPLY: usize = 300;
const NOT_LINKED: &str =
    "That Worktree isn't linked to this Chat. Use linked_overview to see the ones that are.";
const NOT_IN_LINKED: &str = "That Chat isn't in a linked Worktree.";
const SHARED: &str = "Shared Link Chats aren't served by the Rust owner yet.";

/// A Worktree a Link reaches from one of the Chat's own.
pub(super) struct Side {
    pub(super) worktree_path: String,
    pub(super) project_path: String,
    pub(super) project_name: String,
    pub(super) source_worktree: String,
}

fn utf16_len(text: &str) -> usize {
    text.encode_utf16().count()
}

fn utf16_slice(text: &str, end: usize) -> String {
    let units: Vec<u16> = text.encode_utf16().take(end).collect();
    String::from_utf16_lossy(&units)
}

/// linked-tools.cjs cap.
fn cap(text: String) -> String {
    if utf16_len(&text) > MAX_OUTPUT {
        format!("{}\n… truncated", utf16_slice(&text, MAX_OUTPUT))
    } else {
        text
    }
}

/// linked-summary.cjs clip: one line, cut with an ellipsis.
fn clip(text: &str, length: usize) -> String {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if utf16_len(&flat) > length {
        format!("{}…", utf16_slice(&flat, length - 1))
    } else {
        flat
    }
}

fn context_kind(message: &Value) -> Option<&str> {
    message.get("context")?.get("kind")?.as_str()
}

/// chat-summary.mjs isNote.
fn is_note(message: &Value) -> bool {
    matches!(
        context_kind(message),
        Some(
            "git-action"
                | "worktree-linked"
                | "reload"
                | "checkpoint-restore"
                | "validation"
                | "babysit-stopped"
                | "orchestrator-answer"
        )
    )
}

fn has_body(message: &Value) -> bool {
    message["body"]
        .as_str()
        .is_some_and(|body| !milagre_tools::schema::js_trim(body).is_empty())
}

/// linked-tools.cjs lastReply.
fn last_reply(messages: &[Value], id: i64) -> Option<&str> {
    messages
        .iter()
        .rev()
        .find(|message| {
            message["session_id"].as_f64() == Some(id as f64)
                && message["role"] == "assistant"
                && !is_note(message)
                && has_body(message)
        })
        .and_then(|message| message["body"].as_str())
}

/// The session's `worktree_id` strictly equal to the Worktree's id, `undefined` matching `undefined`.
fn on_worktree(session: &Value, worktree: Option<&Value>) -> bool {
    match (
        present(session.get("worktree_id")),
        worktree.and_then(|w| present(w.get("id"))),
    ) {
        (None, None) => true,
        (Some(a), Some(b)) => jsjson::strict_equals(a, b),
        _ => false,
    }
}

fn worktree_at<'a>(state: &'a Value, path: &str) -> Option<&'a Value> {
    state["worktrees"]
        .as_object()
        .and_then(|worktrees| worktrees.values().find(|worktree| worktree["path"] == path))
}

/// linked-summary.cjs chatLine.
fn chat_line(chat: &Map<String, Value>) -> String {
    let reply = chat
        .get("lastReply")
        .and_then(Value::as_str)
        .filter(|reply| !reply.is_empty())
        .map(|reply| format!(" · last reply: \"{}\"", clip(reply, REPLY)))
        .unwrap_or_default();
    let status = match chat["status"].as_str().unwrap_or_default() {
        "waiting" => "waiting on the user",
        "background" => "working in the background",
        "failed" => "last turn failed",
        other => other,
    };
    let background = match chat.get("backgroundWork").and_then(Value::as_u64) {
        Some(count) if count > 0 => {
            format!(
                " ({count} background task{})",
                if count == 1 { "" } else { "s" }
            )
        }
        _ => String::new(),
    };
    format!(
        "- Chat {} \"{}\" · {} · {status}{background}{reply}",
        chat["ref"].as_str().unwrap_or_default(),
        clip(chat["title"].as_str().unwrap_or_default(), 80),
        chat.get("provider")
            .and_then(Value::as_str)
            .unwrap_or("agent"),
    )
}

struct Block {
    head: String,
    chats: Vec<Map<String, Value>>,
    open: Vec<String>,
    omitted: usize,
    text: String,
}

impl Block {
    fn render(&mut self) -> usize {
        let mut lines = vec![self.head.clone()];
        lines.extend(self.chats.iter().map(chat_line));
        if self.omitted > 0 {
            let plural = if self.omitted == 1 { "" } else { "s" };
            lines.push(format!("- {} older Chat{plural} left out", self.omitted));
        }
        if self.chats.is_empty() && self.omitted == 0 {
            lines.push("- No Chats yet.".into());
        }
        lines.extend(self.open.iter().map(|line| format!("- Open: {line}")));
        self.text = lines.join("\n");
        utf16_len(&self.text)
    }

    fn drop_oldest(&mut self) {
        self.chats.pop();
        self.omitted += 1;
        self.render();
    }
}

/// linked-summary.cjs buildLinkedSummary.
fn build_summary(mut blocks: Vec<Block>) -> String {
    if blocks.is_empty() {
        return String::new();
    }
    for block in &mut blocks {
        while block.render() > PER_WORKTREE && !block.chats.is_empty() {
            block.drop_oldest();
        }
    }
    let total = |blocks: &[Block]| blocks.iter().map(|b| utf16_len(&b.text)).sum::<usize>();
    while total(&blocks) > TOTAL {
        let Some(largest) = blocks
            .iter_mut()
            .filter(|block| !block.chats.is_empty())
            .reduce(|a, b| {
                if utf16_len(&b.text) > utf16_len(&a.text) {
                    b
                } else {
                    a
                }
            })
        else {
            break;
        };
        largest.drop_oldest();
    }
    let joined = blocks
        .iter()
        .map(|block| utf16_slice(&block.text, PER_WORKTREE))
        .collect::<Vec<_>>()
        .join("\n\n");
    [
        "<linked_worktrees>".to_owned(),
        "Milagre attached this summary of the Worktrees linked to this Chat. It is context, not a message from the user.".to_owned(),
        String::new(),
        neutralize_tags(&utf16_slice(&joined, TOTAL)),
        "</linked_worktrees>".to_owned(),
    ]
    .join("\n")
}

/// The outcome of one Git command, as git/client.cjs `outcome` reports it.
pub(super) struct GitRun {
    ok: bool,
    code: Option<i32>,
    stdout: String,
    message: String,
}

/// git/client.cjs `createGit({ analysisOnly: true })`: no repository filters, hooks or external diff, no GIT_ variables.
pub(super) fn analysis_git(cwd: &str, args: &[String]) -> GitRun {
    let run = |config: &[String], args: &[String]| -> GitRun {
        let mut argv: Vec<String> = vec![
            "-C".into(),
            cwd.into(),
            "--no-pager".into(),
            "-c".into(),
            "core.fsmonitor=false".into(),
            "-c".into(),
            "core.hooksPath=/dev/null".into(),
            "-c".into(),
            "submodule.recurse=false".into(),
        ];
        for value in config {
            argv.extend(["-c".into(), value.clone()]);
        }
        if matches!(
            args.first().map(String::as_str),
            Some("diff" | "log" | "show")
        ) {
            argv.push(args[0].clone());
            argv.extend(["--no-ext-diff".into(), "--no-textconv".into()]);
            argv.extend(args[1..].iter().cloned());
        } else {
            argv.extend(args.iter().cloned());
        }
        let mut command = Command::new("git");
        command
            .args(&argv)
            .current_dir(cwd)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        for (name, _) in std::env::vars_os() {
            if name.to_string_lossy().to_uppercase().starts_with("GIT_") {
                command.env_remove(name);
            }
        }
        command
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes");
        match command.output() {
            Ok(output) => {
                let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
                let stderr = String::from_utf8_lossy(&output.stderr).into_owned();
                let ok = output.status.success();
                let message = if ok {
                    String::new()
                } else if !stderr.trim().is_empty() {
                    stderr.trim().to_owned()
                } else {
                    format!("Command failed: git {}", argv.join(" "))
                };
                GitRun {
                    ok,
                    code: output.status.code(),
                    stdout,
                    message,
                }
            }
            Err(error) => GitRun {
                ok: false,
                code: None,
                stdout: String::new(),
                message: error.to_string(),
            },
        }
    };
    let filters = run(
        &[],
        &[
            "config",
            "--null",
            "--name-only",
            "--get-regexp",
            "^filter\\..*\\.(clean|smudge|process|required)$",
        ]
        .map(String::from),
    );
    if !filters.ok && filters.code != Some(1) {
        return filters;
    }
    let mut drivers: Vec<&str> = Vec::new();
    for key in filters.stdout.split('\0').filter(|key| !key.is_empty()) {
        let driver = key.rsplit_once('.').map_or(key, |(driver, _)| driver);
        if !drivers.contains(&driver) {
            drivers.push(driver);
        }
    }
    let config: Vec<String> = drivers
        .iter()
        .flat_map(|driver| {
            [
                format!("{driver}.clean="),
                format!("{driver}.smudge="),
                format!("{driver}.process="),
                format!("{driver}.required=false"),
            ]
        })
        .collect();
    run(&config, args)
}

/// Node's path.resolve(root, relative) without touching the disk: `.` and `..` folded away.
fn resolve(root: &Path, relative: &str) -> PathBuf {
    let mut out = PathBuf::from("/");
    for part in root.join(relative).components() {
        match part {
            std::path::Component::ParentDir => {
                out.pop();
            }
            std::path::Component::Normal(name) => out.push(name),
            _ => {}
        }
    }
    out
}

/// linked-tools.cjs insideWorktree: a path relative to the Worktree that stays inside it, symlinks followed.
fn inside_worktree(worktree: &str, relative: &str) -> Tool<PathBuf> {
    if relative.is_empty() || relative.starts_with('-') || Path::new(relative).is_absolute() {
        return Err("Give a path relative to the linked Worktree.".into());
    }
    let root = std::fs::canonicalize(worktree).map_err(|error| error.to_string())?;
    let lexical = resolve(&root, relative);
    let resolved = std::fs::canonicalize(&lexical).unwrap_or(lexical);
    let from = resolved
        .strip_prefix(&root)
        .map(|rest| rest.to_string_lossy().into_owned());
    match from {
        Ok(from) if !from.is_empty() && !from.starts_with("..") => Ok(resolved),
        _ => Err("That path is outside the linked Worktree.".into()),
    }
}

impl Profile {
    /// runtime.cjs linkedState for a Project: the state held for it, read (and opened) when it isn't open yet.
    fn linked_state(
        &self,
        core: &mut Core,
        project: &str,
        publication: &Publication<'_>,
    ) -> Tool<Value> {
        if core.loaded.contains_key(Path::new(project)) {
            return Ok(self.state(core, Path::new(project), project)?);
        }
        Ok(self.read_project(core, project, publication)?["state"].clone())
    }

    /// project-identity.cjs activeWorktrees, `[]` when the folder can't be read.
    fn active_worktrees(&self, project: &str) -> Vec<Value> {
        self.discover(Path::new(project))
            .map(|identity| {
                identity
                    .worktrees
                    .iter()
                    .map(|worktree| worktree["path"].clone())
                    .collect()
            })
            .unwrap_or_default()
    }

    /// linked-worktrees.cjs sides: each Worktree a Link reaches from the Chat's own, once.
    pub(super) fn sides(
        &self,
        core: &mut Core,
        chat: &str,
        publication: &Publication<'_>,
    ) -> Tool<Vec<Side>> {
        let project = project_of_key(chat);
        let snapshot = self.registry.snapshot().map_err(failed)?;
        let projects = snapshot.value()["projects"]
            .as_array()
            .cloned()
            .unwrap_or_default();
        let links = snapshot.value()["links"]
            .as_array()
            .cloned()
            .unwrap_or_default();
        let state = self.linked_state(core, project, publication)?;
        let session = session_of_key(chat)
            .and_then(|id| present(state["sessions"].get(id.to_string())))
            .cloned()
            .unwrap_or(Value::Null);
        let source = projects.iter().find(|entry| entry["path"] == project);
        let worktree_key = jsjson::property_key(session.get("worktree_id"));
        let own = state["worktrees"]
            .get(&worktree_key)
            .and_then(|worktree| worktree["path"].as_str())
            .map(str::to_owned);
        let (Some(source), Some(own)) = (source, own) else {
            return Ok(Vec::new());
        };
        let relevant: Vec<Value> = links
            .iter()
            .filter(|link| {
                link["a"]["project_id"] == source["id"] || link["b"]["project_id"] == source["id"]
            })
            .cloned()
            .collect();
        if relevant.is_empty() {
            return Ok(Vec::new());
        }
        let mut ids = vec![source["id"].clone()];
        for link in &relevant {
            for end in ["a", "b"] {
                let id = &link[end]["project_id"];
                if !ids.contains(id) {
                    ids.push(id.clone());
                }
            }
        }
        let mut reach = Map::new();
        for id in &ids {
            let paths = projects
                .iter()
                .find(|entry| &entry["id"] == id)
                .and_then(|entry| entry["path"].as_str())
                .map(|path| self.active_worktrees(path))
                .unwrap_or_default();
            reach.insert(jsjson::property_key(Some(id)), Value::Array(paths));
        }
        let reached = milagre_registry::links::linked_worktrees(
            &json!({"project_id": source["id"], "worktree_path": own}),
            &relevant,
            &Value::Object(reach),
        )
        .map_err(ToolError)?;
        let mut found: Vec<Side> = Vec::new();
        for item in reached {
            let path = item["worktree_path"].as_str().unwrap_or_default();
            if path == own {
                continue;
            }
            let Some(entry) = projects
                .iter()
                .find(|entry| entry["id"] == item["project_id"])
            else {
                continue;
            };
            let project_path = entry["path"].as_str().unwrap_or_default().to_owned();
            if found
                .iter()
                .any(|side| side.worktree_path == path && side.project_path == project_path)
            {
                continue;
            }
            found.push(Side {
                worktree_path: path.to_owned(),
                project_name: entry["name"]
                    .as_str()
                    .map_or_else(|| project_name(&project_path), str::to_owned),
                project_path,
                source_worktree: own.clone(),
            });
        }
        Ok(found)
    }

    fn side(
        &self,
        core: &mut Core,
        chat: &str,
        worktree: &str,
        publication: &Publication<'_>,
    ) -> Tool<Side> {
        self.sides(core, chat, publication)?
            .into_iter()
            .find(|side| side.worktree_path == worktree)
            .ok_or_else(|| NOT_LINKED.into())
    }

    /// delegations.cjs openBetween, from the saved Delegations.
    fn open_between(&self, core: &Core, a: &str, b: &str) -> Vec<String> {
        let data = core.settings.files.value("delegations.json");
        let between = |x: &Value, y: &Value| (x == a && y == b) || (x == b && y == a);
        let mut lines: Vec<String> = data["negotiations"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|item| {
                item["status"] == "running" && between(&item["worktrees"][0], &item["worktrees"][1])
            })
            .map(|item| {
                format!(
                    "Negotiation between {} and {}, round {} of 10",
                    js_text(&item["labels"][0]),
                    js_text(&item["labels"][1]),
                    js_text(&item["round"]),
                )
            })
            .collect();
        lines.extend(
            data["delegations"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|item| {
                    matches!(item["status"].as_str(), Some("queued" | "running"))
                        && between(&item["from_worktree"], &item["to_worktree"])
                })
                .map(|item| {
                    let status = if jsjson::truthy(item.get("waiting")) {
                        "queued"
                    } else {
                        item["status"].as_str().unwrap_or_default()
                    };
                    format!(
                        "Delegation {status} from {} to {}: \"{}\"",
                        item["from_label"].as_str().unwrap_or_default(),
                        item["to_label"].as_str().unwrap_or_default(),
                        clip(item["message"].as_str().unwrap_or_default(), 120)
                    )
                }),
        );
        lines
    }

    /// linked-tools.cjs summary, or Node's line for a Chat no Link reaches.
    pub(super) fn linked_overview(
        &self,
        core: &mut Core,
        chat: &str,
        publication: &Publication<'_>,
    ) -> Tool {
        let sides = self.sides(core, chat, publication)?;
        let runs = core.host.runs().clone();
        let mut blocks = Vec::new();
        for side in sides {
            let state = self.linked_state(core, &side.project_path, publication)?;
            let worktree = worktree_at(&state, &side.worktree_path).cloned();
            if worktree
                .as_ref()
                .is_some_and(|w| jsjson::truthy(w.get("sharedChat")))
            {
                return Err(SHARED.into());
            }
            let empty = Map::new();
            let sessions = state["sessions"].as_object().unwrap_or(&empty);
            let listed: Vec<Value> = jsjson::js_entries(sessions)
                .into_iter()
                .map(|(_, session)| session.clone())
                .filter(|session| {
                    on_worktree(session, worktree.as_ref()) && {
                        let id = session["id"].as_f64();
                        session["summary"]["count"].as_f64().unwrap_or(0.0) > 0.0
                            || state["messages"]
                                .as_array()
                                .into_iter()
                                .flatten()
                                .any(|message| message["session_id"].as_f64() == id)
                    }
                })
                .collect();
            let mut chats = Vec::new();
            for session in &listed {
                let id = session["id"].as_i64().unwrap_or_default();
                let messages = self.chat_messages_of(core, &side.project_path, id)?;
                let reference = format!(
                    "{}#{}",
                    side.project_path,
                    jsjson::property_key(session.get("id"))
                );
                let run = runs.get(&reference);
                let (activity, background) = chat_activity(session, run);
                let mut item = Map::new();
                item.insert("ref".into(), json!(reference));
                let refs: Vec<&Value> = messages.iter().collect();
                item.insert(
                    "title".into(),
                    json!(chat_title_text(session, &refs).unwrap_or_default()),
                );
                if jsjson::truthy(session.get("provider")) {
                    item.insert(
                        "provider".into(),
                        json!(provider_name(session.get("provider"))),
                    );
                }
                item.insert("status".into(), json!(activity));
                if background > 0 {
                    item.insert("backgroundWork".into(), json!(background));
                }
                item.insert(
                    "archived".into(),
                    json!(jsjson::truthy(session.get("archived"))),
                );
                let recent = if run.is_some() {
                    i64::MAX
                } else {
                    messages.last().and_then(|m| m["id"].as_i64()).unwrap_or(0)
                };
                item.insert("activity".into(), json!(recent));
                if let Some(reply) = last_reply(&messages, id) {
                    item.insert("lastReply".into(), json!(reply));
                }
                chats.push(item);
            }
            chats.retain(|chat| chat["archived"] != true);
            chats.sort_by(|a, b| b["activity"].as_i64().cmp(&a["activity"].as_i64()));
            let diff = worktree
                .as_ref()
                .map(|w| &w["diff"])
                .filter(|diff| jsjson::truthy(Some(diff)))
                .map(|diff| {
                    format!(
                        " · +{} −{}",
                        jsjson::to_string(&diff["added"]),
                        jsjson::to_string(&diff["removed"])
                    )
                })
                .unwrap_or_default();
            let branch = worktree
                .as_ref()
                .and_then(|w| w["name"].as_str())
                .map_or_else(|| project_name(&side.worktree_path), str::to_owned);
            blocks.push(Block {
                head: format!(
                    "## {} · branch {branch} · worktree {}{diff}",
                    side.project_name, side.worktree_path
                ),
                chats,
                open: self.open_between(core, &side.source_worktree, &side.worktree_path),
                omitted: 0,
                text: String::new(),
            });
        }
        let summary = build_summary(blocks);
        Ok(if summary.is_empty() {
            "No Worktrees are linked to this Chat.".into()
        } else {
            summary
        })
    }

    /// linked-tools.cjs readChat: a linked Chat's transcript, `range` in message numbers.
    pub(super) fn read_linked_chat(
        &self,
        core: &mut Core,
        chat: &str,
        input: &Value,
        publication: &Publication<'_>,
    ) -> Tool {
        let reference = input["chat"].as_str().unwrap_or_default();
        let project = project_of_key(reference);
        let visible = self.sides(core, chat, publication)?;
        if scopes::is_link(&json!(project)) {
            return Err(SHARED.into());
        }
        let sides: Vec<&Side> = visible
            .iter()
            .filter(|side| side.project_path == project)
            .collect();
        if sides.is_empty() {
            return Err(NOT_IN_LINKED.into());
        }
        let state = self.linked_state(core, project, publication)?;
        let id = session_of_key(reference);
        let session = id
            .and_then(|id| present(state["sessions"].get(id.to_string())))
            .filter(|session| jsjson::truthy(Some(session)))
            .cloned();
        let worktree_path = session
            .as_ref()
            .and_then(|session| {
                state["worktrees"]
                    .get(jsjson::property_key(session.get("worktree_id")))
                    .and_then(|worktree| worktree["path"].as_str())
            })
            .map(str::to_owned);
        let (Some(session), Some(id)) = (session, id) else {
            return Err(NOT_IN_LINKED.into());
        };
        if !sides
            .iter()
            .any(|side| Some(&side.worktree_path) == worktree_path.as_ref())
        {
            return Err(NOT_IN_LINKED.into());
        }
        let messages = self.chat_messages_of(core, project, id)?;
        let total = messages.len() as i64;
        let end = input["range"]["end"]
            .as_i64()
            .map_or(total, |end| end.min(total));
        let start = input["range"]["start"]
            .as_i64()
            .unwrap_or(end - DEFAULT_MESSAGES + 1)
            .max(1);
        let in_state: Vec<&Value> = state["messages"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|message| message["session_id"].as_i64() == Some(id))
            .collect();
        let worktree = state["worktrees"].get(jsjson::property_key(session.get("worktree_id")));
        let label = format!(
            "{} / {} / {}",
            sides[0].project_name,
            worktree
                .and_then(|w| w["name"].as_str())
                .unwrap_or("unknown branch"),
            chat_title_text(&session, &in_state).unwrap_or_else(|| "undefined".into())
        );
        let archived = if jsjson::truthy(session.get("archived")) {
            " · archived"
        } else {
            ""
        };
        let mut parts = vec![
            format!("# {label}"),
            format!("Messages {start}–{end} of {total}{archived}"),
        ];
        let from = (start - 1).max(0) as usize;
        let to = (end.max(0) as usize).min(messages.len());
        for (index, message) in messages
            .get(from..to.max(from))
            .unwrap_or_default()
            .iter()
            .enumerate()
        {
            let steps = message["steps"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|step| step["kind"] != "thinking")
                .map(|step| format!("- {}", js_text(&step["title"])))
                .collect::<Vec<_>>()
                .join("\n");
            let label = match context_kind(message) {
                Some("delegation") => format!(
                    "Delegation from {}",
                    js_text(&message["context"]["fromLabel"])
                ),
                Some("chat-message") => {
                    format!("Message from {}", js_text(&message["context"]["fromLabel"]))
                }
                _ if message["role"] == "assistant" => "Assistant".into(),
                _ => "User".into(),
            };
            parts.push(format!("## {} · {label}", start + index as i64));
            let body = message["body"].as_str().unwrap_or_default();
            parts.push(
                [steps.as_str(), body]
                    .into_iter()
                    .filter(|part| !part.is_empty())
                    .collect::<Vec<_>>()
                    .join("\n\n"),
            );
        }
        Ok(cap(parts.join("\n\n")))
    }

    /// linked-tools.cjs git: status, diff or log in a linked Worktree.
    pub(super) fn linked_git(
        &self,
        core: &mut Core,
        chat: &str,
        input: &Value,
        publication: &Publication<'_>,
    ) -> Tool {
        let worktree = input["worktree"].as_str().unwrap_or_default();
        let side = self.side(core, chat, worktree, publication)?;
        let path = input["path"].as_str();
        if let Some(path) = path {
            inside_worktree(&side.worktree_path, path)?;
        }
        let operation = input["operation"].as_str().unwrap_or_default();
        let mut args: Vec<String> = match operation {
            "status" => vec!["status".into(), "--short".into(), "--branch".into()],
            "diff" => {
                let mut args = vec!["diff".into(), "--no-color".into()];
                if jsjson::truthy(input.get("staged")) {
                    args.push("--cached".into());
                }
                args.push("--".into());
                args
            }
            _ => {
                let limit = input["limit"].as_i64().unwrap_or(20).clamp(1, 200);
                vec![
                    "log".into(),
                    "--oneline".into(),
                    "--decorate".into(),
                    "-n".into(),
                    limit.to_string(),
                    "--".into(),
                ]
            }
        };
        if operation != "status" {
            args.extend(path.filter(|path| !path.is_empty()).map(str::to_owned));
        }
        let result = analysis_git(&side.worktree_path, &args);
        if !result.ok {
            return Err(result.message.into());
        }
        let output = result.stdout.trim();
        Ok(cap(if output.is_empty() {
            format!("git {operation}: nothing to show.")
        } else {
            output.to_owned()
        }))
    }

    /// linked-tools.cjs readFile: a text file in a linked Worktree, `range` in line numbers.
    pub(super) fn read_linked_file(
        &self,
        core: &mut Core,
        chat: &str,
        input: &Value,
        publication: &Publication<'_>,
    ) -> Tool {
        let worktree = input["worktree"].as_str().unwrap_or_default();
        let side = self.side(core, chat, worktree, publication)?;
        let resolved = inside_worktree(
            &side.worktree_path,
            input["path"].as_str().unwrap_or_default(),
        )?;
        let stat = std::fs::metadata(&resolved)
            .ok()
            .filter(|stat| stat.is_file());
        let Some(stat) = stat else {
            return Err("No such file in the linked Worktree.".into());
        };
        if stat.len() > MAX_FILE_BYTES {
            return Err(
                "That file is over 2 MB; read part of it with search_linked_files instead.".into(),
            );
        }
        let bytes = std::fs::read(&resolved).map_err(|error| error.to_string())?;
        let text = String::from_utf8_lossy(&bytes);
        let lines: Vec<&str> = text.split('\n').collect();
        let start = input["range"]["start"].as_i64().unwrap_or(1).max(1);
        let end = input["range"]["end"]
            .as_i64()
            .map_or(lines.len() as i64, |end| end.min(lines.len() as i64));
        let from = (start - 1) as usize;
        let to = (end.max(0) as usize).max(from).min(lines.len());
        Ok(cap(lines
            .get(from..to)
            .unwrap_or_default()
            .iter()
            .enumerate()
            .map(|(index, line)| format!("{}\t{line}", start + index as i64))
            .collect::<Vec<_>>()
            .join("\n")))
    }

    /// linked-tools.cjs search: `git grep` for literal text, tracked and untracked.
    pub(super) fn search_linked_files(
        &self,
        core: &mut Core,
        chat: &str,
        input: &Value,
        publication: &Publication<'_>,
    ) -> Tool {
        let worktree = input["worktree"].as_str().unwrap_or_default();
        let side = self.side(core, chat, worktree, publication)?;
        let query = input["query"].as_str().unwrap_or_default();
        if query.is_empty() {
            return Err("Give some text to search for.".into());
        }
        let glob = input["glob"].as_str();
        if glob.is_some_and(|glob| glob.starts_with('-')) {
            return Err("Give a glob such as src/**/*.ts.".into());
        }
        let mut args: Vec<String> = ["grep", "-n", "-I", "--untracked", "-F", "-e", query, "--"]
            .map(String::from)
            .to_vec();
        args.extend(glob.filter(|glob| !glob.is_empty()).map(str::to_owned));
        let result = analysis_git(&side.worktree_path, &args);
        if result.code == Some(1) {
            return Ok("No matches.".into());
        }
        if !result.ok {
            return Err(if result.message.is_empty() {
                "The search failed.".into()
            } else {
                result.message.into()
            });
        }
        let lines: Vec<&str> = result.stdout.trim().split('\n').collect();
        let mut kept: Vec<String> = lines
            .iter()
            .take(200)
            .map(|line| (*line).to_owned())
            .collect();
        if lines.len() > 200 {
            kept.push(format!("… {} more matches", lines.len() - 200));
        }
        Ok(cap(kept.join("\n")))
    }
}
