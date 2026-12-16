//! The card above the composer when the selected provider can't run on the Chat's computer (`ProviderSetupBar.tsx`,
//! `providerSetup` in `packages/shared/src/providers.mjs`). It reads `agent:cli-status` for the open Chat's, or the new
//! Chat's, computer and Project, again after a minute, when the Accounts change and when Check again asks. Nothing in
//! a Chat that only keeps its history, while the prompt answers the agent's question, or when the provider is ready.

pub mod scenes;
mod view;

#[cfg(test)]
mod tests;

use std::collections::HashMap;

use rune::Tx;
use serde_json::{Value, json};

use crate::app::State;
use crate::data::LOCAL;
use crate::logic::identity::capabilities::provider_capabilities;
use crate::logic::identity::providers::{cli_name, provider_name};

pub use view::card;

/// How long a read stays current (`PROVIDERS_FRESH_MS`), in seconds.
pub const FRESH: f64 = 60.0;
const ACCOUNTS: &str = "accounts:changed";
const SLOT: &str = "composer/cli-status";
const TRAILER: &str = " then send your message again.";

/// One provider's entry in `agent:cli-status`.
#[derive(Clone, Debug, PartialEq)]
pub struct Cli {
    pub state: String,
    pub message: Option<String>,
}

#[derive(Debug)]
struct Read {
    at: f64,
    status: HashMap<String, Cli>,
}

/// The CLI states read so far, by computer and Project path.
#[derive(Debug, Default)]
pub struct Statuses {
    read: HashMap<String, HashMap<String, Read>>,
    asked: Option<(String, String)>,
    accounts: u64,
    pub installing: Option<&'static str>,
}

/// `ProviderSetup`.
#[derive(Clone, Debug, PartialEq)]
pub struct Setup {
    pub missing: bool,
    pub title: String,
    pub detail: String,
    pub accounts: bool,
}

/// `AgentCliStatus` as the host answers it; an entry without a state is left out.
pub fn parse(answer: &Value) -> HashMap<String, Cli> {
    let Some(all) = answer.as_object() else { return HashMap::new() };
    all.iter()
        .filter_map(|(provider, entry)| {
            let state = entry["state"].as_str()?.to_owned();
            Some((provider.clone(), Cli { state, message: entry["message"].as_str().map(str::to_owned) }))
        })
        .collect()
}

fn host_message(message: Option<&str>) -> Option<String> {
    let message = message?;
    let Some(head) = message.strip_suffix(TRAILER) else { return Some(message.to_owned()) };
    Some(format!("{}.", head.strip_suffix(',').unwrap_or(head)))
}

/// `providerSetup`: nothing while the status loads or the provider is ready.
pub fn setup(provider: &str, status: Option<&HashMap<String, Cli>>) -> Option<Setup> {
    let current = status?.get(provider)?;
    if current.state != "logged-out" && current.state != "missing" {
        return None;
    }
    let name = provider_name(Some(provider));
    let cli = cli_name(Some(provider));
    let message = host_message(current.message.as_deref()).filter(|message| !message.is_empty());
    if current.state == "missing" {
        return Some(Setup {
            missing: true,
            title: format!("{cli} isn't installed"),
            detail: message.unwrap_or_else(|| format!("Install {cli} on this computer to use {name} models.")),
            accounts: false,
        });
    }
    let accounts = provider_capabilities(Some(provider)).add_accounts;
    let detail = if accounts {
        format!("Sign in to a {name} account to use {name} models in this Project.")
    } else {
        message.unwrap_or_else(|| format!("Sign in to {cli} to use {name} models."))
    };
    Some(Setup { missing: false, title: format!("{name} isn't signed in"), detail, accounts })
}

/// `messageParts`: the text with its backticked runs marked as code.
pub fn message_parts(message: &str) -> Vec<(String, bool)> {
    message.split('`').enumerate().filter(|(_, text)| !text.is_empty()).map(|(i, text)| (text.to_owned(), i % 2 == 1)).collect()
}

impl State {
    /// The computer and Project path the composer's provider runs on: the open Chat's, or the new Chat's Project.
    fn provider_target(&self) -> Option<(&str, &str)> {
        let c = &self.composer;
        if let Some(project) = c.new_chat.as_ref().and_then(|tray| tray.chosen()) {
            return Some((&project.computer, &project.path));
        }
        let scope = c.chat.as_ref()?.scope.as_str();
        Some(scope.split_once('|').map_or((LOCAL, scope), |(computer, path)| (computer, path)))
    }

    /// The card's content, if the composer shows one.
    pub fn provider_setup(&self) -> Option<Setup> {
        let c = &self.composer;
        let read_only = self.model.info.record.as_ref().is_some_and(|chat| chat.read_only_reason.is_some());
        if read_only || self.composer_asking() {
            return None;
        }
        let (computer, path) = self.provider_target()?;
        setup(c.provider, self.notices.cli.read.get(computer)?.get(path).map(|read| &read.status))
    }

    fn composer_asking(&self) -> bool {
        let Some(run) = self.model.chat.thread.run.as_ref() else { return false };
        run.questions.iter().any(|question| self.sent_answer(&question.request_id).is_none())
    }

    /// Reads the target's CLI states now.
    pub fn provider_cli_read(&mut self, clock: f64) {
        let Some((computer, path)) = self.provider_target().map(|(computer, path)| (computer.to_owned(), path.to_owned())) else {
            return;
        };
        self.notices.cli.asked = Some((computer.clone(), path.clone()));
        let on = computer.clone();
        self.settings_request(SLOT, &on, "agent:cli-status", json!([path.clone()]), move |s, answer| {
            if let Ok(answer) = answer {
                let read = Read { at: clock, status: parse(&answer) };
                s.notices.cli.read.entry(computer).or_default().insert(path, read);
            }
        });
    }

    /// Check again: the statuses and the model lists, read again.
    pub fn provider_setup_check_again(&mut self, clock: f64) {
        self.source.read_models_again();
        self.composer_models_again();
        self.provider_cli_read(clock);
    }

    /// Install: `agent:update-cli` on this computer, then the statuses again and a line over the composer.
    pub fn provider_setup_install(&mut self, provider: &'static str, clock: f64) {
        if self.notices.cli.installing.is_some() {
            return;
        }
        self.notices.cli.installing = Some(provider);
        let name = cli_name(Some(provider));
        self.settings_request("composer/cli-install", LOCAL, "agent:update-cli", json!([provider, Value::Null]), move |s, answer| {
            s.notices.cli.installing = None;
            let words = match answer {
                Ok(result) if result["ok"] == true => {
                    let version = result["version"].as_str().unwrap_or("latest");
                    format!("{name} updated to version {version} successfully!")
                }
                Ok(result) => result["error"].as_str().map_or_else(|| format!("Failed to update {name}."), str::to_owned),
                Err(error) => format!("Error updating {name}: {error}"),
            };
            s.provider_setup_check_again(clock);
            s.settings_effect(move |s, tx: &mut Tx| s.notify(words, tx));
        });
    }
}

/// Keeps the target's status read: when the composer's computer or Project changed and its read is older than
/// [`FRESH`], and when the Accounts changed.
pub fn follow(s: &mut State, clock: f64) -> bool {
    let pushes = s.source.topic(ACCOUNTS);
    let moved = pushes != s.notices.cli.accounts;
    if moved {
        s.notices.cli.accounts = pushes;
        s.notices.cli.read.clear();
        s.notices.cli.asked = None;
    }
    let Some((computer, path)) = s.provider_target() else { return false };
    let same = s.notices.cli.asked.as_ref().is_some_and(|(asked, at)| asked == computer && at == path);
    if same && !moved {
        return false;
    }
    let fresh = s.notices.cli.read.get(computer).and_then(|paths| paths.get(path)).is_some_and(|read| clock - read.at < FRESH);
    if fresh {
        let target = (computer.to_owned(), path.to_owned());
        s.notices.cli.asked = Some(target);
        return true;
    }
    s.provider_cli_read(clock);
    false
}
