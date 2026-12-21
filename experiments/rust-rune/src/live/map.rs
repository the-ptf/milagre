//! The daemon's JSON bodies decoded into `crate::data`'s types, field by field under their wire names
//! (`packages/shared/src/model.ts`, `agent-runs.d.mts`), as the GPUI crate's `daemon-check/src/map.rs` does.
//!
//! A field present with the wrong JSON type is an error naming its path. An absent optional field is `None`, `false`
//! or empty, as the TypeScript reads it. An enum value this build does not know (a provider such as `grok`, a step
//! kind or status a newer daemon added) reads as absent or the type's default instead of failing the whole state: a
//! queued message on an unknown provider is left out, and a context whose fields do not read is kept whole as
//! [`ChatContext::Other`].

use std::collections::BTreeMap;
use std::sync::Arc;

use anyhow::{Context as _, Result, anyhow, bail};
use serde_json::{Map, Value};

pub use super::host::{agent_models, computers, recent_projects};

use crate::data::{
    AgentQuestion, AgentRun, AgentTask, AnsweredQuestion, ArtifactRef, BackgroundTask, BugReport, Chat, ChatContext, ChatId, ChatMessage,
    ChatRuns, ChatStep, ChatSummary, ContextUsage, DelegationTarget, DiffStat, DividerStatus, FormerWorktree, ImageAttachment, LOCAL,
    LimitResume, MessageChanges, MessagePage, OpenProject, Outcome, PermissionKind, PermissionMode, PermissionRequest, PersistenceFailure,
    Project, ProjectKind, Provider, QuestionOption, QuestionRequest, QueuedMessage, Role, RoutineRef, ScopeState, SecretRequest,
    SentAnswer, SessionStatus, SharedChat, StateRead, StateStamp, StepKind, StepStatus, Subagent, SubagentStatus, Suggestion, TaskMark,
    TaskStatus, Worktree, WorktreeId,
};

struct Obj<'a> {
    map: &'a Map<String, Value>,
    path: String,
}

fn obj<'a>(value: &'a Value, path: &str) -> Result<Obj<'a>> {
    value.as_object().map(|map| Obj { map, path: path.to_owned() }).ok_or_else(|| anyhow!("{path}: expected an object"))
}

impl<'a> Obj<'a> {
    fn get(&self, key: &str) -> Option<&'a Value> {
        self.map.get(key).filter(|value| !value.is_null())
    }
    fn err(&self, key: &str, what: &str) -> anyhow::Error {
        anyhow!("{}.{key}: expected {what}", self.path)
    }
    fn opt_str(&self, key: &str) -> Result<Option<Arc<str>>> {
        self.get(key).map(|value| value.as_str().map(Arc::from).ok_or_else(|| self.err(key, "a string"))).transpose()
    }
    fn str(&self, key: &str) -> Result<Arc<str>> {
        self.opt_str(key)?.ok_or_else(|| self.err(key, "a string"))
    }
    fn opt_u64(&self, key: &str) -> Result<Option<u64>> {
        self.get(key).map(|value| value.as_u64().ok_or_else(|| self.err(key, "an unsigned integer"))).transpose()
    }
    fn u64(&self, key: &str) -> Result<u64> {
        self.opt_u64(key)?.ok_or_else(|| self.err(key, "an unsigned integer"))
    }
    fn opt_i64(&self, key: &str) -> Result<Option<i64>> {
        self.get(key).map(|value| value.as_i64().ok_or_else(|| self.err(key, "an integer"))).transpose()
    }
    fn i64(&self, key: &str) -> Result<i64> {
        self.opt_i64(key)?.ok_or_else(|| self.err(key, "an integer"))
    }
    fn opt_f64(&self, key: &str) -> Result<Option<f64>> {
        self.get(key).map(|value| value.as_f64().ok_or_else(|| self.err(key, "a number"))).transpose()
    }
    fn flag(&self, key: &str) -> Result<bool> {
        Ok(self.opt_flag(key)?.unwrap_or(false))
    }
    fn opt_flag(&self, key: &str) -> Result<Option<bool>> {
        self.get(key).map(|value| value.as_bool().ok_or_else(|| self.err(key, "a boolean"))).transpose()
    }
    fn array(&self, key: &str) -> Result<&'a [Value]> {
        match self.get(key) {
            None => Ok(&[]),
            Some(value) => value.as_array().map(Vec::as_slice).ok_or_else(|| self.err(key, "an array")),
        }
    }
    fn strings(&self, key: &str) -> Result<Vec<Arc<str>>> {
        self.array(key)?.iter().map(|value| value.as_str().map(Arc::from).ok_or_else(|| self.err(key, "strings"))).collect()
    }
    fn child(&self, key: &str) -> Result<Option<Obj<'a>>> {
        self.get(key).map(|value| obj(value, &format!("{}.{key}", self.path))).transpose()
    }
    fn each<T>(&self, key: &str, decode: impl Fn(&Value, &str) -> Result<T>) -> Result<Vec<T>> {
        self.array(key)?.iter().enumerate().map(|(ix, value)| decode(value, &format!("{}.{key}[{ix}]", self.path))).collect()
    }
    fn known<T>(&self, key: &str, parse: impl Fn(&str) -> Option<T>) -> Result<Option<T>> {
        Ok(self.opt_str(key)?.and_then(|value| parse(&value)))
    }
}

fn outcome(value: &str) -> Option<Outcome> {
    Some(match value {
        "completed" => Outcome::Completed,
        "failed" => Outcome::Failed,
        "cancelled" => Outcome::Cancelled,
        _ => return None,
    })
}

/// `PermissionMode` from its wire value.
pub fn permission_mode(value: &str) -> Option<PermissionMode> {
    Some(match value {
        "ask" => PermissionMode::Ask,
        "auto" => PermissionMode::Auto,
        "full" => PermissionMode::Full,
        _ => return None,
    })
}

fn divider_status(value: &str) -> Option<DividerStatus> {
    Some(match value {
        "preparing" => DividerStatus::Preparing,
        "done" => DividerStatus::Done,
        "failed" => DividerStatus::Failed,
        _ => return None,
    })
}

/// The wire name of a step kind (`ChatStep.kind`).
pub fn step_kind_id(kind: StepKind) -> &'static str {
    match kind {
        StepKind::Shell => "shell",
        StepKind::Edit => "edit",
        StepKind::Read => "read",
        StepKind::Search => "search",
        StepKind::Other => "other",
        StepKind::Thinking => "thinking",
        StepKind::Setup => "setup",
        StepKind::Image => "image",
        StepKind::Artifact => "artifact",
    }
}

fn step_kind(value: &str) -> Option<StepKind> {
    [
        StepKind::Shell,
        StepKind::Edit,
        StepKind::Read,
        StepKind::Search,
        StepKind::Other,
        StepKind::Thinking,
        StepKind::Setup,
        StepKind::Image,
        StepKind::Artifact,
    ]
    .into_iter()
    .find(|kind| step_kind_id(*kind) == value)
}

/// A Project as `project:current`, `project:open`, `project:read` and the snapshot's `projects` send it
/// (`OpenProject`), on this computer.
pub fn open_project(body: &Value) -> Result<OpenProject> {
    let o = obj(body, "project")?;
    let project = Project {
        path: o.str("path")?,
        name: o.str("name")?,
        git: o.opt_flag("git")?.unwrap_or(true),
        kind: ProjectKind::from_wire(o.opt_str("kind")?.as_deref()),
        hidden: o.flag("hidden")?,
        origin: o.opt_str("origin")?,
        opened_at: o.opt_str("openedAt")?,
        computer: LOCAL.into(),
        tile: None,
        image: None,
    };
    let state = o.get("state").map(|state| scope_state(state, "project.state")).transpose()?;
    Ok(OpenProject { project, state: state.map(Into::into), stamp: stamp(o.get("version"), o.get("epoch"), "project")? })
}

/// A `{ version, epoch }` pair; either may be absent.
pub fn stamp(version: Option<&Value>, epoch: Option<&Value>, path: &str) -> Result<StateStamp> {
    let version = version
        .filter(|v| !v.is_null())
        .map(|v| v.as_u64().ok_or_else(|| anyhow!("{path}.version: expected an unsigned integer")))
        .transpose()?;
    let epoch = epoch
        .filter(|v| !v.is_null())
        .map(|v| v.as_str().map(Arc::from).ok_or_else(|| anyhow!("{path}.epoch: expected a string")))
        .transpose()?;
    Ok(StateStamp { version, epoch })
}

/// `state:read`'s `{ state, version, epoch }`.
pub fn state_read(body: &Value) -> Result<StateRead> {
    Ok(StateRead { state: scope_state(&body["state"], "state")?.into(), stamp: stamp(body.get("version"), body.get("epoch"), "state")? })
}

/// `CoordinatorState`, lean.
pub fn scope_state(value: &Value, path: &str) -> Result<ScopeState> {
    let o = obj(value, path)?;
    let persistence = o
        .child("persistence")?
        .map(|p| -> Result<_> { Ok(PersistenceFailure { error: p.str("error")?, code: p.opt_str("code")?, saving: p.flag("saving")? }) })
        .transpose()?;
    let mut worktrees = BTreeMap::new();
    if let Some(map) = o.child("worktrees")? {
        for (key, value) in map.map {
            let worktree = worktree(value, &format!("{path}.worktrees.{key}"))?;
            check_key(key, worktree.id, "worktrees")?;
            worktrees.insert(worktree.id, worktree);
        }
    }
    let mut sessions = BTreeMap::new();
    if let Some(map) = o.child("sessions")? {
        for (key, value) in map.map {
            let chat = chat(value, &format!("{path}.sessions.{key}"))?;
            check_key(key, chat.id, "sessions")?;
            sessions.insert(chat.id, chat);
        }
    }
    Ok(ScopeState { persistence, messages_in_chats: o.flag("messagesInChats")?, next_id: o.u64("next_id")?, worktrees, sessions })
}

fn check_key(key: &str, id: u64, path: &str) -> Result<()> {
    if key.parse::<u64>().ok() != Some(id) {
        bail!("{path}.{key}: key does not match its id {id}");
    }
    Ok(())
}

fn worktree(value: &Value, path: &str) -> Result<Worktree> {
    let o = obj(value, path)?;
    let mut worktree = Worktree::new(o.u64("id")? as WorktreeId, o.u64("project_id")?, o.str("path")?, o.str("name")?);
    worktree.base = o.opt_str("base")?;
    worktree.generated_branch = o.opt_str("generatedBranch")?;
    worktree.linear_unlinked = o.map.get("linearIssue").is_some_and(Value::is_null);
    worktree.linear_issue = o.opt_str("linearIssue")?;
    worktree.linear_workspace = o.opt_str("linearWorkspace")?;
    worktree.diff =
        o.child("diff")?.map(|d| -> Result<_> { Ok(DiffStat { added: d.u64("added")?, removed: d.u64("removed")? }) }).transpose()?;
    worktree.shared_chat = o
        .child("sharedChat")?
        .map(|s| -> Result<_> { Ok(SharedChat { link_id: s.str("linkId")?, session_id: s.u64("sessionId")? }) })
        .transpose()?;
    Ok(worktree)
}

/// `AgentSession`.
pub fn chat(value: &Value, path: &str) -> Result<Chat> {
    let o = obj(value, path)?;
    let mut chat = Chat::new(o.u64("id")? as ChatId, o.u64("worktree_id")?, o.str("agent_name")?);
    chat.status = o
        .known("status", |s| {
            Some(match s {
                "Created" => SessionStatus::Created,
                "Running" => SessionStatus::Running,
                "Stopped" => SessionStatus::Stopped,
                _ => return None,
            })
        })?
        .unwrap_or_default();
    chat.summary = o.child("summary")?.map(summary).transpose()?;
    chat.provider_id = o.opt_str("provider")?;
    chat.native_session_id = o.opt_str("native_session_id")?;
    chat.subagents = o.each("subagents", subagent)?;
    chat.background_tasks = o.each("backgroundTasks", |value, path| {
        let t = obj(value, path)?;
        Ok(BackgroundTask { id: t.str("id")?, kind: t.str("kind")?, title: t.str("title")?, started_at: t.i64("startedAt")? })
    })?;
    chat.generated_title = o.opt_str("generatedTitle")?;
    chat.title_pending = o.flag("titlePending")?;
    chat.title = o.opt_str("title")?;
    chat.unread = o.flag("unread")?;
    chat.archived = o.flag("archived")?;
    chat.pinned = o.flag("pinned")?;
    chat.pin_order = o.opt_f64("pin_order")?;
    chat.done_at = o.opt_i64("done_at")?;
    chat.snoozed_until = o.opt_i64("snoozed_until")?;
    chat.handed_over_to = o.opt_u64("handedOverTo")?;
    chat.handed_over_from = o.opt_u64("handedOverFrom")?;
    chat.handover_pending = o.flag("handoverPending")?;
    chat.handover_draft = o.opt_str("handoverDraft")?;
    chat.resume_turn = o.child("resumeTurn")?.map(|r| r.opt_i64("stoppedAt")).transpose()?;
    chat.context_usage = o.child("contextUsage")?.map(context_usage).transpose()?;
    chat.suggestion =
        o.child("suggestion")?.map(|s| -> Result<_> { Ok(Suggestion { text: s.str("text")?, turn_id: s.str("turnId")? }) }).transpose()?;
    chat.routine = o
        .child("routine")?
        .map(|r| -> Result<_> {
            Ok(RoutineRef { routine_id: r.str("routineId")?, run_id: r.str("runId")?, hidden: r.opt_flag("hidden")? })
        })
        .transpose()?;
    chat.former_worktree = o
        .child("formerWorktree")?
        .map(|w| -> Result<_> { Ok(FormerWorktree { path: w.str("path")?, name: w.str("name")?, branch: w.opt_str("branch")? }) })
        .transpose()?;
    chat.permission_mode = o.known("permissionMode", permission_mode)?;
    chat.parent = o.opt_u64("parent")?;
    chat.queued = o
        .each("queued", |value, path| {
            let q = obj(value, path)?;
            let Some(provider) = q.known("provider", Provider::from_id)? else { return Ok(None) };
            Ok(Some(QueuedMessage {
                id: q.str("id")?,
                body: q.str("body")?,
                files: q.strings("files")?,
                model: q.str("model")?,
                provider,
                queued_at: q.i64("queuedAt")?,
                client_message_id: q.opt_str("clientMessageId")?,
                compaction: q.child("context")?.map(|context| context.opt_str("kind")).transpose()?.flatten().as_deref()
                    == Some("compaction"),
            }))
        })?
        .into_iter()
        .flatten()
        .collect();
    chat.queue_held = o.flag("queueHeld")?;
    chat.plan = o.child("plan")?.map(plan).transpose()?;
    chat.limit_turn = o.child("limitTurn")?.map(|t| t.opt_u64("sourceMessageId")).transpose()?.flatten();
    chat.limit_resume = o
        .child("limitResume")?
        .map(|r| -> Result<_> {
            Ok(LimitResume { at: r.str("at")?, source_message_id: r.opt_u64("sourceMessageId")?.unwrap_or(0), send_id: r.str("sendId")? })
        })
        .transpose()?;
    chat.read_only_reason = o.opt_str("readOnlyReason")?;
    chat.orchestrator = o
        .child("orchestrator")?
        .map(|mark| -> Result<_> {
            let blocked = mark.child("blocked")?.map(|blocked| blocked.opt_str("reason")).transpose()?.flatten();
            Ok(TaskMark {
                task_id: mark.opt_str("taskId")?,
                hidden: mark.opt_flag("hidden")?.unwrap_or(false),
                column: mark.opt_str("column")?,
                blocked,
            })
        })
        .transpose()?;
    Ok(chat)
}

fn plan(p: Obj<'_>) -> Result<crate::logic::plan::ChatPlan> {
    use crate::logic::plan::{ChatPlan, ChatTask, Phase, PhaseEntry, TaskStatus};
    fn task(value: &Value, path: &str) -> Result<ChatTask> {
        let t = obj(value, path)?;
        let status = match t.opt_str("status")?.as_deref() {
            Some("in_progress") => TaskStatus::InProgress,
            Some("completed") => TaskStatus::Completed,
            _ => TaskStatus::Pending,
        };
        Ok(ChatTask {
            id: t.str("id")?.to_string(),
            title: t.str("title")?.to_string(),
            active_form: t.opt_str("activeForm")?.map(|s| s.to_string()),
            status,
            children: t.each("children", task)?,
        })
    }
    let phases = p.each("phases", |value, path| {
        let e = obj(value, path)?;
        let phase = match e.opt_str("phase")?.as_deref() {
            Some("start") => Phase::Start,
            Some("plan") => Phase::Plan,
            Some("build") => Phase::Build,
            Some("test") => Phase::Test,
            Some("review") => Phase::Review,
            Some("merge") => Phase::Merge,
            Some("release") => Phase::Release,
            Some("done") => Phase::Done,
            _ => return Ok(None),
        };
        Ok(Some(PhaseEntry { phase, at: e.opt_i64("at").ok().flatten().unwrap_or(0) }))
    })?;
    Ok(ChatPlan { tasks: p.each("tasks", task)?, phases: phases.into_iter().flatten().collect() })
}

fn summary(s: Obj<'_>) -> Result<ChatSummary> {
    Ok(ChatSummary {
        count: s.u64("count")? as usize,
        first_id: s.opt_u64("firstId")?,
        last_id: s.opt_u64("lastId")?,
        last_at: s.opt_i64("lastAt")?,
        first_at: s.opt_i64("firstAt")?,
        title_line: s.opt_str("titleLine")?,
        title_images: s.opt_u64("titleImages")?.map(|n| n as usize),
        last_outcome: s.known("lastOutcome", outcome)?,
        pull_requests: s.strings("pullRequests")?,
        last_model: s.opt_str("lastModel")?,
        open_handoff: s.opt_u64("openHandoff")?,
        linear_issue: s.opt_str("linearIssue")?,
        linear_workspace: s.opt_str("linearWorkspace")?,
    })
}

fn context_usage(c: Obj<'_>) -> Result<ContextUsage> {
    Ok(ContextUsage {
        used: c.opt_f64("used")?.ok_or_else(|| c.err("used", "a number"))?,
        size: c.opt_f64("size")?.ok_or_else(|| c.err("size", "a number"))?,
    })
}

fn subagent(value: &Value, path: &str) -> Result<Subagent> {
    let o = obj(value, path)?;
    let sent = o.array("transcript")?.len();
    Ok(Subagent {
        id: o.str("id")?,
        source: o.opt_str("source")?,
        mode: o.opt_str("mode")?,
        provider: o.known("provider", Provider::from_id)?,
        model: o.opt_str("model")?,
        retryable: o.flag("retryable")?,
        archived: o.flag("archived")?,
        parent_id: o.opt_str("parentId")?,
        background: o.flag("background")?,
        agent_type: o.opt_str("agentType")?,
        title: o.str("title")?,
        prompt: o.opt_str("prompt")?,
        status: o
            .known("status", |s| {
                Some(match s {
                    "initializing" => SubagentStatus::Initializing,
                    "running" => SubagentStatus::Running,
                    "waiting" => SubagentStatus::Waiting,
                    "completed" => SubagentStatus::Completed,
                    "failed" => SubagentStatus::Failed,
                    "cancelled" => SubagentStatus::Cancelled,
                    _ => return None,
                })
            })?
            .unwrap_or_default(),
        started_at: o.i64("startedAt")?,
        updated_at: o.i64("updatedAt")?,
        ended_at: o.opt_i64("endedAt")?,
        latest_activity: o.opt_str("latestActivity")?,
        tasks: o.each("tasks", |value, path| {
            let t = obj(value, path)?;
            Ok(AgentTask {
                id: t.str("id")?,
                content: t.str("content")?,
                active_form: t.opt_str("activeForm")?,
                status: t
                    .known("status", |s| {
                        Some(match s {
                            "in_progress" => TaskStatus::InProgress,
                            "completed" => TaskStatus::Completed,
                            _ => return None,
                        })
                    })?
                    .unwrap_or(TaskStatus::Pending),
            })
        })?,
        progress: None,
        transcript: Vec::new(),
        transcript_length: o.opt_u64("transcriptLength")?.map(|n| n as usize).or((sent > 0).then_some(sent)),
        details_on_demand: o.flag("detailsOnDemand")? || sent > 0 || o.get("progress").is_some(),
    })
}

/// `{ runs, seq }` (`chat:runs`, the snapshot's `runs`), keys as sent.
pub fn chat_runs(body: &Value) -> Result<ChatRuns> {
    let map = obj(&body["runs"], "runs")?;
    let seq = body["seq"].as_u64().ok_or_else(|| anyhow!("runs.seq: expected an unsigned integer"))?;
    let mut out = BTreeMap::new();
    for (key, value) in map.map {
        out.insert(key.clone(), agent_run(value, &format!("runs.{key}")).with_context(|| format!("run {key}"))?);
    }
    Ok(ChatRuns { runs: out, seq })
}

fn agent_run(value: &Value, path: &str) -> Result<AgentRun> {
    let o = obj(value, path)?;
    let mut answered = BTreeMap::new();
    if let Some(map) = o.child("answered")? {
        for (key, value) in map.map {
            let sent = value.as_str().and_then(|s| {
                Some(match s {
                    "allow" => SentAnswer::Allow,
                    "allow-for-chat" => SentAnswer::AllowForChat,
                    "deny" => SentAnswer::Deny,
                    "answered" => SentAnswer::Answered,
                    "dismissed" => SentAnswer::Dismissed,
                    _ => return None,
                })
            });
            if let Some(sent) = sent {
                answered.insert(Arc::from(key.as_str()), sent);
            }
        }
    }
    Ok(AgentRun {
        turn_id: o.opt_str("turnId")?,
        text: o.str("text")?,
        model: o.str("model")?,
        permission_mode: o.known("permissionMode", permission_mode)?,
        started_at: o.opt_i64("startedAt")?,
        steps: o.each("steps", step)?,
        approvals: o.each("approvals", permission_request)?,
        questions: o.each("questions", question_request)?,
        answered,
        split: o.flag("split")?,
        steered: o.flag("steered")?,
        waiting_for_subagents: o.flag("waitingForSubagents")?,
        context_usage: o.child("contextUsage")?.map(context_usage).transpose()?,
    })
}

/// `PermissionRequest`, as a run holds it and as a `permission-request` event carries it.
pub fn permission_request(value: &Value, path: &str) -> Result<PermissionRequest> {
    let o = obj(value, path)?;
    Ok(PermissionRequest {
        request_id: o.str("requestId")?,
        kind: o
            .known("kind", |s| {
                Some(match s {
                    "command" => PermissionKind::Command,
                    "edit" => PermissionKind::Edit,
                    "delegation" => PermissionKind::Delegation,
                    "setup" => PermissionKind::Setup,
                    _ => return None,
                })
            })?
            .unwrap_or_default(),
        tool: o.str("tool")?,
        title: o.str("title")?,
        description: o.opt_str("description")?,
        command: o.opt_str("command")?,
        cwd: o.opt_str("cwd")?,
        diff: o.opt_str("diff")?,
        files: o.strings("files")?,
        detail: o.opt_str("detail")?,
        reason: o.opt_str("reason")?,
        allow_for_chat: o.flag("allowForChat")?,
        step_id: o.opt_str("stepId")?,
        delegation: o
            .child("delegation")?
            .map(|d| -> Result<_> {
                Ok(DelegationTarget {
                    target: d.str("target")?,
                    message: d.str("message")?,
                    negotiation: d.flag("negotiation")?,
                    computer: d.opt_str("computer")?,
                })
            })
            .transpose()?,
    })
}

/// `QuestionRequest`, as a run holds it and as a `question-request` event carries it.
pub fn question_request(value: &Value, path: &str) -> Result<QuestionRequest> {
    let o = obj(value, path)?;
    Ok(QuestionRequest {
        request_id: o.str("requestId")?,
        secret_request: o
            .child("secretRequest")?
            .map(|s| -> Result<_> { Ok(SecretRequest { description: s.str("description")?, expires_at: s.opt_i64("expiresAt")? }) })
            .transpose()?,
        bug_report: o
            .child("bugReport")?
            .map(|b| -> Result<_> {
                Ok(BugReport {
                    repo: b.str("repo")?,
                    title: b.str("title")?,
                    body: b.str("body")?,
                    expires_at: b.opt_i64("expiresAt")?,
                    redactions: b.opt_u64("redactions")?.map(|n| n as u32),
                    recheck: b.flag("recheck")?,
                })
            })
            .transpose()?,
        questions: o.each("questions", |value, path| {
            let q = obj(value, path)?;
            Ok(AgentQuestion {
                id: q.str("id")?.to_string(),
                header: q.opt_str("header")?.map(|s| s.to_string()).unwrap_or_default(),
                question: q.str("question")?.to_string(),
                options: q.each("options", |value, path| {
                    let option = obj(value, path)?;
                    Ok(QuestionOption {
                        label: option.str("label")?.to_string(),
                        description: option.opt_str("description")?.map(|s| s.to_string()),
                    })
                })?,
                multi_select: q.flag("multiSelect")?,
                allow_other: q.flag("allowOther")?,
                secret: q.flag("secret")?,
            })
        })?,
    })
}

/// `ChatStep`.
pub fn step(value: &Value, path: &str) -> Result<ChatStep> {
    let o = obj(value, path)?;
    let source = o.child("source")?;
    Ok(ChatStep {
        id: o.str("id")?,
        kind: o.known("kind", step_kind)?,
        title: o.str("title")?,
        description: o.opt_str("description")?,
        status: o
            .known("status", |s| {
                Some(match s {
                    "running" => StepStatus::Running,
                    "done" => StepStatus::Done,
                    "failed" => StepStatus::Failed,
                    _ => return None,
                })
            })?
            .unwrap_or_default(),
        started_at: o.opt_i64("startedAt")?,
        ended_at: o.opt_i64("endedAt")?,
        source_name: source.as_ref().map(|s| s.opt_str("name")).transpose()?.flatten(),
        source_server: source.as_ref().map(|s| s.opt_str("server")).transpose()?.flatten(),
        input: o.opt_str("input")?,
        summary: o.opt_str("summary")?,
        error: o.opt_str("error")?,
        detail: o.opt_str("detail")?,
        has_detail: o.flag("hasDetail")?,
        file: o.opt_str("file")?,
        note: o.opt_str("note")?,
        duration_ms: o.opt_u64("durationMs")?,
        offset: o.opt_u64("offset")?.map(|n| n as usize),
        artifact: o
            .child("artifact")?
            .map(|a| -> Result<_> {
                Ok(ArtifactRef {
                    id: a.str("id")?,
                    version: a.u64("version")?,
                    title: a.str("title")?,
                    format: a.opt_str("format")?,
                    inline: a.flag("inline")?,
                    height: a.opt_f64("height")?.map(|h| h as f32),
                    group: a.opt_str("group")?,
                })
            })
            .transpose()?,
        tool: o.opt_str("tool")?,
        agent: o.opt_str("agent")?,
        image_origin: o.opt_str("imageOrigin")?,
        source_file: o.opt_str("sourceFile")?,
    })
}

/// `chat:messages`' `{ messages, hasMore, total }`, each message with its size ([`message_size`]).
pub fn message_page(body: &Value) -> Result<(MessagePage, Vec<usize>)> {
    let o = obj(body, "page")?;
    let has_more = o.get("hasMore").and_then(Value::as_bool).ok_or_else(|| o.err("hasMore", "a boolean"))?;
    let total = o.u64("total")? as usize;
    let list = o.get("messages").and_then(Value::as_array).ok_or_else(|| o.err("messages", "an array"))?;
    let mut messages = Vec::with_capacity(list.len());
    let mut sizes = Vec::with_capacity(list.len());
    for (ix, value) in list.iter().enumerate() {
        messages.push(message(value, &format!("page.messages[{ix}]"))?);
        sizes.push(message_size(value));
    }
    Ok((MessagePage { messages, has_more, total }, sizes))
}

/// What a message weighs in a window: its JSON's UTF-16 payload estimate, as `ChatWindowCache` measures it.
pub fn message_size(value: &Value) -> usize {
    value.to_string().len() * 2
}

/// A numbered state event's `messages` (`MessageChanges`), each changed message with its size.
pub fn message_changes(value: &Value) -> Result<(MessageChanges, Vec<usize>)> {
    let o = obj(value, "messages")?;
    let mut changed = Vec::new();
    let mut sizes = Vec::new();
    for (ix, item) in o.array("changed")?.iter().enumerate() {
        let path = format!("messages.changed[{ix}]");
        let entry = obj(item, &path)?;
        let raw = entry.get("message").ok_or_else(|| anyhow!("{path}.message: expected an object"))?;
        changed.push((message(raw, &format!("{path}.message"))?, entry.opt_u64("after")?));
        sizes.push(message_size(raw));
    }
    let removed =
        o.array("removed")?.iter().map(|id| id.as_u64().ok_or_else(|| anyhow!("messages.removed: expected ids"))).collect::<Result<_>>()?;
    Ok((MessageChanges { changed, removed }, sizes))
}

/// One `ChatMessage`.
pub fn message(value: &Value, path: &str) -> Result<ChatMessage> {
    let o = obj(value, path)?;
    Ok(ChatMessage {
        id: o.u64("id")?,
        client_message_id: o.opt_str("clientMessageId")?,
        chat: o.u64("session_id")?,
        body: o.str("body")?,
        context: o.get("context").map(|c| context(c, path)).transpose()?,
        role: match o.opt_str("role")?.as_deref() {
            Some("assistant") => Role::Assistant,
            _ => Role::User,
        },
        model: o.opt_str("model")?,
        images: o.each("images", |value, path| {
            let i = obj(value, path)?;
            Ok(ImageAttachment {
                id: i.str("id")?,
                name: i.str("name")?,
                path: i.opt_str("path")?,
                data_url: i.opt_str("dataUrl")?,
                source_path: i.opt_str("sourcePath")?,
            })
        })?,
        files: o.strings("files")?,
        outcome: o.known("outcome", outcome)?,
        steps: o.each("steps", step)?,
        credits: o.opt_f64("credits")?,
        answered: o.each("answered", |value, path| {
            let a = obj(value, path)?;
            Ok(AnsweredQuestion {
                header: a.opt_str("header")?.unwrap_or_else(|| "".into()),
                question: a.str("question")?,
                answers: a.strings("answers")?,
            })
        })?,
    })
}

fn context(value: &Value, path: &str) -> Result<ChatContext> {
    if value.as_str() == Some("handover") {
        return Ok(ChatContext::Handover);
    }
    let o = obj(value, path)?;
    let kind = o.str("kind")?;
    let typed = typed_context(&o, &kind).ok().flatten();
    Ok(typed.unwrap_or_else(|| ChatContext::Other { kind, raw: value.clone() }))
}

fn typed_context(o: &Obj<'_>, kind: &str) -> Result<Option<ChatContext>> {
    Ok(Some(match kind {
        "reload" => ChatContext::Reload,
        "git-action" => ChatContext::GitAction,
        "limit-reset" => ChatContext::LimitReset,
        "handoff" => {
            let (Some(from), Some(to)) = (o.child("from")?, o.child("to")?) else { return Ok(None) };
            let (Some(from_provider), Some(to_provider)) =
                (from.known("provider", Provider::from_id)?, to.known("provider", Provider::from_id)?)
            else {
                return Ok(None);
            };
            let Some(status) = o.known("status", divider_status)? else { return Ok(None) };
            ChatContext::Handoff {
                from: from_provider,
                to: to_provider,
                from_model: from.opt_str("model")?,
                to_model: to.opt_str("model")?,
                status,
            }
        }
        "compaction" => {
            let Some(status) = o.known("status", divider_status)? else { return Ok(None) };
            ChatContext::Compaction {
                automatic: o.flag("automatic")?,
                status,
                before: o.opt_u64("before")?,
                after: o.opt_u64("after")?,
                size: o.opt_u64("size")?,
            }
        }
        "pr-action" => ChatContext::PullRequestAction { action: o.str("action")?, pr: o.u64("pr")? as u32, url: o.str("url")? },
        "linear-issue" => ChatContext::LinearIssue {
            key: o.str("key")?,
            title: o.str("title")?,
            url: o.str("url")?,
            state: o.child("state")?.map(|s| s.str("name")).transpose()?.unwrap_or_else(|| "".into()),
            note: o.opt_str("note")?,
        },
        "routine-run" => ChatContext::RoutineRun {
            routine_id: o.str("routineId")?,
            run_id: o.str("runId")?,
            name: o.str("name")?,
            at: o.i64("at")?,
            label: o.opt_str("label")?,
            quiet: o.flag("quiet")?,
        },
        "limit" => {
            let Some(provider) = o.known("provider", Provider::from_id)? else { return Ok(None) };
            ChatContext::Limit {
                provider,
                account_id: o.opt_str("accountId")?,
                window: o.opt_str("window")?,
                resets_at: o.opt_str("resetsAt")?,
                notice: o.opt_str("notice")?,
            }
        }
        "account-switch" => {
            let Some(provider) = o.known("provider", Provider::from_id)? else { return Ok(None) };
            ChatContext::AccountSwitch { provider, label: o.str("label")? }
        }
        "delegation" => {
            ChatContext::Delegation { delegation_id: o.str("delegationId")?, from: o.opt_str("from")?, from_label: o.str("fromLabel")? }
        }
        "delegation-report" => ChatContext::DelegationReport {
            delegation_id: o.str("delegationId")?,
            from: o.opt_str("from")?,
            from_label: o.str("fromLabel")?,
            status: o.str("status")?,
        },
        _ => return Ok(None),
    }))
}
