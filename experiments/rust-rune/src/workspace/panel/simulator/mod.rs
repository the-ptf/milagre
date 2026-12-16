//! The Simulator panel (WP-37, `agents/SimulatorTrack.tsx`, `agents/simulator-focus.tsx` and the receiver page in
//! `shared/simulator-receiver.mjs`): the Chat's attached simulators behind a Simulators pill and the window's corner
//! button, a popover listing them with Attach simulator and Simlock leases, and the chosen device docked beside the
//! Chat (or filling the window) with its live screen, controls and keyboard.
//!
//! - `types.rs`: what the daemon's `simulator:*` and `simlock:*` methods send and take.
//! - `geometry.rs`: letterboxing, touch mapping, the device frame, hidden controls and key usages.
//! - `queue.rs`: the input queue. `calls.rs`: the panel's daemon calls. `worker.rs`: frame decoding.
//! - `viewer.rs`: one device's session. `typing.rs`: keys, Type and paste, the clipboard.
//! - `view.rs`: the pill, popover, headers and list. `stage.rs`: the screen, rail, extras and typing section.

pub mod calls;
pub mod comments;
pub mod geometry;
pub mod queue;
pub mod scenes;
mod stage;
pub mod types;
pub mod typing;
mod view;
pub mod viewer;
pub mod worker;

#[cfg(test)]
mod tests;

use serde_json::{Value, json};

use self::calls::WAIT;
use self::types::{Device, SimList, SimlockModel};
use self::viewer::{LANE, Viewer};
use crate::app::State;
use crate::logic::identity::scopes::{computer_of_key, unqualify_key};
use crate::workspace::dock::PanelKind;

pub use view::{PILL, capture, content, escape, focus_card, overlays, pill, pill_label};

/// How often, in seconds, the list reads again while something is attached or the panel is open.
const LIST_EVERY: f64 = 5.0;

/// What Simlock can lease, once its settings say it's on.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Pool {
    pub models: Vec<SimlockModel>,
    pub error: Option<String>,
}

/// The open Chat's simulators and what the panel shows.
#[derive(Debug, Default)]
pub struct SimulatorState {
    /// The Chat key the list belongs to.
    pub chat: Option<String>,
    pub list: SimList,
    pub loading: bool,
    revision: u64,
    listing: bool,
    pub opened: bool,
    /// The device on screen; none shows the list.
    pub selected: Option<Device>,
    pub attaching: bool,
    pub busy: bool,
    pub pool: Option<Pool>,
    /// The model a lease waits on (`platform:model`).
    pub leasing: Option<String>,
    /// The viewer fills the window.
    pub focused: bool,
    /// The device menu under the docked header's name is open.
    pub picker: bool,
    pub viewer: Option<Viewer>,
    /// The screen area's size, from its last layout.
    pub stage: [f32; 2],
    /// The viewer's height (the stage and its rail), from its last layout: at 500 or under the rail runs along the
    /// foot.
    pub area: f32,
    /// What Type and paste edits while no viewer is open.
    pub spare: rune::TextEdit,
    pub calls: calls::Calls,
    pub comments: comments::Comments,
    /// The Chats whose panel was open when the window left them, and the device each showed (`simulator-panel-state.ts`).
    pub shown: std::collections::HashMap<String, Option<Device>>,
    /// The panel's clock, from its last poll.
    pub clock: f64,
    /// Text copied from the simulator, for the next poll to put on the clipboard.
    pub clipboard: Option<String>,
    next_list: Option<f64>,
    running: bool,
}

impl SimulatorState {
    /// How many devices the Chat has attached; the pill and the corner button show only with one.
    pub fn attached(&self) -> usize {
        self.list.attached.len()
    }

    /// Whether the panel is offered at all: a host that supports it and a device attached.
    pub fn offered(&self) -> bool {
        self.list.supported && self.attached() > 0
    }

    /// Docked beside the Chat (or filling the window): a device chosen.
    pub fn docked(&self) -> bool {
        self.opened && self.selected.is_some()
    }
}

fn scope(s: &State) -> Option<(String, String)> {
    let key = s.simulator.chat.clone()?;
    Some((computer_of_key(&key).to_owned(), unqualify_key(&key)))
}

/// Reads the Chat's attached simulators (`api.list` with `attachedOnly`).
pub fn refresh(s: &mut State) {
    let Some((computer, chat)) = scope(s) else { return };
    if s.simulator.listing {
        return;
    }
    s.simulator.listing = true;
    let (started, key) = (s.simulator.revision, s.simulator.chat.clone());
    let args = json!([{ "chatId": chat, "attachedOnly": true }]);
    s.simulator_call(LANE, &computer, "simulator:list", args, WAIT, move |s, answer| {
        if s.simulator.chat != key {
            return false;
        }
        s.simulator.listing = false;
        s.simulator.loading = false;
        let current = started == s.simulator.revision;
        let answer = answer.and_then(|value| {
            let list = SimList::parse(&value);
            if list.chat_id.as_deref() != Some(chat.as_str()) {
                let name = crate::settings::devices::model::this_computer();
                return Err(anyhow::anyhow!("Update Milagre on {name} to attach simulators to Chats."));
            }
            Ok(list)
        });
        match answer {
            Ok(list) if current => {
                let before = (s.simulator.list.clone(), s.simulator.selected.clone());
                let selected = s.simulator.selected.as_ref().and_then(|device| list.devices.iter().find(|d| d.id == device.id)).cloned();
                let empty = list.attached.is_empty();
                s.simulator.list = list;
                s.simulator.selected = selected;
                if empty {
                    close(s);
                }
                sync(s);
                before != (s.simulator.list.clone(), s.simulator.selected.clone())
            }
            Err(error) if current => {
                let message = error.to_string();
                s.simulator.list.error = Some(if message.is_empty() { "Could not list simulators.".to_owned() } else { message });
                true
            }
            _ => true,
        }
    });
}

/// Attaches or detaches `device` from the Chat.
pub fn mutate(s: &mut State, attach: bool, device: Device) {
    let Some((computer, chat)) = scope(s) else { return };
    if s.simulator.busy {
        return;
    }
    s.simulator.busy = true;
    s.simulator.revision += 1;
    let method = if attach { "simulator:attach" } else { "simulator:detach" };
    let args = json!([{ "chatId": chat, "deviceId": device.id }]);
    s.simulator_call(LANE, &computer, method, args, WAIT, move |s, answer| {
        match answer {
            Ok(value) => {
                let list = SimList::parse(&value);
                let empty = list.attached.is_empty();
                s.simulator.list = list;
                s.simulator.attaching = false;
                s.simulator.selected = attach.then_some(device);
                if empty {
                    close(s);
                }
            }
            Err(error) => {
                let message = error.to_string();
                s.simulator.list.error = Some(if message.is_empty() { "Could not update attachment.".to_owned() } else { message });
            }
        }
        s.simulator.revision += 1;
        s.simulator.busy = false;
        sync(s);
        true
    });
}

/// Attach simulator, or Back to devices: the other running devices and Simlock's pool, or the attached ones again.
pub fn set_attaching(s: &mut State, attaching: bool) {
    s.simulator.selected = None;
    s.simulator.attaching = attaching;
    sync(s);
    if attaching {
        read_pool(s);
    }
}

fn read_pool(s: &mut State) {
    let Some((computer, _)) = scope(s) else { return };
    let host = computer.clone();
    s.simulator_call(LANE, &host, "simlock:settings:read", json!([]), WAIT, move |s, answer| {
        if !s.simulator.attaching {
            return false;
        }
        let enabled = match answer {
            Ok(settings) => settings.get("enabled").and_then(Value::as_bool) == Some(true),
            Err(error) => {
                s.simulator.pool = Some(Pool { models: Vec::new(), error: Some(error.to_string()) });
                return true;
            }
        };
        if !enabled {
            s.simulator.pool = None;
            return true;
        }
        s.simulator_call(LANE, &computer, "simlock:models", json!([]), WAIT, |s, answer| {
            if !s.simulator.attaching {
                return false;
            }
            s.simulator.pool = Some(match answer {
                Ok(value) => {
                    let models =
                        value.get("models").and_then(Value::as_array).map(|list| list.iter().filter_map(SimlockModel::parse).collect());
                    Pool { models: models.unwrap_or_default(), error: None }
                }
                Err(error) => Pool { models: Vec::new(), error: Some(error.to_string()) },
            });
            true
        });
        true
    });
}

/// Leases a fresh device of `model` from Simlock, attaches it and shows it.
pub fn lease(s: &mut State, model: SimlockModel) {
    let Some((computer, chat)) = scope(s) else { return };
    if s.simulator.busy {
        return;
    }
    s.simulator.busy = true;
    s.simulator.leasing = Some(model.id());
    s.simulator.revision += 1;
    let args = json!([{ "chatId": chat, "platform": model.platform.name(), "model": model.model }]);
    s.simulator_call(LANE, &computer, "simlock:lease", args, SLOW_LEASE, move |s, answer| {
        s.simulator.revision += 1;
        s.simulator.leasing = None;
        s.simulator.busy = false;
        match answer {
            Ok(leased) => {
                let text = |key: &str| leased.get(key).and_then(Value::as_str).unwrap_or_default().to_owned();
                s.simulator.attaching = false;
                refresh(s);
                let device = Device::parse(&json!({
                    "id": text("deviceId"),
                    "name": format!("{} (Simlock)", text("name")),
                    "platform": text("platform"),
                    "version": text("version"),
                }));
                s.simulator.selected = device;
            }
            Err(error) => {
                let models = s.simulator.pool.take().map(|pool| pool.models).unwrap_or_default();
                s.simulator.pool = Some(Pool { models, error: Some(error.to_string()) });
            }
        }
        sync(s);
        true
    });
}

/// How long a lease may wait: Simlock boots the device and may queue it behind other agents.
const SLOW_LEASE: f64 = 300.0;

/// Returns a leased device to the Simlock pool, then detaches it.
pub fn release(s: &mut State, device: Device) {
    let Some((computer, _)) = scope(s) else { return };
    if s.simulator.busy {
        return;
    }
    s.simulator.busy = true;
    s.simulator.revision += 1;
    let args = json!([{ "deviceId": device.id }]);
    s.simulator_call(LANE, &computer, "simlock:release", args, WAIT, move |s, _| {
        s.simulator.revision += 1;
        s.simulator.busy = false;
        mutate(s, false, device);
        true
    });
}

/// Picks a device in the list: attaches it while attaching, else shows it.
pub fn pick(s: &mut State, device: Device) {
    if s.simulator.attaching {
        mutate(s, true, device);
    } else {
        s.simulator.selected = Some(device);
        sync(s);
    }
}

/// The device name in the docked header: back to the list.
pub fn choose(s: &mut State) {
    s.simulator.picker = false;
    s.simulator.selected = None;
    sync(s);
}

/// The pill and the corner button (`open`): closes the panel, or opens it on the sole running device or the list.
pub fn toggle(s: &mut State) {
    if s.simulator.opened {
        close(s);
    } else {
        s.simulator.selected = (s.simulator.list.devices.len() == 1).then(|| s.simulator.list.devices[0].clone());
        s.simulator.opened = true;
    }
    sync(s);
}

/// Closes the panel, its list and its viewer.
pub fn close(s: &mut State) {
    s.simulator.picker = false;
    s.simulator.opened = false;
    s.simulator.selected = None;
    s.simulator.attaching = false;
    s.simulator.focused = false;
    sync(s);
}

/// Fill the window, or back beside the Chat.
pub fn toggle_focus(s: &mut State) {
    if s.simulator.docked() {
        s.simulator.focused = !s.simulator.focused;
        sync(s);
    }
}

/// Escape inside the viewer (`closeFrame`): leaves focus mode, else closes.
pub fn close_frame(s: &mut State) {
    if s.simulator.focused {
        s.simulator.focused = false;
        sync(s);
    } else {
        close(s);
    }
}

/// Keeps the dock card and the viewer in step with what the panel shows: the card while a device is docked beside
/// the Chat, one viewer for the chosen device while the panel is open.
pub fn sync(s: &mut State) {
    let docked = s.simulator.docked();
    if !docked {
        s.simulator.focused = false;
    }
    let card = docked && !s.simulator.focused;
    if card != s.dock.is_open(PanelKind::Simulator) {
        if card {
            let room = crate::workspace::close_room(s);
            s.dock.open(PanelKind::Simulator, room);
        } else {
            s.dock.close(PanelKind::Simulator);
        }
    }
    let wanted = s.simulator.selected.clone().filter(|_| docked);
    let shown = s.simulator.viewer.as_ref().map(|v| v.device.id.clone());
    if wanted.as_ref().map(|device| &device.id) == shown.as_ref() {
        return;
    }
    viewer::dispose(s);
    let (Some(device), Some((computer, chat))) = (wanted, scope(s)) else { return };
    s.simulator.viewer = Some(Viewer::new(device, &computer, &chat));
    viewer::start(s);
}

/// Follows the open Chat, reads the list on its schedule, and runs the viewer's clock.
pub fn poll(s: &mut State, clock: f64, tx: &mut rune::Tx) -> bool {
    let mut changed = false;
    if s.simulator.chat != *s.open {
        viewer::dispose(s);
        if s.dock.is_open(PanelKind::Simulator) {
            s.dock.close(PanelKind::Simulator);
        }
        let mut shown = std::mem::take(&mut s.simulator.shown);
        if let Some(left) = s.simulator.chat.clone() {
            if s.simulator.opened {
                shown.insert(left, s.simulator.selected.clone());
            } else {
                shown.remove(&left);
            }
        }
        let mut comments = std::mem::take(&mut s.simulator.comments);
        comments.reset_view();
        let back = (*s.open).as_ref().and_then(|chat| shown.get(chat).cloned());
        *s.simulator = SimulatorState { chat: (*s.open).clone(), loading: true, shown, comments, ..SimulatorState::default() };
        s.simulator.next_list = Some(clock);
        if let Some(selected) = back {
            s.simulator.opened = true;
            s.simulator.selected = selected;
            sync(s);
        }
        changed = true;
    }
    s.simulator.clock = clock;
    if s.simulator.docked() && !s.simulator.focused && !s.dock.is_open(PanelKind::Simulator) {
        close(s);
        changed = true;
    }
    let running = s.model.chat.thread.run.is_some();
    if s.simulator.running && !running {
        s.simulator.next_list = Some(clock);
    }
    s.simulator.running = running;
    if s.simulator.next_list.is_some_and(|at| at <= clock) {
        s.simulator.next_list = None;
        refresh(s);
        changed = true;
    }
    if s.simulator.next_list.is_none() && (s.simulator.attached() > 0 || s.simulator.opened) {
        s.simulator.next_list = Some(clock + LIST_EVERY);
    }
    changed |= viewer::finished(s);
    changed |= calls::poll(s, clock, tx);
    changed |= viewer::tick(s, clock, tx);
    if let Some(text) = s.simulator.clipboard.take() {
        tx.copy(text);
    }
    if let Some(at) = s.simulator.next_list {
        tx.wake_at(at);
    }
    changed
}
