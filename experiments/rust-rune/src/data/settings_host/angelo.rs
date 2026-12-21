//! The fixture's answers to Angelo's methods (`orchestrator:read`, `:send`, `:task:*`, `:assistant:open`,
//! `:message:images`, `:settings:save`, `:projects`, `:computers` and `:memory:*`), kept in memory: Angelo on, its
//! Projects, two other computers, a few notes, and sample tasks: some still deciding or asking, others started on the
//! fixture's Chats.

use serde_json::{Map, Value, json};

use super::Handler;
use crate::data::LOCAL;
use crate::data::fixture::{FixtureData, NOW};

/// A sample task's Chat, found in the fixture by its title: its Project and id.
#[derive(Clone, Debug)]
pub struct TaskChat {
    pub title: &'static str,
    pub project: String,
    pub id: u64,
}

const MINUTE: i64 = 60_000;

/// The started sample tasks: the fixture Chat each runs in, the task's title, outcome, role, model and how many
/// minutes ago it was sent.
const STARTED: [(&str, &str, &str, &str, &str, i64); 5] = [
    ("Migrate desktop to Rust PoC", "Port the desktop app to Rust", "reply", "build", "claude-opus-5-5", 6),
    ("Fix Linux onboarding intro hang", "Fix the onboarding hang on Linux", "pull-request", "build", "claude-opus-5-5", 9),
    ("Rust terminal owner migration", "Move the terminal owner to Rust", "pull-request", "build", "gpt-6.1-sol", 19),
    ("Landing page Lighthouse budget", "Keep the landing page under its Lighthouse budget", "merged", "design", "claude-opus-5-5", 80),
    ("Ship the Lighthouse budget", "Ship the Lighthouse budget check", "pull-request", "build", "claude-sonnet-5-5", 30),
];

/// The Chat Angelo's own conversation opens in (`orchestrator:assistant:open`).
const ASSISTANT: &str = "What's a good name for a CLI?";

pub(crate) const PREVIEW_IMAGE: &str = "iVBORw0KGgoAAAANSUhEUgAAAKAAAABkCAIAAACO1KzYAAABJElEQVR4nO3YMQ0CURQFUYwhER3oQAQ1FQ6gIgQ0UGz+Mu8kI+Amp7uH6/2hcIflC7RpgOMBjgc4HuB4gOMBjgc4HuB4gOMBjgc4HuB4gOMBjgc4HuB4gOMBjgc4HuB4WwG/3h/9GuB4gOMBjgc4HuB4gOMBjgc4Xg34fLlNCHA8wPEAxwMcby6wAM8KcDzA8QDHAxwPcDzA8WrAyy8IRwdgwIABAx4KLMCzAhwPcDzA8QDHAxwPcDzA8QDHawIfT8+1LXcFDBgwYMCAAQMGDBgwYMCAAQMGDBjwDoAFeEqA4wGOBzge4HiA4wGOBzge4HiA4/0TsHYS4HiA4wGOBzge4HiA4wGOBzge4HiA4wGOBzge4HiA4wGOBzge4HiA4wGO9wW0qw+Vl5BNzAAAAABJRU5ErkJggg==";

/// The sample tasks' Chats, as `data` numbered them.
pub fn chats_in(data: &FixtureData) -> Vec<TaskChat> {
    let titles = STARTED.iter().map(|started| started.0).chain([ASSISTANT]);
    titles
        .filter_map(|title| {
            data.scopes.iter().filter(|scope| &*scope.project.computer == LOCAL).find_map(|scope| {
                let chat = scope
                    .state
                    .sessions
                    .values()
                    .find(|chat| chat.summary.as_ref().and_then(|summary| summary.title_line.as_deref()) == Some(title))?;
                Some(TaskChat { title, project: scope.project.path.to_string(), id: chat.id })
            })
        })
        .collect()
}

fn waiting_tasks() -> Vec<Value> {
    let options = json!([
        { "label": "CSV", "description": "One row per set, opens in any spreadsheet." },
        { "label": "JSON", "description": "Keeps the heart-rate samples with each set." },
    ]);
    vec![
        json!({
            "id": "t-ask", "prompt": "Add an export of past workouts", "title": "Export past workouts", "state": "needs-answer",
            "createdAt": NOW - 3 * MINUTE, "projectPath": "/fixture/fieldnotes", "role": "build", "outcome": "pull-request",
            "question": { "text": "CSV or JSON for the workout export?", "options": options }, "answered": [],
        }),
        json!({
            "id": "t-project", "prompt": "Rename the onboarding screens to match the new copy", "title": "Rename the onboarding screens",
            "state": "needs-project", "createdAt": NOW - 4 * MINUTE, "role": "build", "outcome": "pull-request", "images": 2,
            "answered": [],
        }),
        json!({
            "id": "t-failed", "prompt": "Bump the relay Worker to the new runtime", "title": "Bump the relay Worker", "state": "failed",
            "createdAt": NOW - 7 * MINUTE, "error": "No computer can take this task right now.", "role": "build",
            "outcome": "pull-request", "answered": [],
        }),
        json!({
            "id": "t-wait", "prompt": "Tidy the docs index", "title": "Tidy the docs index", "state": "waiting", "createdAt": NOW - MINUTE,
            "startAt": NOW + 8_000, "projectPath": "/fixture/site", "role": "build", "provider": "claude",
            "model": "claude-sonnet-5-5", "effort": "medium", "outcome": "pull-request", "answered": [],
        }),
    ]
}

#[derive(Debug)]
pub struct Host {
    settings: Map<String, Value>,
    projects: Vec<Value>,
    notes: Vec<Value>,
    imported: bool,
    messages: Vec<Value>,
    tasks: Vec<Value>,
    suggestions: Vec<Value>,
    next_id: usize,
    assistant: Option<(String, u64)>,
}

impl Default for Host {
    fn default() -> Host {
        let settings = json!({
            "enabled": true,
            "name": "Angelo",
            "mascotColor": "#3e9afd",
            "mascotAvatar": "pebble",
            "tourDone": true,
            "roles": [
                { "id": "build", "name": "Build", "description": "Fixes bugs and ships features end to end.", "provider": "claude", "model": "claude-opus-5-5" },
                { "id": "design", "name": "Design", "provider": "claude", "model": "claude-opus-5-5" },
                { "id": "test", "name": "Test", "provider": null, "model": null },
            ],
        });
        let project = |path: &str, name: &str, included: bool, hints: Value, default_hints: &str| json!({ "path": path, "name": name, "included": included, "hints": hints, "defaultHints": default_hints });
        let note = |id: &str, text: &str, group: &str, enabled: bool, project: Value, source: &str| json!({ "id": id, "text": text, "group": group, "enabled": enabled, "project": project, "source": source });
        Host {
            settings: settings.as_object().cloned().unwrap_or_default(),
            projects: vec![
                project("/fixture/milagre-ade", "milagre-ade", true, Value::Null, "Runs agents across Projects, Worktrees and computers."),
                project("/fixture/fieldnotes", "fieldnotes", true, Value::Null, "A workout log for the phone."),
                project("/fixture/site", "site", true, Value::Null, "The website."),
                project("/work/notes-app", "notes-app", true, json!("The phone notes app: Expo, Supabase."), "A notes app."),
                project("/work/landing", "landing", false, Value::Null, "The marketing site."),
            ],
            notes: vec![
                note("n1", "Prefers small PRs with screenshots from the real app.", "work", true, Value::Null, "CLAUDE.md"),
                note("n2", "Never commit with an AI co-author trailer.", "work", true, Value::Null, "CLAUDE.md"),
                note(
                    "n3",
                    "Desktop changes ship on the phone in the same task.",
                    "projects",
                    true,
                    json!("/fixture/milagre-ade"),
                    "AGENTS.md",
                ),
                note("n4", "Uses oxlint, not ESLint.", "tools", false, Value::Null, "Learned"),
            ],
            imported: true,
            messages: Vec::new(),
            tasks: waiting_tasks(),
            suggestions: Vec::new(),
            next_id: 1,
            assistant: None,
        }
    }
}

impl Host {
    /// The started sample tasks, each on its fixture Chat.
    pub fn start_on(&mut self, chats: &[TaskChat]) {
        for (title, task, outcome, role, model, minutes) in STARTED {
            let Some(chat) = chats.iter().find(|chat| chat.title == title) else { continue };
            let provider = if model.starts_with("gpt") { "codex" } else { "claude" };
            self.tasks.push(json!({
                "id": format!("t-{}", chat.id), "prompt": task, "title": task, "state": "started", "createdAt": NOW - minutes * MINUTE,
                "projectPath": chat.project, "sessionId": chat.id, "role": role, "provider": provider, "model": model,
                "effort": "high", "outcome": outcome, "answered": [],
                "reason": {
                    "project": "The request names its screens and files.",
                    "role": "It changes code and opens a PR.",
                    "account": "Least used this week.",
                    "computer": "Most room of the computers that have the files.",
                },
                "room": { "cpu": 0.15, "memoryFree": 0.4, "agents": 2 },
                "checks": [
                    { "kind": "rule", "text": "npm test passes", "expect": "pass" },
                    { "kind": "look", "text": "The empty state keeps its illustration", "expect": "pass" },
                ],
            }));
        }
        self.assistant = chats.iter().find(|chat| chat.title == ASSISTANT).map(|chat| (chat.project.clone(), chat.id));
    }

    pub(super) fn sample_thread(&mut self) {
        let review = self
            .tasks
            .iter()
            .find(|task| task["title"] == "Fix the onboarding hang on Linux")
            .and_then(|task| task["id"].as_str())
            .unwrap_or_default();
        self.messages = sample_messages(review);
        self.tasks.push(json!({
            "id": "t-preview", "state": "waiting", "title": "Update the preview checklist", "projectPath": "/fixture/site",
            "provider": "codex", "model": "gpt-6.1-sol", "createdAt": NOW - MINUTE,
        }));
    }

    fn memory(&self) -> Value {
        let sources = json!([{ "name": "Claude Code", "found": true, "count": 2, "unit": "rules" }, { "name": "Codex", "found": true, "count": 1, "unit": "rules" }, { "name": "Cursor", "found": false }]);
        json!({ "notes": self.notes, "sources": sources, "importedAt": if self.imported { json!(1_764_000_000_000_u64) } else { Value::Null } })
    }

    fn snapshot(&self) -> Value {
        json!({
            "settings": self.settings, "tasks": self.tasks, "memory": self.memory(), "messages": self.messages,
            "suggestions": self.suggestions, "canResolveSuggestions": true,
        })
    }

    /// `orchestrator:send [text, options]`: the message joins the thread waiting for Angelo, with its images and the
    /// message it answers, and a task starts deciding.
    fn send(&mut self, args: &Value) -> Value {
        let text = args.get(0).and_then(Value::as_str).unwrap_or_default().to_string();
        let options = args.get(1).cloned().unwrap_or(Value::Null);
        let mode = options["permissionMode"].as_str().unwrap_or("ask");
        let images = options["images"].as_array().map_or(0, Vec::len);
        let reply = options["replyTo"]
            .as_str()
            .and_then(|id| self.messages.iter().find(|message| message["id"] == id))
            .map(|message| json!({ "id": message["id"], "text": message["text"].as_str().filter(|text| !text.is_empty()).unwrap_or(message["brief"]["summary"].as_str().unwrap_or_default()) }));
        let serial = self.next_id;
        self.next_id += 1;
        let id = format!("sent-{serial}");
        let title: String = text.chars().take(60).collect();
        self.messages.push(json!({
            "id": format!("message-{serial}"), "role": "user", "kind": "text", "text": text, "at": NOW, "taskId": id,
            "images": images, "pending": true, "brief": null, "replyTo": reply,
        }));
        let task = json!({
            "id": id, "prompt": text, "title": title, "state": "routing", "createdAt": NOW, "permissionMode": mode, "projectPath": null,
            "sessionId": null, "computer": null, "images": images, "answered": [],
        });
        self.tasks.push(task.clone());
        task
    }

    fn task_mut(&mut self, args: &Value) -> anyhow::Result<&mut Value> {
        let id = args.get(0).and_then(Value::as_str).unwrap_or_default();
        self.tasks.iter_mut().find(|task| task["id"] == id).ok_or_else(|| anyhow::anyhow!("This is no longer waiting."))
    }

    fn drop_task(&mut self, args: &Value) -> Value {
        let id = args.get(0).and_then(Value::as_str).unwrap_or_default().to_string();
        self.tasks.retain(|task| task["id"] != id.as_str());
        Value::Null
    }

    /// `orchestrator:task:*`: what the owner does to a task by hand.
    fn task_call(&mut self, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        let starting = |task: &mut Value| {
            task["state"] = json!("waiting");
            task["question"] = Value::Null;
            task["startAt"] = json!(NOW + 10_000);
            task.clone()
        };
        Some(match method {
            "orchestrator:task:move" => {
                let column = args.get(1).and_then(Value::as_str).unwrap_or_default();
                if !["running", "needs", "review", "done"].contains(&column) {
                    return Some(Err(anyhow::anyhow!("Move it to Running, Needs you, In review or Done.")));
                }
                self.task_mut(args).and_then(|task| {
                    if task["sessionId"].is_null() {
                        anyhow::bail!("This task has no Chat to move yet.");
                    }
                    Ok(task.clone())
                })
            }
            "orchestrator:task:sidebar" => self.task_mut(args).map(|task| task.clone()),
            "orchestrator:task:checks" => self.change_checks(args),
            "orchestrator:task:delete" | "orchestrator:task:dismiss" | "orchestrator:task:undo" | "orchestrator:task:cancel" => {
                Ok(self.drop_task(args))
            }
            "orchestrator:task:answer" => self.task_mut(args).map(starting),
            "orchestrator:task:project" => {
                let path = args.get(1).cloned().unwrap_or(Value::Null);
                self.task_mut(args).map(|task| {
                    task["projectPath"] = path;
                    starting(task)
                })
            }
            "orchestrator:task:reroute" | "orchestrator:task:start" => self.task_mut(args).map(|task| {
                task["state"] = json!("routing");
                task["error"] = Value::Null;
                task.clone()
            }),
            _ => return None,
        })
    }

    /// The fixture's own call to have Angelo offer a separate task in a Chat: `[chatId, title, brief, permissionMode]`.
    fn offer_suggestion(&mut self, args: &Value) -> Value {
        self.settings.insert("suggestSeparateWorkInChats".into(), json!(true));
        let serial = self.next_id;
        self.next_id += 1;
        self.suggestions.push(json!({
            "id": format!("suggestion-{serial}"), "chatId": args[0], "title": args[1], "brief": args[2],
            "permissionMode": args[3], "automated": false, "status": "pending",
        }));
        Value::Null
    }

    /// `orchestrator:suggestion:resolve [id, action]`: Accept starts a task of the suggestion's id, Not now drops it,
    /// Undo takes the task back while it hasn't started.
    fn resolve_suggestion(&mut self, args: &Value) -> anyhow::Result<Value> {
        let id = args.get(0).and_then(Value::as_str).unwrap_or_default().to_string();
        let action = args.get(1).and_then(Value::as_str).unwrap_or_default().to_string();
        let item = self
            .suggestions
            .iter_mut()
            .find(|item| item["id"] == id.as_str())
            .ok_or_else(|| anyhow::anyhow!("This suggestion is no longer here."))?;
        match action.as_str() {
            "accept" | "accept-brief" => {
                item["status"] = json!("accepted");
                let task = json!({
                    "id": id, "prompt": item["brief"], "title": item["title"], "state": "routing", "createdAt": NOW,
                    "permissionMode": item["permissionMode"], "answered": [],
                });
                self.tasks.push(task);
            }
            "dismiss" => item["status"] = json!("dismissed"),
            "undo" => {
                item["status"] = json!("pending");
                self.tasks.retain(|task| task["id"] != id.as_str());
            }
            other => anyhow::bail!("There is no {other} for a suggestion."),
        }
        Ok(Value::Null)
    }

    /// `orchestrator:idea:resolve [messageId, action]`: the owner's answer to an idea, or Undo.
    fn resolve_idea(&mut self, args: &Value) -> anyhow::Result<Value> {
        let id = args.get(0).and_then(Value::as_str).unwrap_or_default();
        let status = match args.get(1).and_then(Value::as_str).unwrap_or_default() {
            "accept" => "accepted",
            "dismiss" => "dismissed",
            "later" => "later",
            "never" => "never",
            "undo" => "open",
            other => anyhow::bail!("There is no {other} for an idea."),
        };
        let message = self
            .messages
            .iter_mut()
            .find(|message| message["id"] == id && message["idea"].is_object())
            .ok_or_else(|| anyhow::anyhow!("This idea is no longer here."))?;
        message["idea"]["status"] = json!(status);
        Ok(Value::Null)
    }

    /// `orchestrator:task:checks [taskId, { add } | { remove }]`: the brief's checks while the task hasn't started.
    fn change_checks(&mut self, args: &Value) -> anyhow::Result<Value> {
        let task = self.task_mut(args)?.clone();
        if !["waiting", "needs-answer", "needs-project"].contains(&task["state"].as_str().unwrap_or_default()) {
            anyhow::bail!("The checks can't change once the task has started.");
        }
        let change = args.get(1).cloned().unwrap_or(Value::Null);
        let id = task["id"].clone();
        let message = self
            .messages
            .iter_mut()
            .find(|message| message["taskId"] == id && message["brief"].is_object())
            .ok_or_else(|| anyhow::anyhow!("This task has no brief."))?;
        let mut checks = message["brief"]["checks"].as_array().cloned().unwrap_or_default();
        if let Some(add) = change.get("add") {
            checks.push(add.clone());
        }
        if let Some(text) = change.get("remove").and_then(Value::as_str) {
            checks.retain(|check| check["text"] != text);
        }
        message["brief"]["checks"] = Value::Array(checks);
        Ok(task)
    }

    /// `orchestrator:message:stop [messageId]`: the work on a message the owner sent stops, and its task with it.
    fn stop_message(&mut self, args: &Value) -> Value {
        let id = args.get(0).and_then(Value::as_str).unwrap_or_default();
        let task = self.messages.iter_mut().find(|message| message["id"] == id).map(|message| {
            message["pending"] = json!(false);
            message["taskId"].clone()
        });
        self.tasks.retain(|candidate| Some(&candidate["id"]) != task.as_ref());
        Value::Null
    }

    fn images(&self, args: &Value) -> Value {
        let id = args.get(0).and_then(Value::as_str).unwrap_or_default();
        let count = self.messages.iter().find(|message| message["id"] == id).and_then(|message| message["images"].as_u64()).unwrap_or(0);
        (0..count).map(|n| json!({ "id": format!("{id}-{n}"), "name": format!("photo-{}.png", n + 1), "dataUrl": format!("data:image/png;base64,{PREVIEW_IMAGE}") })).collect()
    }

    fn save(&mut self, args: &Value) -> Value {
        if let Some(patch) = args.get(0).and_then(Value::as_object) {
            for (key, value) in patch {
                self.settings.insert(key.clone(), value.clone());
            }
            if let Some(projects) = patch.get("projects").and_then(Value::as_object) {
                for project in &mut self.projects {
                    let path = project.get("path").and_then(Value::as_str).unwrap_or_default().to_string();
                    if let Some(saved) = projects.get(&path) {
                        project["included"] = saved.get("included").cloned().unwrap_or(Value::Bool(true));
                        project["hints"] = saved.get("hints").cloned().unwrap_or(Value::Null);
                    }
                }
            }
        }
        Value::Object(self.settings.clone())
    }
}

fn computers() -> Value {
    json!([
        { "id": "studio", "name": "Studio", "online": true, "cpu": 0.18, "memoryFree": 0.62, "agents": 3, "takesTasks": true },
        { "id": "laptop", "name": "Laptop", "online": false, "cpu": null, "memoryFree": null, "agents": null, "takesTasks": true },
    ])
}

impl Handler for Host {
    fn call(&mut self, _computer: &str, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        if method.starts_with("orchestrator:task:") {
            return self.task_call(method, args);
        }
        Some(Ok(match method {
            "orchestrator:read" => self.snapshot(),
            "pr:merge" if args[0]["number"] == 1020 && args[0]["method"] == "squash" => json!({"ok": true}),
            "orchestrator:send" => self.send(args),
            "orchestrator:assistant:open" => match &self.assistant {
                Some((path, id)) => json!({ "projectPath": path, "sessionId": id }),
                None => return Some(Err(anyhow::anyhow!("Angelo has no Chat yet."))),
            },
            "orchestrator:message:images" => self.images(args),
            "orchestrator:message:stop" => self.stop_message(args),
            "orchestrator:idea:resolve" => return Some(self.resolve_idea(args)),
            "orchestrator:suggestion:offer" => self.offer_suggestion(args),
            "orchestrator:suggestion:resolve" => return Some(self.resolve_suggestion(args)),
            "orchestrator:settings:save" => self.save(args),
            "orchestrator:projects" => Value::Array(self.projects.clone()),
            "orchestrator:computers" => computers(),
            "orchestrator:memory:import" => {
                self.imported = true;
                self.memory()
            }
            "orchestrator:memory:save" => {
                self.notes = args.get(0).and_then(Value::as_array).cloned().unwrap_or_default();
                self.memory()
            }
            "orchestrator:memory:forget" => {
                self.notes.clear();
                self.imported = false;
                self.memory()
            }
            _ => return None,
        }))
    }
}

fn sample_messages(review: &str) -> Vec<Value> {
    vec![
        json!({
            "id": "trail-request", "role": "user", "kind": "text", "at": NOW - MINUTE * 4,
            "text": "Tidy the docs index for the next preview."
        }),
        json!({
            "id": "trail-brief", "role": "bot", "kind": "brief", "at": NOW - MINUTE * 3, "taskId": "t-wait",
            "brief": {
                "title": "Tidy the docs index",
                "summary": "Give the docs index clearer sections and check that the links still work.",
                "assumptions": ["Keep the existing URLs.", "Check the links in the preview build."],
                "checks": [
                    { "kind": "look", "text": "Every section has a heading and a short intro", "expect": "A screenshot of the built index" },
                    { "kind": "rule", "text": "npm run docs:links", "expect": "Exits 0" }
                ],
                "prompt": "Group the documentation by topic, preserve existing routes, and run the preview link check."
            }
        }),
        json!({
            "id": "trail-idea", "role": "bot", "kind": "idea", "at": NOW - MINUTE * 2,
            "text": "The same flaky wait shows up in the sync tests.",
            "idea": {
                "id": "idea-1", "title": "Replace the fixed sleep in the sync tests", "status": "open", "source": "follow-up",
                "brief": "Find the fixed sleeps in the sync tests and wait for the condition they stand for instead.",
                "detail": "tests/sync", "after": "#1702", "projectPath": "/fixture/fieldnotes"
            }
        }),
        json!({
            "id": "trail-reply", "role": "bot", "kind": "text", "at": NOW - MINUTE,
            "text": "Two tasks are ready to start. The onboarding fix is still running its checks.",
            "taskIds": ["t-wait", "t-preview", review],
            "cards": [
                { "kind": "issue", "title": "Preview documentation", "detail": "HBR-28 · Harbor", "status": "Open", "url": "https://example.com/harbor/28" },
                { "kind": "file", "title": "Preview checklist", "detail": "docs/preview.md" }
            ],
            "sources": [{ "title": "Harbor release notes", "url": "https://example.com/harbor/notes" }]
        }),
    ]
}
