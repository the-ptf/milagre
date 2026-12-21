//! Snapshot scenes for the provider sign-in card (`--scene composer-provider-setup*`).

use serde_json::{Value, json};

use crate::app::State;
use crate::data::LOCAL;
use crate::workspace::chat::composer::catalog;

fn stage(s: &mut State, provider: &'static str, status: Value) {
    s.settings_request("scene/cli-status", LOCAL, "fixture:cli-status", json!([{ provider: status }]), |_, _| {});
    let model = catalog::recommended(&s.composer.models, provider);
    s.composer_pick_model(model.provider, model.id, None);
    s.provider_cli_read(0.0);
}

/// Claude isn't signed in: Set up account.
pub fn signed_out(s: &mut State) {
    stage(s, "claude", json!({ "state": "logged-out" }));
}

/// Kiro signs in from a terminal: the host's message names the command.
pub fn terminal_sign_in(s: &mut State) {
    let message = "Run `kiro-cli login` in a terminal, then send your message again.";
    stage(s, "kiro", json!({ "state": "logged-out", "message": message }));
}

/// A New Chat on a provider whose CLI Milagre installs: Install.
pub fn missing_new_chat(s: &mut State) {
    s.composer_open_new_chat();
    stage(s, "antigravity", json!({ "state": "missing" }));
}
