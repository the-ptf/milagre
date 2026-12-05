//! Settings › This Mac and the paired computer pages (`ThisMacPage` in `settings/DevicesSettings.tsx`,
//! `settings/ComputerSettings.tsx`).
//!
//! - `this_mac.rs`: the Computers map or list, Drive other computers, Delegate to other computers, Automation.
//! - `computer_use.rs`: the Computer use page under This Mac.
//! - `computer.rs`: a paired computer's name, connection, what lives there, its update and Remove.
//! - `resources.rs`: memory and disk rows with What Milagre uses.
//! - `map.rs`: the computer map.
//! - `model.rs`: the daemon's answers and the words about them.
//!
//! Reads and writes go through [`State::settings_request`] with main's methods: `computers:list`, `computers:rename`,
//! `computers:remove`, `computers:set-enabled`, `computer:resources:read`, `linked:remote-enabled:*`,
//! `computer-use:*`, `devices:list`, and on the paired computer `daemon:status`, `project:recent` and `app-update:*`.

pub mod computer;
pub mod computer_use;
pub mod map;
pub mod model;
pub mod resources;
pub mod this_mac;
pub mod ticks;

#[cfg(test)]
mod tests;

use std::collections::BTreeMap;

use rune::{El, TextEdit, Tx};
use serde_json::{Value, json};

use super::Target;
use super::nav::Section;
use super::rows::row_key;
use crate::app::State;
use crate::data::LOCAL;
use crate::settings::devices::model::{PairedDevice, system_now};
use crate::theme::Look;
use crate::ui::overlay::Layer;
use model::{ComputerUse, ComputerView, HostUpdate};
use resources::ResourceRead;

/// `useRemoteDelegationEnabled`.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Delegation {
    pub enabled: bool,
    pub ready: bool,
    pub error: Option<String>,
}

/// What lives on a paired computer: the Milagre it runs and its Projects.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct About {
    pub version: Option<String>,
    pub projects: Vec<String>,
}

/// The update row on a paired computer.
#[derive(Clone, Debug, PartialEq)]
pub enum Update {
    /// The read failed: the row hides.
    Hidden,
    /// No desktop app is open there.
    NoApp,
    Shown(HostUpdate),
}

/// What the page shows, read when it opens.
#[derive(Clone, Debug)]
pub struct Model {
    pub now: i64,
    pub this_mac: String,
    pub computers: Vec<ComputerView>,
    pub devices: Vec<PairedDevice>,
    pub resources: BTreeMap<String, ResourceRead>,
    /// The resource row showing What Milagre uses.
    pub open: Option<String>,
    pub query: TextEdit,
    /// The map's zoom once the owner moves it; fitted while `None`.
    pub zoom: Option<f32>,
    pub delegation: Delegation,
    pub computer_use: Option<ComputerUse>,
    pub computer_use_error: Option<String>,
    /// This Mac shows its Computer use page.
    pub computer_use_page: bool,
    pub about: Option<About>,
    pub name: TextEdit,
    pub error: Option<String>,
    pub confirm_remove: bool,
    pub update: Update,
    pub update_error: Option<String>,
    pub restarting: bool,
    pub auto_update: Option<bool>,
    pub auto_update_error: Option<String>,
}

impl Default for Model {
    fn default() -> Self {
        Model {
            now: 0,
            this_mac: String::new(),
            computers: Vec::new(),
            devices: Vec::new(),
            resources: BTreeMap::new(),
            open: None,
            query: TextEdit::default(),
            zoom: None,
            delegation: Delegation::default(),
            computer_use: None,
            computer_use_error: None,
            computer_use_page: false,
            about: None,
            name: TextEdit::default(),
            error: None,
            confirm_remove: false,
            update: Update::Hidden,
            update_error: None,
            restarting: false,
            auto_update: None,
            auto_update_error: None,
        }
    }
}

impl Model {
    /// The paired computer the page shows.
    pub fn computer<'a>(&'a self, target: &Target) -> Option<&'a ComputerView> {
        let Target::Computer(id) = target else { return None };
        self.computers.iter().find(|c| &c.id == id)
    }
}

/// The slot Computer use's status reads in.
pub(super) const COMPUTER_USE: &str = "computers/computer-use";

/// The slot Delegate to other computers reads and saves in; its box waits while one runs.
pub(super) const DELEGATION: &str = "computers/delegation";

/// Calls `method` on `computer` and hands the answer on while Settings still shows the page and computer it was
/// asked for.
pub(super) fn read(
    s: &mut State,
    slot: impl Into<String>,
    computer: &str,
    method: &str,
    args: Value,
    then: impl FnOnce(&mut State, anyhow::Result<Value>) + 'static,
) {
    let place = (s.settings.section, s.settings.target.clone());
    s.settings_request(slot, computer, method, args, move |s, answer| {
        if s.settings.section == place.0 && s.settings.target == place.1 {
            then(s, answer);
        }
    });
}

/// Reads a computer's memory and disk; the row keeps what it showed until the answer lands.
pub(super) fn read_resources(s: &mut State, computer: &str) {
    let id = computer.to_owned();
    read(s, format!("computers/resources/{id}"), computer, "computer:resources:read", json!([]), move |s, answer| {
        let read = match answer {
            Ok(value) => ResourceRead { resources: Some(value), error: None },
            Err(error) => ResourceRead { resources: None, error: Some(error.to_string()) },
        };
        s.settings.pages.computers.resources.insert(id, read);
    });
}

pub(super) fn read_devices(s: &mut State) {
    read(s, "computers/devices", LOCAL, "devices:list", json!([]), |s, answer| {
        if let Ok(value) = answer {
            s.settings.pages.computers.devices = PairedDevice::read_list(&value);
        }
    });
}

/// `computer-use:settings`: Computer use's status again.
pub fn follow_computer_use(s: &mut State) {
    read_computer_use(s);
}

fn read_computer_use(s: &mut State) {
    read(s, COMPUTER_USE, LOCAL, "computer-use:status", json!([]), |s, answer| {
        if let Ok(value) = answer {
            s.settings.pages.computers.computer_use = Some(ComputerUse::read(&value));
        }
        ticks::arm_recheck(s);
    });
}

/// Reads the page's data into the window's settings: the computers first, then what the page shows of them.
pub fn load(s: &mut State) {
    let now = s.settings.clock.unwrap_or_else(system_now);
    let this_mac = s.settings_this_mac();
    s.settings.pages.computers = Model { now, this_mac, ..Model::default() };
    ticks::arm(s);
    read(s, "computers/list", LOCAL, "computers:list", json!([]), |s, answer| {
        if let Ok(list) = answer {
            let page = &mut s.settings.pages.computers;
            if let Some(name) = list.get("thisMac").and_then(Value::as_str).filter(|name| !name.is_empty()) {
                page.this_mac = name.to_owned();
            }
            page.computers = ComputerView::read_list(&list);
        }
        match s.settings.section {
            Section::Computer => load_computer(s),
            _ => load_this_mac(s),
        }
    });
}

fn load_this_mac(s: &mut State) {
    read_devices(s);
    read_resources(s, LOCAL);
    if s.settings.store.other_computers {
        let online: Vec<String> = s.settings.pages.computers.computers.iter().filter(|c| c.online()).map(|c| c.id.clone()).collect();
        for id in online {
            read_resources(s, &id);
        }
    }
    read(s, DELEGATION, LOCAL, "linked:remote-enabled:read", json!([]), |s, answer| {
        s.settings.pages.computers.delegation = match answer {
            Ok(value) => Delegation { enabled: value.get("enabled") == Some(&Value::Bool(true)), ready: true, error: None },
            Err(_) => Delegation { enabled: false, ready: true, error: Some("Could not read this setting.".into()) },
        };
    });
    read(s, COMPUTER_USE, LOCAL, "computer-use:status", json!([]), |s, answer| {
        match answer {
            Ok(value) => s.settings.pages.computers.computer_use = Some(ComputerUse::read(&value)),
            Err(error) => s.settings.pages.computers.computer_use_error = Some(error.to_string()),
        }
        ticks::arm_recheck(s);
    });
}

fn load_computer(s: &mut State) {
    let settings = &mut *s.settings;
    let page = &mut settings.pages.computers;
    let Some(computer) = page.computer(&settings.target).cloned() else { return };
    page.name = TextEdit::new(computer.name.clone());
    page.open = Some(computer.id.clone());
    if !computer.online() {
        return;
    }
    let id = computer.id.as_str();
    let about = super::calls::both(
        s.source.settings_call(id.into(), "daemon:status".into(), json!([])),
        s.source.settings_call(id.into(), "project:recent".into(), json!([])),
    );
    let place = s.settings.target.clone();
    s.settings_await(format!("computers/about/{id}"), about, move |s, answer| {
        let Ok((status, recent)) = answer else { return };
        if s.settings.target != place {
            return;
        }
        let version = status.ok().and_then(|v| v.get("version").and_then(Value::as_str).map(str::to_owned));
        let recent = recent.unwrap_or(Value::Array(Vec::new()));
        let projects = recent
            .as_array()
            .into_iter()
            .flatten()
            .filter(|p| p.get("hidden") != Some(&Value::Bool(true)))
            .filter_map(|p| p.get("name").and_then(Value::as_str).map(str::to_owned))
            .collect();
        s.settings.pages.computers.about = Some(About { version, projects });
    });
    read_resources(s, id);
    read(s, format!("computers/update/{id}"), id, "app-update:state", json!([]), |s, answer| {
        s.settings.pages.computers.update = match answer {
            Ok(value) => HostUpdate::read(&value).map_or(Update::NoApp, Update::Shown),
            Err(_) => Update::Hidden,
        };
        ticks::arm_follow(s);
    });
    read(s, format!("computers/auto-update/{id}"), id, "app-update:auto:read", json!([]), |s, answer| {
        s.settings.pages.computers.auto_update = answer.ok().map(|v| v.get("autoUpdate") == Some(&Value::Bool(true)));
    });
}

impl State {
    fn computers_page(&mut self) -> &mut Model {
        &mut self.settings.pages.computers
    }

    /// Opens or folds a resource row's What Milagre uses.
    pub fn computers_toggle_row(&mut self, id: &str) {
        let page = self.computers_page();
        page.open = if page.open.as_deref() == Some(id) { None } else { Some(id.to_owned()) };
    }

    /// Clean up worktrees…: Worktrees › Storage, its row lit.
    pub fn computers_clean_up(&mut self, tx: &mut Tx) {
        self.settings_go(Section::Worktrees, Target::None);
        self.settings_light("Clean up worktrees");
        tx.scroll_center(row_key("Clean up worktrees"));
    }

    /// The map's Zoom in and Zoom out, from the zoom shown.
    pub fn computers_zoom(&mut self, inward: bool) {
        let page = &self.settings.pages.computers;
        let layout = map::layout(&this_mac::map_machines(page));
        let shown = page.zoom.unwrap_or_else(|| map::fit_zoom(&layout, [this_mac::map_width(self), map::HEIGHT]));
        self.computers_page().zoom = Some(map::zoom_step(shown, inward));
    }

    /// Show computers as Map or List; this window remembers it.
    pub fn computers_set_view(&mut self, list: bool) {
        self.settings_change(|store| store.computers_view = if list { "list".into() } else { "map".into() });
    }

    /// Drive other computers.
    pub fn computers_set_driving(&mut self, on: bool) {
        self.settings_change(|store| store.other_computers = on);
        self.settings_request("computers/set-enabled", LOCAL, "computers:set-enabled", json!([on]), |_, _| {});
        if on {
            let ids: Vec<String> = self.settings.pages.computers.computers.iter().filter(|c| c.online()).map(|c| c.id.clone()).collect();
            for id in ids {
                read_resources(self, &id);
            }
        }
    }

    /// Add computer…: the pairing sheet.
    pub fn computers_add(&mut self) {
        self.sidebar_send(crate::data::HostWrite::AddComputer);
    }

    /// Delegate to other computers.
    pub fn computers_set_delegation(&mut self, on: bool) {
        read(self, DELEGATION, LOCAL, "linked:remote-enabled:save", json!([on]), |s, answer| {
            let delegation = &mut s.computers_page().delegation;
            match answer {
                Ok(value) => {
                    delegation.enabled = value.get("enabled") == Some(&Value::Bool(true));
                    delegation.error = None;
                }
                Err(error) => delegation.error = Some(error.to_string()),
            }
        });
    }

    /// Computer use's switches: `enabled` or `cursor`.
    pub fn computer_use_save(&mut self, patch: Value) {
        self.computers_page().computer_use_error = None;
        read(self, "computers/computer-use-save", LOCAL, "computer-use:settings:save", json!([patch]), |s, answer| match answer {
            Ok(saved) => {
                let page = s.computers_page();
                page.computer_use = page.computer_use.take().map(|c| c.with_settings(&saved));
                read_computer_use(s);
            }
            Err(error) => s.computers_page().computer_use_error = Some(error.to_string()),
        });
    }

    /// Grant: System Settings at the missing permission.
    pub fn computer_use_grant(&mut self) {
        self.computers_page().computer_use_error = None;
        read(self, "computers/computer-use-guide", LOCAL, "computer-use:guide", json!([]), |s, answer| match answer {
            Ok(_) => read_computer_use(s),
            Err(error) => s.computers_page().computer_use_error = Some(error.to_string()),
        });
    }

    /// Opens or leaves This Mac's Computer use page.
    pub fn computer_use_open(&mut self, open: bool) {
        self.computers_page().computer_use_page = open;
        ticks::arm_recheck(self);
    }
}

/// This Mac's page, or a paired computer's.
pub fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    match s.settings.section {
        Section::Computer => computer::page(s, look),
        _ if s.settings.pages.computers.computer_use_page => computer_use::page(s, look),
        _ => this_mac::page(s, look, layer),
    }
}

fn open(s: &mut State, section: Section) {
    s.settings.clock = Some(crate::data::fixture::NOW);
    s.open_settings(Some(section));
    s.settings.query.focused = false;
}

/// This Mac's page as its snapshot scene shows it: the map.
pub fn scene(s: &mut State) {
    open(s, Section::ThisMac);
}

/// This Mac's list with What Milagre uses open on this computer.
pub fn scene_list(s: &mut State) {
    s.settings_change(|store| {
        store.other_computers = true;
        store.computers_view = "list".into();
    });
    open(s, Section::ThisMac);
    s.settings.pages.computers.open = Some(LOCAL.into());
}

/// This Mac's Computer use page, Screen Recording still to grant.
pub fn scene_computer_use(s: &mut State) {
    open(s, Section::ThisMac);
    s.computer_use_open(true);
}

fn go_computer(s: &mut State, id: &str) {
    open(s, Section::ThisMac);
    s.settings_go(Section::Computer, Target::Computer(id.into()));
}

/// harbor's page: online, an update ready.
pub fn scene_computer(s: &mut State) {
    go_computer(s, crate::data::fixture::HARBOR);
}

/// atlas's page: offline.
pub fn scene_offline(s: &mut State) {
    go_computer(s, crate::data::fixture::ATLAS);
}
