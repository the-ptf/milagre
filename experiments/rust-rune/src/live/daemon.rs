//! The connections to Milagre's Node daemon, read-only, as the GPUI Preview's `live/src/daemon.rs` makes them.
//!
//! - The daemon is adopted (`InstalledOwner::adopt`, or `adopt_profile` for a throwaway data folder): never started,
//!   stopped, signalled or replaced. A daemon that restarted (`INSTALLED_OWNER_CHANGED`) is adopted again.
//! - One live connection (the primary) on a known Project: `daemon:state-patches` when the daemon offers
//!   `state-patches-v1`, then `daemon:snapshot`. Its snapshot holds every Project the daemon loaded this run. With
//!   patches no state is ever left out of an event (`stateTooLarge`), so any known Project carries it; without them
//!   the primary is the Project whose state is largest, as in the GPUI crate.
//! - Requests go on request-only connections, one per lane, because a connection answers one request at a time. Each
//!   discards its events, and takes the same state form as the primary so the daemon never writes it a whole state: reads ([`READS`], short timeout: `state:read`, `chat:messages`, `project:recent`,
//!   `usage:cached`, `agent:models`, `computers:list`), paired computers' reads through `computers:invoke`
//!   ([`COMPUTERS`]), Settings' calls ([`SETTINGS`]), terminal commands ([`TERMINALS`]) and each terminal's long-poll
//!   `terminal:read` ([`terminal_reads`]), so a slow computer or a held read never holds the window's reads. All go
//!   through the client's preload allowlist (`InstalledProject::call`).
//! - Listed Projects the snapshot lacks are loaded with `project:read` on a connection of their own ([`OPENING`]), as
//!   main's sidebar does at launch. Never `project:open` here and never `load_view`: nothing is registered or written.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use anyhow::{Context as _, Result, anyhow};
use milagre_daemon_client::{Client, ClientOptions, Error, InstalledOwner, InstalledProject, KnownProject, Notifications, RuntimeSnapshot};
use serde_json::{Value, json};

use crate::data::PageRequest;

/// `DAEMON_UNAVAILABLE`: Milagre is not running.
pub const UNAVAILABLE: &str = "DAEMON_UNAVAILABLE";
/// `INSTALLED_OWNER_CHANGED`: it restarted.
pub const CHANGED: &str = "INSTALLED_OWNER_CHANGED";
/// The state form this window asks for: lean states, messages through `MessageChanges`.
pub fn form() -> Value {
    json!({ "messages": false, "transcripts": false, "archivedSubagents": false })
}
/// The capability that offers numbered state patches.
pub const PATCHES: &str = "state-patches-v1";

/// What the window says while there is no daemon to adopt.
pub const OPEN_MILAGRE_FIRST: &str = "Open Milagre first: this window connects to its daemon as soon as it runs.";
/// What the window says while Milagre has no Projects.
pub const NO_PROJECTS: &str = "No Projects yet: add one in Milagre.";

/// The reads' request timeout (`READ_TIMEOUT_MS` in `state-events.ts`).
pub const READ_TIMEOUT: Duration = super::held::READ_TIMEOUT;
/// How long a Chat's messages may take (`readWithTimeout`).
pub const MESSAGES_TIMEOUT: Duration = Duration::from_secs(15);

/// Why a sync found nothing to connect through.
#[derive(Debug)]
pub struct NoProjects;

impl std::fmt::Display for NoProjects {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Milagre has no Projects yet")
    }
}

impl std::error::Error for NoProjects {}

/// What the window says about a failed sync.
pub fn notice(error: &anyhow::Error) -> String {
    if error.chain().any(|cause| cause.downcast_ref::<NoProjects>().is_some()) {
        return NO_PROJECTS.into();
    }
    let code = error.chain().find_map(|cause| match cause.downcast_ref::<Error>() {
        Some(Error::Launch { code, .. }) => Some(*code),
        _ => None,
    });
    if code == Some(UNAVAILABLE) { OPEN_MILAGRE_FIRST.into() } else { format!("Milagre's daemon can't be read: {error:#}") }
}

type Conn = (Client, Arc<InstalledProject>);

#[derive(Default)]
struct Held {
    owner: Option<Arc<InstalledOwner>>,
    known: Vec<KnownProject>,
    primary: Option<(String, Client)>,
    preferred: Option<String>,
    lanes: HashMap<String, Conn>,
}

/// The reads' connection: short timeout, events discarded.
pub const READS: &str = "reads";
/// `chat:messages`, so an opening Chat never waits behind another read.
pub const MESSAGES: &str = "messages";
/// The first `project:read` of each Project, which may wait for its Git.
const OPENING: &str = "opening";
/// Paired computers' reads (`computers:invoke`), so a slow computer never holds the window's reads.
pub const COMPUTERS: &str = "computers";
/// Settings pages' calls, which can take as long as main lets them.
pub const SETTINGS: &str = "settings";
/// Terminal calls other than reads: input waits behind nothing.
pub const TERMINALS: &str = "terminals";

/// The connection one Terminal's long-polling reads take, since a connection runs one call at a time.
pub fn terminal_reads(terminal: &str) -> String {
    format!("terminal-read:{terminal}")
}

/// A new primary connection with its snapshot, not yet accepted.
pub struct Synced {
    pub client: Client,
    pub notifications: Notifications,
    pub snapshot: RuntimeSnapshot,
    pub project: String,
    /// The daemon numbers this connection's states.
    pub patches: bool,
    pub pid: u32,
}

/// The adopted daemon and this window's connections to it.
pub struct Daemon {
    profile: Option<PathBuf>,
    held: Mutex<Held>,
}

impl Daemon {
    /// `profile`: a throwaway Milagre data folder; `None` is the installed Milagre's.
    pub fn new(profile: Option<PathBuf>) -> Arc<Daemon> {
        Arc::new(Daemon { profile, held: Mutex::default() })
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Held> {
        self.held.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    async fn adopt(&self) -> Result<Arc<InstalledOwner>> {
        let owner = match &self.profile {
            Some(profile) => InstalledOwner::adopt_profile(profile).await,
            None => InstalledOwner::adopt().await,
        }
        .context("adopt Milagre's daemon")?;
        let owner = Arc::new(owner);
        let mut held = self.lock();
        held.owner = Some(owner.clone());
        for (_, (client, _)) in held.lanes.drain() {
            client.disconnect();
        }
        Ok(owner)
    }

    async fn owner(&self) -> Result<Arc<InstalledOwner>> {
        let held = self.lock().owner.clone();
        match held {
            Some(owner) => Ok(owner),
            None => self.adopt().await,
        }
    }

    async fn connect(
        &self,
        project: &str,
        options: ClientOptions,
    ) -> Result<(Client, Arc<InstalledProject>, milagre_daemon_client::Hello, Notifications)> {
        for attempt in 0..2 {
            let owner = self.owner().await?;
            let installed = Arc::new(owner.project(project).with_context(|| format!("the Project {project}"))?);
            match installed.connect(options.clone()).await {
                Ok((client, hello, notifications)) => return Ok((client, installed, hello, notifications)),
                Err(error) if attempt == 0 && matches!(&error, Error::Launch { code: CHANGED, .. } | Error::Disconnected) => {
                    self.lock().owner = None;
                }
                Err(error) => return Err(anyhow::Error::new(error).context(format!("connect to Milagre's daemon for {project}"))),
            }
        }
        Err(anyhow!("Milagre's daemon changed twice while connecting"))
    }

    /// Adopts the daemon again, lists its Projects and makes a new primary connection with its snapshot. The old
    /// primary is closed first. The caller applies the snapshot, then [`Client::accept_snapshot`].
    pub async fn sync(&self) -> Result<Synced> {
        let old = self.lock().primary.take();
        if let Some((_, client)) = old {
            client.disconnect();
        }
        let owner = self.adopt().await?;
        let known = owner.known_projects().await.context("project:known")?;
        let first = {
            let mut held = self.lock();
            held.known = known.clone();
            held.preferred.clone().filter(|preferred| known.iter().any(|k| &k.path == preferred))
        };
        let first = first.or_else(|| known.first().map(|k| k.path.clone())).ok_or_else(|| anyhow::Error::new(NoProjects))?;
        let mut synced = self.snapshot(&first).await?;
        if !synced.patches
            && let Some(largest) = largest(&synced.snapshot.body)
            && largest != synced.project
            && known.iter().any(|k| k.path == largest)
        {
            synced.client.disconnect();
            synced = self.snapshot(&largest).await?;
        }
        synced.pid = owner.info().pid;
        let mut held = self.lock();
        held.preferred = Some(synced.project.clone());
        held.primary = Some((synced.project.clone(), synced.client.clone()));
        Ok(synced)
    }

    async fn snapshot(&self, project: &str) -> Result<Synced> {
        let (client, _, hello, notifications) = self.connect(project, ClientOptions::default()).await?;
        let patches = hello.capabilities.contains(PATCHES);
        let taken = async {
            if patches {
                client.state_patches(form()).await.context("daemon:state-patches")?;
            }
            client.runtime_snapshot().await.context("daemon:snapshot")
        }
        .await;
        match taken {
            Ok(snapshot) => Ok(Synced { client, notifications, snapshot, project: project.to_owned(), patches, pid: 0 }),
            Err(error) => {
                client.disconnect();
                Err(error)
            }
        }
    }

    /// The Projects the daemon knows, as of the last sync.
    pub fn known(&self) -> Vec<KnownProject> {
        self.lock().known.clone()
    }

    fn any_project(&self) -> Result<String> {
        let held = self.lock();
        held.primary
            .as_ref()
            .map(|(project, _)| project.clone())
            .or_else(|| held.known.first().map(|k| k.path.clone()))
            .ok_or_else(|| anyhow!("not connected to Milagre's daemon"))
    }

    async fn conn(&self, lane: &str) -> Result<Conn> {
        let held = self.lock().lanes.get(lane).cloned();
        if let Some(conn) = held {
            return Ok(conn);
        }
        let project = self.any_project()?;
        let options = match lane {
            READS => ClientOptions { request_timeout: READ_TIMEOUT, ..ClientOptions::default() },
            MESSAGES => ClientOptions { request_timeout: MESSAGES_TIMEOUT, ..ClientOptions::default() },
            _ => ClientOptions::default(),
        };
        let (client, installed, hello, notifications) = self.connect(&project, options).await?;
        notifications.discard();
        if hello.capabilities.contains(PATCHES)
            && let Err(error) = client.state_patches(form()).await
        {
            client.disconnect();
            return Err(anyhow::Error::new(error).context("daemon:state-patches"));
        }
        let conn = (client, installed);
        let held = self.lock().lanes.entry(lane.to_owned()).or_insert_with(|| conn.clone()).clone();
        if !Arc::ptr_eq(&held.1, &conn.1) {
            conn.0.disconnect();
        }
        Ok(held)
    }

    /// One of the window's reads (the client's preload allowlist) on the reads' connection.
    pub async fn call(&self, method: &str, args: Value) -> Result<Value> {
        self.call_on(READS, method, args).await
    }

    /// `computers:invoke [id, method, args]` on the computers' own connection.
    pub async fn invoke(&self, id: &str, method: &str, args: Value) -> Result<Value> {
        self.invoke_on(COMPUTERS, id, method, args).await
    }

    /// A renderer command on `lane`'s connection.
    pub async fn call_on(&self, lane: &str, method: &str, args: Value) -> Result<Value> {
        let (client, installed) = self.conn(lane).await?;
        let answer = installed.call(&client, method, args).await;
        if matches!(answer, Err(Error::Disconnected)) {
            self.close_lane(lane);
        }
        answer.with_context(|| method.to_owned())
    }

    /// `computers:invoke [id, method, args]` on `lane`'s connection.
    pub async fn invoke_on(&self, lane: &str, id: &str, method: &str, args: Value) -> Result<Value> {
        let (client, installed) = self.conn(lane).await?;
        let answer = installed.call(&client, "computers:invoke", json!([id, method, args])).await;
        if matches!(answer, Err(Error::Disconnected)) {
            self.close_lane(lane);
        }
        answer.with_context(|| format!("computers:invoke {id} {method}"))
    }

    /// Closes `lane`'s connection; the next call on it connects again.
    pub fn close_lane(&self, lane: &str) {
        let old = self.lock().lanes.remove(lane);
        if let Some((client, _)) = old {
            client.disconnect();
        }
    }

    /// `computers:vault-status`: whether paired computers can be listed (Milagre unlocked the vault).
    pub async fn vault_unlocked(&self) -> Result<bool> {
        let (client, installed) = self.conn(READS).await?;
        let status = installed.computers_vault_status(&client).await.context("computers:vault-status")?;
        Ok(status["unlocked"] == true || status["configuredFile"] == true)
    }

    /// `state:read [scope]`.
    pub async fn read_state(&self, scope: &str) -> Result<Value> {
        self.call("state:read", json!([scope])).await
    }

    /// `project:read [path]`: loads a Project the daemon has not opened this run, and answers its numbered state.
    pub async fn read_project(&self, path: &str) -> Result<Value> {
        self.call_on(OPENING, "project:read", json!([path])).await
    }

    /// `chat:messages [scope, chat, page]` for this computer's scope.
    pub async fn chat_messages(&self, scope: &str, chat: u64, page: PageRequest) -> Result<Value> {
        self.call_on(MESSAGES, "chat:messages", json!([scope, chat, page_args(page)])).await
    }

    /// Closes every connection. The daemon keeps running.
    pub fn disconnect(&self) {
        let mut held = self.lock();
        if let Some((_, client)) = held.primary.take() {
            client.disconnect();
        }
        for (_, (client, _)) in held.lanes.drain() {
            client.disconnect();
        }
    }

    /// Closes the primary connection: its stream ends and the driver syncs again.
    pub fn resync(&self) {
        if let Some((_, client)) = self.lock().primary.take() {
            client.disconnect();
        }
    }
}

/// `{ before, turns, limit }` as `chat:messages` takes it.
pub fn page_args(page: PageRequest) -> Value {
    let mut args = json!({ "turns": page.turns, "limit": page.limit });
    if let Some(before) = page.before {
        args["before"] = json!(before);
    }
    args
}

fn largest(body: &Value) -> Option<String> {
    body["projects"]
        .as_array()?
        .iter()
        .filter_map(|p| Some((p["path"].as_str()?.to_owned(), p["state"].to_string().len())))
        .max_by_key(|(_, size)| *size)
        .map(|(path, _)| path)
}
