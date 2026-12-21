//! [`LiveSource`]: the [`DataSource`] a window reads while it shows Milagre's daemon. The shell's reads are ready at
//! once, read from the [`super::store::LiveStore`] the driver keeps current; what is not held yet (a Chat's window) is
//! asked of the driver and answered as missing until it lands and the window draws again.
//!
//! Every write goes to the daemon as main's desktop sends it ([`super::writes`]), started at once on the Chat's
//! computer. Drafts stay in this window's memory ([`Recorder`]); models are this computer's `agent:models`, read with
//! the recent Projects. Reads that are not held reach the daemon as futures that run when polled ([`Live::request`]) on
//! connections of their own, and wake the window when they land.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use anyhow::anyhow;

use serde_json::{Value, json};

use super::calls::started;
use super::context::LiveContext;
use super::daemon::SETTINGS;
use super::driver::Live;
use super::reads::{self, FRESH_FOR};
use super::review::{self, REVIEW};
use super::terminals::{self, Commands};
use super::topics::Follow;
use super::writes::{self, Archives};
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
    archives: Arc<Archives>,
    /// The [`HOST_PUSHES`] the host settings were last read after.
    host_pushes: Arc<std::sync::atomic::AtomicU64>,
    /// Drafts and sidebar choices kept for the next launch, beside [`SETTINGS_FILE`].
    device: Arc<super::device::DeviceFile>,
}

/// The pushes that change a setting the daemon keeps (main's `onContextSettings`, `onDoneSettings`,
/// `onDeviceNotesChanged`, `onAutoUpdateChanged`): the window reads its host settings again after one.
const HOST_PUSHES: [&str; 3] = ["context:settings", "done:settings", "app-update:auto"];

impl LiveSource {
    /// The live source, keeping the window's own settings in [`SETTINGS_FILE`] under this app's folder.
    pub fn new(live: Arc<Live>) -> LiveSource {
        LiveSource::with_settings_file(live, crate::platform::state_dir().map(|dir| dir.join(SETTINGS_FILE)))
    }

    /// The live source keeping the window's own settings in `file`, or only in memory without one.
    pub fn with_settings_file(live: Arc<Live>, file: Option<PathBuf>) -> LiveSource {
        let saved = file.as_deref().map(read_settings_file).unwrap_or_default();
        let device =
            super::device::DeviceFile::open(file.as_deref().and_then(Path::parent).map(|dir| dir.join(super::device::DEVICE_FILE)));
        let recorder = Recorder::default();
        for (key, text) in device.drafts() {
            recorder.save_draft(&key, text);
        }
        let source = LiveSource {
            live,
            settings: Arc::new(MemorySettings::with_saved(saved)),
            settings_file: file,
            recorder,
            archives: Arc::new(Archives::new(writes::after())),
            host_pushes: Arc::default(),
            device: Arc::new(device),
        };
        source.read_host_settings();
        source
    }

    /// Reads the settings the daemon keeps off the window's thread, folds them into the settings, and moves
    /// [`crate::data::HOST_SETTINGS`] so Settings reads them again.
    fn read_host_settings(&self) {
        let reads: Vec<(DataFuture<Value>, HostRead)> =
            HOST_SETTINGS.iter().map(|(method, read)| (self.live.request(SETTINGS, LOCAL, method, json!([])), *read)).collect();
        let (settings, store) = (self.settings.clone(), self.live.store.clone());
        let _ = rune::task::spawn("milagre-live-settings", move || {
            let mut patch = SettingsMap::new();
            for (answer, read) in reads {
                if let Ok(answer) = super::driver::block_on(answer) {
                    read(&answer, &mut patch);
                }
            }
            settings.save(patch);
            store.update(|reducer| {
                reducer.topics.bump(crate::data::HOST_SETTINGS);
                reducer.touch();
            });
        });
    }

    pub fn live(&self) -> &Arc<Live> {
        &self.live
    }

    fn commands(&self) -> Arc<dyn Commands> {
        self.live.clone()
    }

    /// The drafts this window keeps.
    pub fn recorder(&self) -> &Recorder {
        &self.recorder
    }

    fn context(&self) -> LiveContext<'_> {
        LiveContext { store: &self.live.store, settings: &self.settings }
    }

    /// What the window holds for `key`, reading it again (`method` with `args` on `computer`) when it is missing or
    /// older than [`FRESH_FOR`].
    fn cached(&self, key: String, computer: &str, method: &str, args: Value) -> Option<Value> {
        let held = self.live.store.read(|reducer| reducer.cached.get(&key).cloned());
        if held.as_ref().is_none_or(|(at, _)| at.elapsed() > FRESH_FOR) {
            self.live.follow(Follow::Cached { key, computer: computer.to_owned(), method: method.to_owned(), args: args.to_string() });
        }
        held.map(|(_, value)| value)
    }

    fn composer(&self, action: Action) -> DataFuture<ActionReply> {
        writes::composer(&self.commands(), &self.context(), action)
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

    fn new_project(&self, computer: ComputerId, how: crate::data::NewProject) -> DataFuture<OpenProject> {
        let made = self.commands().send(super::calls::WRITES, &computer, how.method(), reads::new_project_args(&how));
        let live = self.live.clone();
        started(then(made, move |body| {
            live.follow(Follow::Computers);
            super::map::open_project(&body)
        }))
    }

    fn open_project(&self, computer: ComputerId, folder: Arc<str>) -> DataFuture<OpenProject> {
        let opened =
            self.commands().send(super::calls::WRITES, &computer, "project:open", json!([folder.as_ref(), { "takeNotice": true }]));
        let live = self.live.clone();
        started(then(opened, move |body| {
            live.follow(Follow::Computers);
            super::map::open_project(&body)
        }))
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
        if let Some(before) = page.before {
            self.live.earlier(&key, before);
            return Box::pin(std::future::pending());
        }
        let (held, reading, failed) = self.live.store.read(|reducer| {
            let held = reducer.window(&key).map(|window| window.page());
            (held, reducer.windows.reader() == Some(key.as_str()), reducer.window_failure(&key).map(str::to_owned))
        });
        if !reading || (held.is_none() && failed.is_none()) {
            self.live.open(Some(&key));
        }
        ready(held.ok_or_else(|| failed.map_or_else(|| anyhow!(crate::data::StillLoading), |why| anyhow!(why))))
    }

    fn read_messages_again(&self, scope: ScopeKey, chat: ChatId) {
        let key = scope.chat_key(chat);
        self.live.store.update(|reducer| reducer.retry_window(&key));
        self.live.open(Some(&key));
    }

    fn pull_requests(&self, scope: ScopeKey) -> DataFuture<PullRequestSnapshot> {
        let held = self.live.store.read(|reducer| reducer.pull_requests.get(scope.as_str()).cloned());
        if held.is_none() {
            self.live.follow(Follow::PullRequests(scope.as_str().to_owned()));
        }
        ready(Ok(held.unwrap_or_default()))
    }

    fn panel_asks(&self, after: u64) -> Vec<(u64, crate::data::panel::PanelAsk)> {
        self.live.store.read(|reducer| reducer.topics.asks.after(after))
    }

    fn last_push(&self, channel: &str) -> Option<Value> {
        self.live.store.read(|reducer| reducer.topics.last(channel))
    }

    fn topic(&self, channel: &str) -> u64 {
        let (version, pushes) = self
            .live
            .store
            .read(|reducer| (reducer.topics.version(channel), HOST_PUSHES.iter().map(|push| reducer.topics.version(push)).sum::<u64>()));
        if channel == crate::data::HOST_SETTINGS && self.host_pushes.swap(pushes, std::sync::atomic::Ordering::Relaxed) != pushes {
            self.read_host_settings();
        }
        version
    }

    fn cached_usage(&self, computer: ComputerId) -> DataFuture<UsageSnapshot> {
        if &*computer == LOCAL {
            return ready(Ok(self.live.store.read(|reducer| reducer.usage.clone())));
        }
        let held = self.cached(reads::remote_key("usage:cached", &computer), &computer, "usage:cached", json!([]));
        ready(Ok(held.as_ref().map(UsageSnapshot::read).unwrap_or_default()))
    }

    fn project_files(&self, scope: ScopeKey) -> DataFuture<Vec<Arc<str>>> {
        let held = self.cached(
            format!("project:files|{}", scope.as_str()),
            scope.computer(),
            "project:files",
            reads::files_request(scope.as_str()),
        );
        ready(Ok(held.as_ref().map(reads::files).unwrap_or_default()))
    }

    fn skills(&self, scope: ScopeKey) -> DataFuture<Vec<Skill>> {
        let held = self.cached(reads::skills_key(scope.as_str()), scope.computer(), "skills:list", json!([scope.as_str()]));
        ready(Ok(held.as_ref().map(reads::skills).unwrap_or_default()))
    }

    fn skills_ready(&self, scope: &ScopeKey) -> bool {
        let key = reads::skills_key(scope.as_str());
        self.live.store.read(|reducer| reducer.cached.contains_key(&key))
    }

    fn checkpoints(&self, chat_key: String) -> DataFuture<Vec<crate::data::Checkpoint>> {
        let computer = crate::logic::identity::scopes::computer_of_key(&chat_key).to_owned();
        let read = self.live.request(REVIEW, &computer, "checkpoint:list", json!([{ "chatId": chat_key }]));
        then(read, |answer| Ok(reads::checkpoints(&answer)))
    }

    fn disconnected(&self) -> Option<String> {
        self.live.store.read(|reducer| reducer.notice.clone())
    }

    fn searches_messages(&self) -> bool {
        true
    }

    fn search_messages(
        &self,
        computer: ComputerId,
        query: String,
        scope: Option<String>,
        archived: bool,
    ) -> DataFuture<crate::data::MessageSearch> {
        super::search::search(self.commands().as_ref(), &computer, &query, scope.as_deref(), archived)
    }

    fn browser_proxy(&self, computer: ComputerId) -> DataFuture<u16> {
        super::browser::proxy(self.live.as_ref(), &computer)
    }

    fn review_threads(&self, scope: ScopeKey, url: Arc<str>) -> DataFuture<u32> {
        review::review_threads(&self.commands(), scope.as_str(), &url)
    }

    fn pr_detail(&self, cwd: Arc<str>, number: u32) -> DataFuture<crate::data::review::pr::PullRequestDetail> {
        review::pr_detail(&self.commands(), &cwd, number)
    }

    fn pr_diff_file(&self, cwd: Arc<str>, file: crate::data::review::PrFileRef) -> DataFuture<crate::logic::diff::git::DiffFileResult> {
        review::pr_diff_file(&self.commands(), &cwd, file)
    }

    fn pr_labels(&self, cwd: Arc<str>) -> DataFuture<Vec<crate::data::review::pr::RepoLabel>> {
        review::pr_labels(&self.commands(), &cwd)
    }

    fn pr_reviewer_candidates(&self, cwd: Arc<str>) -> DataFuture<Vec<String>> {
        review::pr_reviewer_candidates(&self.commands(), &cwd)
    }

    fn diff_files(&self, cwd: Arc<str>, query: crate::data::review::DiffQuery) -> DataFuture<crate::logic::diff::git::DiffFilesResult> {
        review::diff_files(&self.commands(), &cwd, query)
    }

    fn diff_file(
        &self,
        cwd: Arc<str>,
        query: crate::data::review::DiffQuery,
        path: String,
        old_path: Option<String>,
    ) -> DataFuture<crate::logic::diff::git::DiffFileResult> {
        review::diff_file(&self.commands(), &cwd, query, path, old_path)
    }

    fn history(
        &self,
        cwd: Arc<str>,
        base: Option<String>,
        recorded: Option<String>,
        limit: u32,
    ) -> DataFuture<crate::logic::diff::git::GitHistory> {
        review::history(&self.commands(), &cwd, base, recorded, limit)
    }

    fn repo_changes(&self, cwd: Arc<str>) -> DataFuture<crate::data::review::repo::GitChanges> {
        review::repo_changes(&self.commands(), &cwd)
    }

    fn repo_generate(&self, cwd: Arc<str>) -> DataFuture<crate::data::review::repo::GeneratedText> {
        review::repo_generate(&self.commands(), &cwd)
    }

    fn draft(&self, chat_key: Arc<str>) -> DataFuture<Option<Arc<str>>> {
        ready(Ok(self.recorder.draft(&chat_key)))
    }

    fn save_draft(&self, chat_key: Arc<str>, text: Arc<str>) -> DataFuture<()> {
        let kept = self.device.save_draft(&chat_key, &text);
        self.recorder.save_draft(&chat_key, text);
        ready(kept.map_err(|error| anyhow!("Couldn't keep the draft: {error}")))
    }

    fn sidebar_prefs(&self) -> Value {
        self.device.sidebar()
    }

    fn save_sidebar_prefs(&self, prefs: Value) {
        let _ = self.device.save_sidebar(prefs);
    }

    fn update_snoozes(&self) -> Value {
        self.device.update_snoozes()
    }

    fn save_update_snoozes(&self, snoozes: Value) {
        let _ = self.device.save_update_snoozes(snoozes);
    }

    fn model_pins(&self) -> Value {
        self.device.model_pins()
    }

    fn save_model_pins(&self, pins: Value) {
        let _ = self.device.save_model_pins(pins);
    }

    fn send_message(&self, scope: ScopeKey, chat: ChatId, message: OutgoingMessage) -> DataFuture<()> {
        then(self.composer(Action::Send { scope, chat, message }), |_| Ok(()))
    }

    fn start_chat(&self, request: NewChatRequest) -> DataFuture<Option<String>> {
        then(self.composer(Action::StartChat(request)), |reply| Ok(reply.chat_key))
    }

    fn interrupt(&self, scope: ScopeKey, chat: ChatId) -> DataFuture<()> {
        then(self.composer(Action::Interrupt { scope, chat }), |_| Ok(()))
    }

    fn send_queued_now(&self, scope: ScopeKey, chat: ChatId, id: Arc<str>) -> DataFuture<()> {
        then(self.composer(Action::SendQueuedNow { scope, chat, id }), |_| Ok(()))
    }

    fn remove_queued(&self, scope: ScopeKey, chat: ChatId, id: Arc<str>) -> DataFuture<()> {
        then(self.composer(Action::RemoveQueued { scope, chat, id }), |_| Ok(()))
    }

    fn read_models_again(&self) {
        self.live.follow(Follow::Models);
    }

    fn avatar(&self, login: Arc<str>) -> DataFuture<Option<crate::data::Picture>> {
        super::calls::started(Box::pin(async move { crate::pull_requests::avatars::fetch(&login) }))
    }

    fn models(&self, scope: ScopeKey) -> DataFuture<AgentModels> {
        let computer = scope.computer();
        if computer == LOCAL {
            return ready(Ok(self.live.store.read(|reducer| reducer.models.clone())));
        }
        let held = self.cached(reads::remote_key("agent:models", computer), computer, "agent:models", json!([]));
        ready(Ok(held.as_ref().map(super::host::agent_models).unwrap_or_default()))
    }

    fn write(&self, write: Write) -> DataFuture<ActionReply> {
        match write {
            Write::Composer(action) => self.composer(action),
            Write::Chat(action) => writes::chat(&self.commands(), action),
            Write::Host(write) => writes::host(&self.commands(), &self.context(), &self.archives, write),
            Write::Pr { cwd, number, write } => review::pr_write(&self.commands(), &cwd, number, write),
            Write::Repo { cwd, write } => review::repo_write(&self.commands(), &cwd, write),
        }
    }

    fn read_settings(&self) -> DataFuture<SettingsMap> {
        ready(Ok(self.settings.read()))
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
        super::routines::list(self.commands(), &computer)
    }

    fn routine_call(
        &self,
        computer: ComputerId,
        call: crate::data::routines::RoutineCall,
    ) -> DataFuture<crate::data::routines::RoutineReply> {
        super::routines::call(self.live.as_ref(), &computer, call)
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
const HOST_SETTINGS: [(&str, HostRead); 3] = [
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
    ("app-update:auto:read", |answer, settings| {
        let on = answer.get("autoUpdate").and_then(Value::as_bool);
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
