//! What Angelo's page reads and writes (`@milagre/shared/orchestrator`): its settings over `ORCHESTRATOR_DEFAULTS`,
//! its memory, the Projects it routes to and the other computers, all through the daemon's `orchestrator:*` methods.

use std::collections::{BTreeMap, BTreeSet};

use rune::TextEdit;
use serde_json::{Map, Value, json};

use crate::app::State;
use crate::data::LOCAL;

pub const MASCOT_COLORS: [&str; 6] = ["#ffffff", "#3e9afd", "#3cbb72", "#f68f3c", "#ad46ff", "#ee5c61"];
pub const MASCOT_AVATARS: [(&str, &str); 8] = [
    ("pebble", "Pebble"),
    ("controller", "Controller"),
    ("barbell", "Barbell"),
    ("mug", "Mug"),
    ("lightbulb", "Lightbulb"),
    ("chat", "Chat"),
    ("sprout", "Sprout"),
    ("watering-can", "Watering Can"),
];
pub const COMPUTER_PREFERENCES: [(&str, &str); 5] =
    [("prefer", "Prefer"), ("normal", "Normal"), ("less", "Less often"), ("manual", "Manual only"), ("never", "Never")];
pub const VETO_SECONDS: [(u64, &str); 4] = [(0, "None"), (30, "30 seconds"), (120, "2 minutes"), (600, "10 minutes")];
pub const START_DELAY_MAX_SECONDS: u64 = 600;
pub const TASK_OUTCOMES: [(&str, &str, &str); 3] = [
    ("pull-request", "PR created", "Done once the task opens a verified PR"),
    ("merged", "PR merged", "Done once its PR is merged"),
    ("reply", "Agent finished", "Done when the agent replies, for work that needs no PR"),
];
pub const TASK_PERMISSION_MODES: [(&str, &str, &str); 4] = [
    ("chat", "Same as new Chats", "The new-Chat mode of the device you send from"),
    ("ask", "Ask for approval", "Approve edits and commands as the agent asks"),
    ("auto", "Auto mode", "Allow changes inside the task's Worktree"),
    ("full", "Full permissions", "Remove filesystem and network limits"),
];
pub const AUTOPILOT: [(&str, &str); 3] = [("answer", "Answer for me"), ("ask", "Ask me first"), ("off", "Off")];
pub const MEMORY_GROUPS: [(&str, &str); 4] =
    [("work", "How you work"), ("projects", "Your Projects"), ("tools", "Your tools"), ("other", "Other")];
pub const CALL_LANGUAGES: [(&str, &str); 2] = [("en", "English"), ("pt", "Português")];
pub const CALL_SPEEDS: [f64; 6] = [0.8, 0.9, 1.0, 1.1, 1.25, 1.5];
pub const CALL_VOICES_EN: [(&str, &str, &str); 6] = [
    ("af_heart", "Heart", "American, warm"),
    ("af_bella", "Bella", "American, bright"),
    ("af_nicole", "Nicole", "American, soft"),
    ("am_michael", "Michael", "American, calm"),
    ("am_fenrir", "Fenrir", "American, deep"),
    ("bf_emma", "Emma", "British"),
];
pub const CALL_VOICES_PT: [(&str, &str, &str); 3] =
    [("pf_dora", "Dora", "Brazilian"), ("pm_alex", "Alex", "Brazilian"), ("pm_santa", "Santa", "Brazilian, deep")];

/// `ORCHESTRATOR_DEFAULTS`, the roles included (`DEFAULT_ROLES`).
pub fn defaults() -> Map<String, Value> {
    let role = |id: &str, name: &str, description: &str, provider: Value, model: Value, effort: Value| json!({ "id": id, "name": name, "description": description, "provider": provider, "model": model, "effort": effort, "instructions": null });
    let value = json!({
        "enabled": false,
        "autopilot": "answer",
        "vetoSeconds": 30,
        "useOtherComputers": true,
        "computerPreferences": {},
        "router": { "provider": "claude", "model": "claude-haiku-4-5" },
        "assistant": { "provider": "claude", "model": "claude-sonnet-5-5" },
        "whenUnsure": "ask",
        "account": "least-used",
        "roles": [
            role("architecture", "Architecture", "Plans structure, boundaries and technical direction.", json!("codex"), json!("gpt-6-astra"), json!("high")),
            role("build", "Build", "Fixes bugs and ships features end to end.", json!("claude"), json!("claude-opus-5-5"), json!("high")),
            role("design", "Design", "Works on interface, interaction and visual design.", json!("claude"), json!("claude-opus-5-5"), json!("high")),
            role("security", "Security", "Researches vulnerabilities and recommends hardening.", json!("codex"), json!("gpt-6.1-sol"), json!("high")),
            role("test", "Test", "Writes and runs tests.", Value::Null, Value::Null, Value::Null),
            role("research", "Research", "Reads code and the web to answer a question. Changes nothing.", json!("claude"), json!("claude-sonnet-5-5"), json!("medium")),
        ],
        "projects": {},
        "hideTaskChats": true,
        "notify": true,
        "outcome": "pull-request",
        "permissionMode": "chat",
        "mascotColor": "#3e9afd",
        "mascotAvatar": "pebble",
        "callVoices": { "en": "af_heart", "pt": "pf_dora" },
        "callSpeed": 1,
        "callLanguage": "en",
        "name": "Angelo",
        "boardHidden": true,
        "todayOpenOnGithub": false,
        "autoStart": true,
        "startDelaySeconds": 10,
        "learnFromChat": true,
        "suggestSeparateWorkInChats": false,
        "suggestionScope": "personal",
        "ideasFollowUps": false,
        "ideasScout": false,
        "ideasPerDay": 10,
        "ideasQuiet": { "from": 22, "to": 8 },
        "ideasNotify": true,
        "ideasVoice": true,
        "babysitTasks": true,
        "babysitSidebarChats": false,
        "babysitTakeOver": "idle",
        "babysitMemory": true,
        "babysitLearn": false,
        "babysitNotifyReady": true,
        "tourDone": false,
    });
    value.as_object().cloned().unwrap_or_default()
}

/// A Project Angelo can route to.
#[derive(Clone, Debug, PartialEq)]
pub struct Project {
    pub path: String,
    pub name: String,
    pub included: bool,
    pub hints: Option<String>,
    pub default_hints: Option<String>,
}

/// Another computer a task can run on.
#[derive(Clone, Debug, PartialEq)]
pub struct Computer {
    pub id: String,
    pub name: String,
    pub online: bool,
    pub cpu: Option<f64>,
    pub memory_free: Option<f64>,
    pub agents: Option<u64>,
    pub takes_tasks: bool,
}

/// One thing Angelo remembers.
#[derive(Clone, Debug, PartialEq)]
pub struct Note {
    pub id: String,
    pub text: String,
    pub group: String,
    pub enabled: bool,
    pub project: Option<String>,
    pub source: String,
    pub raw: Value,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Memory {
    pub notes: Vec<Note>,
    pub found: Vec<String>,
    pub imported: bool,
}

/// What the page shows and holds between saves.
#[derive(Clone, Debug, Default)]
pub struct Model {
    pub loaded: bool,
    pub settings: Map<String, Value>,
    pub memory: Memory,
    pub projects: Option<Vec<Project>>,
    pub computers: Option<Vec<Computer>>,
    pub error: Option<String>,
    pub memory_error: Option<String>,
    pub page: Option<super::pages::Page>,
    pub confirm_forget: bool,
    pub name: TextEdit,
    pub delay: TextEdit,
    pub query: TextEdit,
    pub open_roles: BTreeSet<String>,
    pub instructions: BTreeMap<String, TextEdit>,
    /// The Project whose hints the dialog edits, and the draft.
    pub hint: Option<(String, TextEdit)>,
}

impl Model {
    pub fn str(&self, key: &str) -> &str {
        self.settings.get(key).and_then(Value::as_str).unwrap_or_default()
    }

    pub fn flag(&self, key: &str) -> bool {
        self.settings.get(key).and_then(Value::as_bool) == Some(true)
    }

    pub fn number(&self, key: &str) -> f64 {
        self.settings.get(key).and_then(Value::as_f64).unwrap_or_default()
    }

    pub fn enabled(&self) -> bool {
        self.flag("enabled")
    }

    /// A `{ provider, model }` setting (`router`, `assistant`).
    pub fn route(&self, key: &str) -> (String, String) {
        let route = self.settings.get(key);
        let part = |name: &str| route.and_then(|route| route.get(name)).and_then(Value::as_str).unwrap_or_default().to_string();
        (part("provider"), part("model"))
    }

    pub fn roles(&self) -> Vec<Value> {
        self.settings.get("roles").and_then(Value::as_array).cloned().unwrap_or_default()
    }

    pub fn object(&self, key: &str) -> Map<String, Value> {
        self.settings.get(key).and_then(Value::as_object).cloned().unwrap_or_default()
    }
}

fn text_of(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(Value::as_str).map(str::to_string)
}

pub fn parse_settings(raw: Option<&Value>) -> Map<String, Value> {
    let mut settings = defaults();
    if let Some(saved) = raw.and_then(Value::as_object) {
        for (key, value) in saved {
            if !value.is_null() || key == "ideasQuiet" {
                settings.insert(key.clone(), value.clone());
            }
        }
    }
    settings
}

pub fn parse_memory(raw: Option<&Value>) -> Memory {
    let Some(raw) = raw else { return Memory::default() };
    let notes = raw.get("notes").and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default();
    let sources = raw.get("sources").and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default();
    Memory {
        notes: notes
            .iter()
            .filter_map(|note| {
                Some(Note {
                    id: text_of(note, "id")?,
                    text: text_of(note, "text")?,
                    group: text_of(note, "group").unwrap_or_else(|| "other".into()),
                    enabled: note.get("enabled").and_then(Value::as_bool) != Some(false),
                    project: text_of(note, "project"),
                    source: text_of(note, "source").unwrap_or_default(),
                    raw: note.clone(),
                })
            })
            .collect(),
        found: sources
            .iter()
            .filter(|source| source.get("found").and_then(Value::as_bool) == Some(true))
            .filter_map(|source| text_of(source, "name"))
            .collect(),
        imported: raw.get("importedAt").is_some_and(|at| !at.is_null()),
    }
}

pub fn parse_projects(raw: &Value) -> Vec<Project> {
    let list = raw.as_array().map(Vec::as_slice).unwrap_or_default();
    list.iter()
        .filter_map(|project| {
            Some(Project {
                path: text_of(project, "path")?,
                name: text_of(project, "name")?,
                included: project.get("included").and_then(Value::as_bool) != Some(false),
                hints: text_of(project, "hints").filter(|hints| !hints.is_empty()),
                default_hints: text_of(project, "defaultHints").filter(|hints| !hints.is_empty()),
            })
        })
        .collect()
}

pub fn parse_computers(raw: &Value) -> Vec<Computer> {
    let list = raw.as_array().map(Vec::as_slice).unwrap_or_default();
    list.iter()
        .filter_map(|computer| {
            Some(Computer {
                id: text_of(computer, "id")?,
                name: text_of(computer, "name")?,
                online: computer.get("online").and_then(Value::as_bool) == Some(true),
                cpu: computer.get("cpu").and_then(Value::as_f64),
                memory_free: computer.get("memoryFree").and_then(Value::as_f64),
                agents: computer.get("agents").and_then(Value::as_u64),
                takes_tasks: computer.get("takesTasks").and_then(Value::as_bool) != Some(false),
            })
        })
        .collect()
}

/// `computerLine`: how loaded an online computer is, or Offline.
pub fn computer_line(computer: &Computer) -> String {
    if !computer.online {
        return "Offline".into();
    }
    let percent = |share: f64| (share * 100.0).round() as i64;
    let parts = [
        computer.cpu.map(|cpu| format!("{}% CPU", percent(cpu))),
        computer.memory_free.map(|free| format!("{}% memory free", percent(free))),
        computer.agents.map(|agents| format!("{agents} {} running", if agents == 1 { "agent" } else { "agents" })),
        (!computer.takes_tasks).then(|| "Update Milagre there to send it tasks".to_string()),
    ];
    let line = parts.into_iter().flatten().collect::<Vec<_>>().join(" · ");
    if line.is_empty() { "Online".into() } else { line }
}

/// `memorySummary`: how many notes and where they came from.
pub fn memory_summary(memory: &Memory) -> String {
    if !memory.imported && memory.notes.is_empty() {
        return "Nothing read yet".into();
    }
    format!("{}{}", notes_count(memory.notes.len()), read_from(memory))
}

pub fn notes_count(count: usize) -> String {
    format!("{count} {}", if count == 1 { "note" } else { "notes" })
}

pub fn read_from(memory: &Memory) -> String {
    if memory.found.is_empty() { String::new() } else { format!(", read from {}", memory.found.join(", ")) }
}

const READ: &str = "angelo/read";
const SAVE: &str = "angelo/save";
const MEMORY: &str = "angelo/memory";
const PROJECTS: &str = "angelo/projects";
const COMPUTERS: &str = "angelo/computers";

/// Reads Angelo's settings and memory, then its Projects and computers. The page stays empty until the settings
/// answer, and Projects reads "Loading Projects…" until its list does.
pub fn load(s: &mut State) {
    let page = s.settings.pages.angelo.page;
    s.settings.pages.angelo = Model { page, ..Model::default() };
    s.settings_request(READ, LOCAL, "orchestrator:read", json!([]), |s, answer| {
        let model = &mut s.settings.pages.angelo;
        match answer {
            Ok(snapshot) => {
                model.loaded = snapshot.get("settings").is_some();
                model.settings = parse_settings(snapshot.get("settings"));
                model.memory = parse_memory(snapshot.get("memory"));
            }
            Err(error) => {
                model.settings = defaults();
                model.error = Some(error.to_string());
            }
        }
        model.name = TextEdit::new(model.str("name"));
        model.delay = TextEdit::new((model.number("startDelaySeconds").round() as u64).to_string());
    });
    read_projects(s);
    s.settings_request(COMPUTERS, LOCAL, "orchestrator:computers", json!([]), |s, answer| {
        s.settings.pages.angelo.computers = Some(answer.map(|list| parse_computers(&list)).unwrap_or_default());
    });
}

/// `orchestrator:changed`: Angelo's settings and memory again; a field being typed in keeps its text.
pub fn follow(s: &mut State) {
    s.settings_request(READ, LOCAL, "orchestrator:read", json!([]), |s, answer| {
        let Ok(snapshot) = answer else { return };
        let model = &mut s.settings.pages.angelo;
        model.loaded = snapshot.get("settings").is_some();
        model.settings = parse_settings(snapshot.get("settings"));
        model.memory = parse_memory(snapshot.get("memory"));
        if !model.name.focused {
            model.name = TextEdit::new(model.str("name"));
        }
        if !model.delay.focused {
            model.delay = TextEdit::new((model.number("startDelaySeconds").round() as u64).to_string());
        }
    });
}

fn read_projects(s: &mut State) {
    s.settings_request(PROJECTS, LOCAL, "orchestrator:projects", json!([]), |s, answer| {
        s.settings.pages.angelo.projects = Some(answer.map(|list| parse_projects(&list)).unwrap_or_default());
    });
}

/// Saves `patch` the way main does: shown at once, then what the daemon kept; a failure shows over the page. While
/// Angelo is off only turning it on saves, as main's options are inert then.
pub fn save(s: &mut State, patch: Value) {
    save_then(s, patch, |_| {});
}

fn save_then(s: &mut State, patch: Value, then: impl FnOnce(&mut State) + 'static) {
    let Some(fields) = patch.as_object().cloned() else { return };
    let angelo = &mut s.settings.pages.angelo;
    if !angelo.enabled() && !fields.contains_key("enabled") {
        return;
    }
    angelo.error = None;
    for (key, value) in &fields {
        angelo.settings.insert(key.clone(), value.clone());
    }
    s.settings_request(SAVE, LOCAL, "orchestrator:settings:save", json!([patch]), |s, answer| {
        match answer {
            Ok(saved) => s.settings.pages.angelo.settings = parse_settings(Some(&saved)),
            Err(error) => s.settings.pages.angelo.error = Some(error.to_string()),
        }
        then(s);
    });
}

/// Runs a memory method, then reads the memory again.
pub fn memory_call(s: &mut State, method: &str, args: Value) {
    s.settings.pages.angelo.memory_error = None;
    s.settings_request(format!("{MEMORY}/{method}"), LOCAL, method, args, |s, answer| {
        if let Err(error) = answer {
            s.settings.pages.angelo.memory_error = Some(error.to_string());
            return;
        }
        s.settings_request(READ, LOCAL, "orchestrator:read", json!([]), |s, answer| {
            if let Ok(snapshot) = answer {
                s.settings.pages.angelo.memory = parse_memory(snapshot.get("memory"));
                s.settings.pages.angelo.settings = parse_settings(snapshot.get("settings"));
            }
        });
    });
}

/// Whether the memory method `method` (Read again's import, Forget's forget) is waiting for the daemon.
pub fn memory_running(s: &State, method: &str) -> bool {
    s.settings_loading(&format!("{MEMORY}/{method}"))
}

/// Saves the Projects' include and hints, then reads them again.
pub fn save_project(s: &mut State, path: &str, included: bool, hints: Option<String>) {
    let mut projects = s.settings.pages.angelo.object("projects");
    projects.insert(path.to_string(), json!({ "included": included, "hints": hints }));
    save_then(s, json!({ "projects": projects }), read_projects);
}
