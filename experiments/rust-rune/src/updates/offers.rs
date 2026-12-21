//! What the computers offer (`packages/shared/src/computer-updates.ts`): one row per tool with an update, the status a
//! row shows, the action a group of rows takes and the 48-hour dismissal. This computer's own Milagre never has a row:
//! Rune has no update feed of its own and must never install or restart the Milagre running beside it.

use std::collections::BTreeMap;

use serde_json::{Value, json};

use crate::notices::cli::progress;
use crate::notices::provider::{Progress, download_percent};

/// `SNOOZE_MS`: a dismissed update stays away this long.
pub const SNOOZE_SECONDS: i64 = 48 * 60 * 60;
/// `RESTART_GIVE_UP_MS`: how long another computer may take to restart into an update.
pub const RESTART_GIVE_UP_SECONDS: i64 = 6 * 60;
/// How long an installed row stays listed before it goes.
pub const DONE_LINGER_MILLIS: i64 = 1200;

/// `tools`: the order rows are listed in.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Tool {
    Milagre,
    Claude,
    Antigravity,
}

impl Tool {
    pub const ALL: [Tool; 3] = [Tool::Milagre, Tool::Claude, Tool::Antigravity];

    pub fn id(self) -> &'static str {
        match self {
            Tool::Milagre => "milagre",
            Tool::Claude => "claude",
            Tool::Antigravity => "antigravity",
        }
    }

    /// `tools[tool]`.
    pub fn name(self) -> &'static str {
        match self {
            Tool::Milagre => "Milagre",
            Tool::Claude => "Claude CLI",
            Tool::Antigravity => "Antigravity CLI",
        }
    }

    fn cli(id: &str) -> Option<Tool> {
        match id {
            "claude" => Some(Tool::Claude),
            "antigravity" => Some(Tool::Antigravity),
            _ => None,
        }
    }
}

/// `ProviderUpdateStatus`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    Available,
    Queued,
    Updating,
    Done,
    Failed,
}

/// One tool's update on one computer.
#[derive(Clone, Debug, PartialEq)]
pub struct Offer {
    pub host: String,
    pub tool: Tool,
    pub from: String,
    pub version: String,
    pub status: Status,
    pub percent: Option<u32>,
    pub error: Option<String>,
    pub retry_download: bool,
    pub host_queue: bool,
}

impl Offer {
    /// `actionable`.
    pub fn actionable(&self) -> bool {
        matches!(self.status, Status::Available | Status::Failed)
    }

    /// `running`.
    pub fn running(&self) -> bool {
        matches!(self.status, Status::Queued | Status::Updating)
    }

    /// `blocksInstall`: a running row that isn't a Milagre download with a known percent.
    pub fn blocks_install(&self) -> bool {
        self.running() && (self.tool != Tool::Milagre || self.retry_download || self.percent.is_none())
    }

    /// `offerId`.
    pub fn id(&self) -> String {
        json!([self.host, self.tool.id(), self.version]).to_string()
    }
}

/// `snoozeKey`.
pub fn snooze_key(host: &str, tool: Option<Tool>) -> String {
    json!([host, tool.map(Tool::id)]).to_string()
}

/// `HostUpdate`: a desktop app's update state and the version it runs.
#[derive(Clone, Debug, PartialEq)]
pub struct HostUpdate {
    pub status: String,
    pub version: Option<String>,
    pub progress: f64,
    pub error: Option<String>,
    pub current: String,
}

impl HostUpdate {
    /// `app-update:state`: `null` when no desktop app is open there.
    pub fn read(value: &Value) -> Option<HostUpdate> {
        Some(HostUpdate {
            status: value.get("status")?.as_str()?.to_owned(),
            version: value["version"].as_str().map(str::to_owned),
            progress: value["progress"].as_f64().unwrap_or(0.0),
            error: value["error"].as_str().filter(|error| !error.is_empty()).map(str::to_owned),
            current: value["current"].as_str().unwrap_or_default().to_owned(),
        })
    }
}

/// `ProviderUpdate` as `agent:provider-updates` lists it.
#[derive(Clone, Debug, PartialEq)]
pub struct CliOffer {
    pub provider: String,
    pub installed: String,
    pub version: String,
    pub queue_state: Option<String>,
    pub error: Option<String>,
    pub progress: Option<Progress>,
}

impl CliOffer {
    pub fn read_all(list: &Value) -> Vec<CliOffer> {
        list.as_array()
            .into_iter()
            .flatten()
            .filter_map(|item| {
                Some(CliOffer {
                    provider: item["provider"].as_str()?.to_owned(),
                    installed: item["installedVersion"].as_str().unwrap_or_default().to_owned(),
                    version: item["version"].as_str()?.to_owned(),
                    queue_state: item["queueState"].as_str().map(str::to_owned),
                    error: item["error"].as_str().filter(|error| !error.is_empty()).map(str::to_owned),
                    progress: item.get("progress").and_then(progress),
                })
            })
            .collect()
    }
}

/// `offers`: the rows a computer's state makes. `local` leaves Milagre out.
pub fn offers(host: &str, app: Option<&HostUpdate>, providers: &[CliOffer], local: bool) -> Vec<Offer> {
    let mut rows = Vec::new();
    let waiting = ["downloaded", "downloading", "installing", "error"];
    if let Some(app) = app.filter(|_| !local)
        && let Some(version) = app.version.as_deref().filter(|version| *version != app.current && waiting.contains(&app.status.as_str()))
    {
        let failed = app.status == "error" || app.error.is_some();
        rows.push(Offer {
            host: host.to_owned(),
            tool: Tool::Milagre,
            from: app.current.clone(),
            version: version.to_owned(),
            status: if failed {
                Status::Failed
            } else if app.status == "downloaded" {
                Status::Available
            } else {
                Status::Updating
            },
            percent: (app.status == "downloading").then(|| app.progress.round().max(0.0) as u32),
            error: app.error.clone(),
            retry_download: app.status == "error",
            host_queue: false,
        });
    }
    for tool in [Tool::Claude, Tool::Antigravity] {
        let Some(item) = providers.iter().find(|item| Tool::cli(&item.provider) == Some(tool)) else { continue };
        let status = if item.progress.is_some() {
            Status::Updating
        } else {
            match item.queue_state.as_deref() {
                Some("queued") => Status::Queued,
                Some("updating") => Status::Updating,
                Some("failed") => Status::Failed,
                _ => Status::Available,
            }
        };
        rows.push(Offer {
            host: host.to_owned(),
            tool,
            from: item.installed.clone(),
            version: item.version.clone(),
            status,
            percent: download_percent(item.progress),
            error: item.error.clone(),
            retry_download: false,
            host_queue: item.queue_state.is_some(),
        });
    }
    rows
}

/// What a set of rows does: `updateAction`.
#[derive(Clone, Debug, PartialEq)]
pub struct Action {
    pub pending: Vec<Offer>,
    pub busy: bool,
    pub retry: bool,
    pub label: &'static str,
}

pub fn update_action(rows: &[Offer]) -> Action {
    let pending: Vec<Offer> = rows.iter().filter(|row| row.actionable()).cloned().collect();
    let busy = rows.iter().any(Offer::blocks_install);
    let retry = !pending.is_empty() && pending.iter().all(|row| row.status == Status::Failed);
    let label = if busy || pending.is_empty() {
        if rows.iter().all(|row| row.status == Status::Done) { "Updated" } else { "Updating\u{2026}" }
    } else if retry {
        "Retry Failed"
    } else {
        "Update All"
    };
    Action { pending, busy, retry, label }
}

/// `groupUpdateAction` over the online groups' rows.
pub fn group_action(groups: &[Group]) -> Action {
    let online: Vec<Offer> = groups.iter().filter(|group| !group.target.offline).flat_map(|group| group.rows.iter().cloned()).collect();
    if online.is_empty() {
        return Action { pending: Vec::new(), busy: true, retry: false, label: "Waiting for connection\u{2026}" };
    }
    update_action(&online)
}

/// A computer the updates are read from.
#[derive(Clone, Debug, PartialEq)]
pub struct Target {
    pub id: String,
    pub name: String,
    pub local: bool,
    pub offline: bool,
}

/// `UpdateGroup`.
#[derive(Clone, Debug, PartialEq)]
pub struct Group {
    pub target: Target,
    pub rows: Vec<Offer>,
}

/// `readSnoozes`: the saved dismissals that are still coming back within the window.
pub fn read_snoozes(value: &Value, now: i64) -> BTreeMap<String, i64> {
    value
        .as_object()
        .into_iter()
        .flatten()
        .filter_map(|(key, until)| Some((key.clone(), until.as_i64()?)))
        .filter(|(_, until)| *until > now && *until <= now + SNOOZE_SECONDS * 1000)
        .collect()
}

/// What a failed install says when the host gave no reason.
pub const FAILED: &str = "Update failed. Try again.";
/// What a Milagre update that went stale says.
pub const NOT_READY: &str = "Update is no longer ready. Check for updates again.";

/// `restartLost`.
pub fn restart_lost(computer: &str) -> String {
    format!("Milagre on {computer} hasn't come back from the restart. Open Milagre there to finish the update.")
}
