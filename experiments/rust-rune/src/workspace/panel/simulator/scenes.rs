//! Simulator panel states for the headless runs, on the fixture's open Chat and its made-up devices
//! (`data::settings_host::simulators`). The fixture answers at once and decodes in place, so each scene's viewer is
//! already streaming when the first frame draws.

use serde_json::json;

use super::calls::WAIT;
use super::types::Device;
use super::viewer::{self, LANE};
use crate::app::State;
use crate::data::settings_host::simulators::{EMBER, HARBOR, LANTERN, ORBIT, SLATE, TIDE};

/// Attaches `ids` to the open Chat, as Attach simulator does, and leaves the list showing.
pub fn attach(s: &mut State, ids: &[&str]) {
    s.simulator.chat = (*s.open).clone();
    for id in ids {
        if let Some(device) = Device::parse(&json!({ "id": id, "name": id, "platform": "ios" })) {
            super::mutate(s, true, device);
        }
    }
    s.simulator.selected = None;
    super::sync(s);
}

fn dock(s: &mut State, id: &str) {
    attach(s, &[id]);
    super::toggle(s);
}

/// The popover over the pill, listing two attached devices and a stopped one.
pub fn list(s: &mut State) {
    attach(s, &[HARBOR, LANTERN]);
    let stopped =
        Device::parse(&json!({ "id": TIDE, "name": "Tide Phone", "platform": "ios", "version": "26.0", "productFamily": "iPhone" }));
    s.simulator.list.attached.extend(stopped);
    super::toggle(s);
}

/// Attach simulator: the other running devices, an iPhone on a cable and Simlock's pool.
pub fn attaching(s: &mut State) {
    attach(s, &[HARBOR, LANTERN]);
    let computer = crate::data::LOCAL;
    s.simulator_call(LANE, computer, "simlock:settings:save", json!([{ "enabled": true }]), WAIT, |_, _| false);
    super::toggle(s);
    super::set_attaching(s, true);
}

/// An iPhone docked beside the Chat, live and in control.
pub fn docked(s: &mut State) {
    dock(s, HARBOR);
}

/// Docked with More's extras and Type and paste open.
pub fn typing(s: &mut State) {
    dock(s, HARBOR);
    if let Some(v) = s.simulator.viewer.as_mut() {
        v.extras = true;
        v.typing.open = true;
        v.typing.draft = rune::TextEdit::new("hello from Milagre");
    }
}

/// A device that never sends a frame: "Connecting...".
pub fn connecting(s: &mut State) {
    dock(s, SLATE);
}

/// A device whose video won't start: the failure, and the extras with Retry.
pub fn error(s: &mut State) {
    dock(s, EMBER);
    s.simulator.stage = [370.0, 600.0];
}

/// An iPad another viewer controls: View only, with Take control on the rail.
pub fn view_only(s: &mut State) {
    dock(s, LANTERN);
}

/// An Android emulator turned to landscape.
pub fn landscape(s: &mut State) {
    dock(s, ORBIT);
    viewer::rotate(s);
    viewer::pull(s);
    viewer::poll_status(s);
}

/// The viewer filling the window.
pub fn focus(s: &mut State) {
    dock(s, HARBOR);
    super::toggle_focus(s);
}

/// The device menu open under the docked header's name.
pub fn picker(s: &mut State) {
    attach(s, &[HARBOR, LANTERN]);
    s.simulator.list.attached.push(
        Device::parse(&json!({ "id": TIDE, "name": "Tide Phone", "platform": "ios", "version": "26.0", "productFamily": "iPhone" }))
            .expect("a device"),
    );
    super::toggle(s);
    super::pick(s, s.simulator.list.attached[0].clone());
    s.simulator.stage = [370.0, 600.0];
    s.simulator.picker = true;
}

/// A foldable with its pose buttons and hinge slider.
pub fn duo(s: &mut State) {
    dock(s, HARBOR);
    s.simulator.stage = [370.0, 560.0];
    if let Some(status) = s.simulator.viewer.as_mut().and_then(|v| v.status.as_mut()) {
        status.supports_hinge = true;
        status.hinge_angle = Some(130.0);
        status.hinge_pose = Some("book".into());
    }
}
