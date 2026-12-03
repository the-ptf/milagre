//! The host's side of app updates (`update:state`, `update:check`, `update:install`, `update:channel`,
//! `update:set-channel`, `app:version`), after `apps/desktop/electron/app-updates.cjs` and `release-channel.cjs`.
//! There is no feed: nothing is published for this bundle, so [`UpdateMachine`] is moved by the same events
//! electron-updater raises, from a test, a scene or a future feed. The update card (WP-52) reads
//! [`UpdateMachine::state`].

use std::path::{Path, PathBuf};

/// `AppUpdateState.status`, with the strings the renderer reads.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum UpdateStatus {
    #[default]
    Idle,
    Checking,
    UpToDate,
    Downloading,
    Downloaded,
    Installing,
    Error,
    Unavailable,
}

impl UpdateStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Idle => "idle",
            Self::Checking => "checking",
            Self::UpToDate => "up-to-date",
            Self::Downloading => "downloading",
            Self::Downloaded => "downloaded",
            Self::Installing => "installing",
            Self::Error => "error",
            Self::Unavailable => "unavailable",
        }
    }
}

/// `AppUpdateState`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct AppUpdate {
    pub status: UpdateStatus,
    pub version: Option<String>,
    /// 0 to 100.
    pub progress: f32,
    pub error: Option<String>,
    /// Auto update is on: a downloaded update installs once nothing runs.
    pub auto: bool,
}

impl AppUpdate {
    pub fn new(status: UpdateStatus) -> Self {
        Self { status, ..Self::default() }
    }

    pub fn with_version(mut self, version: &str) -> Self {
        self.version = Some(version.to_string());
        self
    }

    pub fn ready(&self) -> bool {
        self.status == UpdateStatus::Downloaded
    }

    pub fn downloading(&self) -> bool {
        self.status == UpdateStatus::Downloading
    }

    pub fn installing(&self) -> bool {
        self.status == UpdateStatus::Installing
    }

    pub fn failed(&self) -> bool {
        self.status == UpdateStatus::Error
    }

    /// Whole percent, 0 to 100.
    pub fn percent(&self) -> u32 {
        self.progress.clamp(0.0, 100.0).round() as u32
    }

    /// The `update:state` payload.
    pub fn to_json(&self) -> serde_json::Value {
        let mut value = serde_json::json!({
            "status": self.status.as_str(),
            "version": self.version,
            "progress": self.progress,
            "auto": self.auto,
        });
        if let Some(error) = &self.error {
            value["error"] = serde_json::Value::String(error.clone());
        }
        value
    }
}

/// `app:version`: the package version, plus the commit the bundle was built from when `scripts/bundle-macos.sh` set
/// `MILAGRE_RUNE_SHA` for the build.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AppVersion {
    pub version: &'static str,
    pub build: Option<&'static str>,
}

impl AppVersion {
    pub const fn current() -> Self {
        Self { version: env!("CARGO_PKG_VERSION"), build: option_env!("MILAGRE_RUNE_SHA") }
    }

    /// "0.0.1 (0b10316e)", or the version alone outside a bundle.
    pub fn display(&self) -> String {
        match self.build {
            Some(build) => format!("{} ({build})", self.version),
            None => self.version.to_string(),
        }
    }
}

/// The updater's state machine. Events that don't fit the current state are ignored, as electron-updater's
/// handlers in `app-updates.cjs` ignore them.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct UpdateMachine {
    state: AppUpdate,
}

impl UpdateMachine {
    pub fn state(&self) -> &AppUpdate {
        &self.state
    }

    pub fn set_auto(&mut self, auto: bool) {
        self.state.auto = auto;
    }

    fn reset(&mut self, status: UpdateStatus, version: Option<String>) {
        self.state = AppUpdate { status, version, auto: self.state.auto, ..AppUpdate::default() };
    }

    /// `update:check`. A download or install in progress, or a downloaded update, stays as it is.
    pub fn check(&mut self) {
        if matches!(self.state.status, UpdateStatus::Idle | UpdateStatus::UpToDate | UpdateStatus::Error) {
            self.reset(UpdateStatus::Checking, None);
        }
    }

    /// The check found nothing newer.
    pub fn up_to_date(&mut self) {
        if self.state.status == UpdateStatus::Checking {
            self.reset(UpdateStatus::UpToDate, None);
        }
    }

    /// The check found `version`: the download starts.
    pub fn found(&mut self, version: &str) {
        if self.state.status == UpdateStatus::Checking {
            self.reset(UpdateStatus::Downloading, Some(version.to_string()));
        }
    }

    /// Download progress, 0 to 100, never going backwards.
    pub fn progress(&mut self, percent: f32) {
        if self.state.downloading() {
            self.state.progress = percent.clamp(0.0, 100.0).max(self.state.progress);
        }
    }

    /// The download finished and verified.
    pub fn downloaded(&mut self) {
        if self.state.downloading() {
            self.state.status = UpdateStatus::Downloaded;
            self.state.progress = 100.0;
            self.state.error = None;
        }
    }

    /// `update:install`: only a downloaded update installs.
    pub fn install(&mut self) -> bool {
        let ready = self.state.ready();
        if ready {
            self.state.status = UpdateStatus::Installing;
            self.state.error = None;
        }
        ready
    }

    /// The restart for an install failed: the update stays downloaded, with the reason.
    pub fn install_failed(&mut self, message: &str) {
        if self.state.installing() {
            self.state.status = UpdateStatus::Downloaded;
            self.state.error = Some(message.to_string());
        }
    }

    /// A check or download failed. The version stays, so the card can name it and "Try again" works.
    pub fn fail(&mut self, message: &str) {
        if matches!(self.state.status, UpdateStatus::Checking | UpdateStatus::Downloading) {
            self.state.status = UpdateStatus::Error;
            self.state.error = Some(message.to_string());
        }
    }

    /// "Try again": a failed update goes back to downloading its version, or to checking without one.
    pub fn retry(&mut self) {
        if !self.state.failed() {
            return;
        }
        let status = if self.state.version.is_some() { UpdateStatus::Downloading } else { UpdateStatus::Checking };
        self.reset(status, self.state.version.clone());
    }

    /// Updates can't run here (a development build, or this experiment's bundle, which has no feed).
    pub fn unavailable(&mut self) {
        self.reset(UpdateStatus::Unavailable, None);
    }
}

/// The whole path a real update takes, in the order the notice shows it.
pub fn fixture_run(version: &str) -> Vec<AppUpdate> {
    let mut machine = UpdateMachine::default();
    let mut seen = vec![machine.state().clone()];
    machine.check();
    seen.push(machine.state().clone());
    machine.found(version);
    seen.push(machine.state().clone());
    for percent in [25.0, 60.0, 90.0] {
        machine.progress(percent);
        seen.push(machine.state().clone());
    }
    machine.downloaded();
    seen.push(machine.state().clone());
    machine.install();
    seen.push(machine.state().clone());
    seen
}

/// The release channel, `update:channel`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum ReleaseChannel {
    #[default]
    Stable,
    Beta,
}

impl ReleaseChannel {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "stable" => Some(Self::Stable),
            "beta" => Some(Self::Beta),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Stable => "stable",
            Self::Beta => "beta",
        }
    }
}

/// `release-channel.json`: `{ "channel": "beta" }`. A missing or unreadable file is the stable channel.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ChannelStore {
    file: PathBuf,
}

impl ChannelStore {
    pub fn new(file: impl Into<PathBuf>) -> Self {
        Self { file: file.into() }
    }

    pub fn path(&self) -> &Path {
        &self.file
    }

    pub fn get(&self) -> ReleaseChannel {
        std::fs::read_to_string(&self.file)
            .ok()
            .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
            .and_then(|value| value.get("channel")?.as_str().and_then(ReleaseChannel::parse))
            .unwrap_or_default()
    }

    /// `update:set-channel`; an unknown name is refused with the error the desktop gives.
    pub fn set(&self, next: &str) -> Result<ReleaseChannel, String> {
        let channel = ReleaseChannel::parse(next).ok_or_else(|| format!("Unknown release channel: {next}; one of stable, beta"))?;
        super::write_json(&self.file, &serde_json::json!({ "channel": channel.as_str() })).map_err(|e| e.to_string())?;
        Ok(channel)
    }
}
