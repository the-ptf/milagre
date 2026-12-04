//! What This Mac and a paired computer's page refresh on their own while they show: the ages every 30 seconds, the
//! paired devices and memory and disk every 15, a desktop update followed every 2 seconds while it runs, a restart
//! given up after 6 minutes, and Computer use's permissions checked again every 3 seconds while one is missing.

use serde_json::json;

use super::model::{HostUpdate, permission_missing};
use super::{Update, read_resources};
use crate::app::State;
use crate::data::LOCAL;
use crate::platform::updates::UpdateStatus;
use crate::settings::Target;
use crate::settings::devices::model::PairedDevice;
use crate::settings::nav::Section;

/// How often "Seen 2h ago" and the map's lines count on.
pub const NOW_EVERY: f64 = 30.0;
/// How often the paired devices and memory and disk are read again (`RESOURCES_REFRESH_MS`).
pub const REREAD_EVERY: f64 = 15.0;
/// How often a running desktop update on a paired computer is read again (`HostUpdateRow`'s `FOLLOW_MS`).
pub const FOLLOW_EVERY: f64 = 2.0;
/// How long a restart may take before the row says it was lost (`RESTART_GIVE_UP_MS`).
pub const RESTART_GIVE_UP: f64 = 6.0 * 60.0;
/// How often Computer use's permissions are checked again while one is missing (`RECHECK_MS`).
pub const RECHECK_EVERY: f64 = 3.0;

const NOW: &str = "settings/computers/now";
const REREAD: &str = "settings/computers/reread";
const FOLLOW: &str = "settings/computers/follow";
const GIVE_UP: &str = "settings/computers/restart-give-up";
const RECHECK: &str = "settings/computers/recheck";

/// `restartLost`.
pub fn restart_lost(computer: &str) -> String {
    format!("Milagre on {computer} hasn't come back from the restart. Open Milagre there to finish the update.")
}

fn showing(s: &State) -> bool {
    s.settings_showing(Section::ThisMac) || s.settings_showing(Section::Computer)
}

fn computer_id(s: &State) -> Option<String> {
    match (&s.settings.section, &s.settings.target) {
        (Section::Computer, Target::Computer(id)) => Some(id.clone()),
        _ => None,
    }
}

/// Arms the page's timers after it reads.
pub fn arm(s: &mut State) {
    s.timers.every(NOW, NOW_EVERY, tick_now);
    s.timers.every(REREAD, REREAD_EVERY, reread);
    arm_follow(s);
    arm_recheck(s);
}

fn tick_now(s: &mut State) -> bool {
    if !showing(s) {
        return false;
    }
    s.settings.pages.computers.now = s.settings_now();
    true
}

fn reread(s: &mut State) -> bool {
    if !showing(s) {
        return false;
    }
    match computer_id(s) {
        Some(id) => {
            if s.settings.pages.computers.computers.iter().any(|c| c.id == id && c.online()) {
                let read = read_resources(s, &id);
                s.settings.pages.computers.resources.insert(id, read);
            }
        }
        None => {
            if let Ok(value) = s.settings_call(LOCAL, "devices:list", json!([])) {
                s.settings.pages.computers.devices = PairedDevice::read_list(&value);
            }
            let mut ids = vec![LOCAL.to_string()];
            if s.settings.store.other_computers {
                ids.extend(s.settings.pages.computers.computers.iter().filter(|c| c.online()).map(|c| c.id.clone()));
            }
            for id in ids {
                let read = read_resources(s, &id);
                s.settings.pages.computers.resources.insert(id, read);
            }
        }
    }
    true
}

fn following(s: &State) -> bool {
    let page = &s.settings.pages.computers;
    page.restarting || matches!(&page.update, Update::Shown(update) if update.busy())
}

/// Follows the paired computer's desktop update while it runs or restarts.
pub fn arm_follow(s: &mut State) {
    if computer_id(s).is_some() && following(s) {
        s.timers.every(FOLLOW, FOLLOW_EVERY, follow);
    }
}

fn follow(s: &mut State) -> bool {
    let Some(id) = computer_id(s).filter(|_| s.settings.open) else { return false };
    match s.settings_call(&id, "app-update:state", json!([])) {
        Ok(value) => {
            let update = HostUpdate::read(&value);
            let page = &mut s.settings.pages.computers;
            if update.as_ref().is_none_or(|u| u.update.status != UpdateStatus::Installing) {
                page.restarting = false;
            }
            page.update = update.map_or(Update::NoApp, Update::Shown);
        }
        Err(_) if !s.settings.pages.computers.restarting => s.settings.pages.computers.update = Update::Hidden,
        Err(_) => {}
    }
    if !s.settings.pages.computers.restarting {
        s.timers.cancel(GIVE_UP);
    }
    following(s)
}

/// Install & restart: gives the restart six minutes to come back.
pub fn arm_restart(s: &mut State) {
    s.timers.after(GIVE_UP, RESTART_GIVE_UP, give_up);
    arm_follow(s);
}

fn give_up(s: &mut State) {
    if !s.settings.pages.computers.restarting {
        return;
    }
    let name = computer_id(s)
        .and_then(|id| s.settings.pages.computers.computers.iter().find(|c| c.id == id).map(|c| c.name.clone()))
        .unwrap_or_default();
    let page = &mut s.settings.pages.computers;
    page.restarting = false;
    page.update_error = Some(restart_lost(&name));
}

fn missing(s: &State) -> bool {
    let Some(status) = &s.settings.pages.computers.computer_use else { return false };
    status.enabled && status.permissions.as_ref().is_some_and(|(a, b)| permission_missing(a) || permission_missing(b))
}

/// Checks Computer use's permissions again while one is missing and its page shows.
pub fn arm_recheck(s: &mut State) {
    if missing(s) {
        s.timers.every(RECHECK, RECHECK_EVERY, recheck);
    }
}

fn recheck(s: &mut State) -> bool {
    if !s.settings_showing(Section::ThisMac) || !s.settings.pages.computers.computer_use_page || !missing(s) {
        return false;
    }
    if let Ok(value) = s.settings_call(LOCAL, "computer-use:status", json!([])) {
        s.settings.pages.computers.computer_use = Some(super::model::ComputerUse::read(&value));
    }
    missing(s)
}
