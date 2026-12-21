//! `orchestrator:read`'s answer as the window keeps it (`normalizeOrchestratorSettings`, `normalizeOrchestratorTask`
//! and `normalizeOrchestratorMessage`): the settings the page reads, the thread and the tasks.

use serde_json::Value;

use crate::data::Millis;

/// One message of the thread.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Message {
    pub id: String,
    /// `user`, `bot` or `event`.
    pub role: String,
    /// `text`, `brief`, `started`, `needs-project`, `failed`, `answer` or `cancelled`.
    pub kind: String,
    pub text: String,
    pub at: Millis,
    pub task_id: Option<String>,
    /// How many images came with it.
    pub images: u32,
    pub pending: bool,
    pub brief: Option<Brief>,
    pub cards: Vec<ReplyCard>,
    pub sources: Vec<Source>,
    pub status: Option<String>,
    /// The message it answers: its id and a line of it.
    pub reply_to: Option<(String, String)>,
    /// The tasks a reply started, shown as rows under it.
    pub task_ids: Vec<String>,
    /// The Routine whose Run sent it.
    pub routine: Option<String>,
    /// On an idea Angelo proposed: what it would do and what the owner said to it.
    pub idea: Option<Idea>,
}

/// An idea Angelo proposed (`normalizeIdea`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Idea {
    pub id: String,
    pub title: String,
    pub brief: String,
    pub detail: Option<String>,
    pub after: Option<String>,
    /// `open`, `accepted`, `dismissed`, `later` or `never`.
    pub status: String,
    /// `follow-up` or `scout`.
    pub source: String,
    pub project: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Brief {
    pub title: Option<String>,
    pub summary: String,
    pub assumptions: Vec<String>,
    /// What done means, editable until the task starts.
    pub checks: Vec<super::checks::Check>,
    pub prompt: String,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ReplyCard {
    pub kind: String,
    pub title: String,
    pub detail: Option<String>,
    pub status: Option<String>,
    pub url: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Source {
    pub title: String,
    pub url: String,
}

/// One option of a question Angelo asks before starting.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct QuestionOption {
    pub label: String,
    pub description: String,
}

/// What Angelo asked before starting a task.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Question {
    pub text: String,
    pub options: Vec<QuestionOption>,
}

/// Why the router picked what it picked.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Reason {
    pub project: Option<String>,
    pub role: Option<String>,
    pub account: Option<String>,
    pub computer: Option<String>,
}

/// One answer autopilot gave, or is about to give, for a task's Chat (`task.answered`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Answered {
    pub request_id: String,
    /// `answered`, `asked` or `vetoed` (waiting out its veto window).
    pub decision: String,
    pub until: Option<Millis>,
    pub summary: String,
}

/// A task's provider at its usage limit.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Limit {
    pub provider: String,
    pub resets_at: Option<String>,
}

/// One task, as far as the window follows it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Task {
    pub id: String,
    pub state: String,
    pub prompt: String,
    /// What the owner typed, when the router rewrote it as `prompt`.
    pub request: Option<String>,
    pub project: Option<String>,
    /// The other computer's name it runs on.
    pub computer: Option<String>,
    /// The other computer's id, for the Chat's scope.
    pub remote: Option<String>,
    pub session: Option<u64>,
    pub title: String,
    pub created_at: Millis,
    /// `reply`, `pull-request` or `merged`.
    pub outcome: String,
    pub question: Option<Question>,
    pub error: Option<String>,
    /// When a `waiting` task starts on its own.
    pub start_at: Option<Millis>,
    pub role: String,
    pub provider: Option<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub account: Option<String>,
    pub reason: Reason,
    pub answered: Vec<Answered>,
    pub images: u32,
    pub limit: Option<Limit>,
    pub routine: Option<String>,
    pub room: Option<Room>,
    pub checks: Vec<super::checks::Check>,
    /// `remoteTaskId` is set: the task runs on another computer.
    pub remote_task: bool,
    /// `step` is set: the task is part of a step flow.
    pub step: bool,
}

/// The room Angelo measured on the computer it placed a task on (`normalizeTaskRoom`): fractions and a count.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Room {
    pub cpu: Option<f64>,
    pub memory_free: Option<f64>,
    pub agents: Option<u32>,
}

/// A role a task can take; only those with a provider and model are active (`activeRoles`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Role {
    pub id: String,
    pub name: String,
    pub description: String,
    pub active: bool,
}

/// `orchestrator:read`'s answer, as the window keeps it.
#[derive(Clone, Debug, PartialEq)]
pub struct Snapshot {
    pub enabled: bool,
    pub name: String,
    pub color: String,
    /// The Board tab is hidden (`boardHidden`, on unless turned off).
    pub board_hidden: bool,
    /// Today opens pull requests and GitHub issues in the default browser (`todayOpenOnGithub`).
    pub today_open_on_github: bool,
    pub tour_done: bool,
    /// `answer`, `ask` or `off`.
    pub autopilot: String,
    pub roles: Vec<Role>,
    pub messages: Vec<Message>,
    pub tasks: Vec<Task>,
    /// The memory as sent, for the first-run tour.
    pub memory: Value,
    /// `suggestSeparateWorkInChats`: Angelo offers a separate task in Chats.
    pub suggest_in_chats: bool,
    pub suggestions: Vec<WorkSuggestion>,
}

/// `WorkSuggestion`: a separate task Angelo offers for a Chat.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct WorkSuggestion {
    pub id: String,
    /// The Chat key it was made in.
    pub chat_id: String,
    pub title: String,
    pub brief: String,
    pub permission_mode: Option<String>,
    /// `pending`, `accepted` or `dismissed`.
    pub status: String,
}

impl Default for Snapshot {
    fn default() -> Self {
        Snapshot {
            enabled: false,
            name: "Angelo".into(),
            color: "#3e9afd".into(),
            board_hidden: true,
            today_open_on_github: false,
            tour_done: true,
            autopilot: "answer".into(),
            roles: Vec::new(),
            messages: Vec::new(),
            tasks: Vec::new(),
            memory: Value::Null,
            suggest_in_chats: false,
            suggestions: Vec::new(),
        }
    }
}

fn text_of(value: &Value, key: &str) -> String {
    value.get(key).and_then(Value::as_str).unwrap_or_default().to_string()
}

fn opt_text(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(Value::as_str).filter(|text| !text.is_empty()).map(str::to_string)
}

fn count(value: &Value, key: &str) -> u32 {
    value.get(key).and_then(Value::as_u64).map_or(0, |n| n.min(10) as u32)
}

fn list(value: &Value, key: &str) -> Vec<Value> {
    value.get(key).and_then(Value::as_array).cloned().unwrap_or_default()
}

fn question(raw: &Value) -> Option<Question> {
    let text = opt_text(raw, "text")?;
    let options = list(raw, "options")
        .iter()
        .filter_map(|option| Some(QuestionOption { label: opt_text(option, "label")?, description: text_of(option, "description") }))
        .take(4)
        .collect();
    Some(Question { text, options })
}

fn routine_name(raw: &Value) -> Option<String> {
    raw.get("routine").and_then(|routine| opt_text(routine, "name"))
}

pub fn parse_message(m: &Value) -> Message {
    Message {
        id: text_of(m, "id"),
        role: text_of(m, "role"),
        kind: opt_text(m, "kind").unwrap_or_else(|| "text".into()),
        text: text_of(m, "text"),
        at: m["at"].as_i64().unwrap_or(0),
        task_id: opt_text(m, "taskId"),
        images: count(m, "images"),
        pending: m["pending"].as_bool().unwrap_or(false),
        brief: m.get("brief").filter(|brief| brief.is_object()).map(|brief| Brief {
            title: opt_text(brief, "title"),
            summary: text_of(brief, "summary"),
            assumptions: list(brief, "assumptions").iter().filter_map(Value::as_str).map(str::to_owned).collect(),
            checks: super::checks::normalize(brief.get("checks")),
            prompt: text_of(brief, "prompt"),
        }),
        cards: list(m, "cards")
            .iter()
            .map(|card| ReplyCard {
                kind: text_of(card, "kind"),
                title: text_of(card, "title"),
                detail: opt_text(card, "detail"),
                status: opt_text(card, "status"),
                url: opt_text(card, "url"),
            })
            .collect(),
        sources: list(m, "sources")
            .iter()
            .filter_map(|source| Some(Source { title: text_of(source, "title"), url: opt_text(source, "url")? }))
            .collect(),
        status: opt_text(m, "status"),
        reply_to: m.get("replyTo").and_then(|reply| Some((opt_text(reply, "id")?, text_of(reply, "text")))),
        task_ids: list(m, "taskIds").iter().filter_map(|id| id.as_str().map(str::to_string)).collect(),
        routine: routine_name(m),
        idea: m.get("idea").and_then(idea),
    }
}

fn idea(raw: &Value) -> Option<Idea> {
    let status = opt_text(raw, "status").filter(|status| ["open", "accepted", "dismissed", "later", "never"].contains(&status.as_str()));
    Some(Idea {
        id: opt_text(raw, "id")?,
        title: opt_text(raw, "title")?,
        brief: opt_text(raw, "brief")?,
        detail: opt_text(raw, "detail"),
        after: opt_text(raw, "after"),
        status: status.unwrap_or_else(|| "open".into()),
        source: if raw["source"] == "scout" { "scout".into() } else { "follow-up".into() },
        project: opt_text(raw, "projectPath"),
    })
}

fn parse_room(raw: &Value) -> Option<Room> {
    let fraction = |key: &str| raw[key].as_f64().filter(|value| value.is_finite()).map(|value| value.clamp(0.0, 1.0));
    let agents = raw["agents"].as_u64().map(|count| count as u32);
    let room = Room { cpu: fraction("cpu"), memory_free: fraction("memoryFree"), agents };
    (room.cpu.is_some() || room.memory_free.is_some() || room.agents.is_some()).then_some(room)
}

/// `taskRoomFacts`: "85% CPU free", "40% memory free", "2 agents running".
pub fn room_facts(room: Option<&Room>) -> Vec<String> {
    let Some(room) = room else { return Vec::new() };
    let mut facts = Vec::new();
    if let Some(cpu) = room.cpu {
        facts.push(format!("{}% CPU free", ((1.0 - cpu) * 100.0).round()));
    }
    if let Some(free) = room.memory_free {
        facts.push(format!("{}% memory free", (free * 100.0).round()));
    }
    match room.agents {
        Some(0) => facts.push("No agents running".into()),
        Some(1) => facts.push("1 agent running".into()),
        Some(count) => facts.push(format!("{count} agents running")),
        None => {}
    }
    facts
}

pub fn parse_task(t: &Value) -> Task {
    let reason = &t["reason"];
    Task {
        id: text_of(t, "id"),
        state: opt_text(t, "state").unwrap_or_else(|| "routing".into()),
        prompt: text_of(t, "prompt"),
        request: opt_text(t, "request"),
        project: opt_text(t, "projectPath"),
        computer: opt_text(t, "computer"),
        remote: opt_text(t, "remoteComputerId"),
        session: t["sessionId"].as_u64(),
        title: text_of(t, "title"),
        created_at: t["createdAt"].as_i64().unwrap_or(0),
        outcome: opt_text(t, "outcome").unwrap_or_else(|| "reply".into()),
        question: t.get("question").and_then(question),
        error: opt_text(t, "error"),
        start_at: t["startAt"].as_i64(),
        role: opt_text(t, "role").unwrap_or_else(|| "build".into()),
        provider: opt_text(t, "provider"),
        model: opt_text(t, "model"),
        effort: opt_text(t, "effort"),
        account: opt_text(t, "accountId"),
        reason: Reason {
            project: opt_text(reason, "project"),
            role: opt_text(reason, "role"),
            account: opt_text(reason, "account"),
            computer: opt_text(reason, "computer"),
        },
        answered: list(t, "answered")
            .iter()
            .map(|entry| Answered {
                request_id: text_of(entry, "requestId"),
                decision: text_of(entry, "decision"),
                until: entry["until"].as_i64(),
                summary: text_of(entry, "summary"),
            })
            .collect(),
        images: count(t, "images"),
        limit: t
            .get("limit")
            .and_then(|limit| Some(Limit { provider: opt_text(limit, "provider")?, resets_at: opt_text(limit, "resetsAt") })),
        routine: routine_name(t),
        room: parse_room(&t["room"]),
        checks: super::checks::normalize(t.get("checks")),
        remote_task: opt_text(t, "remoteTaskId").is_some(),
        step: t.get("step").is_some_and(|step| !step.is_null()),
    }
}

impl Snapshot {
    pub fn parse(value: &Value) -> Snapshot {
        let settings = &value["settings"];
        let name = settings["name"].as_str().filter(|name| !name.trim().is_empty()).unwrap_or("Angelo");
        let color = settings["mascotColor"].as_str().unwrap_or("#3e9afd");
        Snapshot {
            enabled: settings["enabled"].as_bool().unwrap_or(false),
            name: name.into(),
            color: color.into(),
            board_hidden: settings["boardHidden"].as_bool() != Some(false),
            today_open_on_github: settings["todayOpenOnGithub"].as_bool() == Some(true),
            tour_done: settings["tourDone"].as_bool() == Some(true),
            autopilot: opt_text(settings, "autopilot").unwrap_or_else(|| "answer".into()),
            roles: list(settings, "roles")
                .iter()
                .map(|role| Role {
                    id: text_of(role, "id"),
                    name: text_of(role, "name"),
                    description: text_of(role, "description"),
                    active: opt_text(role, "provider").is_some() && opt_text(role, "model").is_some(),
                })
                .collect(),
            messages: list(value, "messages").iter().map(parse_message).collect(),
            tasks: list(value, "tasks").iter().map(parse_task).collect(),
            memory: value.get("memory").cloned().unwrap_or(Value::Null),
            suggest_in_chats: settings["suggestSeparateWorkInChats"].as_bool() == Some(true),
            suggestions: list(value, "suggestions")
                .iter()
                .map(|item| WorkSuggestion {
                    id: text_of(item, "id"),
                    chat_id: text_of(item, "chatId"),
                    title: text_of(item, "title"),
                    brief: text_of(item, "brief"),
                    permission_mode: opt_text(item, "permissionMode"),
                    status: opt_text(item, "status").unwrap_or_else(|| "pending".into()),
                })
                .collect(),
        }
    }

    /// `roleById`: the task's active role, else Build, else the first active one.
    pub fn role(&self, id: &str) -> Option<&Role> {
        let mut active = self.roles.iter().filter(|role| role.active);
        active.clone().find(|role| role.id == id).or_else(|| active.clone().find(|role| role.id == "build")).or_else(|| active.next())
    }
}
