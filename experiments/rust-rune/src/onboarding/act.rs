//! Install, Update, Sign in and Cancel on an agent's row, as main's `AgentStep` does them: `agent:update-cli [provider]`
//! for an agent missing or out of date, `accounts:login [provider, accountId]` for one signed out (its chosen account,
//! else its first), `accounts:cancel` while its browser sign-in runs, then the rows read again. One acts at a time;
//! while a sign-in runs the accounts are read every 1.5 s until it ends, and again whenever the window comes back to
//! the front.

use serde_json::{Value, json};

use super::agent::AgentState;
use crate::app::State;
use crate::data::LOCAL;
use crate::logic::activity::send_retry::ipc_error_message;
use crate::workspace::chat::composer::catalog::provider_name;

const SLOT: &str = "onboarding/agent";
/// The timer that reads the accounts while a sign-in runs.
pub const SIGN_IN_POLL: &str = "onboarding/sign-in";
/// How often (`setInterval(load, 1500)`).
pub const SIGN_IN_EVERY: f64 = 1.5;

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
                        Some(account) => s.onboarding_account("login", provider, account),
                        None => s.onboarding_acted(),
                    },
                    Err(error) => {
                        s.onboarding.error = Some(ipc_error_message(&error.to_string()).to_owned());
                        s.onboarding_acted();
                    }
                });
            }
            AgentState::SigningIn => {
                match self.onboarding.rows.iter().find(|row| row.provider == provider).and_then(|row| row.account.clone()) {
                    Some(account) => self.onboarding_account("cancel", provider, account),
                    None => self.onboarding_acted(),
                }
            }
            AgentState::Ready => self.onboarding_acted(),
        }
    }

    fn onboarding_account(&mut self, action: &str, provider: &'static str, account: String) {
        self.settings_request(SLOT, LOCAL, &format!("accounts:{action}"), json!([provider, account]), |s, answer| {
            match answer {
                Ok(accounts) => s.onboarding.accounts = Some(accounts),
                Err(error) => s.onboarding.error = Some(ipc_error_message(&error.to_string()).to_owned()),
            }
            s.onboarding_acted();
        });
    }

    fn onboarding_acted(&mut self) {
        self.onboarding.working = None;
        self.onboarding_reload();
    }

    /// The window came to the front: the agents are read again while onboarding shows.
    pub fn onboarding_focused(&mut self) {
        if self.onboarding.active {
            self.onboarding_read_accounts();
        }
    }

    fn onboarding_read_accounts(&mut self) {
        self.settings_request(SIGN_IN_POLL, LOCAL, "accounts:list", json!([false]), |s, answer| {
            if let Ok(accounts) = answer {
                s.onboarding.accounts = Some(accounts);
            }
            s.onboarding_reload();
        });
    }

    /// While a row signs in, the accounts are read on a timer until none does.
    pub fn onboarding_follow_sign_in(&mut self) {
        if self.onboarding.rows.iter().any(|row| row.state == AgentState::SigningIn) {
            self.timers.every(SIGN_IN_POLL, SIGN_IN_EVERY, poll_sign_in);
        } else {
            self.timers.cancel(SIGN_IN_POLL);
        }
    }
}

fn poll_sign_in(s: &mut State) -> bool {
    if !s.onboarding.active || !s.onboarding.rows.iter().any(|row| row.state == AgentState::SigningIn) {
        return false;
    }
    s.onboarding_read_accounts();
    true
}
