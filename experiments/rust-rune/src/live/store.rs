//! The live store: the snapshot barrier, the bounded event fold, held states and message windows behind one lock.
//!
//! The order is the client's barrier: connect, `daemon:state-patches` (when offered), `daemon:snapshot`,
//! [`Reducer::apply_snapshot`], `accept_snapshot`, and only then released events through [`Reducer::apply_event`],
//! in `wire_seq` order. An event at or below the snapshot's watermark is [`SyncError::StaleEvent`], one at or below
//! the last applied is [`SyncError::OutOfOrder`]; both are refused, never applied. A payload that does not decode, a
//! crossed bound or a closed connection latches its error: [`Reducer::state`] answers it until a new snapshot, while
//! what the window shows stays the last state applied. Every event is kept in a bounded tail ([`Released`]).
//!
//! `project:state` and `agent:event` change the store; every other channel is counted. Numbered states go through
//! [`HeldStates`]; their `MessageChanges` patch the message [`Windows`]; agent events fold into the runs
//! ([`super::runs`]). What a change asks of the connection (a state to read again, windows to read) comes back in an
//! [`Effect`] for the driver to do.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use serde_json::Value;

use super::held::{AgentStep, Finish, HeldEvent, HeldStates, Numbered, Step};
use super::map;
use super::runs::{self, FoldError, LiveBounds, RunEvent};
use super::windows::{Window, Windows};
use crate::data::{ChatId, ChatRuns, ComputersSnapshot, LOCAL, OpenProject, Project, StateRead, StateStamp, UsageSnapshot};
use crate::logic::identity::scopes::is_link_scope_key;

/// Why the live state can't be trusted.
#[derive(Clone, Debug, PartialEq)]
pub enum SyncError {
    /// An event arrived before any snapshot was applied.
    NotApplied,
    /// The client released an event at or below the accepted watermark.
    StaleEvent { wire_seq: u64, watermark: u64 },
    /// An event at or below the last applied one, above the watermark.
    OutOfOrder { wire_seq: u64, last: u64 },
    /// A known channel whose payload does not have the shape the daemon sends.
    InvalidEvent { channel: String, message: String },
    /// The runs would cross a bound.
    Bound { what: &'static str, limit: usize },
    /// The connection closed.
    Closed(String),
}

impl std::fmt::Display for SyncError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            SyncError::Closed(why) => write!(f, "the connection to Milagre's daemon closed: {why}"),
            SyncError::InvalidEvent { channel, message } => write!(f, "{channel}: {message}"),
            other => write!(f, "{other:?}"),
        }
    }
}

impl std::error::Error for SyncError {}

impl From<FoldError> for SyncError {
    fn from(error: FoldError) -> Self {
        match error {
            FoldError::Bound { what, limit } => SyncError::Bound { what, limit },
            FoldError::Invalid(message) => SyncError::InvalidEvent { channel: "agent:event".into(), message },
        }
    }
}

/// What the driver must do after a change.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Effect {
    /// Scopes whose state changed.
    pub states: Vec<String>,
    /// Chat keys whose run changed.
    pub runs: Vec<String>,
    /// Scopes to read again (`state:read`).
    pub reads: Vec<String>,
    /// Windows to read again: their key, scope and Chat.
    pub windows: Vec<(String, String, ChatId)>,
    /// The event's channel was not one the store folds.
    pub ignored: bool,
    /// What the driver reads again because of a push the store does not fold.
    pub follow: Vec<super::topics::Follow>,
}

impl Effect {
    fn merge(&mut self, other: Effect) {
        self.states.extend(other.states);
        self.runs.extend(other.runs);
        self.reads.extend(other.reads);
        self.windows.extend(other.windows);
        self.follow.extend(other.follow);
    }

    fn changed(&self) -> bool {
        !self.states.is_empty() || !self.runs.is_empty() || !self.windows.is_empty()
    }
}

/// One paired computer's Projects (in its recent order), states by qualified scope key, and runs by qualified Chat key.
#[derive(Clone, Debug, Default)]
pub struct Remote {
    pub projects: Vec<Project>,
    pub states: BTreeMap<String, StateRead>,
    pub runs: ChatRuns,
}

impl Remote {
    /// Takes over the states `held` has for this computer's Projects that this read left out.
    pub fn keep_states(&mut self, held: BTreeMap<String, StateRead>) {
        let listed: BTreeSet<String> = self.projects.iter().map(|project| project.scope().0.to_string()).collect();
        for (scope, state) in held {
            if listed.contains(&scope) {
                self.states.entry(scope).or_insert(state);
            }
        }
    }
}

/// The project part of a Chat key `<scope>#<id>` (`projectOfKey`).
pub fn scope_of_key(key: &str) -> Option<&str> {
    key.rfind('#').map(|at| &key[..at])
}

/// `Date.now()` as the run fold reads it.
pub type Clock = Arc<dyn Fn() -> i64 + Send + Sync>;

/// The system clock in milliseconds.
pub fn system_clock() -> Clock {
    Arc::new(|| std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64))
}

/// The reduced live state of one daemon.
pub struct Reducer {
    applied: bool,
    event_seq: u64,
    last_seq: u64,
    closed: Option<SyncError>,
    bounds: LiveBounds,
    clock: Clock,
    version: u64,
    held: HeldStates,
    /// This computer's loaded Projects with their states, by path.
    projects: BTreeMap<String, OpenProject>,
    runs: ChatRuns,
    pub windows: Windows,
    /// Why a Chat's window read failed, by Chat key, until it is read again.
    failed_windows: BTreeMap<String, String>,
    /// `project:recent` on this computer: the order and the `hidden`, `origin` and `openedAt` the snapshot lacks.
    pub recent: Vec<Project>,
    pub computers: ComputersSnapshot,
    pub remote: BTreeMap<String, Remote>,
    pub usage: UsageSnapshot,
    /// `agent:models` on this computer.
    pub models: crate::data::AgentModels,
    /// What the window says instead of data (no daemon, no Projects), if anything.
    pub notice: Option<String>,
    /// Channels counted but not folded, by name (at most 32 names, then `"(other)"`).
    pub unknown_channels: BTreeMap<String, u64>,
    /// Each pushed channel's version, for the pages that read that data again.
    pub topics: super::topics::Topics,
    /// `pull-requests:snapshot` by scope key, read on first ask and again on `pull-requests:changed`.
    pub pull_requests: BTreeMap<String, crate::data::PullRequestSnapshot>,
    /// [`super::topics::Follow::Cached`] answers by key, with when they landed.
    pub cached: BTreeMap<String, (std::time::Instant, Value)>,
    /// `project:recent` on this computer answered (or failed) once: with the snapshot, the window can leave its splash.
    pub recent_read: bool,
    /// Moves when what the sidebar lists changes: a snapshot, the recent list, paired computers, a Project's state, or
    /// a run that starts, ends, waits or asks. Streaming text never moves it.
    pub lists: u64,
}

impl Default for Reducer {
    fn default() -> Self {
        Reducer {
            applied: false,
            event_seq: 0,
            last_seq: 0,
            closed: None,
            failed_windows: BTreeMap::new(),
            bounds: LiveBounds::default(),
            clock: system_clock(),
            version: 0,
            held: HeldStates::default(),
            projects: BTreeMap::new(),
            runs: ChatRuns::default(),
            windows: Windows::default(),
            recent: Vec::new(),
            computers: ComputersSnapshot::default(),
            remote: BTreeMap::new(),
            usage: UsageSnapshot::default(),
            models: Vec::new(),
            notice: None,
            unknown_channels: BTreeMap::new(),
            topics: super::topics::Topics::default(),
            pull_requests: BTreeMap::new(),
            cached: BTreeMap::new(),
            recent_read: false,
            lists: 0,
        }
    }
}

impl Reducer {
    pub fn with_clock(mut self, clock: Clock) -> Self {
        self.clock = clock;
        self
    }

    /// +1 for every change a view would show.
    pub fn version(&self) -> u64 {
        self.version
    }

    /// Whether the window still waits for what main's splash waits for: the snapshot and this computer's recent
    /// Projects, so the open Project is the one main would open. A notice (no daemon, no Projects) ends the wait.
    pub fn booting(&self) -> bool {
        self.notice.is_none() && !(self.applied && self.recent_read)
    }

    /// This computer's `agent:models`; [`crate::data::MODELS`] moves when the lists changed.
    pub fn set_models(&mut self, models: crate::data::AgentModels) {
        if models != self.models {
            self.models = models;
            self.topics.bump(crate::data::MODELS);
        }
    }

    /// Marks a change made outside the event stream (usage, computers, a notice).
    pub fn touch(&mut self) {
        self.version += 1;
    }

    pub fn last_seq(&self) -> u64 {
        self.last_seq
    }

    pub fn held(&self) -> &HeldStates {
        &self.held
    }

    /// The applied state, or the error that closed the stream.
    pub fn state(&self) -> Result<(), SyncError> {
        match (&self.closed, self.applied) {
            (Some(closed), _) => Err(closed.clone()),
            (None, false) => Err(SyncError::NotApplied),
            (None, true) => Ok(()),
        }
    }

    /// This computer's loaded Projects, in `project:recent` order (the rest after, by path), with the recent list's
    /// `hidden`, `origin` and `openedAt`.
    pub fn local_projects(&self) -> Vec<Project> {
        let mut out: Vec<Project> = Vec::new();
        for recent in &self.recent {
            if let Some(open) = self.projects.get(recent.path.as_ref()) {
                out.push(Project {
                    hidden: recent.hidden,
                    origin: recent.origin.clone(),
                    opened_at: recent.opened_at.clone(),
                    ..open.project.clone()
                });
            }
        }
        for (path, open) in &self.projects {
            if !out.iter().any(|project| project.path.as_ref() == path) {
                out.push(open.project.clone());
            }
        }
        out
    }

    /// `computers:changed` carried `computers`: shown at once when the list was already read.
    pub fn computers_pushed(&mut self, computers: ComputersSnapshot) {
        if !self.computers.computers.is_empty() && self.computers != computers {
            self.computers = computers;
            self.lists += 1;
            self.touch();
        }
    }

    /// A scope's state: this computer's by path, a paired computer's by its qualified key.
    pub fn state_of(&self, scope: &str) -> Option<StateRead> {
        if let Some(open) = self.projects.get(scope) {
            return open.state.clone().map(|state| StateRead { state, stamp: open.stamp.clone() });
        }
        self.remote.values().find_map(|remote| remote.states.get(scope).cloned())
    }

    pub fn worktree_at(&self, computer: &str, folder: &str) -> Option<(String, crate::data::WorktreeId)> {
        let in_scope = |scope: &String, state: &crate::data::ScopeState| {
            state.worktrees.values().find(|worktree| worktree.path.as_ref() == folder).map(|worktree| (scope.clone(), worktree.id))
        };
        if computer == LOCAL {
            self.projects.iter().find_map(|(scope, open)| in_scope(scope, open.state.as_ref()?))
        } else {
            self.remote.get(computer)?.states.iter().find_map(|(scope, read)| in_scope(scope, &read.state))
        }
    }

    pub fn runs_of(&self, computer: &str) -> ChatRuns {
        if computer == LOCAL { self.runs.clone() } else { self.remote.get(computer).map(|remote| remote.runs.clone()).unwrap_or_default() }
    }

    pub fn window(&self, key: &str) -> Option<&Window> {
        self.windows.get(key)
    }

    /// Holds a new connection's snapshot (`daemon:snapshot`'s body at watermark `event_seq`); call before
    /// `accept_snapshot`. A snapshot that does not decode changes nothing. Windows of its scopes are read again, and a
    /// state read in flight for one of them is dropped.
    pub fn apply_snapshot(&mut self, body: &Value, event_seq: u64) -> anyhow::Result<Effect> {
        if body["eventSeq"].as_u64() != Some(event_seq) {
            anyhow::bail!("snapshot eventSeq does not match its watermark {event_seq}");
        }
        let list = body["projects"].as_array().ok_or_else(|| anyhow::anyhow!("snapshot.projects: expected an array"))?;
        let mut projects = BTreeMap::new();
        for item in list {
            let open = map::open_project(item)?;
            projects.insert(open.project.path.to_string(), open);
        }
        let runs = map::chat_runs(&body["runs"])?;
        runs::check_runs(&runs, self.bounds)?;
        let scopes: Vec<String> = projects.keys().cloned().collect();
        let released = self.held.restore(&scopes);
        self.projects = projects;
        self.runs = runs;
        self.applied = true;
        self.closed = None;
        self.event_seq = event_seq;
        self.last_seq = event_seq;
        self.version += 1;
        self.lists += 1;
        let mut effect = Effect::default();
        for event in released {
            effect.merge(self.fold_held(event)?);
        }
        for scope in &scopes {
            effect.merge(self.reset_windows(scope));
        }
        effect.states = scopes;
        Ok(effect)
    }

    /// Takes one event the client released. `closed` is the error a `Notice::Closed` carried.
    pub fn apply_event(&mut self, wire_seq: u64, channel: &str, payload: Value) -> Result<Effect, SyncError> {
        if let Some(closed) = &self.closed {
            return Err(closed.clone());
        }
        if !self.applied {
            return Err(SyncError::NotApplied);
        }
        if wire_seq <= self.event_seq {
            return Err(SyncError::StaleEvent { wire_seq, watermark: self.event_seq });
        }
        if wire_seq <= self.last_seq {
            return Err(SyncError::OutOfOrder { wire_seq, last: self.last_seq });
        }
        self.last_seq = wire_seq;
        let result = match channel {
            "project:state" => self.project_state(&payload),
            "agent:event" => self.agent_event(&payload),
            other => {
                let key = if self.unknown_channels.contains_key(other) || self.unknown_channels.len() < 32 { other } else { "(other)" };
                *self.unknown_channels.entry(key.to_owned()).or_default() += 1;
                let follow = self.topics.saw(other, &payload);
                Ok(Effect { ignored: true, follow, ..Effect::default() })
            }
        };
        match result {
            Ok(effect) => {
                if effect.changed() {
                    self.version += 1;
                }
                Ok(effect)
            }
            Err(error) => {
                self.closed = Some(error.clone());
                self.version += 1;
                Err(error)
            }
        }
    }

    /// The connection closed: latches `why` until the next snapshot. What the window shows stays.
    pub fn close(&mut self, why: String) -> SyncError {
        let error = self.closed.clone().unwrap_or(SyncError::Closed(why));
        self.closed = Some(error.clone());
        self.version += 1;
        error
    }

    pub fn has_no_project(&self) -> bool {
        self.projects.values().all(|open| open.state.is_none())
    }

    /// This computer's listed Projects without a state, whose reads start now: the daemon loads a Project on its first
    /// `project:read`, so on a daemon that just started its snapshot is empty.
    pub fn read_unopened(&mut self) -> Vec<String> {
        let listed: Vec<String> = self.recent.iter().filter(|project| !project.hidden).map(|project| project.path.to_string()).collect();
        listed.into_iter().filter(|path| self.state_of(path).is_none() && self.held.first_read(path)).collect()
    }

    /// A `state:read` of `scope` finished.
    pub fn finish_read(&mut self, scope: &str, read: Result<Value, String>) -> Result<Effect, SyncError> {
        let opened = read.as_ref().ok().filter(|body| body["path"] == scope && !self.projects.contains_key(scope)).and_then(|body| {
            map::open_project(&serde_json::json!({ "path": scope, "name": body["name"], "git": body["git"], "kind": body["kind"] })).ok()
        });
        let parsed = read.and_then(|body| {
            let version = body["version"].as_u64().ok_or("state:read: no version")?;
            let epoch = body["epoch"].as_str().ok_or("state:read: no epoch")?.to_owned();
            Ok((body["state"].clone(), version, epoch))
        });
        let mut effect = Effect::default();
        match self.held.finish(scope, parsed) {
            Finish::Stale => return Ok(effect),
            Finish::Again => effect.reads.push(scope.to_owned()),
            Finish::Done { state, lean, events, version, epoch } => {
                if let Some(opened) = opened {
                    self.projects.insert(scope.to_owned(), opened);
                }
                let stamp = StateStamp { version: Some(version), epoch: Some(epoch.into()) };
                effect.merge(self.replace(scope, &state, stamp).map_err(|e| self.latch(e))?);
                if lean {
                    effect.merge(self.reset_windows(scope));
                }
                for event in events {
                    effect.merge(self.fold_held(event).map_err(|e| self.latch(e))?);
                }
            }
            Finish::Behind { events } => {
                for event in events {
                    effect.merge(self.fold_held(event).map_err(|e| self.latch(e))?);
                }
            }
        }
        self.version += 1;
        Ok(effect)
    }

    /// A window read landed for `key` (the open Chat's, or one a change could not place).
    pub fn set_window(&mut self, key: &str, window: Window) {
        self.windows.set(key, window);
        self.failed_windows.remove(key);
        self.version += 1;
    }

    /// `key`'s window read failed. A window already held stays as it is.
    pub fn fail_window(&mut self, key: &str, why: String) {
        if self.windows.get(key).is_none() {
            self.failed_windows.insert(key.to_owned(), why);
            self.version += 1;
        }
    }

    /// Why `key`'s window isn't there, when its read failed.
    pub fn window_failure(&self, key: &str) -> Option<&str> {
        self.failed_windows.get(key).map(String::as_str)
    }

    /// `key`'s window is being read again.
    pub fn retry_window(&mut self, key: &str) {
        if self.failed_windows.remove(key).is_some() {
            self.version += 1;
        }
    }

    /// The Chat on screen: its window is kept whole.
    pub fn read_window(&mut self, key: Option<&str>) {
        if self.windows.reader() != key {
            self.windows.read(key);
        }
    }

    fn latch(&mut self, error: SyncError) -> SyncError {
        self.closed = Some(error.clone());
        error
    }

    fn reset_windows(&self, scope: &str) -> Effect {
        let windows = self.windows.of_scope(scope).into_iter().map(|(key, chat)| (key, scope.to_owned(), chat)).collect();
        Effect { windows, ..Effect::default() }
    }

    fn project_state(&mut self, payload: &Value) -> Result<Effect, SyncError> {
        const CHANNEL: &str = "project:state";
        let path = payload["path"].as_str().ok_or_else(|| invalid(CHANNEL, "payload.path: expected a string"))?.to_owned();
        if payload["stateTooLarge"] == true {
            return Err(invalid(CHANNEL, format!("{path}: the state is too large to stream")));
        }
        let Some(numbered) = Numbered::of(payload) else {
            self.held.forget(&path);
            return match payload.get("state").filter(|state| !state.is_null()) {
                Some(state) => {
                    let stamp = map::stamp(None, None, "payload").unwrap_or_default();
                    self.replace(&path, state, stamp)
                }
                None => Ok(Effect::default()),
            };
        };
        let stamp = StateStamp { version: Some(numbered.version), epoch: Some(numbered.epoch.as_str().into()) };
        match self.held.state_for(&path, numbered) {
            Step::Applied { state, messages } => {
                let mut effect = self.replace(&path, &state, stamp)?;
                if let Some(messages) = messages {
                    effect.merge(self.message_changes(&path, &messages)?);
                }
                Ok(effect)
            }
            Step::Waiting { read } => Ok(Effect { reads: if read { vec![path] } else { Vec::new() }, ..Effect::default() }),
        }
    }

    fn agent_event(&mut self, payload: &Value) -> Result<Effect, SyncError> {
        const CHANNEL: &str = "agent:event";
        let chat = payload["chatId"].as_str().ok_or_else(|| invalid(CHANNEL, "payload.chatId: expected a string"))?;
        let scope = scope_of_key(chat).ok_or_else(|| invalid(CHANNEL, format!("payload.chatId {chat:?} is not a Chat key")))?.to_owned();
        if !payload["event"].is_object() {
            return Err(invalid(CHANNEL, "payload.event: expected an object"));
        }
        let seq = match payload.get("seq") {
            None | Some(Value::Null) => None,
            Some(value) => Some(value.as_u64().ok_or_else(|| invalid(CHANNEL, "payload.seq: expected an unsigned integer"))?),
        };
        let numbered = Numbered::of(payload);
        let whole = payload.get("state").filter(|state| !state.is_null());
        let event =
            HeldEvent { chat: chat.to_owned(), event: payload["event"].clone(), seq, with_state: numbered.is_some() || whole.is_some() };
        let numbered_stamp = numbered.as_ref().map(|n| StateStamp { version: Some(n.version), epoch: Some(n.epoch.as_str().into()) });
        match self.held.agent(&scope, numbered, event) {
            AgentStep::Held { read } => Ok(Effect { reads: if read { vec![scope] } else { Vec::new() }, ..Effect::default() }),
            AgentStep::Release { event, state } => {
                let mut effect = Effect::default();
                match (state, whole) {
                    (Some((state, messages)), _) => {
                        effect.merge(self.replace(&scope, &state, numbered_stamp.unwrap_or_default())?);
                        if let Some(messages) = messages {
                            effect.merge(self.message_changes(&scope, &messages)?);
                        }
                    }
                    (None, Some(whole)) => {
                        self.held.forget(&scope);
                        effect.merge(self.replace(&scope, whole, StateStamp::default())?);
                    }
                    (None, None) => {}
                }
                effect.merge(self.fold_held(*event)?);
                Ok(effect)
            }
        }
    }

    fn fold_held(&mut self, event: HeldEvent) -> Result<Effect, SyncError> {
        let scope = scope_of_key(&event.chat).unwrap_or_default();
        if is_link_scope_key(scope) {
            return Ok(Effect::default());
        }
        let last_model = self.last_model(&event.chat);
        let now = (self.clock)();
        let marked = self.run_mark(&event.chat);
        let folded = runs::fold(
            &mut self.runs,
            RunEvent { chat: &event.chat, event: &event.event, seq: event.seq, last_model: &last_model, now },
            self.bounds,
        )?;
        if self.run_mark(&event.chat) != marked {
            self.lists += 1;
        }
        Ok(Effect { runs: if folded.changed { vec![event.chat] } else { Vec::new() }, ..Effect::default() })
    }

    /// What a Chat's row shows of its run: whether there is one, and whether it waits or asks.
    fn run_mark(&self, chat: &str) -> Option<(bool, bool)> {
        self.runs.get(chat).map(|run| (run.waiting(), run.asking()))
    }

    fn last_model(&self, chat: &str) -> String {
        let id = chat.rsplit_once('#').and_then(|(_, id)| id.parse::<u64>().ok());
        let state = scope_of_key(chat).and_then(|path| self.projects.get(path)).and_then(|open| open.state.as_ref());
        id.and_then(|id| state?.sessions.get(&id)?.summary.as_ref()?.last_model.as_ref().map(|m| m.to_string())).unwrap_or_default()
    }

    fn replace(&mut self, scope: &str, state: &Value, stamp: StateStamp) -> Result<Effect, SyncError> {
        if is_link_scope_key(scope) {
            return Ok(Effect::default());
        }
        let decoded = map::scope_state(state, "state").map_err(|error| invalid("project:state", format!("{scope}: {error:#}")))?;
        let open = self.projects.entry(scope.to_owned()).or_insert_with(|| {
            let name = std::path::Path::new(scope).file_name().and_then(|name| name.to_str()).unwrap_or(scope).to_owned();
            OpenProject { project: Project::new(scope, name), state: None, stamp: StateStamp::default() }
        });
        open.state = Some(decoded.into());
        open.stamp = stamp;
        self.lists += 1;
        Ok(Effect { states: vec![scope.to_owned()], ..Effect::default() })
    }

    fn message_changes(&mut self, scope: &str, messages: &Value) -> Result<Effect, SyncError> {
        let (changes, sizes) = map::message_changes(messages).map_err(|error| invalid("project:state", format!("{scope}: {error:#}")))?;
        let windows = self.windows.apply(scope, &changes, &sizes).into_iter().map(|(key, chat)| (key, scope.to_owned(), chat)).collect();
        Ok(Effect { windows, ..Effect::default() })
    }
}

fn invalid(channel: &str, message: impl std::fmt::Display) -> SyncError {
    SyncError::InvalidEvent { channel: channel.to_owned(), message: message.to_string() }
}

impl From<anyhow::Error> for SyncError {
    fn from(error: anyhow::Error) -> Self {
        SyncError::InvalidEvent { channel: "daemon:snapshot".into(), message: format!("{error:#}") }
    }
}

/// The store a view reads: the [`Reducer`] behind a lock, and the waker that runs the window's `poll` after a change.
#[derive(Clone, Default)]
pub struct LiveStore {
    inner: Arc<Mutex<Reducer>>,
    waker: Arc<Mutex<Wakes>>,
}

/// The shortest time between two wakes: a busy daemon pushes hundreds of events a second, and every wake polls the
/// whole window.
pub const WAKE_EVERY: Duration = Duration::from_millis(33);
/// The same while the window is hidden, minimised or covered.
pub const WAKE_HIDDEN: Duration = Duration::from_secs(1);

#[derive(Default)]
struct Wakes {
    waker: Option<rune::Waker>,
    last: Option<Instant>,
    pending: bool,
    hidden: bool,
}

impl LiveStore {
    pub fn new(reducer: Reducer) -> Self {
        LiveStore { inner: Arc::new(Mutex::new(reducer)), waker: Arc::default() }
    }

    pub fn lock(&self) -> MutexGuard<'_, Reducer> {
        self.inner.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn version(&self) -> u64 {
        self.lock().version()
    }

    /// Runs `read` under the lock: keep it short and copy out what a view draws.
    pub fn read<R>(&self, read: impl FnOnce(&Reducer) -> R) -> R {
        read(&self.lock())
    }

    /// Changes the reducer and wakes the window when its version moved.
    pub fn update<R>(&self, change: impl FnOnce(&mut Reducer) -> R) -> R {
        let (result, moved) = {
            let mut reducer = self.lock();
            let before = reducer.version();
            let result = change(&mut reducer);
            (result, reducer.version() != before)
        };
        if moved {
            self.wake();
        }
        result
    }

    pub fn set_waker(&self, waker: rune::Waker) {
        self.wakes().waker = Some(waker);
    }

    fn wakes(&self) -> MutexGuard<'_, Wakes> {
        self.waker.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Whether the window is on screen: one nobody sees follows the daemon every [`WAKE_HIDDEN`].
    pub fn set_visible(&self, visible: bool) {
        self.wakes().hidden = !visible;
    }

    /// Wakes the window now, or once [`WAKE_EVERY`] has passed since the last wake; the wakes asked meanwhile are that
    /// one.
    pub fn wake(&self) {
        let wait = {
            let mut wakes = self.wakes();
            if wakes.pending || wakes.waker.is_none() {
                return;
            }
            let every = if wakes.hidden { WAKE_HIDDEN } else { WAKE_EVERY };
            let wait = wakes.last.map_or(Duration::ZERO, |last| every.saturating_sub(last.elapsed()));
            wakes.pending = !wait.is_zero();
            wait
        };
        if wait.is_zero() {
            return self.wake_now();
        }
        let store = self.clone();
        if rune::task::spawn_after("milagre-live-wake", wait, move || store.wake_now()).is_err() {
            self.wake_now();
        }
    }

    fn wake_now(&self) {
        let waker = {
            let mut wakes = self.wakes();
            wakes.pending = false;
            wakes.last = Some(Instant::now());
            wakes.waker.clone()
        };
        if let Some(waker) = waker {
            waker();
        }
    }
}
