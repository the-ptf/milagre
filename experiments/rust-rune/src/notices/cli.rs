//! The provider CLI updates as main's `useProviderUpdates` keeps them: `agent:provider-updates` read when the window
//! starts, every 30 minutes while nothing installs, and when the host says its list changed; `agent:update-cli
//! [provider, version]` installs one, with `agent:cli-progress` filling in its download. Update all installs them one
//! after another; a dismissed release stays hidden until a newer one.

use serde_json::{Value, json};

use super::provider::{Channel, ORDER, Progress, ProviderUpdate, Status};
use crate::app::State;
use crate::data::LOCAL;

/// How often the list is read again while nothing installs (`30 * 60_000` ms).
pub const READ_EVERY: f64 = 30.0 * 60.0;
/// What a failed update says when the host gave no reason.
pub const FAILED: &str = "The update failed. Try again.";
const PROGRESS: &str = "agent:cli-progress";

fn channel(value: &Value) -> Option<Channel> {
    Some(match value.as_str()? {
        "homebrew-cask" => Channel::HomebrewCask,
        "homebrew-formula" => Channel::HomebrewFormula,
        "npm" => Channel::Npm,
        "installer" => Channel::Installer,
        "milagre" => Channel::Milagre,
        _ => Channel::Other,
    })
}

/// `ProviderUpdateProgress`: bytes while downloading, the install after.
pub fn progress(value: &Value) -> Option<Progress> {
    match value.get("phase")?.as_str()? {
        "download" => {
            Some(Progress::Download { received: value["received"].as_f64().unwrap_or(0.0), total: value["total"].as_f64().unwrap_or(0.0) })
        }
        _ => Some(Progress::Install),
    }
}

/// `ProviderUpdate[]` as the host answers it; an agent this window doesn't know is left out.
pub fn parse(list: &Value) -> Vec<ProviderUpdate> {
    let items = list.as_array().into_iter().flatten();
    items
        .filter_map(|item| {
            let provider = ORDER.iter().find(|id| item["provider"].as_str() == Some(**id)).copied()?;
            let installed = item["installedVersion"].as_str().unwrap_or_default();
            let mut update = ProviderUpdate::available(provider, installed, item["version"].as_str()?, channel(&item["channel"]));
            update.command = item["command"].as_str().map(str::to_owned);
            update.progress = item.get("progress").and_then(progress);
            Some(update)
        })
        .collect()
}

fn key(update: &ProviderUpdate) -> String {
    format!("{}:{}", update.provider, update.version)
}

impl super::Notices {
    /// The host's list, with what installed staying, an install or failure in progress keeping its state, and what
    /// was dismissed left out.
    pub fn merge_providers(&mut self, next: Vec<ProviderUpdate>) {
        let mut items: Vec<ProviderUpdate> = self.providers.iter().filter(|item| item.status == Status::Done).cloned().collect();
        for mut update in next {
            if self.dismissed.contains(&key(&update)) || items.iter().any(|done| done.provider == update.provider) {
                continue;
            }
            let run = self
                .providers
                .iter()
                .find(|item| item.provider == update.provider && matches!(item.status, Status::Updating | Status::Failed));
            match run {
                Some(run) => {
                    update.status = run.status;
                    update.error.clone_from(&run.error);
                    update.log.clone_from(&run.log);
                    update.progress = run.progress.or(update.progress);
                }
                None => update.status = if update.progress.is_some() { Status::Updating } else { Status::Available },
            }
            items.push(update);
        }
        items.sort_by_key(|item| ORDER.iter().position(|id| *id == item.provider).unwrap_or(ORDER.len()));
        self.providers = items;
    }

    /// Dismissal: the releases shown now stay hidden until a newer one.
    pub fn dismiss_releases(&mut self) {
        let shown = self.providers.iter().filter(|item| matches!(item.status, Status::Available | Status::Failed)).map(key);
        self.dismissed.extend(shown.collect::<Vec<_>>());
    }
}

impl State {
    /// Reads the list now and every [`READ_EVERY`] while nothing installs.
    pub fn provider_updates_watch(&mut self) {
        self.provider_updates_read();
        self.timers.every("notices/providers", READ_EVERY, |s| {
            if !s.notices.cli_busy() {
                s.provider_updates_read();
            }
            true
        });
    }

    /// `agent:provider-updates`; a computer that can't answer simply has no update notice.
    pub fn provider_updates_read(&mut self) {
        self.settings_request("notices/providers", LOCAL, "agent:provider-updates", json!([]), |s, answer| {
            if let Ok(list) = answer
                && list.is_array()
            {
                s.notices.merge_providers(parse(&list));
            }
        });
    }

    /// Update or Try again on a CLI: one installs at a time, the rest wait for Update all's turn.
    pub fn provider_update_install(&mut self, provider: &str) {
        if self.notices.cli_busy() {
            return;
        }
        self.notices.copied = false;
        let Some(item) = self.notices.providers.iter_mut().find(|item| item.provider == provider) else { return };
        if !matches!(item.status, Status::Available | Status::Failed) {
            return;
        }
        item.status = Status::Updating;
        item.error = None;
        item.log = None;
        let (provider, version) = (item.provider, item.version.clone());
        self.settings_request(
            format!("notices/cli/{provider}"),
            LOCAL,
            "agent:update-cli",
            json!([provider, version]),
            move |s, answer| {
                s.provider_update_answered(provider, answer);
            },
        );
    }

    fn provider_update_answered(&mut self, provider: &str, answer: anyhow::Result<Value>) {
        if let Some(item) = self.notices.providers.iter_mut().find(|item| item.provider == provider) {
            match answer {
                Ok(result) if result["ok"] == true => {
                    item.status = Status::Done;
                    item.progress = None;
                    self.source.read_models_again();
                    self.composer_models_again();
                }
                Ok(result) => {
                    item.status = Status::Failed;
                    item.error = Some(result["error"].as_str().filter(|why| !why.is_empty()).unwrap_or(FAILED).to_owned());
                    item.log = result["log"].as_str().map(str::to_owned);
                }
                Err(error) => {
                    item.status = Status::Failed;
                    item.error = Some(error.to_string());
                }
            }
        }
        if !self.notices.queue.is_empty() {
            let next = self.notices.queue.remove(0);
            self.provider_update_install(next);
        }
        self.provider_updates_read();
    }

    /// Update all, or Update n more: each in turn.
    pub fn provider_update_all(&mut self) {
        let left: Vec<&'static str> = self
            .notices
            .providers
            .iter()
            .filter(|item| matches!(item.status, Status::Available | Status::Failed))
            .map(|item| item.provider)
            .collect();
        let Some((first, rest)) = left.split_first() else { return };
        self.notices.queue = rest.to_vec();
        self.provider_update_install(first);
    }
}

/// `agent:cli-progress`: the installing CLI's download, or, without a provider, the host's list read again.
pub fn follow(s: &mut State) -> bool {
    let pushes = s.source.topic(PROGRESS);
    if pushes == s.notices.cli_pushes {
        return false;
    }
    s.notices.cli_pushes = pushes;
    let payload = s.source.last_push(PROGRESS).unwrap_or_default();
    let Some(provider) = payload["provider"].as_str() else {
        s.provider_updates_read();
        return true;
    };
    let installing = s.notices.providers.iter_mut().find(|item| item.provider == provider && item.status == Status::Updating);
    if let Some(item) = installing {
        item.progress = progress(&payload);
    }
    true
}
