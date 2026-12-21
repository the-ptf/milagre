//! Shared with your fleet (`FleetSharingSettings.tsx`): every Project on this computer is shared with the fleet,
//! including new ones, and a Project is kept here by unticking it; phones and computers paired directly move onto the
//! access the fleet gives them.

use rune::{El, Tx};

use crate::app::State;
use crate::logic::fleet::Command;
use crate::settings::rows::{check, group, secondary};
use crate::settings::styles::Styled;
use crate::theme::Look;
use crate::ui::button::Variant;

pub const SHARED_TITLE: &str = "Shared with your fleet";
pub const SHARED_FOOTER: &str = "All Projects are shared, including new ones. Untick a Project to keep it on this computer only.";
pub const NO_PROJECTS: &str = "Open a Project on this computer to share it.";
pub const REVIEW_TITLE: &str = "Review existing pairings";
pub const REVIEW_FOOTER: &str = "Selected devices use their fleet access on this computer instead of their direct pairing.";
pub const REVIEW_ACTION: &str = "Use fleet access";

impl State {
    fn fleet_share_run(&mut self, command: Command, then: impl FnOnce(&mut State) + 'static) {
        if self.settings.pages.fleet.busy > 0 {
            return;
        }
        self.settings.pages.fleet.page.sharing_error.clear();
        self.fleet_run(command, move |s, outcome| match outcome {
            Ok(_) => then(s),
            Err(error) => s.settings.pages.fleet.page.sharing_error = error,
        });
    }

    /// A Project's checkbox: ticked shares it, unticked keeps it on this computer.
    pub fn fleet_share(&mut self, path: &str, on: bool) {
        let Some(state) = &self.settings.pages.fleet.state else { return };
        let mut excluded: Vec<String> = state.excluded.iter().filter(|other| *other != path).cloned().collect();
        if !on {
            excluded.push(path.to_owned());
        }
        self.fleet_share_run(Command::exclude(&excluded), |_| {});
    }

    /// Use fleet access: the ticked pairings move onto what the fleet gives them.
    pub fn fleet_migrate(&mut self) {
        let keys = self.settings.pages.fleet.page.review.clone();
        if keys.is_empty() {
            return;
        }
        self.fleet_share_run(Command::migrate(&keys), |s| s.settings.pages.fleet.page.review.clear());
    }

    fn fleet_review(&mut self, key: &str, on: bool) {
        let review = &mut self.settings.pages.fleet.page.review;
        review.retain(|other| other != key);
        if on {
            review.push(key.to_owned());
        }
    }
}

/// The Projects group, the pairings group when some can move, and what went wrong.
pub fn groups(look: Look, s: &State) -> Vec<El> {
    let fleet = &s.settings.pages.fleet;
    let Some(state) = &fleet.state else { return Vec::new() };
    let busy = fleet.busy > 0;
    let projects = s.settings_projects();
    let mut rows: Vec<El> = Vec::new();
    if projects.is_empty() {
        rows.push(crate::settings::devices::phone::card_note(look, "settings/fleet/no-projects", NO_PROJECTS, false));
    }
    for project in &projects {
        let path = project.path.to_string();
        let on = !state.excluded.contains(&path);
        rows.push(
            crate::settings::rows::check_when(look, s, &project.name, None, on, !busy, move |s, on| s.fleet_share(&path, on))
                .key(format!("settings/fleet/share/{}", project.path)),
        );
    }
    let mut out = vec![group(look, s, Some(SHARED_TITLE), Some(SHARED_FOOTER), rows)];
    let members = fleet.membership().member().map(|(snapshot, _)| snapshot.members.clone()).unwrap_or_default();
    let reviewable: Vec<_> = fleet
        .page
        .devices
        .iter()
        .filter(|pair| members.iter().any(|m| m.identity.key.reveal() == pair.key) && !state.migrated.contains(&pair.key))
        .collect();
    if !reviewable.is_empty() {
        let mut rows: Vec<El> = reviewable
            .iter()
            .map(|pair| {
                let key = pair.key.clone();
                let on = fleet.page.review.contains(&key);
                let name = pair.name.clone().unwrap_or_else(|| "Paired device".into());
                check(look, s, &name, None, on, move |s, on| s.fleet_review(&key, on)).key(format!("settings/fleet/review/{}", pair.key))
            })
            .collect();
        let go = secondary("settings/fleet/migrate", REVIEW_ACTION)
            .disabled(busy || fleet.page.review.is_empty())
            .on_press(|s: &mut State, _: &mut Tx| s.fleet_migrate());
        rows.push(rune::row().w_full().px(16.0).py(8.0).justify_end().child(go.variant(Variant::Secondary).build(look)));
        out.push(group(look, s, Some(REVIEW_TITLE), Some(REVIEW_FOOTER), rows));
    }
    if !fleet.page.sharing_error.is_empty() {
        out.push(
            rune::text(fleet.page.sharing_error.clone())
                .key("settings/fleet/sharing-error")
                .error12(look)
                .role("alert")
                .mt(8.0)
                .px(4.0)
                .w_full()
                .wrap(),
        );
    }
    out
}
