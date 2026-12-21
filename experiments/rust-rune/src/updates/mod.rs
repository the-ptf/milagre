//! Updates across computers (`ComputerUpdatesButton.tsx`, `use-computer-updates.ts`, `computer-updates.ts`): a button in
//! the sidebar's footer with an orange dot while any computer has an update, and a popover listing each computer with
//! its Milagre and CLI updates. Each tool updates alone, a computer updates all its tools, and Update All goes through
//! every computer that is online. A paired computer's Milagre restarts last, after its CLIs; an update that restarts
//! the desktop app is never sent for this computer, whose Milagre Rune leaves alone.
//!
//! The reads are `agent:provider-updates` and `app-update:state` on each computer; the installs are
//! `agent:install-offer`, `app-update:check` and `app-update:install-version`. A dismissed row stays away 48 hours.

pub mod offers;
pub mod scenes;
mod view;

#[cfg(test)]
mod tests;

use std::collections::{BTreeMap, HashMap};
use std::hash::{Hash, Hasher};

use serde_json::{Value, json};

use crate::app::State;
use crate::data::{ComputerState, LOCAL};
pub use offers::{Action, CliOffer, Group, HostUpdate, Offer, Status, Target, Tool, group_action, snooze_key, update_action};
pub use view::{BUTTON, POPOVER, button, overlay};

const PUSHED: &str = "provider-updates:changed";
const TICK: f64 = 2.0;
const REFRESH_EVERY: f64 = 300.0;

#[derive(Clone, Debug, Default)]
struct Snapshot {
    app: Option<HostUpdate>,
    providers: Vec<CliOffer>,
}

#[derive(Clone, Debug)]
struct Run {
    row: Offer,
    request_id: Option<String>,
    until: Option<i64>,
    restarting: bool,
    unconfirmed: bool,
    sent: bool,
    downloading: bool,
}

impl Run {
    fn new(row: Offer) -> Run {
        Run { row, request_id: None, until: None, restarting: false, unconfirmed: false, sent: false, downloading: false }
    }
}

/// What the window knows of every computer's updates and the installs it started.
#[derive(Debug, Default)]
pub struct Updates {
    snapshots: HashMap<String, Snapshot>,
    runs: Vec<(String, Run)>,
    snoozes: BTreeMap<String, i64>,
    loaded: bool,
    computers: u64,
    pushes: u64,
    counter: u64,
    online: Vec<String>,
    hover: Option<String>,
}

impl Updates {
    pub fn hovered(&self, key: &str) -> bool {
        self.hover.as_deref() == Some(key)
    }

    fn run(&mut self, key: &str) -> Option<&mut Run> {
        self.runs.iter_mut().find(|(id, _)| id == key).map(|(_, run)| run)
    }

    fn snapshot(&mut self, host: &str) -> &mut Snapshot {
        self.snapshots.entry(host.to_owned()).or_default()
    }

    fn put(&mut self, key: String, run: Run) {
        self.runs.retain(|(id, _)| *id != key);
        self.runs.push((key, run));
    }

    fn snoozed(&self, host: &str, tool: Tool, now: i64) -> bool {
        [snooze_key(host, None), snooze_key(host, Some(tool))].iter().any(|key| self.snoozes.get(key).is_some_and(|until| *until > now))
    }

    fn finish(&mut self, key: &str, installed: Option<&str>, now: i64) {
        let Some(run) = self.run(key) else { return };
        let mut row = run.row.clone();
        if let Some(version) = installed.filter(|version| !version.is_empty()) {
            row.version = version.to_owned();
        }
        let (host, tool, version) = (row.host.clone(), row.tool, run.row.version.clone());
        if tool != Tool::Milagre {
            let data = self.snapshot(&host);
            data.providers.retain(|item| item.provider != tool.id() || item.version != version);
        }
        row.status = Status::Done;
        row.error = None;
        self.put(key.to_owned(), Run { until: Some(now + offers::DONE_LINGER_MILLIS), ..Run::new(row) });
    }

    fn fail(&mut self, key: &str, error: String) {
        let Some(run) = self.run(key) else { return };
        let mut row = run.row.clone();
        row.status = Status::Failed;
        row.error = Some(error);
        self.put(key.to_owned(), Run::new(row));
    }

    fn promote_queued(&mut self, host: &str) {
        for (_, run) in &mut self.runs {
            if run.row.host == host && run.row.tool != Tool::Milagre && run.row.status == Status::Queued && run.sent {
                run.row.status = Status::Updating;
            }
        }
    }
}

fn computer_fingerprint(s: &State) -> u64 {
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    let computers = &s.sidebar.data.computers;
    computers.this_mac.hash(&mut hasher);
    for computer in &computers.computers {
        computer.id.hash(&mut hasher);
        computer.name.hash(&mut hasher);
        std::mem::discriminant(&computer.state).hash(&mut hasher);
    }
    hasher.finish()
}

impl State {
    /// This computer and every paired one that is on and not refused; one that isn't online is offline.
    pub fn updates_targets(&self) -> Vec<Target> {
        let computers = &self.sidebar.data.computers;
        let mut targets = vec![Target { id: LOCAL.to_owned(), name: computers.this_mac.to_string(), local: true, offline: false }];
        targets.extend(
            computers.computers.iter().filter(|c| !matches!(c.state, ComputerState::Off | ComputerState::Refused)).map(|c| Target {
                id: c.id.to_string(),
                name: c.name.to_string(),
                local: false,
                offline: c.state != ComputerState::Online,
            }),
        );
        targets
    }

    fn updates_now(&self) -> i64 {
        self.sidebar_clock()
    }

    /// `groups`: each computer with its rows, a running row always, any other unless it was dismissed.
    pub fn updates_groups(&self) -> Vec<Group> {
        let now = self.updates_now();
        let u = &self.notices.updates;
        self.updates_targets()
            .into_iter()
            .filter_map(|target| {
                let data = u.snapshots.get(&target.id);
                let mut rows = offers::offers(
                    &target.id,
                    data.and_then(|data| data.app.as_ref()),
                    data.map_or(&[], |data| data.providers.as_slice()),
                    target.local,
                );
                for (key, run) in u.runs.iter().filter(|(_, run)| run.row.host == target.id) {
                    let row = &run.row;
                    if target.local && row.tool == Tool::Milagre {
                        continue;
                    }
                    match rows.iter().position(|r| r.tool == row.tool) {
                        None => rows.push(row.clone()),
                        Some(i) => {
                            let current = rows[i].clone();
                            if row.status == Status::Done && (current.id() == *key || current.version == row.version)
                                || row.running() && current.version != row.version
                            {
                                rows[i] = row.clone();
                            } else if current.version == row.version && !(row.status == Status::Failed && current.running()) {
                                let status = if row.status == Status::Queued && current.status == Status::Updating {
                                    Status::Updating
                                } else {
                                    row.status
                                };
                                rows[i] = Offer { status, percent: current.percent, ..row.clone() };
                            }
                        }
                    }
                }
                rows.retain(|row| row.running() || !u.snoozed(&row.host, row.tool, now));
                rows.sort_by_key(|row| row.tool);
                (!rows.is_empty()).then_some(Group { target, rows })
            })
            .collect()
    }

    fn updates_load(&mut self) {
        if self.notices.updates.loaded {
            return;
        }
        let now = self.updates_now();
        let saved = self.source.update_snoozes();
        let u = &mut self.notices.updates;
        u.loaded = true;
        u.snoozes = offers::read_snoozes(&saved, now);
    }

    /// Reads a computer's updates, and the outcome of each install it was sent.
    pub fn updates_refresh(&mut self, host: &str) {
        let Some(target) = self.updates_targets().into_iter().find(|target| target.id == host && !target.offline) else { return };
        let id = host.to_owned();
        self.settings_request(format!("updates/providers/{host}"), host, "agent:provider-updates", json!([]), move |s, answer| {
            if let Ok(list) = answer.map(|list| CliOffer::read_all(&list)) {
                s.notices.updates.snapshot(&id).providers = list;
            }
            s.updates_reconcile(&id, false, true);
        });
        if !target.local {
            let id = host.to_owned();
            self.settings_request(format!("updates/app/{host}"), host, "app-update:state", json!([]), move |s, answer| {
                if let Ok(value) = answer {
                    s.notices.updates.snapshot(&id).app = HostUpdate::read(&value);
                }
                s.updates_reconcile(&id, true, false);
            });
        }
        let pending: Vec<(String, String)> = self
            .notices
            .updates
            .runs
            .iter()
            .filter(|(_, run)| run.row.host == host)
            .filter_map(|(key, run)| Some((key.clone(), run.request_id.clone()?)))
            .collect();
        for (key, request) in pending {
            let host = host.to_owned();
            let asked = request.clone();
            self.settings_request(
                format!("updates/outcome/{request}"),
                &host.clone(),
                "agent:install-outcome",
                json!([asked]),
                move |s, answer| {
                    s.updates_outcome(&host, &key, answer.unwrap_or(Value::Null));
                },
            );
        }
    }

    pub fn updates_refresh_all(&mut self) {
        for target in self.updates_targets().into_iter().filter(|target| !target.offline) {
            self.updates_refresh(&target.id);
        }
    }

    fn updates_outcome(&mut self, host: &str, key: &str, outcome: Value) {
        let now = self.updates_now();
        match outcome["status"].as_str() {
            Some("installed") => {
                let version = outcome["version"].as_str().map(str::to_owned);
                self.notices.updates.finish(key, version.as_deref(), now);
                self.notices.updates.promote_queued(host);
                self.updates_advance(host);
            }
            Some("failed") => {
                let error = outcome["error"].as_str().filter(|error| !error.is_empty()).unwrap_or(offers::FAILED).to_owned();
                self.notices.updates.fail(key, error);
                self.updates_advance(host);
            }
            _ => {}
        }
    }

    fn updates_reconcile(&mut self, host: &str, fresh_app: bool, fresh_providers: bool) {
        let now = self.updates_now();
        let local = host == LOCAL;
        let data = self.notices.updates.snapshots.get(host).cloned().unwrap_or_default();
        let current = offers::offers(host, data.app.as_ref(), &data.providers, local);
        let keys: Vec<String> =
            self.notices.updates.runs.iter().filter(|(_, run)| run.row.host == host).map(|(key, _)| key.clone()).collect();
        let mut advance = false;
        for key in keys {
            let Some(run) = self.notices.updates.run(&key).map(|run| run.clone()) else { continue };
            if run.request_id.is_some() {
                continue;
            }
            let app = data.app.as_ref();
            if run.restarting && fresh_app && app.is_some_and(|app| app.current == run.row.version) {
                self.notices.updates.finish(&key, None, now);
            } else if run.restarting
                && run.unconfirmed
                && fresh_app
                && app.is_some_and(|app| app.status == "installing" && app.version.as_deref() == Some(run.row.version.as_str()))
            {
                if let Some(run) = self.notices.updates.run(&key) {
                    run.unconfirmed = false;
                }
            } else if run.restarting && fresh_app && app.is_some_and(|app| app.error.is_some()) {
                let error = app.and_then(|app| app.error.clone()).unwrap_or_default();
                self.notices.updates.fail(&key, error);
            } else if run.row.status == Status::Failed
                && (if run.row.tool == Tool::Milagre { fresh_app } else { fresh_providers })
                && !current.iter().any(|item| item.id() == key)
            {
                self.notices.updates.runs.retain(|(id, _)| *id != key);
                advance = true;
            }
        }
        if advance {
            self.updates_advance(host);
        }
    }

    /// Update or Update All: the rows of each computer that is online and not busy start, its CLIs one after another
    /// and its Milagre last. A row of this computer's own Milagre never starts.
    pub fn updates_update(&mut self, selection: Vec<Offer>) {
        let ids: Vec<String> = selection.iter().map(Offer::id).collect();
        let mut hosts = Vec::new();
        for group in self.updates_groups() {
            if group.target.offline || group.rows.iter().any(Offer::blocks_install) {
                continue;
            }
            let selected: Vec<&Offer> = group
                .rows
                .iter()
                .filter(|row| ids.contains(&row.id()) && row.actionable() && !(group.target.local && row.tool == Tool::Milagre))
                .collect();
            if selected.is_empty() {
                continue;
            }
            for row in selected {
                let queued = Offer { status: Status::Queued, error: None, ..row.clone() };
                self.notices.updates.put(row.id(), Run::new(queued));
            }
            hosts.push(group.target.id.clone());
        }
        for host in &hosts {
            self.updates_advance(host);
        }
        if !hosts.is_empty() {
            self.timers.every("updates/tick", TICK, updates_tick);
        }
    }

    fn updates_advance(&mut self, host: &str) {
        let u = &self.notices.updates;
        let of_host = || u.runs.iter().filter(|(_, run)| run.row.host == host);
        let queued: Vec<(String, bool)> = of_host()
            .filter(|(_, run)| run.row.tool != Tool::Milagre && run.row.running() && !run.sent)
            .map(|(key, run)| (key.clone(), run.row.host_queue))
            .collect();
        let active = of_host().any(|(_, run)| run.row.tool != Tool::Milagre && run.sent && run.row.running());
        if !queued.is_empty() {
            if active {
                return;
            }
            let together = queued.iter().all(|(_, host_queue)| *host_queue);
            let start: Vec<String> = if together { queued.into_iter().map(|(key, _)| key).collect() } else { vec![queued[0].0.clone()] };
            for (index, key) in start.iter().enumerate() {
                self.updates_send_cli(host, key, index > 0);
            }
            return;
        }
        if active {
            return;
        }
        let local = host == LOCAL;
        let app = of_host().find(|(_, run)| run.row.tool == Tool::Milagre && run.row.running() && !run.sent).map(|(key, _)| key.clone());
        if let Some(key) = app.filter(|_| !local) {
            self.updates_send_app(host, &key);
        }
    }

    fn updates_request_id(&mut self) -> String {
        let u = &mut self.notices.updates;
        u.counter += 1;
        format!("rune-{}-{}", self.sidebar_clock(), self.notices.updates.counter)
    }

    fn updates_send_cli(&mut self, host: &str, key: &str, queued: bool) {
        let request = self.updates_request_id();
        let Some(run) = self.notices.updates.run(key) else { return };
        run.sent = true;
        if !queued {
            run.row.status = Status::Updating;
        }
        let (tool, version) = (run.row.tool, run.row.version.clone());
        let (host, key, id) = (host.to_owned(), key.to_owned(), request.clone());
        self.settings_request(
            format!("updates/install/{host}/{}", tool.id()),
            &host.clone(),
            "agent:install-offer",
            json!([tool.id(), version, request]),
            move |s, answer| s.updates_installed(&host, &key, id, answer),
        );
    }

    fn updates_installed(&mut self, host: &str, key: &str, request: String, answer: anyhow::Result<Value>) {
        let now = self.updates_now();
        if self.notices.updates.run(key).is_none() {
            return;
        }
        match answer {
            Ok(result) if result["delivery"] == "unknown" => {
                if let Some(run) = self.notices.updates.run(key) {
                    run.request_id = Some(request);
                    run.until = Some(now + offers::RESTART_GIVE_UP_SECONDS * 1000);
                }
                self.updates_refresh(host);
                return;
            }
            Ok(result) if result["ok"] == true => {
                self.notices.updates.finish(key, result["version"].as_str(), now);
                self.notices.updates.promote_queued(host);
            }
            Ok(result) => {
                let error = result["error"].as_str().filter(|error| !error.is_empty()).unwrap_or(offers::FAILED);
                self.notices.updates.fail(key, error.to_owned());
            }
            Err(error) => self.notices.updates.fail(key, error.to_string()),
        }
        self.updates_advance(host);
    }

    fn updates_send_app(&mut self, host: &str, key: &str) {
        let now = self.updates_now();
        let Some(run) = self.notices.updates.run(key) else { return };
        run.sent = true;
        run.row.status = Status::Updating;
        run.until = None;
        if run.row.retry_download {
            run.downloading = true;
            run.until = Some(now + offers::RESTART_GIVE_UP_SECONDS * 1000);
            let (host, key) = (host.to_owned(), key.to_owned());
            self.settings_request(format!("updates/check/{host}"), &host.clone(), "app-update:check", json!([]), move |s, answer| {
                if let Err(error) = answer {
                    s.notices.updates.fail(&key, error.to_string());
                    s.updates_advance(&host);
                } else {
                    s.updates_app_state(&host, &key);
                }
            });
        } else {
            self.updates_app_state(host, key);
        }
    }

    fn updates_app_state(&mut self, host: &str, key: &str) {
        let (host, key) = (host.to_owned(), key.to_owned());
        self.settings_request(format!("updates/ready/{host}"), &host.clone(), "app-update:state", json!([]), move |s, answer| {
            s.updates_app_ready(&host, &key, answer);
        });
    }

    fn updates_app_ready(&mut self, host: &str, key: &str, answer: anyhow::Result<Value>) {
        let now = self.updates_now();
        let Some(run) = self.notices.updates.run(key).map(|run| run.clone()) else { return };
        let state = match answer {
            Ok(value) => HostUpdate::read(&value),
            Err(error) => {
                self.notices.updates.fail(key, error.to_string());
                return self.updates_advance(host);
            }
        };
        let version = run.row.version.as_str();
        if state.as_ref().is_some_and(|state| state.current == version) {
            self.notices.updates.finish(key, None, now);
            return self.updates_advance(host);
        }
        if run.downloading && state.as_ref().is_some_and(|state| matches!(state.status.as_str(), "checking" | "downloading")) {
            if state.as_ref().and_then(|state| state.version.as_deref()).is_some_and(|found| found != version) {
                self.notices.updates.fail(key, "A newer version is available. Check again.".to_owned());
                return self.updates_advance(host);
            }
            return;
        }
        let ready = state.as_ref().is_some_and(|state| state.status == "downloaded" && state.version.as_deref() == Some(version));
        if !ready {
            let why = state.and_then(|state| state.error).unwrap_or_else(|| offers::NOT_READY.to_owned());
            self.notices.updates.fail(key, why);
            return self.updates_advance(host);
        }
        if let Some(run) = self.notices.updates.run(key) {
            run.downloading = false;
        }
        let (host, key, version) = (host.to_owned(), key.to_owned(), version.to_owned());
        self.settings_request(
            format!("updates/restart/{host}"),
            &host.clone(),
            "app-update:install-version",
            json!([version]),
            move |s, answer| {
                let now = s.updates_now();
                match answer {
                    Ok(result) => {
                        if let Some(run) = s.notices.updates.run(&key) {
                            run.restarting = true;
                            run.unconfirmed = result["delivery"] == "unknown";
                            run.until = Some(now + offers::RESTART_GIVE_UP_SECONDS * 1000);
                        }
                        s.updates_refresh(&host);
                    }
                    Err(error) => {
                        s.notices.updates.fail(&key, error.to_string());
                        s.updates_advance(&host);
                    }
                }
            },
        );
    }

    /// The pointer on a row of the popover.
    pub fn updates_hover(&mut self, key: &str, on: bool, tx: &mut rune::Tx) {
        let held = rune::Tracked::untracked(&self.notices).updates.hover.as_deref() == Some(key);
        if on == held {
            tx.live_only();
            return;
        }
        crate::ui::hover::track(&mut self.notices.updates.hover, &key.to_owned(), on, tx);
    }

    /// Dismiss for 48 hours; a running row can't be dismissed.
    pub fn updates_snooze(&mut self, host: &str, tool: Option<Tool>) {
        let busy = self
            .updates_groups()
            .iter()
            .any(|group| group.target.id == host && group.rows.iter().any(|row| tool.is_none_or(|t| row.tool == t) && row.running()));
        if busy {
            return;
        }
        let until = self.updates_now() + offers::SNOOZE_SECONDS * 1000;
        let u = &mut self.notices.updates;
        u.snoozes.insert(snooze_key(host, tool), until);
        let saved = json!(u.snoozes);
        self.source.save_update_snoozes(saved);
    }

    pub fn updates_snoozed(&self, host: &str, tool: Tool) -> bool {
        self.notices.updates.snoozed(host, tool, self.updates_now())
    }
}

/// The install timers: rows that finished leave, a row that waited too long fails, and running computers are read again.
pub fn updates_tick(s: &mut State) -> bool {
    let now = s.updates_now();
    let names: HashMap<String, String> = s.updates_targets().into_iter().map(|target| (target.id, target.name)).collect();
    let due: Vec<(String, Run)> =
        s.notices.updates.runs.iter().filter(|(_, run)| run.until.is_some_and(|until| until <= now)).cloned().collect();
    for (key, run) in due {
        if run.row.running() {
            let name = names.get(&run.row.host).cloned().unwrap_or_else(|| "your computer".to_owned());
            let why = if run.restarting {
                offers::restart_lost(&name)
            } else if run.request_id.is_some() {
                format!("Could not confirm the installation on {name}. Check for updates again.")
            } else {
                format!("Lost connection to {name}. Check for updates when it reconnects.")
            };
            let host = run.row.host.clone();
            s.notices.updates.fail(&key, why);
            s.updates_advance(&host);
        } else {
            s.notices.updates.runs.retain(|(id, _)| *id != key);
        }
    }
    let busy: Vec<(String, Option<String>)> = s
        .notices
        .updates
        .runs
        .iter()
        .filter(|(_, run)| run.row.running())
        .map(|(key, run)| (run.row.host.clone(), run.downloading.then(|| key.clone())))
        .collect();
    let mut seen = Vec::new();
    for (host, downloading) in busy {
        if let Some(key) = downloading {
            s.updates_app_state(&host, &key);
        }
        if !seen.contains(&host) {
            s.updates_refresh(&host);
            seen.push(host);
        }
    }
    !s.notices.updates.runs.is_empty()
}

fn updates_refresh_timer(s: &mut State) -> bool {
    s.updates_refresh_all();
    true
}

/// The window's poll: loads the dismissals, reads a computer that appeared or came back, and reads again when the
/// host says its updates changed. Cheap while nothing moved: two numbers compared.
pub fn follow(s: &mut State) -> bool {
    let fingerprint = computer_fingerprint(s);
    let pushes = s.source.topic(PUSHED);
    let u = &s.notices.updates;
    if u.loaded && u.computers == fingerprint && u.pushes == pushes {
        return false;
    }
    let first = !u.loaded;
    let pushed = u.pushes != pushes;
    s.updates_load();
    let targets = s.updates_targets();
    let online: Vec<String> = targets.iter().filter(|target| !target.offline).map(|target| target.id.clone()).collect();
    let was = {
        let u = &mut s.notices.updates;
        u.computers = fingerprint;
        u.pushes = pushes;
        u.snapshots.retain(|id, _| targets.iter().any(|target| target.id == *id));
        u.runs.retain(|(_, run)| targets.iter().any(|target| target.id == run.row.host));
        std::mem::replace(&mut u.online, online.clone())
    };
    for id in online.iter().filter(|id| first || pushed || !was.contains(id)) {
        s.updates_refresh(id);
    }
    s.timers.every("updates/refresh", REFRESH_EVERY, updates_refresh_timer);
    true
}
