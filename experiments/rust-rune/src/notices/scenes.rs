//! The notices' snapshot scenes, on the fixture.

use super::provider::{Channel, ProviderUpdate};
use crate::app::State;
use crate::data::PersistenceFailure;
use crate::ui::overlay::toast::ToastSpec;

/// The version the scenes update to.
pub const VERSION: &str = "0.240.0";

fn downloading(s: &mut State, percent: f32) {
    s.host.updates.check();
    s.host.updates.found(VERSION);
    s.host.updates.progress(percent);
}

fn downloaded(s: &mut State) {
    downloading(s, 100.0);
    s.host.updates.downloaded();
}

/// Two CLI updates the host reported.
pub fn cli_updates() -> Vec<ProviderUpdate> {
    vec![
        ProviderUpdate::available("codex", "0.170.0", "0.171.0", Some(Channel::HomebrewCask)),
        ProviderUpdate::available("claude", "2.1.300", "2.1.311", Some(Channel::Installer)),
    ]
}

pub fn update_card(s: &mut State) {
    downloaded(s);
}

pub fn update_pill(s: &mut State) {
    downloaded(s);
    s.update_close();
}

pub fn update_downloading(s: &mut State) {
    downloading(s, 60.0);
}

pub fn update_failed(s: &mut State) {
    downloading(s, 40.0);
    s.host.updates.fail("Couldn't reach the update server.");
}

pub fn provider_update(s: &mut State) {
    s.notices.set_providers(cli_updates().into_iter().take(1).collect());
    s.update_expand();
}

pub fn updates_list(s: &mut State) {
    downloaded(s);
    s.notices.set_providers(cli_updates());
}

pub fn notice(s: &mut State) {
    s.notices.notice = Some(("Studio is offline.".into(), f64::MAX));
}

pub fn toasts(s: &mut State) {
    s.notices.toasts.push_at(ToastSpec { title: "Copied".into(), ..ToastSpec::default() }, 0.0);
    s.notices.toasts.push_at(
        ToastSpec {
            title: "Chat archived".into(),
            detail: Some("Fix Linux onboarding intro hang".into()),
            action: Some("Undo".into()),
            ..ToastSpec::default()
        },
        0.0,
    );
}

pub fn save_failure(s: &mut State) {
    if let Some(scope) = s.sidebar.data.scopes.first_mut() {
        std::sync::Arc::make_mut(&mut scope.state).persistence =
            Some(PersistenceFailure { error: "no space left on device".into(), code: Some("ENOSPC".into()), saving: false });
    }
}
