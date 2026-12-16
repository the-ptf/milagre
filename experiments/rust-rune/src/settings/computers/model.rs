//! The daemon's answers for This Mac and the computer pages (`ComputerView`, `ComputerResources`, `ComputerUseStatus`,
//! `HostUpdate`) and the words about them, after `lib/computers.ts`, `computer-resources.ts` and `app-update.ts`.

use serde_json::Value;

use crate::platform::updates::{AppUpdate, UpdateStatus};

fn string(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(Value::as_str).map(str::to_owned)
}

/// A paired computer as `computers:list` describes it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ComputerView {
    pub id: String,
    pub name: String,
    pub relay_host: String,
    /// online, connecting, reconnecting, offline, refused or off.
    pub state: String,
    pub route: Option<String>,
    pub address: Option<String>,
    pub last_seen: Option<i64>,
    pub added_at: Option<i64>,
    pub message: Option<String>,
    pub lan: bool,
    pub lan_routes: Vec<String>,
}

impl ComputerView {
    pub fn read(value: &Value) -> Option<ComputerView> {
        Some(ComputerView {
            id: string(value, "id")?,
            name: string(value, "name").unwrap_or_default(),
            relay_host: string(value, "relayHost").unwrap_or_default(),
            state: string(value, "state").unwrap_or_else(|| "off".into()),
            route: string(value, "route"),
            address: string(value, "address"),
            last_seen: value.get("lastSeen").and_then(Value::as_i64),
            added_at: value.get("addedAt").and_then(Value::as_i64),
            message: string(value, "message"),
            lan: value.get("lan").and_then(Value::as_bool).unwrap_or(false),
            lan_routes: value
                .get("lanRoutes")
                .and_then(Value::as_array)
                .map(|routes| routes.iter().filter_map(Value::as_str).map(str::to_owned).collect())
                .unwrap_or_default(),
        })
    }

    /// `computers:list`'s computers.
    pub fn read_list(value: &Value) -> Vec<ComputerView> {
        value
            .get("computers")
            .and_then(Value::as_array)
            .map(|list| list.iter().filter_map(ComputerView::read).collect())
            .unwrap_or_default()
    }

    pub fn online(&self) -> bool {
        self.state == "online"
    }
}

/// `seenAgo`: "just now", "5 min ago", "2h ago", "3d ago".
pub fn seen_ago(at: Option<i64>, now: i64) -> Option<String> {
    let at = at?;
    let minutes = (now - at).max(0) / 60_000;
    Some(if minutes < 1 {
        "just now".into()
    } else if minutes < 60 {
        format!("{minutes} min ago")
    } else if minutes < 24 * 60 {
        format!("{}h ago", minutes / 60)
    } else {
        format!("{}d ago", minutes / (24 * 60))
    })
}

/// `routeLine`: how a computer is reached, or why it isn't.
pub fn route_line(view: &ComputerView, now: i64) -> String {
    match view.state.as_str() {
        "online" if view.route.as_deref() == Some("lan") => "Same network".into(),
        "online" => view.relay_host.clone(),
        "connecting" => "Connecting…".into(),
        "reconnecting" => view.message.clone().unwrap_or_else(|| "Reconnecting…".into()),
        "offline" => seen_ago(view.last_seen, now).map_or_else(|| "Offline".into(), |ago| format!("Offline, seen {ago}")),
        "refused" => view.message.clone().unwrap_or_else(|| "Pair again with a new link.".into()),
        _ => "Off".into(),
    }
}

/// "Nov 10", as `toLocaleDateString("en-US", { month: "short", day: "numeric" })` writes a date.
pub fn short_date(ms: i64) -> String {
    const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    let days = ms.div_euclid(86_400_000);
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    format!("{} {day}", MONTHS[(month - 1) as usize])
}

/// `ComputerUseStatus`.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ComputerUse {
    pub enabled: bool,
    pub cursor: bool,
    pub supported: bool,
    pub version: String,
    pub blocked_apps: Vec<String>,
    /// Accessibility and Screen Recording, when supported.
    pub permissions: Option<(String, String)>,
}

impl ComputerUse {
    pub fn read(value: &Value) -> ComputerUse {
        let flag = |key: &str| value.get(key).and_then(Value::as_bool).unwrap_or(false);
        let permissions = value.get("permissions").filter(|p| p.is_object()).map(|p| {
            let state = |key: &str| string(p, key).unwrap_or_else(|| "unknown".into());
            (state("accessibility"), state("screenRecording"))
        });
        ComputerUse {
            enabled: flag("enabled"),
            cursor: flag("cursor"),
            supported: flag("supported"),
            version: string(value, "version").unwrap_or_default(),
            blocked_apps: value
                .get("blockedApps")
                .and_then(Value::as_array)
                .map(|apps| apps.iter().filter_map(Value::as_str).map(str::to_owned).collect())
                .unwrap_or_default(),
            permissions,
        }
    }

    /// The `settings:save` answer on top of what was read.
    pub fn with_settings(mut self, value: &Value) -> ComputerUse {
        if let Some(on) = value.get("enabled").and_then(Value::as_bool) {
            self.enabled = on;
        }
        if let Some(on) = value.get("cursor").and_then(Value::as_bool) {
            self.cursor = on;
        }
        self
    }
}

/// `permissionMissing`.
pub fn permission_missing(state: &str) -> bool {
    state != "granted" && state != "not_required"
}

/// `HostUpdate`: the update of the desktop app open on that computer and the version it runs.
#[derive(Clone, Debug, PartialEq)]
pub struct HostUpdate {
    pub update: AppUpdate,
    pub current: String,
}

impl HostUpdate {
    /// `None` for the null answer: no desktop app is open there.
    pub fn read(value: &Value) -> Option<HostUpdate> {
        let status = match value.get("status")?.as_str()? {
            "checking" => UpdateStatus::Checking,
            "up-to-date" => UpdateStatus::UpToDate,
            "downloading" => UpdateStatus::Downloading,
            "downloaded" => UpdateStatus::Downloaded,
            "installing" => UpdateStatus::Installing,
            "error" => UpdateStatus::Error,
            "unavailable" => UpdateStatus::Unavailable,
            _ => UpdateStatus::Idle,
        };
        let update = AppUpdate {
            status,
            version: string(value, "version"),
            progress: value.get("progress").and_then(Value::as_f64).unwrap_or(0.0) as f32,
            error: string(value, "error"),
            auto: value.get("auto").and_then(Value::as_bool).unwrap_or(false),
        };
        Some(HostUpdate { update, current: string(value, "current").unwrap_or_default() })
    }

    /// `updateAvailable`.
    pub fn available(&self) -> Option<String> {
        let shown = matches!(self.update.status, UpdateStatus::Downloading | UpdateStatus::Downloaded);
        self.update.version.as_ref().filter(|_| shown).map(|v| format!("Update available: v{v}"))
    }

    /// `updateBusy`.
    pub fn busy(&self) -> bool {
        matches!(
            self.update.status,
            UpdateStatus::Checking | UpdateStatus::Downloading | UpdateStatus::Installing | UpdateStatus::Unavailable
        )
    }
}

/// `noDesktopUpdate`.
pub fn no_desktop_update(computer: &str) -> String {
    format!("Open Milagre on {computer} to check for updates.")
}
