//! The fixture's answers to Angelo's settings methods (`orchestrator:read`, `:settings:save`, `:projects`,
//! `:computers` and `:memory:*`), kept in memory: Angelo on, three Projects, two other computers and a few notes.

use serde_json::{Map, Value, json};

use super::Handler;

#[derive(Debug)]
pub struct Host {
    settings: Map<String, Value>,
    projects: Vec<Value>,
    notes: Vec<Value>,
    imported: bool,
    messages: Vec<Value>,
    tasks: Vec<Value>,
}

impl Default for Host {
    fn default() -> Host {
        let settings = json!({ "enabled": true, "name": "Angelo", "mascotColor": "#3e9afd", "mascotAvatar": "pebble" });
        let project = |path: &str, name: &str, included: bool, hints: Value, default_hints: &str| json!({ "path": path, "name": name, "included": included, "hints": hints, "defaultHints": default_hints });
        let note = |id: &str, text: &str, group: &str, enabled: bool, project: Value, source: &str| json!({ "id": id, "text": text, "group": group, "enabled": enabled, "project": project, "source": source });
        Host {
            settings: settings.as_object().cloned().unwrap_or_default(),
            projects: vec![
                project("/work/milagre-ade", "milagre-ade", true, Value::Null, "Runs agents across Projects, Worktrees and computers."),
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
                    json!("/work/milagre-ade"),
                    "AGENTS.md",
                ),
                note("n4", "Uses oxlint, not ESLint.", "tools", false, Value::Null, "Learned"),
            ],
            imported: true,
            messages: Vec::new(),
            tasks: Vec::new(),
        }
    }
}

impl Host {
    fn memory(&self) -> Value {
        let sources =
            json!([{ "name": "Claude Code", "found": true }, { "name": "Codex", "found": true }, { "name": "Cursor", "found": false }]);
        json!({ "notes": self.notes, "sources": sources, "importedAt": if self.imported { json!(1_764_000_000_000_u64) } else { Value::Null } })
    }

    fn snapshot(&self) -> Value {
        json!({ "settings": self.settings, "tasks": self.tasks, "memory": self.memory(), "messages": self.messages })
    }

    /// `orchestrator:send [text, options]`: the message joins the thread waiting for Angelo, and a task starts deciding.
    fn send(&mut self, args: &Value) -> Value {
        let text = args.get(0).and_then(Value::as_str).unwrap_or_default().to_string();
        let mode = args.get(1).and_then(|options| options["permissionMode"].as_str()).unwrap_or("ask");
        let id = format!("t{}", self.tasks.len() + 1);
        let at = crate::data::fixture::NOW;
        let title: String = text.chars().take(60).collect();
        self.messages.push(json!({ "id": format!("m{}", self.messages.len() + 1), "role": "user", "kind": "text", "text": text, "at": at, "taskId": id, "images": 0, "pending": true, "brief": null, "replyTo": null }));
        let task = json!({ "id": id, "prompt": text, "title": title, "state": "routing", "createdAt": at, "permissionMode": mode, "projectPath": null, "sessionId": null, "computer": null });
        self.tasks.push(task.clone());
        task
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
        Some(Ok(match method {
            "orchestrator:read" => self.snapshot(),
            "orchestrator:send" => self.send(args),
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
