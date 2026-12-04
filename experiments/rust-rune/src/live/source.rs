//! [`LiveSource`]: the [`DataSource`] a window reads while it shows Milagre's daemon. The shell's reads are ready at
//! once, read from the [`super::store::LiveStore`] the driver keeps current; what is not held yet (a Chat's window) is
//! asked of the driver and answered as missing until it lands and the window draws again.
//!
//! Read-only for Chats: `project:open` is refused, pull requests are not read (an empty snapshot). The composer's
//! writes are kept in a [`Recorder`] and never reach the daemon; files and skills come back empty, and models are this
//! computer's `agent:models`, read with the recent Projects. Settings' calls and the Terminals reach the daemon as
//! futures that run when polled ([`Live::request`]) on connections of their own, and wake the window when they land.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use anyhow::anyhow;

use serde_json::{Value, json};

use super::daemon::SETTINGS;
use super::driver::Live;
use super::terminals::{self, Commands};
use crate::data::terminal::{OpenTerminal, TerminalInfo, TerminalProfiles, TerminalRead};
use crate::data::{Action, ActionReply, AgentModels, NewChatRequest, OutgoingMessage, Recorder, Skill, Write};
use crate::data::{
    ChatId, ChatRuns, ComputerId, ComputersSnapshot, DataFuture, DataSource, LOCAL, MemorySettings, MessagePage, OpenProject, PageRequest,
    Project, PullRequestSnapshot, ScopeKey, SettingsMap, StateRead, StateStamp, UsageSnapshot, ready, then,
};
use crate::logic::keybindings::rules::RuleDraft;
use crate::logic::keybindings::{KeybindingRule, KeybindingsState};

/// What the sidebar calls this computer while `computers:list` has not answered (the vault is locked).
pub const THIS_COMPUTER: &str = "This computer";

/// The file in this app's own folder ([`crate::platform::state_dir`]) where the settings Electron keeps in its
/// preferences store live, since this window must never write Milagre's.
pub const SETTINGS_FILE: &str = "settings.json";

/// The live [`DataSource`] over a [`Live`] connection.
#[derive(Clone)]
pub struct LiveSource {
    live: Arc<Live>,
    settings: Arc<MemorySettings>,
    settings_file: Option<PathBuf>,
    recorder: Recorder,
}

impl LiveSource {
    /// The live source, keeping the window's own settings in [`SETTINGS_FILE`] under this app's folder.
    pub fn new(live: Arc<Live>) -> LiveSource {
        LiveSource::with_settings_file(live, crate::platform::state_dir().map(|dir| dir.join(SETTINGS_FILE)))
    }

    /// The live source keeping the window's own settings in `file`, or only in memory without one.
    pub fn with_settings_file(live: Arc<Live>, file: Option<PathBuf>) -> LiveSource {
        let saved = file.as_deref().map(read_settings_file).unwrap_or_default();
        LiveSource { live, settings: Arc::new(MemorySettings::with_saved(saved)), settings_file: file, recorder: Recorder::default() }
    }

    pub fn live(&self) -> &Arc<Live> {
        &self.live
    }

    fn commands(&self) -> Arc<dyn Commands> {
        self.live.clone()
    }

    /// The composer's writes this window kept instead of sending them.
    pub fn recorder(&self) -> &Recorder {
        &self.recorder
    }

    fn projects(&self, computer: &str) -> Vec<Project> {
        self.live.store.read(|reducer| {
            if computer == LOCAL {
                reducer.local_projects()
            } else {
                reducer.remote.get(computer).map(|remote| remote.projects.clone()).unwrap_or_default()
            }
        })
    }

    fn open(&self, project: Project) -> Option<OpenProject> {
        let read = self.live.store.read(|reducer| reducer.state_of(project.scope().as_str()))?;
        Some(OpenProject { project, state: Some(read.state), stamp: read.stamp })
    }
}

impl DataSource for LiveSource {
    fn computers(&self) -> DataFuture<ComputersSnapshot> {
        let mut snapshot = self.live.store.read(|reducer| reducer.computers.clone());
        if snapshot.this_mac.is_empty() {
            snapshot.this_mac = THIS_COMPUTER.into();
        }
        ready(Ok(snapshot))
    }

    fn recent_projects(&self, computer: ComputerId) -> DataFuture<Vec<Project>> {
        ready(Ok(self.projects(&computer)))
    }

    fn current_project(&self) -> DataFuture<Option<OpenProject>> {
        let projects = self.projects(LOCAL);
        ready(Ok(projects.into_iter().filter(|project| !project.hidden).find_map(|project| self.open(project))))
    }

    fn open_project(&self, _computer: ComputerId, folder: Arc<str>) -> DataFuture<OpenProject> {
        ready(Err(anyhow!("{folder}: this window reads Milagre's daemon and opens no Projects")))
    }

    fn read_project(&self, computer: ComputerId, path: Arc<str>, with_state: bool) -> DataFuture<OpenProject> {
        let project = self.projects(&computer).into_iter().find(|project| project.path == path);
        let Some(project) = project else { return ready(Err(anyhow!("{path} is not open on {computer}"))) };
        let open = self.open(project.clone()).unwrap_or(OpenProject { project, state: None, stamp: StateStamp::default() });
        ready(Ok(if with_state { open } else { OpenProject { state: None, ..open } }))
    }

    fn read_state(&self, scope: ScopeKey) -> DataFuture<StateRead> {
        let read = self.live.store.read(|reducer| reducer.state_of(scope.as_str()));
        ready(read.ok_or_else(|| anyhow!("{} has no state yet", scope.as_str())))
    }

    fn chat_runs(&self, computer: ComputerId) -> DataFuture<ChatRuns> {
        ready(Ok(self.live.store.read(|reducer| reducer.runs_of(&computer))))
    }

    fn chat_messages(&self, scope: ScopeKey, chat: ChatId, page: PageRequest) -> DataFuture<MessagePage> {
        let key = scope.chat_key(chat);
        if page.before.is_some() {
            return ready(Err(anyhow!("{key}: earlier pages load through Live::earlier")));
        }
        let (held, reading) = self
            .live
            .store
            .read(|reducer| (reducer.window(&key).map(|window| window.page()), reducer.windows.reader() == Some(key.as_str())));
        if held.is_none() || !reading {
            self.live.open(Some(&key));
        }
        ready(held.ok_or_else(|| anyhow!("{key}: its messages are loading")))
    }

    fn pull_requests(&self, _scope: ScopeKey) -> DataFuture<PullRequestSnapshot> {
        ready(Ok(PullRequestSnapshot::default()))
    }

    fn cached_usage(&self, computer: ComputerId) -> DataFuture<UsageSnapshot> {
        let usage = if &*computer == LOCAL { self.live.store.read(|reducer| reducer.usage.clone()) } else { UsageSnapshot::default() };
        ready(Ok(usage))
    }

    fn project_files(&self, _scope: ScopeKey) -> DataFuture<Vec<Arc<str>>> {
        ready(Ok(Vec::new()))
    }

    fn skills(&self, _scope: ScopeKey) -> DataFuture<Vec<Skill>> {
        ready(Ok(Vec::new()))
    }

    fn draft(&self, chat_key: Arc<str>) -> DataFuture<Option<Arc<str>>> {
        ready(Ok(self.recorder.draft(&chat_key)))
    }

    fn save_draft(&self, chat_key: Arc<str>, text: Arc<str>) -> DataFuture<()> {
        self.recorder.save_draft(&chat_key, text);
        ready(Ok(()))
    }

    fn send_message(&self, scope: ScopeKey, chat: ChatId, message: OutgoingMessage) -> DataFuture<()> {
        self.recorder.record(Action::Send { scope, chat, message });
        ready(Ok(()))
    }

    fn start_chat(&self, request: NewChatRequest) -> DataFuture<()> {
        self.recorder.record(Action::StartChat(request));
        ready(Ok(()))
    }

    fn interrupt(&self, scope: ScopeKey, chat: ChatId) -> DataFuture<()> {
        self.recorder.record(Action::Interrupt { scope, chat });
        ready(Ok(()))
    }

    fn send_queued_now(&self, scope: ScopeKey, chat: ChatId, id: Arc<str>) -> DataFuture<()> {
        self.recorder.record(Action::SendQueuedNow { scope, chat, id });
        ready(Ok(()))
    }

    fn remove_queued(&self, scope: ScopeKey, chat: ChatId, id: Arc<str>) -> DataFuture<()> {
        self.recorder.record(Action::RemoveQueued { scope, chat, id });
        ready(Ok(()))
    }

    fn models(&self, scope: ScopeKey) -> DataFuture<AgentModels> {
        let models = if scope.computer() == LOCAL { self.live.store.read(|reducer| reducer.models.clone()) } else { AgentModels::new() };
        ready(Ok(models))
    }

    fn write(&self, write: Write) -> DataFuture<ActionReply> {
        match write {
            Write::Composer(action) => {
                self.recorder.record(action);
                ready(Ok(ActionReply::default()))
            }
            other => ready(Err(anyhow!("This computer can't {} yet.", other.method()))),
        }
    }

    fn read_settings(&self) -> DataFuture<SettingsMap> {
        let mut settings = self.settings.read();
        for (method, read) in HOST_SETTINGS {
            if let Ok(answer) = self.live.command(LOCAL, method, json!([])) {
                read(&answer, &mut settings);
            }
        }
        ready(Ok(settings))
    }

    fn save_settings(&self, patch: SettingsMap) -> DataFuture<SettingsMap> {
        let writes: Vec<DataFuture<Value>> = patch
            .iter()
            .filter_map(|(key, value)| host_write(key, value))
            .map(|(method, args)| self.live.request(SETTINGS, LOCAL, method, args))
            .collect();
        let saved = self.settings.save(patch);
        if let Some(file) = &self.settings_file
            && let Err(error) = write_settings_file(file, &saved)
        {
            return ready(Err(anyhow!("Couldn't keep the settings in {}: {error}", file.display())));
        }
        Box::pin(async move {
            for write in writes {
                write.await?;
            }
            Ok(saved)
        })
    }

    fn routines(&self, computer: ComputerId) -> DataFuture<Vec<crate::data::routines::Routine>> {
        ready(super::routines::list(&self.live, &computer))
    }

    fn routine_call(
        &self,
        computer: ComputerId,
        call: crate::data::routines::RoutineCall,
    ) -> DataFuture<crate::data::routines::RoutineReply> {
        ready(super::routines::call(&self.live, &computer, &call))
    }

    fn settings_call(&self, computer: ComputerId, method: String, args: Value) -> DataFuture<Value> {
        if method.starts_with("app:dictation-") && &*computer == crate::data::LOCAL {
            return crate::platform::speech::host().call(&method, &args);
        }
        self.live.request(SETTINGS, &computer, &method, args)
    }

    fn canvas(&self) -> DataFuture<crate::data::CanvasSnapshot> {
        then(self.live.request(SETTINGS, LOCAL, "canvas:snapshot", json!([])), |answer| super::canvas::snapshot(&answer))
    }

    fn linked_work(&self) -> DataFuture<crate::data::LinkedWork> {
        then(self.live.request(SETTINGS, LOCAL, "linked:snapshot", json!([])), |answer| super::canvas::linked_work(&answer))
    }

    fn canvas_write(&self, write: crate::data::CanvasWrite) -> DataFuture<Option<Vec<crate::data::CanvasLink>>> {
        let answers = write.answers_links();
        then(self.live.request(SETTINGS, LOCAL, write.method(), write.args()), move |answer| {
            if answers { super::canvas::links(&answer).map(Some) } else { Ok(None) }
        })
    }

    fn named_links(&self) -> DataFuture<Vec<crate::data::NamedLink>> {
        then(self.live.request(SETTINGS, LOCAL, "link:list", json!([])), |answer| super::canvas::named_links(&answer))
    }

    fn open_link(&self, id: String) -> DataFuture<crate::data::OpenLink> {
        then(self.live.request(SETTINGS, LOCAL, "link:open", json!([id])), |answer| super::canvas::open_link(&answer))
    }

    fn simulator_call(&self, lane: &str, computer: ComputerId, method: String, args: Value) -> DataFuture<Value> {
        self.live.request(lane, &computer, &method, args)
    }

    fn read_keybindings(&self, computer: ComputerId) -> DataFuture<KeybindingsState> {
        then(self.live.request(SETTINGS, &computer, "keybindings:read", json!([])), |answer| Ok(keybindings(&answer)))
    }

    fn set_keybinding_command(&self, computer: ComputerId, command: String, rules: Vec<RuleDraft>) -> DataFuture<KeybindingsState> {
        let rules: Vec<Value> = rules
            .iter()
            .map(|rule| match &rule.when {
                Some(when) => json!({ "key": rule.key, "when": when }),
                None => json!({ "key": rule.key }),
            })
            .collect();
        then(self.live.request(SETTINGS, &computer, "keybindings:set-command", json!([command, rules])), |answer| Ok(keybindings(&answer)))
    }

    fn reset_keybindings(&self, computer: ComputerId) -> DataFuture<KeybindingsState> {
        then(self.live.request(SETTINGS, &computer, "keybindings:reset", json!([])), |answer| Ok(keybindings(&answer)))
    }

    fn terminal_profiles(&self, chat: Arc<str>) -> DataFuture<TerminalProfiles> {
        terminals::profiles(self.live.as_ref(), &chat)
    }

    fn terminal_set_shell(&self, chat: Arc<str>, shell: Option<String>) -> DataFuture<TerminalProfiles> {
        terminals::set_shell(self.live.as_ref(), &chat, shell)
    }

    fn terminal_list(&self, chat: Arc<str>) -> DataFuture<Vec<TerminalInfo>> {
        terminals::list(self.live.as_ref(), &chat)
    }

    fn terminal_open(&self, request: OpenTerminal) -> DataFuture<TerminalInfo> {
        terminals::open(self.live.as_ref(), request)
    }

    fn terminal_read(&self, chat: Arc<str>, id: Arc<str>, after: u64, limit: Option<u64>) -> DataFuture<TerminalRead> {
        terminals::read(self.commands(), &chat, &id, after, limit)
    }

    fn terminal_input(&self, chat: Arc<str>, id: Arc<str>, data: String) -> DataFuture<bool> {
        terminals::input(self.live.as_ref(), &chat, &id, data)
    }

    fn terminal_resize(&self, chat: Arc<str>, id: Arc<str>, cols: u16, rows: u16) -> DataFuture<()> {
        terminals::resize(self.live.as_ref(), &chat, &id, cols, rows)
    }

    fn terminal_close(&self, chat: Arc<str>, id: Arc<str>) -> DataFuture<()> {
        terminals::close(self.commands(), &chat, &id)
    }

    fn terminal_wake(&self) {
        self.live.store.wake();
    }

    fn wakes_window(&self) -> bool {
        true
    }
}

type HostRead = fn(&Value, &mut SettingsMap);

/// The settings the daemon keeps rather than the renderer, and how each answer folds into the settings object.
const HOST_SETTINGS: [(&str, HostRead); 4] = [
    ("context:settings:read", |answer, settings| {
        if let Some(follow_ups) = answer.get("followUps") {
            settings.insert("followUps".into(), follow_ups.clone());
        }
    }),
    ("done:settings:read", |answer, settings| {
        if let Some(hours) = answer.get("retentionHours") {
            settings.insert("doneRetentionHours".into(), hours.clone());
        }
    }),
    ("device-notes:read", |answer, settings| {
        if let Some(on) = answer.get("enabled").and_then(Value::as_bool) {
            settings.insert("deviceNotes".into(), Value::Bool(on));
        }
    }),
    ("app-update:auto:read", |answer, settings| {
        let on = answer.as_bool().or_else(|| answer.get("enabled").and_then(Value::as_bool));
        if let Some(on) = on {
            settings.insert("autoUpdate".into(), Value::Bool(on));
        }
    }),
];

/// The settings a file kept, or none when it is missing or unreadable.
pub fn read_settings_file(file: &Path) -> SettingsMap {
    std::fs::read_to_string(file).ok().and_then(|text| serde_json::from_str::<SettingsMap>(&text).ok()).unwrap_or_default()
}

/// Keeps `settings` in `file`, without the keys the daemon owns (read from it on every start).
pub fn write_settings_file(file: &Path, settings: &SettingsMap) -> std::io::Result<()> {
    let own: SettingsMap =
        settings.iter().filter(|(key, value)| host_write(key, value).is_none()).map(|(k, v)| (k.clone(), v.clone())).collect();
    crate::platform::write_json(file, &Value::Object(own))
}

/// The daemon write a saved setting needs, if the daemon keeps it.
fn host_write(key: &str, value: &Value) -> Option<(&'static str, Value)> {
    match key {
        "followUps" => Some(("context:settings:save", json!([{ "followUps": value }]))),
        "doneRetentionHours" => Some(("done:settings:save", json!([{ "retentionHours": value }]))),
        "autoUpdate" => Some(("app-update:auto:save", json!([value.as_bool() == Some(true)]))),
        "deviceNotes" => Some(("device-notes:save", json!([value.as_bool() == Some(true)]))),
        _ => None,
    }
}

/// `KeybindingsState` from the host's answer: `{ path, rules: [{ key, command, when? }], issues }`.
fn keybindings(answer: &Value) -> KeybindingsState {
    let text = |value: &Value, key: &str| value.get(key).and_then(Value::as_str).map(str::to_owned);
    let rules = answer.get("rules").and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default();
    KeybindingsState {
        path: text(answer, "path").unwrap_or_default(),
        rules: rules
            .iter()
            .filter_map(|rule| {
                Some(KeybindingRule {
                    key: text(rule, "key")?,
                    command: text(rule, "command")?,
                    when: text(rule, "when").filter(|w| !w.is_empty()),
                })
            })
            .collect(),
        issues: answer
            .get("issues")
            .and_then(Value::as_array)
            .map(|issues| issues.iter().filter_map(|issue| issue.as_str().map(str::to_owned)).collect())
            .unwrap_or_default(),
    }
}
