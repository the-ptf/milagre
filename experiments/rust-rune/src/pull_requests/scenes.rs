//! The Pull requests page's snapshot scenes, on the fixture's PRs at its own time.

use rune::TextEdit;

use super::menus;
use crate::app::State;

/// The fixture's open PR with a Chat and running checks.
pub const LIVE_ACTIVITY: &str = "https://github.com/alex/fieldnotes/pull/214";
/// The paired computer's PR waiting on your review.
pub const PLAN_PICKER: &str = "https://github.com/acme/orbit/pull/88";

pub fn pin(s: &mut State) {
    s.pull_requests.now = Some(crate::data::fixture::NOW);
    s.angelo_read();
    s.open_pull_requests();
    super::avatars::poll(s);
}

pub fn list(s: &mut State) {
    pin(s);
}

pub fn pane(s: &mut State) {
    pin(s);
    s.pull_request_select(LIVE_ACTIVITY);
    super::avatars::poll(s);
}

/// The review agent on: findings on the rows, and the Live Activity PR's report open in the panel.
pub fn findings(s: &mut State) {
    s.settings_request("scene", crate::data::LOCAL, "fixture:pr-reviews", serde_json::json!([]), |_, _| {});
    pin(s);
    s.pull_request_select(LIVE_ACTIVITY);
    s.pull_requests.report_shown.open = true;
    super::avatars::poll(s);
}

pub fn filters(s: &mut State) {
    pin(s);
    s.surfaces.open(menus::FILTERS);
}

pub fn search(s: &mut State) {
    pin(s);
    s.pull_requests.query = TextEdit::new("label:bug");
}

pub fn empty(s: &mut State) {
    pin(s);
    for listing in s.pull_requests.lists.values_mut() {
        if let Some(list) = listing.list.as_mut() {
            list.items.clear();
        }
    }
}
