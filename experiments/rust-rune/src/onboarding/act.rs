//! Install, Update and Sign in on an agent's row, as main's `AgentStep` does them: `agent:update-cli [provider]` for an
//! agent missing or out of date, `accounts:login [provider, accountId]` for one signed out (its chosen account, else
//! its first), then the rows read again. One acts at a time.

use serde_json::{Value, json};

use super::agent::AgentState;
use crate::app::State;
use crate::data::LOCAL;
use crate::logic::activity::send_retry::ipc_error_message;
use crate::workspace::chat::composer::catalog::provider_name;

const SLOT: &str = "onboarding/agent";

/// The account a signed-out agent signs in with: the one chosen for it, else its first.
pub fn account_of(accounts: &Value, provider: &str) -> Option<String> {
    let group = accounts["providers"].as_array()?.iter().find(|group| group["provider"] == provider)?;
    let listed = group["accounts"].as_array()?;
    let chosen = group["selectedId"].as_str().filter(|id| listed.iter().any(|account| account["id"] == *id));
    chosen.or_else(|| listed.first()?["id"].as_str()).map(str::to_owned)
}

impl State {
    /// Install, Update or Sign in on an agent's row.
    pub fn onboarding_act(&mut self, provider: &'static str) {
        if self.onboarding.working.is_some() {
            return;
        }
        let Some(state) = self.onboarding.rows.iter().find(|row| row.provider == provider).map(|row| row.state) else { return };
        self.onboarding.working = Some(provider);
        self.onboarding.error = None;
        match state {
            AgentState::Missing | AgentState::Outdated => {
                self.settings_request(SLOT, LOCAL, "agent:update-cli", json!([provider]), move |s, answer| {
                    s.onboarding.error = match answer {
                        Ok(result) if result["ok"] == true => None,
                        Ok(result) => Some(format!(
                            "{} could not be installed: {}",
                            provider_name(provider),
                            result["error"].as_str().unwrap_or("try again.")
                        )),
                        Err(error) => Some(ipc_error_message(&error.to_string()).to_owned()),
                    };
                    s.onboarding_acted();
                });
            }
            AgentState::SignedOut => {
                self.settings_request(SLOT, LOCAL, "accounts:list", json!([false]), move |s, answer| match answer {
                    Ok(accounts) => match account_of(&accounts, provider) {
                        Some(account) => s.settings_request(SLOT, LOCAL, "accounts:login", json!([provider, account]), |s, answer| {
                            if let Err(error) = answer {
                                s.onboarding.error = Some(ipc_error_message(&error.to_string()).to_owned());
                            }
                            s.onboarding_acted();
                        }),
                        None => s.onboarding_acted(),
                    },
                    Err(error) => {
                        s.onboarding.error = Some(ipc_error_message(&error.to_string()).to_owned());
                        s.onboarding_acted();
                    }
                });
            }
            AgentState::Ready => self.onboarding_acted(),
        }
    }

    fn onboarding_acted(&mut self) {
        self.onboarding.working = None;
        self.onboarding_reload();
    }
}
