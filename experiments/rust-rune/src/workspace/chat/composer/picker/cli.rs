//! What the picker says about a provider's CLI on the computer: `lib/cli-status.ts` (tab labels, the notice and its
//! `code` parts), `providerSetup` and `INSTALL_OFFERS` in `packages/shared/src/providers.mjs`, read from
//! `agent:cli-status`.

use std::collections::BTreeMap;

use serde_json::Value;

use crate::logic::identity::capabilities::provider_capabilities;
use crate::logic::identity::providers::{cli_name, provider_name};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CliState {
    Ready,
    Missing,
    Outdated,
    LoggedOut,
    Broken,
}

/// One provider's `CliStatus`.
#[derive(Clone, Debug, PartialEq)]
pub struct Cli {
    pub state: CliState,
    pub message: Option<String>,
}

/// `AgentCliStatus`: a provider id to its status.
pub type Statuses = BTreeMap<String, Cli>;

/// The host's `agent:cli-status` answer; a provider with a state this window doesn't know is left out.
pub fn read(value: &Value) -> Statuses {
    let mut statuses = Statuses::new();
    for (provider, status) in value.as_object().into_iter().flatten() {
        let state = match status["state"].as_str() {
            Some("ready") => CliState::Ready,
            Some("missing") => CliState::Missing,
            Some("outdated") => CliState::Outdated,
            Some("logged-out") => CliState::LoggedOut,
            Some("broken") => CliState::Broken,
            _ => continue,
        };
        let message = status["message"].as_str().filter(|message| !message.is_empty()).map(str::to_owned);
        statuses.insert(provider.clone(), Cli { state, message });
    }
    statuses
}

/// The state as the host spells it.
pub fn state_name(state: CliState) -> &'static str {
    match state {
        CliState::Ready => "ready",
        CliState::Missing => "missing",
        CliState::Outdated => "outdated",
        CliState::LoggedOut => "logged-out",
        CliState::Broken => "broken",
    }
}

/// `cliTabLabel`: the warning a provider's tile carries.
pub fn tab_label(status: Option<&Cli>) -> Option<&'static str> {
    match status?.state {
        CliState::Ready => None,
        CliState::Missing => Some("Not installed"),
        CliState::Outdated => Some("Update"),
        CliState::LoggedOut => Some("Log in"),
        CliState::Broken => Some("Not working"),
    }
}

/// `cliMessage`: what the host says is wrong.
pub fn message(status: Option<&Cli>) -> Option<&str> {
    status.filter(|status| status.state != CliState::Ready)?.message.as_deref()
}

/// `cliNotice`: the message, ending on a full stop instead of "then send your message again".
pub fn notice(status: Option<&Cli>) -> Option<String> {
    let message = message(status)?;
    Some(match message.strip_suffix(", then send your message again.") {
        Some(rest) => format!("{rest}."),
        None => message.to_owned(),
    })
}

/// `messageParts`: the text split at backticks, the quoted parts marked as code.
pub fn parts(message: &str) -> Vec<(String, bool)> {
    message.split('`').enumerate().filter(|(_, text)| !text.is_empty()).map(|(index, text)| (text.to_owned(), index % 2 == 1)).collect()
}

/// What the notice's button offers, when Milagre can do it: Install, Reinstall or Update.
pub fn action(provider: &str, status: Option<&Cli>) -> Option<&'static str> {
    let status = status?;
    match status.state {
        CliState::Outdated => Some("Update"),
        CliState::Missing if provider_capabilities(Some(provider)).managed_install => Some("Install"),
        CliState::Broken if provider_capabilities(Some(provider)).managed_install => Some("Reinstall"),
        _ => None,
    }
}

/// `requiredCliVersion`: the version an outdated Claude Code or Codex needs.
pub fn required_version(status: Option<&Cli>) -> Option<String> {
    let status = status.filter(|status| status.state == CliState::Outdated)?;
    let message = status.message.as_deref()?;
    let lower = message.to_lowercase();
    ["needs claude code ", "needs codex "].into_iter().find_map(|lead| {
        let from = lower.find(lead)? + lead.len();
        let version: String = message[from..].chars().take_while(|c| c.is_ascii_digit() || *c == '.').collect();
        let numbers: Vec<&str> = version.split('.').collect();
        let whole = numbers.len() == 3 && numbers.iter().all(|part| !part.is_empty());
        (whole && lower[from + version.len()..].starts_with(" or later")).then_some(version)
    })
}

/// What the button says while it works.
pub fn working(status: Option<&Cli>) -> &'static str {
    if status.is_some_and(|status| status.state == CliState::Outdated) { "Updating\u{2026}" } else { "Installing\u{2026}" }
}

/// The button's name for the provider: Antigravity installs as its CLI.
pub fn action_name(provider: &str) -> &'static str {
    if provider == "antigravity" { cli_name(Some(provider)) } else { provider_name(Some(provider)) }
}

/// `providerSetup`: the card for a provider that isn't signed in or installed.
#[derive(Clone, Debug, PartialEq)]
pub struct Setup {
    pub title: String,
    pub detail: String,
    pub accounts: bool,
}

pub fn provider_setup(provider: &str, status: Option<&Cli>) -> Option<Setup> {
    let status = status?;
    let (name, cli) = (provider_name(Some(provider)), cli_name(Some(provider)));
    let host = status.message.as_deref().map(|message| match message.strip_suffix(" then send your message again.") {
        Some(rest) => format!("{}.", rest.strip_suffix(',').unwrap_or(rest)),
        None => message.to_owned(),
    });
    match status.state {
        CliState::Missing => Some(Setup {
            title: format!("{cli} isn't installed"),
            detail: host.unwrap_or_else(|| format!("Install {cli} on this computer to use {name} models.")),
            accounts: false,
        }),
        CliState::LoggedOut => {
            let accounts = provider_capabilities(Some(provider)).add_accounts;
            Some(Setup {
                title: format!("{name} isn't signed in"),
                detail: if accounts {
                    format!("Sign in to a {name} account to use {name} models in this Project.")
                } else {
                    host.unwrap_or_else(|| format!("Sign in to {cli} to use {name} models."))
                },
                accounts,
            })
        }
        _ => None,
    }
}

/// `INSTALL_OFFERS[provider]`.
pub struct Offer {
    pub title: &'static str,
    pub detail: &'static str,
    pub command: &'static str,
    pub after: &'static str,
}

pub fn offer(provider: &str) -> Option<Offer> {
    (provider == "pi").then_some(Offer {
        title: "Run more models with Pi",
        detail: "Pi runs your local Ollama models and the providers you connect to it: OpenRouter, Groq, xAI, DeepSeek, Mistral and more.",
        command: "npm install -g @earendil-works/pi-coding-agent",
        after: "Then connect a provider with pi auth login <provider> in a terminal, or start Ollama.",
    })
}

/// `installableProviders`: opt-in agents whose CLI is missing on this computer.
pub fn installable(statuses: Option<&Statuses>) -> Vec<&'static str> {
    ["pi"]
        .into_iter()
        .filter(|provider| statuses.and_then(|all| all.get(*provider)).is_some_and(|status| status.state == CliState::Missing))
        .collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn source(file: &str) -> Option<String> {
        std::fs::read_to_string(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(file)).ok()
    }

    #[test]
    fn the_tab_labels_are_mains() {
        let Some(ts) = source("../../apps/desktop/app/src/lib/cli-status.ts") else { return };
        for (state, label) in
            [("missing", "Not installed"), ("outdated", "Update"), ("\"logged-out\"", "Log in"), ("broken", "Not working")]
        {
            assert!(ts.contains(&format!("{state}: \"{label}\"")), "{state}: {label}");
        }
        let status = |state: CliState| Some(Cli { state, message: None });
        assert_eq!(tab_label(status(CliState::Missing).as_ref()), Some("Not installed"));
        assert_eq!(tab_label(status(CliState::Ready).as_ref()), None);
    }

    #[test]
    fn the_install_offer_and_setup_copy_are_the_shared_ones() {
        let Some(mjs) = source("../../packages/shared/src/providers.mjs") else { return };
        let pi = offer("pi").unwrap();
        for line in [pi.title, pi.detail, pi.command, pi.after] {
            assert!(mjs.contains(line), "{line}");
        }
        for line in [
            "isn't installed",
            "Install ${cliName(provider)} on this computer to use ${name} models.",
            "isn't signed in",
            "Sign in to a ${name} account to use ${name} models in this Project.",
            "Sign in to ${cliName(provider)} to use ${name} models.",
        ] {
            assert!(mjs.contains(line), "{line}");
        }
    }

    #[test]
    fn a_notice_drops_the_ask_to_send_again_and_marks_code() {
        let all = read(&json!({
            "claude": { "state": "outdated", "message": "Claude Code needs 2.1.0 or later. Run `claude update`, then send your message again." },
            "codex": { "state": "ready", "message": "fine" },
            "kiro": { "state": "unknown" },
        }));
        assert!(!all.contains_key("kiro"));
        assert_eq!(notice(all.get("claude")).as_deref(), Some("Claude Code needs 2.1.0 or later. Run `claude update`."));
        assert_eq!(notice(all.get("codex")), None);
        assert_eq!(parts("Run `claude update`."), [("Run ".into(), false), ("claude update".into(), true), (".".into(), false)]);
        assert_eq!(action("claude", all.get("claude")), Some("Update"));
    }

    #[test]
    fn setup_asks_for_a_sign_in_or_an_install() {
        let out = Cli { state: CliState::LoggedOut, message: None };
        assert_eq!(provider_setup("claude", Some(&out)).unwrap().title, "Claude isn't signed in");
        assert!(provider_setup("claude", Some(&out)).unwrap().accounts);
        let missing = Cli { state: CliState::Missing, message: None };
        assert_eq!(provider_setup("kiro", Some(&missing)).unwrap().detail, "Install Kiro CLI on this computer to use Kiro models.");
        assert!(provider_setup("claude", Some(&Cli { state: CliState::Ready, message: None })).is_none());
    }
}
