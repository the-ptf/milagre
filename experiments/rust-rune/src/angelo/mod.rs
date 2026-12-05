//! Angelo, the orchestrator (`components/orchestrator/OrchestratorPage.tsx`): what the window knows of it from
//! `orchestrator:read` (on, its name and colour, the thread and the tasks), read at start and again on
//! `orchestrator:changed`, and the page the palette's Angelo opens in place of the Chat: the thread and a box that
//! sends with `orchestrator:send`.
//!
//! The Pull requests page reads it too: Review for me shows while Angelo is on and is busy while a running task's
//! prompt names the PR (`reviewingUrls`).

pub mod scenes;
pub mod side;
pub mod tasks;
pub mod view;

#[cfg(test)]
mod side_tests;
#[cfg(test)]
mod tests;

use rune::{TextEdit, Tx};
use serde_json::{Value, json};

use crate::app::State;
use crate::data::LOCAL;
use crate::data::{Millis, SessionStatus};
use crate::logic::prs::list::mentions_url;

pub const READ: &str = "angelo-page/read";
pub const SEND: &str = "angelo-page/send";
pub const INPUT: &str = "angelo/input";
/// The empty thread's suggestions (`SUGGESTIONS`).
pub const SUGGESTIONS: [&str; 3] = ["What's running?", "Review today's PRs", "Pause everything tonight"];

/// One message of the thread.
#[derive(Clone, Debug, PartialEq)]
pub struct Message {
    pub id: String,
    /// `user`, `bot` or `event`.
    pub role: String,
    pub text: String,
    pub pending: bool,
}

/// One task, as far as the window follows it.
#[derive(Clone, Debug, PartialEq)]
pub struct Task {
    pub id: String,
    pub state: String,
    pub prompt: String,
    pub project: Option<String>,
    pub computer: Option<String>,
    pub session: Option<u64>,
    pub title: String,
    pub created_at: Millis,
    /// `reply`, `pull-request` or `merged`.
    pub outcome: String,
    /// What Angelo asked before starting, while `needs-answer`.
    pub question: Option<String>,
    pub error: Option<String>,
    /// When a `waiting` task starts on its own.
    pub start_at: Option<Millis>,
}

/// `orchestrator:read`'s answer, as the window keeps it.
#[derive(Clone, Debug, PartialEq)]
pub struct Snapshot {
    pub enabled: bool,
    pub name: String,
    pub color: String,
    pub messages: Vec<Message>,
    pub tasks: Vec<Task>,
}

impl Default for Snapshot {
    fn default() -> Self {
        Snapshot { enabled: false, name: "Angelo".into(), color: "#3e9afd".into(), messages: Vec::new(), tasks: Vec::new() }
    }
}

fn text_of(value: &Value, key: &str) -> String {
    value.get(key).and_then(Value::as_str).unwrap_or_default().to_string()
}

impl Snapshot {
    pub fn parse(value: &Value) -> Snapshot {
        let settings = &value["settings"];
        let name = settings["name"].as_str().filter(|name| !name.trim().is_empty()).unwrap_or("Angelo");
        let color = settings["mascotColor"].as_str().unwrap_or("#3e9afd");
        let list = |key: &str| value.get(key).and_then(Value::as_array).cloned().unwrap_or_default();
        Snapshot {
            enabled: settings["enabled"].as_bool().unwrap_or(false),
            name: name.into(),
            color: color.into(),
            messages: list("messages")
                .iter()
                .map(|m| Message {
                    id: text_of(m, "id"),
                    role: text_of(m, "role"),
                    text: text_of(m, "text"),
                    pending: m["pending"].as_bool().unwrap_or(false),
                })
                .collect(),
            tasks: list("tasks")
                .iter()
                .map(|t| Task {
                    id: text_of(t, "id"),
                    state: text_of(t, "state"),
                    prompt: text_of(t, "prompt"),
                    project: t["projectPath"].as_str().map(str::to_string),
                    computer: t["computer"].as_str().map(str::to_string),
                    session: t["sessionId"].as_u64(),
                    title: text_of(t, "title"),
                    created_at: t["createdAt"].as_i64().unwrap_or(0),
                    outcome: t["outcome"].as_str().unwrap_or("reply").to_string(),
                    question: t["question"]["text"].as_str().map(str::to_string),
                    error: t["error"].as_str().map(str::to_string),
                    start_at: t["startAt"].as_i64(),
                })
                .collect(),
        }
    }
}

/// The page and what it read.
#[derive(Default)]
pub struct Angelo {
    pub open: bool,
    pub snapshot: Snapshot,
    /// The window asked once.
    pub asked: bool,
    /// `orchestrator:changed` pushes the snapshot was read after.
    pub pushes: u64,
    pub draft: TextEdit,
    pub error: Option<String>,
    pub side: side::SidePanel,
    /// The time the task rows read; `None` is the system clock. Scenes and tests pin it.
    pub clock: Option<Millis>,
}

impl Angelo {
    pub fn now(&self) -> Millis {
        self.clock.unwrap_or_else(crate::routines::timer::system_now)
    }
}

impl State {
    /// Whether Angelo is on, as its last read said.
    pub fn angelo_enabled(&self) -> bool {
        self.angelo.snapshot.enabled
    }

    /// Reads Angelo's snapshot again.
    pub fn angelo_read(&mut self) {
        self.angelo.asked = true;
        self.angelo.pushes = self.source.topic("orchestrator:changed");
        self.settings_request(READ, LOCAL, "orchestrator:read", json!([]), |s, answer| match answer {
            Ok(snapshot) => s.angelo.snapshot = Snapshot::parse(&snapshot),
            Err(error) => s.angelo.error = Some(error.to_string()),
        });
    }

    /// The palette's Angelo (`orchestrator.open`), its box focused.
    pub fn open_angelo(&mut self, tx: &mut Tx) {
        self.show_angelo();
        tx.focus(INPUT, false);
    }

    /// The page in place of the Chat, read again; from a Link, once the Link has closed on a Project.
    pub fn show_angelo(&mut self) {
        if self.link.open.is_some() && !self.leave_link_for_angelo() {
            return;
        }
        if self.canvas.open {
            self.close_canvas();
        }
        if self.designs_page_open() {
            self.designs_page_close();
        }
        self.leave_routines();
        self.leave_pull_requests();
        self.close_settings();
        self.angelo.open = true;
        self.angelo.draft.focused = true;
        self.angelo_read();
    }

    pub fn leave_angelo(&mut self) {
        self.angelo.open = false;
    }

    /// Sends `text` to Angelo (`sendOrchestratorTask`): the thread shows it once the daemon has it.
    pub fn angelo_send(&mut self, text: &str) {
        let text = text.trim().to_string();
        if text.is_empty() {
            return;
        }
        self.angelo.error = None;
        let mode = self.settings.store.default_permission_mode.clone();
        self.settings_request(SEND, LOCAL, "orchestrator:send", json!([text, { "permissionMode": mode }]), |s, answer| match answer {
            Ok(_) => s.angelo_read(),
            Err(error) => s.angelo.error = Some(error.to_string()),
        });
    }

    /// The box's Enter.
    pub fn angelo_submit(&mut self) {
        let text = std::mem::take(&mut self.angelo.draft.text);
        self.angelo.draft = TextEdit::default();
        self.angelo.draft.focused = true;
        self.angelo_send(&text);
    }

    /// The PR URLs a running task is working on (`reviewingUrls`): deciding or waiting to start, or started with its
    /// Chat still running.
    pub fn angelo_reviewing(&self, url: &str) -> bool {
        self.angelo.snapshot.tasks.iter().any(|task| self.task_running(task) && mentions_url(&task.prompt, url))
    }

    fn task_running(&self, task: &Task) -> bool {
        match task.state.as_str() {
            "routing" | "waiting" => true,
            "started" => {
                let computer = task.computer.as_deref().unwrap_or(LOCAL);
                let (Some(project), Some(id)) = (task.project.as_deref(), task.session) else { return false };
                self.sidebar
                    .data
                    .scopes
                    .iter()
                    .filter(|scope| &*scope.project.computer == computer && &*scope.project.path == project)
                    .any(|scope| scope.state.chat(id).is_some_and(|chat| chat.status == SessionStatus::Running && !chat.archived))
            }
            _ => false,
        }
    }
}

/// `AppSpec::poll`: the first read, then each `orchestrator:changed`.
pub fn poll(s: &mut State) -> bool {
    if !s.angelo.asked || s.source.topic("orchestrator:changed") != s.angelo.pushes {
        s.angelo_read();
        return true;
    }
    false
}
