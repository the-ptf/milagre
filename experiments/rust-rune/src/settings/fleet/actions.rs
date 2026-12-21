//! What the Devices page does (`FleetDevicesPage.tsx`, `FleetDeviceDialogs.tsx`): its dialogs, the removals that wait for
//! an Undo, and the computers and phones it reads beside the directory.

use std::collections::BTreeSet;

use rune::{TextEdit, Tx};
use serde_json::json;

use super::machines::{FleetComputer, Machine};
use crate::app::State;
use crate::data::LOCAL;
use crate::logic::fleet::rules::new_requests;
use crate::logic::fleet::{Access, Command, Role, Scope, Secret};
use crate::settings::devices::model::PairedDevice;
use crate::settings::nav::Section;
use crate::ui::overlay::toast::ToastSpec;

/// How often the open page reads the computers and phones again, in seconds.
pub const PAGE_EVERY: f64 = 15.0;
/// How long Copy link reads "Copied", in seconds.
pub const COPIED_FOR: f64 = 1.6;

/// The invitation a link was pasted as: shown in its field, never printed.
#[derive(Clone, Default)]
pub struct Pasted(pub TextEdit);

impl std::fmt::Debug for Pasted {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Pasted(hidden)")
    }
}

/// The dialog the page shows.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Dialog {
    Add,
    Join,
    Leave,
    Access(String),
}

/// What Change access edits.
#[derive(Clone, Debug)]
pub struct AccessForm {
    pub revision: i64,
    pub access: Access,
    pub computers: Scope,
    pub role: Role,
    pub error: String,
    pub busy: bool,
}

/// How a removal ends.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Removal {
    Fleet,
    Pairing,
    Computer,
}

impl Removal {
    pub fn said(self, name: &str) -> String {
        match self {
            Removal::Fleet => format!("Removed {name} from your fleet"),
            Removal::Pairing => format!("Unpaired {name} from this computer"),
            Removal::Computer => format!("Removed {name}"),
        }
    }
}

/// A removal waiting for its toast to end.
#[derive(Clone, Debug)]
pub struct Pending {
    pub machine: String,
    pub removal: Removal,
    pub toast: u64,
    target: Secret,
}

/// What the page holds.
#[derive(Clone, Debug, Default)]
pub struct Page {
    pub watching: bool,
    pub dialog: Option<Dialog>,
    pub link: Pasted,
    pub join_error: String,
    pub joining: bool,
    pub joined: bool,
    pub invite: Option<(Secret, i64)>,
    pub invite_error: String,
    pub before: BTreeSet<String>,
    pub copied: bool,
    pub form: Option<AccessForm>,
    pub leave_error: String,
    pub action_error: String,
    pub hidden: BTreeSet<String>,
    pub pending: Vec<Pending>,
    pub computers: Vec<FleetComputer>,
    pub devices: Vec<PairedDevice>,
    pub review: Vec<String>,
    pub sharing_error: String,
}

fn removal_of(machine: &Machine, me: Option<&crate::logic::fleet::Member>) -> Option<Removal> {
    if machine.request.is_some() || machine.ghost {
        return None;
    }
    if let (Some(member), Some(me)) = (&machine.member, me)
        && me.role == Role::Admin
        && member.id() != me.id()
    {
        return Some(Removal::Fleet);
    }
    if machine.device_key.is_some() {
        return Some(Removal::Pairing);
    }
    (machine.member.is_none() && machine.computer_id.is_some()).then_some(Removal::Computer)
}

impl State {
    fn fleet_page(&mut self) -> &mut Page {
        &mut self.settings.pages.fleet.page
    }

    /// Opens the page: the directory is watched closely and the computers and phones are read.
    pub fn fleet_page_load(&mut self) {
        if !self.fleet_page().watching {
            self.fleet_page().watching = true;
            self.fleet_watch();
        }
        self.fleet_read_machines();
        self.timers.every("fleet/page", PAGE_EVERY, |s| {
            if !s.settings_showing(Section::Fleet) || !s.fleet_enabled() {
                s.fleet_page().watching = false;
                s.fleet_unwatch();
                return false;
            }
            s.fleet_read_machines();
            true
        });
    }

    /// Reads the paired computers and phones, which join the members on the page.
    pub fn fleet_read_machines(&mut self) {
        self.settings_request("fleet/computers", LOCAL, "computers:list", json!([]), |s, answer| {
            if let Ok(list) = answer {
                s.fleet_page().computers = FleetComputer::read_list(&list);
            }
        });
        self.settings_request("fleet/devices", LOCAL, "devices:list", json!([]), |s, answer| {
            if let Ok(list) = answer {
                s.fleet_page().devices = PairedDevice::read_list(&list);
            }
        });
    }

    /// This computer as a member of the fleet.
    pub fn fleet_me(&self) -> Option<crate::logic::fleet::Member> {
        self.settings.pages.fleet.membership().member().map(|(_, me)| me.clone())
    }

    pub fn fleet_open(&mut self, dialog: Dialog) {
        let before: BTreeSet<String> = self
            .settings
            .pages
            .fleet
            .membership()
            .member()
            .map(|(snapshot, _)| snapshot.requests.iter().map(|r| r.member.id.clone()).collect())
            .unwrap_or_default();
        let page = self.fleet_page();
        page.before = before;
        page.copied = false;
        match &dialog {
            Dialog::Add => {
                page.invite = None;
                page.invite_error.clear();
            }
            Dialog::Join => {
                page.join_error.clear();
                page.joining = false;
                page.joined = false;
            }
            Dialog::Leave => page.leave_error.clear(),
            Dialog::Access(id) => {
                let id = id.clone();
                self.fleet_open_access(&id);
                return;
            }
        }
        page.dialog = Some(dialog.clone());
        if dialog == Dialog::Add {
            self.fleet_run(Command::invite(), |s, outcome| match outcome {
                Ok(state) => {
                    if let (Some(link), Some(until)) = (state.link, state.until)
                        && s.fleet_page().dialog == Some(Dialog::Add)
                    {
                        s.fleet_page().invite = Some((link, until));
                    }
                }
                Err(error) => s.fleet_page().invite_error = error,
            });
        }
    }

    /// A `milagre://fleet` link opens the Join dialog with it filled in.
    pub fn fleet_open_join(&mut self, link: &str) {
        self.open_settings(Some(Section::Fleet));
        self.fleet_open(Dialog::Join);
        self.fleet_page().link = Pasted(TextEdit::new(link));
    }

    pub fn fleet_close_dialog(&mut self) {
        let page = self.fleet_page();
        page.dialog = None;
        page.form = None;
        page.invite = None;
        page.link = Pasted::default();
    }

    /// Closes Add a device once a request it brought arrives; true when it did.
    pub fn fleet_arrived(&mut self) -> bool {
        let page = &self.settings.pages.fleet.page;
        if page.dialog != Some(Dialog::Add) {
            return false;
        }
        let snapshot = self.settings.pages.fleet.membership().member().map(|(snapshot, _)| snapshot.clone());
        if new_requests(&page.before, snapshot.as_ref()).is_empty() {
            return false;
        }
        self.fleet_close_dialog();
        true
    }

    pub fn fleet_copy_invite(&mut self, tx: &mut Tx) {
        let page = self.fleet_page();
        let Some((link, _)) = page.invite.clone() else { return };
        if !crate::platform::background() {
            tx.copy(link.reveal().to_owned());
        }
        page.copied = true;
        self.timers.after("fleet/copied", COPIED_FOR, |s| s.fleet_page().copied = false);
    }

    pub fn fleet_paste(&mut self, text: &str) {
        let text = text.trim();
        if !text.is_empty() {
            self.fleet_page().link = Pasted(TextEdit::new(text));
        }
    }

    pub fn fleet_join(&mut self) {
        let link = self.settings.pages.fleet.page.link.0.text.trim().to_owned();
        if !link.starts_with("milagre://fleet") {
            return;
        }
        let unavailable = self.settings.pages.fleet.membership().status() == "unavailable";
        let page = self.fleet_page();
        page.joining = true;
        page.join_error.clear();
        let send = move |s: &mut State| {
            s.fleet_run(Command::join(&link), |s, outcome| {
                let page = s.fleet_page();
                page.joining = false;
                match outcome {
                    Ok(_) => page.joined = true,
                    Err(error) => page.join_error = error,
                }
            });
        };
        if unavailable {
            self.fleet_run(Command::forget(), move |s, outcome| match outcome {
                Ok(_) => send(s),
                Err(error) => {
                    let page = s.fleet_page();
                    page.joining = false;
                    page.join_error = error;
                }
            });
        } else {
            send(self);
        }
    }

    pub fn fleet_leave(&mut self) {
        self.fleet_page().leave_error.clear();
        self.fleet_run(Command::leave(), |s, outcome| match outcome {
            Ok(_) => s.fleet_close_dialog(),
            Err(error) => s.fleet_page().leave_error = error,
        });
    }

    pub fn fleet_create(&mut self) {
        self.fleet_page().action_error.clear();
        self.fleet_run(Command::create(), |s, outcome| {
            if let Err(error) = outcome {
                s.fleet_page().action_error = error;
            }
        });
    }

    pub fn fleet_forget(&mut self) {
        self.fleet_page().action_error.clear();
        self.fleet_run(Command::forget(), |s, outcome| {
            if let Err(error) = outcome {
                s.fleet_page().action_error = error;
            }
        });
    }

    fn fleet_open_access(&mut self, id: &str) {
        let found = self
            .settings
            .pages
            .fleet
            .membership()
            .member()
            .and_then(|(snapshot, _)| snapshot.members.iter().find(|m| m.id() == id).map(|member| (snapshot.revision, member.clone())));
        let Some((revision, member)) = found else { return };
        let page = self.fleet_page();
        page.form = Some(AccessForm {
            revision,
            access: member.access,
            computers: member.scope.clone(),
            role: member.role,
            error: String::new(),
            busy: false,
        });
        page.dialog = Some(Dialog::Access(id.to_owned()));
    }

    pub fn fleet_save_access(&mut self) {
        let Some(Dialog::Access(id)) = self.settings.pages.fleet.page.dialog.clone() else { return };
        let Some(form) = self.fleet_page().form.as_mut() else { return };
        form.busy = true;
        form.error.clear();
        let command = Command::edit(&id, form.revision, form.access, &form.computers, form.role);
        self.fleet_run(command, move |s, outcome| match outcome {
            Ok(_) => s.fleet_close_dialog(),
            Err(error) => {
                if let Some(form) = s.fleet_page().form.as_mut() {
                    form.error = error;
                    form.busy = false;
                }
                s.fleet_reload_access(&id);
            }
        });
    }

    fn fleet_reload_access(&mut self, id: &str) {
        let id = id.to_owned();
        self.fleet_run(Command::read(), move |s, outcome| {
            let Ok(state) = outcome else { return };
            let Some(crate::logic::fleet::Directory::Snapshot(snapshot)) = state.directory else { return };
            let Some(member) = snapshot.members.iter().find(|m| m.id() == id) else { return };
            if let Some(form) = s.fleet_page().form.as_mut() {
                form.revision = snapshot.revision;
                form.access = member.access;
                form.computers = member.scope.clone();
                form.role = member.role;
            }
        });
    }

    /// Remove: the machine leaves the page at once and the host hears of it when its Undo toast ends.
    pub fn fleet_remove(&mut self, machine: &Machine) {
        let Some(removal) = removal_of(machine, self.fleet_me().as_ref()) else { return };
        let target = match removal {
            Removal::Fleet => machine.member.as_ref().map(|m| Secret::new(m.id())),
            Removal::Pairing => machine.device_key.clone(),
            Removal::Computer => machine.computer_id.clone().map(Secret::new),
        };
        let Some(target) = target else { return };
        self.fleet_page().hidden.insert(machine.id.clone());
        let id = machine.id.clone();
        let title = removal.said(&machine.name);
        self.settings_effect(move |s, tx: &mut Tx| {
            let toast = s.toast(ToastSpec { title, action: Some("Undo".into()), ..ToastSpec::default() }, tx);
            s.fleet_page().pending.push(Pending { machine: id, removal, toast, target });
            s.timers.every("fleet/removals", 0.5, |s| s.fleet_commit_removals());
        });
    }

    pub fn fleet_can_remove(&self, machine: &Machine) -> bool {
        removal_of(machine, self.fleet_me().as_ref()).is_some()
    }

    pub fn fleet_can_change_access(&self, machine: &Machine) -> bool {
        let me = self.fleet_me();
        let id = machine.member.as_ref().map(|m| m.id());
        id.is_some() && me.as_ref().is_some_and(|me| me.role == Role::Admin && id != Some(me.id()))
    }

    /// Undo on a toast: the removal it waits for is dropped and the machine comes back.
    pub fn fleet_undo_toast(&mut self, toast: u64) {
        let page = self.fleet_page();
        if let Some(at) = page.pending.iter().position(|p| p.toast == toast) {
            let pending = page.pending.remove(at);
            page.hidden.remove(&pending.machine);
        }
        self.notices.toasts.dismiss(toast);
    }

    /// Sends the removals whose toasts ended without an Undo; true while some still wait.
    fn fleet_commit_removals(&mut self) -> bool {
        let live: BTreeSet<u64> = self.notices.toasts.items().iter().map(|t| t.id).collect();
        let all = std::mem::take(&mut self.fleet_page().pending);
        let (waiting, done): (Vec<Pending>, Vec<Pending>) = all.into_iter().partition(|p| live.contains(&p.toast));
        self.fleet_page().pending = waiting;
        for pending in done {
            self.fleet_commit(pending);
        }
        !self.settings.pages.fleet.page.pending.is_empty()
    }

    fn fleet_commit(&mut self, pending: Pending) {
        let machine = pending.machine.clone();
        let failed = move |s: &mut State, error: String| {
            s.fleet_page().hidden.remove(&machine);
            s.fleet_toast(error, true);
        };
        let target = pending.target.reveal().to_owned();
        match pending.removal {
            Removal::Fleet => {
                self.fleet_run(Command::remove(&target), move |s, outcome| {
                    if let Err(error) = outcome {
                        failed(s, error);
                    }
                });
            }
            Removal::Pairing => {
                let machine = pending.machine.clone();
                let slot = format!("fleet/unpair/{machine}");
                self.settings_request(slot, LOCAL, "devices:remove", json!([target]), move |s, answer| match answer {
                    Ok(list) => {
                        s.fleet_page().devices = PairedDevice::read_list(&list);
                        s.fleet_page().hidden.remove(&machine);
                    }
                    Err(error) => failed(s, error.to_string()),
                });
            }
            Removal::Computer => {
                let slot = format!("fleet/forget/{}", pending.machine);
                self.settings_request(slot, LOCAL, "computers:remove", json!([target]), move |s, answer| match answer {
                    Ok(list) => s.fleet_page().computers = FleetComputer::read_list(&list),
                    Err(error) => failed(s, error.to_string()),
                });
            }
        }
    }

    /// Try now: dials an offline computer and says whether it answered.
    pub fn fleet_try_now(&mut self, machine: &Machine) {
        let Some(id) = machine.computer_id.clone() else { return };
        let name = machine.name.clone();
        self.settings_request(format!("fleet/redial/{id}"), LOCAL, "computers:redial", json!([id]), move |s, answer| match answer {
            Ok(list) => {
                let computers = FleetComputer::read_list(&list);
                let online = computers.iter().any(|c| c.view.id == id && c.view.online());
                s.fleet_page().computers = computers;
                if online {
                    s.fleet_toast(format!("{name} is back online"), false);
                } else {
                    s.fleet_toast(format!("{name} is still offline"), true);
                }
            }
            Err(error) => s.fleet_toast(error.to_string(), true),
        });
    }

    /// Connect: dials a fleet computer.
    pub fn fleet_connect_machine(&mut self, machine: &Machine) {
        let Some(member) = machine.member.as_ref() else { return };
        self.fleet_connect(member.id(), |s, outcome| {
            if let Err(error) = outcome {
                s.fleet_toast(error, true);
            }
        });
    }

    /// Show request: the floating card for the request is flashed.
    pub fn fleet_show_request(&mut self, machine: &Machine) {
        if let Some(request) = &machine.request {
            let fleet = &mut self.settings.pages.fleet;
            fleet.flash = (request.member.id.clone(), fleet.flash.1 + 1);
            self.fleet_cards_flash();
        }
    }
}

impl State {
    /// A ghost on the map: Add a device once in a fleet, Join otherwise.
    pub fn fleet_add_or_join(&mut self) {
        let member = self.settings.pages.fleet.membership().member().is_some();
        self.fleet_open(if member { Dialog::Add } else { Dialog::Join });
    }
}
