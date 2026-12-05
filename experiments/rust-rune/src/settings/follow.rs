//! The host's pushes a Settings page follows while it shows, as main's pages subscribe to them: each moves its
//! channel's topic ([`crate::data::DataSource::topic`]) and the page showing reads that part of itself again,
//! keeping what is being typed. A page that isn't showing reads everything when it opens.

use std::collections::HashMap;

use serde_json::json;

use super::nav::Section;
use super::{angelo, computers, connectors, devices, secrets, usage};
use crate::app::State;
use crate::data::LOCAL;

type Showing = fn(&State) -> bool;
type Reread = fn(&mut State);

fn showing(s: &State, section: Section) -> bool {
    s.settings_showing(section)
}

fn connectors_mcp(s: &State) -> bool {
    showing(s, Section::Mcp) && connectors::tab(s) == connectors::Tab::Mcp
}

/// Each channel, the page that follows it, and what that page reads again.
const FOLLOWS: &[(&str, Showing, Reread)] = &[
    ("token-usage:changed", |s| showing(s, Section::Usage), usage::follow_tokens),
    ("secrets:changed", |s| showing(s, Section::Secrets), secrets::read),
    ("connectors:changed", |s| showing(s, Section::Mcp), connectors::read),
    ("linear:status-changed", |s| showing(s, Section::Mcp), connectors::linear::read),
    ("linear:enabled-changed", |s| showing(s, Section::Mcp), connectors::linear::read),
    ("mcp:changed", connectors_mcp, connectors::mcp::read),
    ("local-mcp:changed", connectors_mcp, connectors::local::read),
    ("babysit:settings", |s| showing(s, Section::Worktrees), |s| s.babysit_read()),
    ("phone:status", |s| showing(s, Section::Devices), phone_status),
    ("simlock:settings", |s| showing(s, Section::Devices), devices::simulators::follow),
    ("computer-use:settings", |s| showing(s, Section::ThisMac), computers::follow_computer_use),
    ("orchestrator:changed", |s| showing(s, Section::Experimental) && s.settings.angelo, angelo::follow),
];

/// The topic versions the pages were last read at, by channel.
#[derive(Clone, Debug, Default)]
pub struct Followed(HashMap<&'static str, u64>);

/// Reads again what a push changed on the page showing; whether one did.
pub fn follow(s: &mut State) -> bool {
    let mut read = false;
    for (channel, shows, reread) in FOLLOWS {
        let version = s.source.topic(channel);
        let seen = s.settings.followed.0.get(channel).copied();
        if seen == Some(version) {
            continue;
        }
        s.settings.followed.0.insert(channel, version);
        if seen.is_none() {
            continue;
        }
        if shows(s) {
            reread(s);
            read = true;
        }
    }
    read
}

/// `phone:status` again, for a push that says the phone's pairing changed.
pub fn phone_status(s: &mut State) {
    s.settings_request("devices/status", LOCAL, "phone:status", json!([]), |s, answer| {
        if let Ok(value) = answer {
            s.settings.pages.devices.status = Some(devices::model::PhoneStatus::read(&value));
        }
    });
}
