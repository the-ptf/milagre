//! Settings › Phone & sharing (`PhoneSharingPage` in `settings/DevicesSettings.tsx`): device access and the pairing
//! code, the paired computers and phones, Reset access, the simulators (Baguette, Simlock) and Published pages.
//!
//! - `model.rs`: the daemon's answers and the words about them.
//! - `phone.rs`: access, the pairing code, the paired devices and Reset access.
//! - `simulators.rs`: iPhones on a cable and Simlock devices.
//! - `qr.rs`: the pairing code's pixels.
//!
//! Reads and writes go through [`State::settings_request`] with main's methods: `phone:status`, `phone:set-enabled`,
//! `phone:set-lan`, `phone:open-pairing`, `phone:reset`, `devices:list`, `devices:remove`, `devices:acknowledge`,
//! `baguette:status` and `simlock:*`.

pub mod model;
pub mod phone;
pub mod qr;
pub mod simulators;

#[cfg(test)]
mod tests;

use std::collections::BTreeSet;

use rune::{El, Tx, col};
use serde_json::{Value, json};

use super::nav::Section;
use super::rows::{group, page_title, setting};
use crate::app::State;
use crate::data::LOCAL;
use crate::theme::Look;
use crate::ui::button::{Button, Size, Variant};
use crate::ui::overlay::Layer;
use model::{Baguette, PairedDevice, PhoneStatus, system_now};

/// How long Copy link reads "Copied", in seconds (`DevicesSettings`' 1600 ms).
pub const COPIED_FOR: f64 = 1.6;
/// How often the open page reads the paired devices again and moves its ages and pairing window along.
pub const REREAD_EVERY: f64 = 15.0;

/// What the page shows, read when it opens.
#[derive(Clone, Debug, Default)]
pub struct Model {
    /// The time the ages and the pairing window count from.
    pub now: i64,
    pub status: Option<PhoneStatus>,
    /// `phone:status` failed.
    pub load_error: Option<String>,
    /// An access change the host refused.
    pub error: Option<String>,
    /// `None` until the first read answers.
    pub devices: Option<Vec<PairedDevice>>,
    pub devices_error: Option<String>,
    /// Devices paired since the owner last looked, marked New while the page shows.
    pub fresh: BTreeSet<String>,
    /// The chosen way to pair.
    pub pairing_route: String,
    pub copied: bool,
    pub confirm_reset: bool,
    /// The device whose Remove asks to confirm.
    pub confirming: Option<String>,
    pub baguette: Option<Baguette>,
    pub simlock: simulators::Simlock,
}

/// Reads the page's data into the window's settings, and opens the pairing window when the code shows.
pub fn load(s: &mut State) {
    let now = s.settings.clock.unwrap_or_else(system_now);
    s.settings.pages.devices = Model { now, pairing_route: "automatic".into(), ..Model::default() };
    s.settings_request("devices/status", LOCAL, "phone:status", json!([]), |s, answer| {
        let page = &mut s.settings.pages.devices;
        match answer {
            Ok(value) => page.status = Some(PhoneStatus::read(&value)),
            Err(error) => page.load_error = Some(format!("Couldn't read device access: {error}")),
        }
        let showing = page.status.as_ref().is_some_and(|status| status.showing_code() && status.pairing_until.is_some());
        if showing {
            s.settings_request("devices/phone", LOCAL, "phone:open-pairing", json!([]), |s, answer| {
                if let Ok(value) = answer {
                    s.settings.pages.devices.status = Some(PhoneStatus::read(&value));
                }
            });
        }
    });
    s.settings_request("devices/baguette", LOCAL, "baguette:status", json!([]), |s, answer| {
        s.settings.pages.devices.baguette = answer.ok().and_then(|value| Baguette::read(&value));
    });
    s.devices_read_list();
    simulators::load(s);
    s.timers.every("settings/devices/reread", REREAD_EVERY, reread);
}

fn reread(s: &mut State) -> bool {
    if !s.settings_showing(Section::Devices) {
        return false;
    }
    s.settings.pages.devices.now = s.settings_now();
    s.devices_read_list();
    true
}

impl State {
    /// Reads the paired devices: the new ones stay marked New this visit, and the host hears they were shown.
    pub fn devices_read_list(&mut self) {
        self.settings_request("devices/list", LOCAL, "devices:list", json!([]), |s, answer| match answer {
            Ok(value) => s.devices_show(&value),
            Err(error) => s.settings.pages.devices.devices_error = Some(format!("Couldn't read paired devices: {error}")),
        });
    }

    fn devices_show(&mut self, value: &Value) {
        let devices = PairedDevice::read_list(value);
        let keys: Vec<String> = devices.iter().filter(|d| d.is_new).map(|d| d.key.clone()).collect();
        let page = &mut self.settings.pages.devices;
        page.devices = Some(devices);
        page.devices_error = None;
        page.fresh.extend(keys.iter().cloned());
        if !keys.is_empty() {
            self.settings_request("devices/acknowledge", LOCAL, "devices:acknowledge", json!([keys]), |_, _| {});
        }
    }

    fn devices_phone(&mut self, method: &str, args: Value) {
        self.settings.pages.devices.error = None;
        self.settings_request("devices/phone", LOCAL, method, args, |s, answer| match answer {
            Ok(value) => {
                s.settings.pages.devices.status = Some(PhoneStatus::read(&value));
                s.devices_read_list();
            }
            Err(error) => s.settings.pages.devices.error = Some(error.to_string()),
        });
    }

    /// Allow devices to connect.
    pub fn devices_set_enabled(&mut self, enabled: bool) {
        if self.settings.pages.devices.status.is_some() {
            self.devices_phone("phone:set-enabled", json!([enabled]));
        }
    }

    /// Allow on local network.
    pub fn devices_set_lan(&mut self, enabled: bool) {
        self.devices_phone("phone:set-lan", json!([enabled]));
    }

    /// Allow pairing again.
    pub fn devices_allow_pairing(&mut self) {
        self.devices_phone("phone:open-pairing", json!([]));
    }

    /// Reset and disconnect.
    pub fn devices_reset(&mut self) {
        self.settings.pages.devices.confirm_reset = false;
        self.devices_phone("phone:reset", json!([]));
    }

    /// A paired device's Remove, once confirmed: the answer is the list without it.
    pub fn devices_remove(&mut self, key: &str) {
        let page = &mut self.settings.pages.devices;
        page.confirming = None;
        page.error = None;
        self.settings_request(format!("devices/remove/{key}"), LOCAL, "devices:remove", json!([key]), |s, answer| match answer {
            Ok(value) => s.devices_show(&value),
            Err(error) => s.settings.pages.devices.error = Some(error.to_string()),
        });
    }

    /// Copy link: the chosen way to pair's link.
    pub fn devices_copy_link(&mut self, tx: &mut Tx) {
        let page = &mut self.settings.pages.devices;
        let Some(link) = page.status.as_ref().and_then(|status| status.copy_link(&page.pairing_route)) else { return };
        if !crate::platform::background() {
            tx.copy(link);
        }
        page.copied = true;
        self.timers.after("settings/devices/copied", COPIED_FOR, |s| s.settings.pages.devices.copied = false);
    }
}

fn published_pages(look: Look, s: &State) -> El {
    let manage = Button::new("settings/devices/published-pages", "Manage").variant(Variant::Secondary).size(Size::Sm).disabled(true);
    setting(
        look,
        s,
        "Published pages",
        Some("Manage public links to designs and artifacts, including pages from deleted Chats."),
        manage.build(look),
    )
}

pub fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    col()
        .w_full()
        .child(page_title(look, Section::Devices.title()))
        .children(phone::groups(look, s, layer))
        .child(group(look, s, Some("Simulators"), None, simulators::rows(look, s, layer)))
        .child(group(look, s, Some("Designs and artifacts"), None, vec![published_pages(look, s)]))
}

fn open(s: &mut State) {
    s.settings.clock = Some(crate::data::fixture::NOW);
    s.open_settings(Some(Section::Devices));
    s.settings.query.focused = false;
}

/// The page as its snapshot scene shows it: access on, the code showing, devices paired.
pub fn scene(s: &mut State) {
    open(s);
}

/// The code through LAN or Tailscale only, with its link copied.
pub fn scene_pairing(s: &mut State) {
    open(s);
    s.settings.pages.devices.pairing_route = "private".into();
    s.settings.pages.devices.copied = true;
}

/// Device access off: no code, the paired phones listed, the simulators below.
pub fn scene_off(s: &mut State) {
    open(s);
    s.devices_set_enabled(false);
    s.simlock_set_enabled(true);
}
