//! The live driver: one service thread (`rune::task::serve`) that owns the connection's lifecycle and changes the
//! [`LiveStore`] one command at a time, so events, re-reads and window reads never race.
//!
//! - [`Live::start`] starts the service at once and syncs on it (adopt, patches, snapshot, apply, accept), then reads
//!   this computer's recent Projects, then its usage and models, then the paired computers, each landing as it comes,
//!   as main's window draws its splash and fills in. [`Live::connect`] syncs and reads this computer's parts on the
//!   calling thread first, so a headless `--snap` and the tests already see the daemon's data.
//! - The primary connection's released events come from a pump thread, tagged with the connection's generation; an
//!   event from an older connection is dropped.
//! - Re-reads (`state:read`), window reads (`chat:messages`) and the periodic refresh run as `rune::task::spawn` work
//!   and come back as commands.
//! - A closed connection, or an event the store refuses for good, syncs again after a backoff: 500 ms, then 1 s
//!   doubling up to 10 s, reset by a sync that succeeds.

use std::collections::{BTreeMap, BTreeSet};
use std::ops::ControlFlow;
use std::path::PathBuf;
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use milagre_daemon_client::Notice;
use serde_json::{Value, json};

use super::daemon::{self, Daemon};
use super::follow::{self, Landed};
use super::map;
use super::store::{Effect, LiveStore, Reducer, Remote, SyncError};
use super::topics::Follow;
use super::windows::Window;
use crate::data::{ChatId, LOCAL, MessageId, PageRequest, ScopeKey};
use crate::logic::identity::scopes::{computer_of_key, qualify_key, unqualify_key};

/// How often the recent Projects, usage and paired computers are read again.
pub const REFRESH_EVERY: Duration = Duration::from_secs(30);
/// A refresh reads every paired computer's states again this often. The others read only the states not held yet, or a
/// computer's that went away, since a paired computer pushes each change.
pub const WHOLE_REFRESH_EVERY: u32 = 10;
/// How many of a paired computer's Projects are read.
pub const REMOTE_PROJECTS: usize = 12;
/// How long a push waits for the ones after it before its read (a turn pushes many).
pub const FOLLOW_AFTER: Duration = Duration::from_millis(250);

pub use crate::data::block_on;

enum Command {
    Sync,
    Notice(u64, Notice),
    Read(String, Result<Value, String>),
    Open(Option<String>),
    Earlier(String, MessageId),
    Window(String, Result<Window, String>),
    Prepend(String, MessageId, Result<Window, String>),
    Refresh,
    Refreshed(Box<Refreshed>),
    RefreshEnded,
    Opened,
    Follow(Follow),
    Followed(Follow, Option<Landed>),
    Stop,
}

/// What one refresh read.
#[derive(Default)]
struct Refreshed {
    /// `project:recent` was asked, whatever it answered.
    asked_recent: bool,
    recent: Option<Vec<crate::data::Project>>,
    usage: Option<crate::data::UsageSnapshot>,
    models: Option<crate::data::AgentModels>,
    computers: Option<crate::data::ComputersSnapshot>,
    remote: Vec<(String, Remote)>,
}

/// The live source's engine: the store, the daemon and the service's mailbox.
pub struct Live {
    pub store: LiveStore,
    daemon: Arc<Daemon>,
    tx: Mutex<Sender<Command>>,
}

struct Driver {
    store: LiveStore,
    daemon: Arc<Daemon>,
    tx: Sender<Command>,
    generation: u64,
    backoff: Option<Duration>,
    syncing: bool,
    patches: bool,
    reads: BTreeSet<String>,
    windows: BTreeSet<String>,
    earlier: BTreeSet<String>,
    following: BTreeMap<Follow, bool>,
    refreshing: Refreshing,
    refresh_ticks: u32,
    read_every_state: bool,
    went_away: BTreeSet<String>,
}

#[derive(Default, PartialEq)]
enum Refreshing {
    #[default]
    Idle,
    Running,
    AskedAgain,
}

type HeldScopes = BTreeMap<String, BTreeSet<String>>;

impl Live {
    /// Connects to Milagre's daemon (`profile`: a throwaway data folder; `None`: the installed Milagre's) and starts
    /// the service. Never fails: without a daemon the store holds a notice and the service keeps trying.
    pub fn connect(profile: Option<PathBuf>) -> Arc<Live> {
        Live::begin(profile, true)
    }

    /// Starts the service without waiting: the store fills in as the sync and the reads land, and wakes the window
    /// each time ([`super::store::Reducer::booting`] says when the first frame's data is in).
    pub fn start(profile: Option<PathBuf>) -> Arc<Live> {
        Live::begin(profile, false)
    }

    fn begin(profile: Option<PathBuf>, wait: bool) -> Arc<Live> {
        let (tx, rx) = channel();
        let store = LiveStore::new(Reducer::default());
        let daemon = Daemon::new(profile);
        let mut driver = Driver {
            store: store.clone(),
            daemon: daemon.clone(),
            tx: tx.clone(),
            generation: 0,
            backoff: None,
            syncing: false,
            patches: false,
            reads: BTreeSet::new(),
            windows: BTreeSet::new(),
            earlier: BTreeSet::new(),
            following: BTreeMap::new(),
            refreshing: Refreshing::Idle,
            refresh_ticks: 0,
            read_every_state: true,
            went_away: BTreeSet::new(),
        };
        if !wait {
            let _ = tx.send(Command::Sync);
        } else if driver.sync() {
            driver.refreshed(refresh_recent(&daemon));
            driver.refreshed(refresh_meters(&daemon));
            while driver.store.read(Reducer::booting)
                && let Ok(command) = rx.recv()
            {
                if driver.handle(command).is_break() {
                    break;
                }
            }
            driver.spawn_refresh();
        }
        let live = Arc::new(Live { store, daemon, tx: Mutex::new(tx.clone()) });
        let started = rune::task::serve("milagre-live", rx, move |command| driver.handle(command));
        if started.is_err() {
            live.store.update(|reducer| {
                reducer.notice = Some("This window couldn't start its connection to Milagre's daemon.".into());
                reducer.touch();
            });
        }
        let ticker = tx;
        schedule(ticker, REFRESH_EVERY, Command::Refresh);
        live
    }

    fn send(&self, command: Command) {
        let _ = self.tx.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).send(command);
    }

    /// The Chat on screen (`None`: none): its window is kept whole and read when missing.
    pub fn open(&self, key: Option<&str>) {
        self.send(Command::Open(key.map(str::to_owned)));
    }

    /// Reads what `follow` names again, as a push would.
    pub fn follow(&self, follow: Follow) {
        self.send(Command::Follow(follow));
    }

    /// Reads the page before `before` into `key`'s window (load earlier).
    pub fn earlier(&self, key: &str, before: MessageId) {
        self.send(Command::Earlier(key.to_owned(), before));
    }

    /// Reads `key`'s window now, on this thread, and holds it as the reader's (the first frame's open Chat).
    pub fn preload(&self, key: &str) {
        self.store.update(|reducer| reducer.read_window(Some(key)));
        if self.store.read(|reducer| reducer.window(key).is_some()) {
            return;
        }
        if let Ok(window) = read_window(&self.daemon, key, PageRequest::OPEN) {
            self.store.update(|reducer| reducer.set_window(key, window));
        }
    }

    /// A renderer command on `computer` on `lane`'s connection, as a future that runs when polled and never blocks
    /// the thread polling it. The window wakes when it answers.
    pub fn request(&self, lane: &str, computer: &str, method: &str, args: Value) -> crate::data::DataFuture<Value> {
        let (daemon, lane, computer, method) = (self.daemon.clone(), lane.to_owned(), computer.to_owned(), method.to_owned());
        let store = self.store.clone();
        Box::pin(async move {
            let answer = if computer == LOCAL {
                daemon.call_on(&lane, &method, args).await
            } else {
                daemon.invoke_on(&lane, &computer, &method, args).await
            };
            store.wake();
            answer
        })
    }

    /// Closes `lane`'s connection (a Terminal's reads once it ends).
    pub fn close_lane(&self, lane: &str) {
        self.daemon.close_lane(lane);
    }

    /// Closes this window's connections and stops the service. The daemon keeps running.
    pub fn stop(&self) {
        self.send(Command::Stop);
        self.daemon.disconnect();
    }
}

fn schedule(tx: Sender<Command>, delay: Duration, command: Command) {
    let _ = rune::task::spawn_after("milagre-live-timer", delay, move || {
        let _ = tx.send(command);
    });
}

impl Driver {
    fn handle(&mut self, command: Command) -> ControlFlow<()> {
        match command {
            Command::Stop => return ControlFlow::Break(()),
            Command::Sync => {
                self.syncing = false;
                if self.sync() {
                    self.spawn_refresh();
                }
            }
            Command::Notice(generation, notice) if generation == self.generation => self.notice(notice),
            Command::Notice(..) => {}
            Command::Read(scope, result) => {
                self.reads.remove(&scope);
                let result = self.store.update(|reducer| reducer.finish_read(&scope, result));
                self.after(result);
            }
            Command::Open(key) => self.open(key),
            Command::Earlier(key, before) => self.earlier(key, before),
            Command::Window(key, result) => {
                self.windows.remove(&key);
                self.store.update(|reducer| match result {
                    Ok(window) => reducer.set_window(&key, window),
                    Err(why) => reducer.fail_window(&key, why),
                });
            }
            Command::Prepend(key, before, result) => {
                self.earlier.remove(&key);
                if let Ok(earlier) = result {
                    self.store.update(|reducer| {
                        if reducer.windows.prepend(&key, before, earlier) {
                            reducer.touch();
                        }
                    });
                }
            }
            Command::Refresh => {
                self.refresh_ticks += 1;
                self.read_every_state |= self.refresh_ticks.is_multiple_of(WHOLE_REFRESH_EVERY);
                self.spawn_refresh();
                schedule(self.tx.clone(), REFRESH_EVERY, Command::Refresh);
            }
            Command::Refreshed(refreshed) => self.refreshed(*refreshed),
            Command::Opened => self.store.update(|reducer| {
                reducer.recent_read = true;
                reducer.touch();
            }),
            Command::RefreshEnded => {
                if std::mem::take(&mut self.refreshing) == Refreshing::AskedAgain {
                    self.spawn_refresh();
                }
            }
            Command::Follow(follow) => self.follow(follow),
            Command::Followed(follow, landed) => {
                if let Some(landed) = landed {
                    self.store.update(|reducer| follow::land(reducer, landed));
                }
                if self.following.remove(&follow) == Some(true) {
                    self.follow(follow);
                }
            }
        }
        ControlFlow::Continue(())
    }

    fn sync(&mut self) -> bool {
        self.generation += 1;
        let generation = self.generation;
        let synced = block_on(self.daemon.sync());
        let synced = match synced {
            Ok(synced) => synced,
            Err(error) => {
                let notice = daemon::notice(&error);
                self.store.update(|reducer| {
                    reducer.notice = Some(notice);
                    reducer.touch();
                });
                self.retry();
                return false;
            }
        };
        let applied = self.store.update(|reducer| reducer.apply_snapshot(&synced.snapshot.body, synced.snapshot.event_seq));
        let effect = match applied {
            Ok(effect) => effect,
            Err(error) => {
                let notice = format!("Milagre's daemon sent a snapshot this window can't read: {error:#}");
                self.store.update(|reducer| {
                    reducer.notice = Some(notice);
                    reducer.touch();
                });
                synced.client.disconnect();
                self.retry();
                return false;
            }
        };
        if block_on(synced.client.accept_snapshot(&synced.snapshot)).is_err() {
            synced.client.disconnect();
            self.retry();
            return false;
        }
        self.patches = synced.patches;
        self.read_every_state = true;
        self.backoff = None;
        self.store.update(|reducer| {
            reducer.notice = None;
            reducer.touch();
        });
        let tx = self.tx.clone();
        let mut notifications = synced.notifications;
        let pump = std::thread::Builder::new().name("milagre-live-events".into()).spawn(move || {
            loop {
                let notice = block_on(notifications.next());
                let closed = !matches!(notice, Some(Notice::Event { .. }));
                let notice = notice.unwrap_or(Notice::Closed(milagre_daemon_client::Error::Disconnected));
                if tx.send(Command::Notice(generation, notice)).is_err() || closed {
                    return;
                }
            }
        });
        if pump.is_err() {
            self.daemon.resync();
            self.retry();
            return false;
        }
        if generation > 1
            && let Some(requests) = super::browser::last()
        {
            let daemon = self.daemon.clone();
            drop(std::thread::Builder::new().name("milagre-live-browser".into()).spawn(move || {
                for (method, args) in requests {
                    drop(block_on(daemon.call(method, args)));
                }
            }));
        }
        self.act(effect);
        true
    }

    fn retry(&mut self) {
        if self.syncing {
            return;
        }
        let delay = match self.backoff {
            None => Duration::from_millis(500),
            Some(last) => (last * 2).clamp(Duration::from_secs(1), Duration::from_secs(10)),
        };
        self.backoff = Some(delay);
        self.syncing = true;
        schedule(self.tx.clone(), delay, Command::Sync);
    }

    fn notice(&mut self, notice: Notice) {
        match notice {
            Notice::Event { wire_seq, channel, payload, .. } => {
                if channel == "computers:changed" {
                    let computers = map::computers(&payload);
                    self.went_away.extend(away(&computers));
                    self.store.update(|reducer| reducer.computers_pushed(computers));
                }
                let result = self.store.update(|reducer| reducer.apply_event(wire_seq, &channel, payload));
                if matches!(&result, Ok(effect) if effect.ignored) {
                    self.store.wake();
                }
                self.after(result);
            }
            Notice::Closed(error) => {
                self.store.update(|reducer| reducer.close(error.to_string()));
                self.retry();
            }
        }
    }

    fn after(&mut self, result: Result<Effect, SyncError>) {
        match result {
            Ok(effect) => self.act(effect),
            Err(SyncError::StaleEvent { .. } | SyncError::OutOfOrder { .. } | SyncError::NotApplied) => {}
            Err(_) => {
                self.daemon.resync();
                self.retry();
            }
        }
    }

    fn act(&mut self, effect: Effect) {
        for follow in effect.follow {
            self.follow(follow);
        }
        for scope in effect.reads {
            if !self.reads.insert(scope.clone()) {
                continue;
            }
            let (daemon, tx) = (self.daemon.clone(), self.tx.clone());
            let spawned = rune::task::spawn("milagre-live-read", move || {
                let result = block_on(daemon.read_state(&scope)).map_err(|error| format!("{error:#}"));
                let _ = tx.send(Command::Read(scope, result));
            });
            if spawned.is_err() {
                self.reads.clear();
            }
        }
        for (key, _, _) in effect.windows {
            self.load(key);
        }
        if !self.patches {
            let reader = self.store.read(|reducer| reducer.windows.reader().map(str::to_owned));
            if let Some(reader) = reader {
                let scope = super::store::scope_of_key(&reader).unwrap_or_default().to_owned();
                if effect.states.contains(&scope) || effect.runs.contains(&reader) {
                    self.load(reader);
                }
            }
        }
    }

    fn open(&mut self, key: Option<String>) {
        self.store.update(|reducer| reducer.read_window(key.as_deref()));
        if let Some(key) = key
            && self.store.read(|reducer| reducer.window(&key).is_none())
        {
            self.load(key);
        }
    }

    fn load(&mut self, key: String) {
        if !self.windows.insert(key.clone()) {
            return;
        }
        let (daemon, tx) = (self.daemon.clone(), self.tx.clone());
        let spawned = rune::task::spawn("milagre-live-window", move || {
            let result = read_window(&daemon, &key, PageRequest::OPEN).map_err(|error| format!("{error:#}"));
            let _ = tx.send(Command::Window(key, result));
        });
        if spawned.is_err() {
            self.windows.clear();
        }
    }

    fn earlier(&mut self, key: String, before: MessageId) {
        if !self.earlier.insert(key.clone()) {
            return;
        }
        let (daemon, tx) = (self.daemon.clone(), self.tx.clone());
        let spawned = rune::task::spawn("milagre-live-earlier", move || {
            let result = read_window(&daemon, &key, PageRequest::before(before)).map_err(|error| format!("{error:#}"));
            let _ = tx.send(Command::Prepend(key, before, result));
        });
        if spawned.is_err() {
            self.earlier.clear();
        }
    }

    fn follow(&mut self, follow: Follow) {
        if follow == Follow::Computers {
            self.spawn_refresh();
            return;
        }
        if let Some(again) = self.following.get_mut(&follow) {
            *again = true;
            return;
        }
        self.following.insert(follow.clone(), false);
        let (daemon, tx) = (self.daemon.clone(), self.tx.clone());
        let spawned = rune::task::spawn_after("milagre-live-follow", FOLLOW_AFTER, move || {
            let landed = follow::read(&daemon, &follow).ok().flatten();
            let _ = tx.send(Command::Followed(follow, landed));
        });
        if spawned.is_err() {
            self.following.clear();
        }
    }

    fn spawn_refresh(&mut self) {
        if self.refreshing != Refreshing::Idle {
            self.refreshing = Refreshing::AskedAgain;
            return;
        }
        let held = if std::mem::take(&mut self.read_every_state) { HeldScopes::new() } else { self.held_scopes() };
        let (daemon, tx) = (self.daemon.clone(), self.tx.clone());
        let spawned = rune::task::spawn("milagre-live-refresh", move || {
            let _ = tx.send(Command::Refreshed(Box::new(refresh_recent(&daemon))));
            let _ = tx.send(Command::Refreshed(Box::new(refresh_meters(&daemon))));
            let _ = tx.send(Command::Refreshed(Box::new(refresh_computers(&daemon, &held))));
            let _ = tx.send(Command::RefreshEnded);
        });
        if spawned.is_ok() {
            self.refreshing = Refreshing::Running;
        }
    }

    fn held_scopes(&self) -> HeldScopes {
        self.store.read(|reducer| {
            let here = reducer.remote.iter().filter(|(id, _)| !self.went_away.contains(*id));
            here.map(|(id, remote)| (id.clone(), remote.states.keys().cloned().collect())).collect()
        })
    }

    /// Loads the listed Projects the daemon has not opened, the most recent first; the window's first frame waits for
    /// that one alone, and only while no Project is open.
    fn open_listed(&mut self) {
        let unopened = self.store.update(Reducer::read_unopened);
        if unopened.is_empty() || !self.store.read(Reducer::has_no_project) {
            let _ = self.tx.send(Command::Opened);
        }
        if unopened.is_empty() {
            return;
        }
        let (daemon, tx) = (self.daemon.clone(), self.tx.clone());
        let scopes = unopened.clone();
        let spawned = rune::task::spawn("milagre-live-open", move || {
            for scope in scopes {
                let result = block_on(daemon.read_project(&scope)).map_err(|error| format!("{error:#}"));
                let _ = tx.send(Command::Read(scope, result));
                let _ = tx.send(Command::Opened);
            }
        });
        if spawned.is_err() {
            for scope in unopened {
                let _ = self.tx.send(Command::Read(scope, Err("no thread to read it on".into())));
            }
            let _ = self.tx.send(Command::Opened);
        }
    }

    fn refreshed(&mut self, refreshed: Refreshed) {
        let asked_recent = refreshed.asked_recent;
        for (id, _) in &refreshed.remote {
            self.went_away.remove(id);
        }
        self.store.update(|reducer| {
            let lists = refreshed.recent.is_some() || refreshed.computers.is_some() || !refreshed.remote.is_empty();
            if lists {
                reducer.lists += 1;
            }
            if let Some(recent) = refreshed.recent {
                reducer.recent = recent;
            }
            if let Some(models) = refreshed.models {
                reducer.set_models(models);
            }
            if let Some(usage) = refreshed.usage {
                reducer.usage = usage;
            }
            if let Some(computers) = refreshed.computers {
                let online: BTreeSet<String> = computers.computers.iter().map(|c| c.id.to_string()).collect();
                reducer.remote.retain(|id, _| online.contains(id));
                reducer.computers = computers;
            }
            for (id, mut remote) in refreshed.remote {
                if let Some(held) = reducer.remote.remove(&id) {
                    remote.keep_states(held.states);
                }
                reducer.remote.insert(id, remote);
            }
            reducer.touch();
        });
        if asked_recent {
            self.open_listed();
        }
    }
}

/// A Chat key's window read: this computer's with `chat:messages`, a paired computer's through `computers:invoke`.
fn read_window(daemon: &Daemon, key: &str, page: PageRequest) -> anyhow::Result<Window> {
    let (scope, chat) = split_key(key).ok_or_else(|| anyhow::anyhow!("{key} is not a Chat key"))?;
    let computer = computer_of_key(&scope).to_owned();
    let body = if computer == LOCAL {
        block_on(daemon.chat_messages(&scope, chat, page))?
    } else {
        let bare = unqualify_key(&scope);
        block_on(daemon.invoke(&computer, "chat:messages", json!([bare, chat, daemon::page_args(page)])))?
    };
    let (page, sizes) = map::message_page(&body)?;
    Ok(Window::new(page, sizes))
}

fn split_key(key: &str) -> Option<(String, ChatId)> {
    let (scope, id) = key.rsplit_once('#')?;
    Some((scope.to_owned(), id.parse().ok()?))
}

/// This computer's recent Projects: with the snapshot, what the window's first model waits for.
fn refresh_recent(daemon: &Daemon) -> Refreshed {
    Refreshed {
        asked_recent: true,
        recent: block_on(daemon.call("project:recent", json!([]))).ok().map(|body| map::recent_projects(&body, LOCAL)),
        ..Refreshed::default()
    }
}

/// This computer's usage and models, which land after the first model as main's meters and pickers do.
fn refresh_meters(daemon: &Daemon) -> Refreshed {
    Refreshed {
        usage: block_on(daemon.call("usage:cached", json!([]))).ok().map(|body| crate::data::UsageSnapshot::read(&body)),
        models: block_on(daemon.call("agent:models", json!([]))).ok().map(|body| map::agent_models(&body)),
        ..Refreshed::default()
    }
}

/// The paired computers, with each online computer's Projects, states and runs. A read that fails leaves what is
/// held.
fn refresh_computers(daemon: &Daemon, held: &HeldScopes) -> Refreshed {
    let mut refreshed = Refreshed::default();
    let list = match block_on(daemon.vault_unlocked()) {
        Ok(true) => block_on(daemon.call("computers:list", json!([]))).ok(),
        _ => None,
    };
    let Some(list) = list else { return refreshed };
    let computers = map::computers(&list);
    for computer in computers.computers.iter().filter(|c| c.state == crate::data::ComputerState::Online) {
        if let Ok(remote) = read_remote(daemon, &computer.id, held.get(computer.id.as_ref())) {
            refreshed.remote.push((computer.id.to_string(), remote));
        }
    }
    refreshed.computers = Some(computers);
    refreshed
}

fn away(computers: &crate::data::ComputersSnapshot) -> impl Iterator<Item = String> + '_ {
    computers.computers.iter().filter(|c| c.state != crate::data::ComputerState::Online).map(|c| c.id.to_string())
}

/// One online computer's Projects, runs and the states not in `held`, through `computers:invoke`, keys qualified with
/// its id.
fn read_remote(daemon: &Daemon, id: &str, held: Option<&BTreeSet<String>>) -> anyhow::Result<Remote> {
    let recent = block_on(daemon.invoke(id, "project:recent", json!([])))?;
    let mut remote = Remote { projects: map::recent_projects(&recent, id), ..Remote::default() };
    remote.projects.truncate(REMOTE_PROJECTS);
    for project in remote.projects.iter().filter(|project| !project.hidden) {
        let scope = ScopeKey::project(id, &project.path).0.to_string();
        if held.is_some_and(|held| held.contains(&scope)) {
            continue;
        }
        if let Ok(read) = block_on(daemon.invoke(id, "state:read", json!([project.path.as_ref()])))
            && let Ok(state) = map::state_read(&read)
        {
            remote.states.insert(scope, state);
        }
    }
    if let Ok(body) = block_on(daemon.invoke(id, "chat:runs", json!([])))
        && let Ok(mut runs) = map::chat_runs(&body)
    {
        runs.runs = runs.runs.into_iter().map(|(key, run)| (qualify_key(Some(id), &key).unwrap_or(key), run)).collect();
        remote.runs = runs;
    }
    Ok(remote)
}
