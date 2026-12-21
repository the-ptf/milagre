//! The updates' snapshot scenes (`--scene updates-*`), on the fixture's computers.

use serde_json::json;

use crate::app::State;
use crate::data::LOCAL;

fn offering(s: &mut State) {
    s.settings_request(
        "scene/updates",
        LOCAL,
        "fixture:computer-updates",
        json!([LOCAL, [
            { "provider": "claude", "installedVersion": "2.1.290", "version": "2.1.311", "channel": "installer" },
        ]]),
        |_, _| {},
    );
    s.updates_refresh_all();
}

/// The popover over the footer: this computer's Claude CLI and harbor's Milagre and CLIs.
pub fn popover(s: &mut State) {
    offering(s);
    s.surfaces.open(super::POPOVER);
}

/// The same while one of harbor's CLIs installs (its host answers slowly).
pub fn installing(s: &mut State) {
    let fixture = crate::data::FixtureSource::new();
    fixture.settings_host().hold("agent:install-offer");
    s.source = std::sync::Arc::new(fixture);
    popover(s);
    let rows: Vec<_> = s.updates_groups().into_iter().filter(|group| !group.target.local).flat_map(|group| group.rows).collect();
    if let Some(row) = rows.into_iter().find(|row| row.tool == super::Tool::Claude) {
        s.updates_update(vec![row]);
    }
}
