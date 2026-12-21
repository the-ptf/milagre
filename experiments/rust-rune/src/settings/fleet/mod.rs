//! Fleet (`lib/fleet-setting.ts`, `lib/fleet-store.ts`, `settings/FleetDevicesPage.tsx` and what it opens): the switch
//! in Church, the directory this computer keeps of the phones and computers that use each other, and the pages and
//! cards that show it.
//!
//! - `mod.rs`: the switch and the directory's store, which follow `fleet:setting`'s push and read `fleet:command`.
//! - `machines.rs`: the devices as the map and the list draw them.
//!
//! Reads and writes go through [`State::settings_request`] with main's methods: `fleet:setting`, `fleet:command`
//! (`local`, `read`, `create`, `join`, `invite`, `allow`, `deny`, `edit`, `remove`, `leave`, `forget`, `exclude`,
//! `migrate`) and `fleet:connect`. Keys, invitations and codes stay in [`Secret`](crate::logic::fleet::Secret): none is
//! logged, printed or put in an error.

pub mod actions;
pub mod dialogs;
pub mod machines;
pub mod map;
pub mod page;
pub mod parts;
pub mod requests;
pub mod scenes;
pub mod sharing;

#[cfg(test)]
mod page_tests;
#[cfg(test)]
mod tests;

use std::collections::BTreeSet;

use rune::Tx;
use serde_json::{Value, json};

use crate::app::State;
use crate::data::LOCAL;
use crate::logic::fleet::rules::{Answer, Membership, answered_elsewhere};
use crate::logic::fleet::{Command, FleetState, Request};
use crate::settings::nav::Section;

/// The push that carries the switch (`onFleetSetting`).
pub const SETTING_PUSH: &str = "fleet:setting";
/// How often the store reads what this computer keeps (`LOCAL_MS`), in seconds.
pub const LOCAL_EVERY: f64 = 3.0;
/// How often it asks the directory (`READ_MS`) and, while a dialog or the page watches closely, (`CLOSE_READ_MS`).
pub const READ_EVERY: f64 = 15.0;
pub const CLOSE_READ_EVERY: f64 = 5.0;
/// The copy of Church's row (`FLEET_SETTING_DESCRIPTION`).
pub const SETTING_DESCRIPTION: &str =
    "Pair this device once to reach computers in your Fleet. Turning this off pauses Fleet connections on this device.";

/// What the store holds: the switch, the directory as last read and the answers other admins gave.
#[derive(Clone, Debug, Default)]
pub struct Model {
    /// The first poll has asked for the switch.
    pub started: bool,
    /// How many `fleet:setting` pushes were followed.
    pub pushes: u64,
    pub enabled: bool,
    /// Why the switch couldn't be saved.
    pub flag_error: Option<String>,
    pub state: Option<FleetState>,
    pub membership: Option<Membership>,
    /// Why the last refresh failed, for the page to show.
    pub error: String,
    /// Requests another admin answered, with when they showed (`FleetDirectory.answers`).
    pub answers: Vec<(Answer, f64)>,
    /// The requests the last directory held, to tell which one went.
    requests: Vec<Request>,
    /// Requests answered here, until the directory forgets them.
    answered_here: BTreeSet<String>,
    /// Commands this window sent that haven't answered; a refresh waits for them.
    busy: u32,
    /// Counter for the slots commands wait in.
    sent: u64,
    /// A dialog or the page is open and wants the directory fresh.
    watchers: u32,
    /// When the directory was last asked, on the settings clock.
    last_read: i64,
    /// A request the Devices page asked to show (`flashFleetRequest`), counted.
    pub flash: (String, u32),
    pub page: actions::Page,
    pub cards: requests::Cards,
}

impl Model {
    #[cfg(test)]
    pub fn cards_armed(&self) -> bool {
        self.cards.armed
    }

    pub fn membership(&self) -> Membership {
        self.membership.clone().unwrap_or(Membership::None)
    }
}

impl State {
    /// Whether Fleet is on for this device.
    pub fn fleet_enabled(&self) -> bool {
        self.settings.pages.fleet.enabled
    }

    /// Reads the switch once and follows its pushes; true when one moved it. Costs a topic comparison per wake.
    pub fn fleet_follow(&mut self) -> bool {
        if !self.settings.pages.fleet.started {
            self.settings.pages.fleet.started = true;
            self.settings_request("fleet/setting", LOCAL, "fleet:setting", json!([]), |s, answer| {
                if let Ok(value) = answer {
                    s.fleet_set_enabled(value.as_bool() == Some(true));
                }
            });
            return false;
        }
        let pushes = self.source.topic(SETTING_PUSH);
        if pushes == self.settings.pages.fleet.pushes {
            return false;
        }
        self.settings.pages.fleet.pushes = pushes;
        let Some(on) = self.source.last_push(SETTING_PUSH).and_then(|value| value.as_bool()) else { return false };
        self.fleet_set_enabled(on)
    }

    fn fleet_set_enabled(&mut self, on: bool) -> bool {
        if self.settings.pages.fleet.enabled == on {
            return false;
        }
        let fleet = &mut self.settings.pages.fleet;
        fleet.enabled = on;
        fleet.flag_error = None;
        if on {
            self.timers.every("fleet/refresh", LOCAL_EVERY, |s| s.fleet_tick());
            self.fleet_refresh();
        } else {
            self.timers.cancel("fleet/refresh");
            *fleet = Model { started: true, pushes: fleet.pushes, ..Model::default() };
        }
        true
    }

    /// Church's switch: the host saves it and pushes the new value; its answer sets it here too.
    pub fn fleet_save_enabled(&mut self, on: bool) {
        self.settings.pages.fleet.flag_error = None;
        self.settings_request("fleet/setting-save", LOCAL, "fleet:setting", json!([on]), |s, answer| match answer {
            Ok(value) => {
                s.fleet_set_enabled(value.as_bool() == Some(true));
            }
            Err(error) => s.settings.pages.fleet.flag_error = Some(error.to_string()),
        });
    }

    fn fleet_tick(&mut self) -> bool {
        if !self.fleet_enabled() {
            return false;
        }
        self.fleet_refresh();
        true
    }

    /// `refresh`: what this computer keeps, then the directory when it's due. Waits while a command of this window runs.
    pub fn fleet_refresh(&mut self) {
        if self.settings.pages.fleet.busy > 0 {
            return;
        }
        self.settings_request("fleet/local", LOCAL, "fleet:command", args(&Command::local()), |s, answer| {
            if s.settings.pages.fleet.busy > 0 {
                return;
            }
            match answer {
                Ok(value) => s.fleet_accept(FleetState::read(&value)),
                Err(error) => s.settings.pages.fleet.error = error.to_string(),
            }
            s.fleet_read_if_due();
        });
    }

    fn fleet_read_if_due(&mut self) {
        let now = self.settings_now();
        let fleet = &self.settings.pages.fleet;
        let every = if fleet.watchers > 0 { CLOSE_READ_EVERY } else { READ_EVERY };
        let in_fleet = fleet.state.as_ref().is_some_and(|state| state.fleet.is_some());
        if !in_fleet || (now - fleet.last_read) as f64 / 1000.0 < every {
            return;
        }
        self.settings.pages.fleet.last_read = now;
        self.settings_request("fleet/read", LOCAL, "fleet:command", args(&Command::read()), |s, answer| {
            if s.settings.pages.fleet.busy > 0 {
                return;
            }
            match answer {
                Ok(value) => s.fleet_accept(FleetState::read(&value)),
                Err(error) => s.settings.pages.fleet.error = error.to_string(),
            }
        });
    }

    /// `accept`: keeps the directory, and notes the requests another admin answered.
    fn fleet_accept(&mut self, state: FleetState) {
        let now = self.settings_now();
        let clock = self.timers.now();
        let membership = Membership::of(Some(&state));
        let fleet = &mut self.settings.pages.fleet;
        fleet.error.clear();
        if let Some((snapshot, _)) = membership.member() {
            let answered = answered_elsewhere(&fleet.requests, snapshot, &fleet.answered_here, now);
            fleet.answers.extend(answered.into_iter().map(|answer| (answer, clock)));
            fleet.requests = snapshot.requests.clone();
            let open: BTreeSet<&str> = snapshot.requests.iter().map(|request| request.member.id.as_str()).collect();
            fleet.answered_here.retain(|id| open.contains(id.as_str()));
        } else {
            fleet.requests.clear();
        }
        fleet.membership = Some(membership);
        fleet.state = Some(state);
        self.fleet_cards_flash();
        self.fleet_cards_sync();
        self.fleet_arrived();
    }

    /// `runFleet`: sends `command`, keeps the directory it answers and hands the outcome to `then`.
    pub fn fleet_run(&mut self, command: Command, then: impl FnOnce(&mut State, Result<FleetState, String>) + 'static) {
        let fleet = &mut self.settings.pages.fleet;
        fleet.busy += 1;
        fleet.sent += 1;
        let slot = format!("fleet/run/{}", fleet.sent);
        self.settings_request(slot, LOCAL, "fleet:command", args(&command), move |s, answer| {
            s.settings.pages.fleet.busy -= 1;
            let outcome = match answer {
                Ok(value) => {
                    let state = FleetState::read(&value);
                    s.fleet_accept(state.clone());
                    Ok(state)
                }
                Err(error) => Err(error.to_string()),
            };
            then(s, outcome);
        });
    }

    /// `answerFleetRequest`: Allow or Deny; the request is marked answered here so no "another computer" card follows.
    pub fn fleet_answer(
        &mut self,
        request: &Request,
        allow: bool,
        choice: &crate::logic::fleet::Choice,
        then: impl FnOnce(&mut State, Result<(), String>) + 'static,
    ) {
        let id = request.member.id.clone();
        self.settings.pages.fleet.answered_here.insert(id.clone());
        let command = if allow { Command::allow(request, choice) } else { Command::deny(request) };
        self.fleet_run(command, move |s, outcome| {
            if outcome.is_err() {
                s.settings.pages.fleet.answered_here.remove(&id);
            }
            then(s, outcome.map(|_| ()));
        });
    }

    /// `dismissFleetAnswer`.
    pub fn fleet_dismiss_answer(&mut self, id: &str) {
        self.settings.pages.fleet.answers.retain(|(answer, _)| answer.request.member.id != id);
    }

    /// `watchFleetClosely`: the page or a dialog is open until [`State::fleet_unwatch`].
    pub fn fleet_watch(&mut self) {
        let fleet = &mut self.settings.pages.fleet;
        fleet.watchers += 1;
        fleet.last_read = 0;
        self.fleet_refresh();
    }

    pub fn fleet_unwatch(&mut self) {
        let fleet = &mut self.settings.pages.fleet;
        fleet.watchers = fleet.watchers.saturating_sub(1);
    }

    /// `connectFleetComputer`: asks the host to dial a fleet computer, then turns on Drive other computers.
    pub fn fleet_connect(&mut self, id: &str, then: impl FnOnce(&mut State, Result<(), String>) + 'static) {
        self.settings_request(format!("fleet/connect/{id}"), LOCAL, "fleet:connect", json!([id]), move |s, answer| match answer {
            Ok(_) => {
                s.settings_change(|store| store.other_computers = true);
                then(s, Ok(()));
            }
            Err(error) => then(s, Err(error.to_string())),
        });
    }

    /// The requests the Devices page and the nav badge count (`useFleetRequestCount`).
    pub fn fleet_request_count(&self) -> usize {
        let fleet = &self.settings.pages.fleet;
        match (fleet.enabled, fleet.membership.as_ref()) {
            (true, Some(Membership::Member { snapshot, me })) if crate::logic::fleet::rules::can_answer_requests(me) => {
                snapshot.requests.len()
            }
            _ => 0,
        }
    }

    /// Whether the Devices page replaces Phone & sharing and This Mac (`useFleetReplacesPairing`).
    pub fn fleet_replaces_pairing(&self) -> bool {
        let fleet = &self.settings.pages.fleet;
        fleet.enabled && matches!(fleet.membership, Some(Membership::Member { .. }))
    }

    /// Runs `effect` with the window's `Tx`, for the toast a command raised.
    pub fn fleet_toast(&mut self, title: String, error: bool) {
        self.settings_effect(move |s, tx: &mut Tx| {
            s.toast(crate::ui::overlay::toast::ToastSpec { title, error, ..Default::default() }, tx);
        });
    }
}

fn args(command: &Command) -> Value {
    json!([command.json()])
}

/// Opens the Devices page: the directory is read and watched closely, and the page's own data is read.
pub fn load(s: &mut State) {
    if !s.fleet_enabled() {
        return;
    }
    s.fleet_page_load();
    crate::settings::devices::load(s);
}

const FLEET_REPLACES: [Section; 2] = [Section::Devices, Section::ThisMac];
const NOT_ON_DEVICES_PAGE: [&str; 6] =
    ["Connect through", "Scan with the Milagre app", "Copy link", "Allow pairing again", "Add computer", "Show computers as"];

/// `settingsEntryPage`: what search finds with Fleet on or off. Rows of the pages Devices replaces move onto it, the
/// pairing rows it doesn't offer drop out, and Fleet's own appear only while it is on.
pub fn entries(s: &State, found: Vec<crate::settings::search::Entry>) -> Vec<crate::settings::search::Entry> {
    let (on, replaced) = (s.fleet_enabled(), s.fleet_replaces_pairing());
    found
        .into_iter()
        .filter_map(|mut entry| {
            if entry.page == Section::Fleet {
                return on.then_some(entry);
            }
            if !replaced || !FLEET_REPLACES.contains(&entry.page) {
                return Some(entry);
            }
            if entry.group.is_none() && entry.title == entry.page.title() || NOT_ON_DEVICES_PAGE.contains(&entry.title.as_str()) {
                return None;
            }
            entry.page = Section::Fleet;
            Some(entry)
        })
        .collect()
}

/// Church's Fleet row.
pub fn switch(look: crate::theme::Look, s: &State) -> rune::El {
    use crate::settings::styles::Styled;
    let row =
        crate::settings::rows::check(look, s, "Fleet", Some(SETTING_DESCRIPTION), s.fleet_enabled(), |s, on| s.fleet_save_enabled(on));
    match &s.settings.pages.fleet.flag_error {
        Some(error) => rune::col().w_full().child(row).child(
            rune::text(error.clone()).key("settings/fleet/switch-error").error12(look).role("alert").px(16.0).pb(12.0).w_full().wrap(),
        ),
        None => row,
    }
}
