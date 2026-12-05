//! Step 1, Choose your agent (`AgentStep`): every agent Milagre runs, whether it is on this computer and signed in.

use rune::{El, Tx, col, el, row, text};

use super::{Step, THIS_COMPUTER, sky};
use crate::app::State;
use crate::data::{UsageSnapshot, UsageStatus};
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_13, TEXT_15, weight};
use crate::ui::button::{Button, Variant};
use crate::workspace::chat::composer::catalog::{logo, provider_name};

/// The agents in the order onboarding lists them.
pub const PROVIDERS: [&str; 7] = ["claude", "codex", "antigravity", "kiro", "grok", "opencode", "pi"];

/// `AgentRow.state`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AgentState {
    Ready,
    Missing,
    Outdated,
    SignedOut,
    /// `accounts:login` started: the browser is open, and Cancel stops it.
    SigningIn,
}

/// One agent's row.
#[derive(Clone, Debug, PartialEq)]
pub struct AgentRow {
    pub provider: &'static str,
    pub state: AgentState,
    pub detail: String,
    /// The account a Sign in or Cancel acts on, once `accounts:list` named it.
    pub account: Option<String>,
}

/// What a row says while its browser sign-in runs.
pub const SIGNING_IN: &str = "Finish signing in in your browser";

/// The agents installed and updated by hand: how, and where they come from (`SELF_INSTALLED`).
pub struct SelfInstalled {
    pub install: Option<&'static str>,
    pub update: &'static str,
    pub site: &'static str,
}

pub fn self_installed(provider: &str) -> Option<SelfInstalled> {
    let windows = cfg!(target_os = "windows");
    Some(match provider {
        "kiro" => SelfInstalled {
            install: cfg!(target_os = "macos").then_some("brew install --cask kiro-cli"),
            update: "kiro-cli update",
            site: "https://kiro.dev",
        },
        "grok" => SelfInstalled {
            install: Some(if windows { "irm https://x.ai/cli/install.ps1 | iex" } else { "curl -fsSL https://x.ai/cli/install.sh | bash" }),
            update: "grok update",
            site: "https://x.ai/build",
        },
        "opencode" => SelfInstalled {
            install: Some(if windows { "npm install -g @opencode/cli" } else { "curl -fsSL https://opencode.ai/v2/install | bash" }),
            update: "opencode upgrade",
            site: "https://opencode.ai",
        },
        "pi" => SelfInstalled {
            install: Some("npm install -g @earendil-works/pi-coding-agent"),
            update: "pi update self",
            site: "https://pi.dev",
        },
        _ => return None,
    })
}

/// `agentRows`, from the host's plan reads: an agent with a read is installed, signed in when the read worked.
pub fn agent_rows(usage: Option<&UsageSnapshot>) -> Vec<AgentRow> {
    PROVIDERS
        .into_iter()
        .map(|provider| {
            let read = usage.and_then(|usage| usage.providers.iter().find(|item| item.provider.id() == provider));
            let (state, detail) = match read {
                None => (AgentState::Missing, format!("Not found on {THIS_COMPUTER}")),
                Some(read) if read.status == UsageStatus::Ok => {
                    let account = read.account.as_ref().map(|account| account.email.clone().unwrap_or_else(|| account.label.clone()));
                    (AgentState::Ready, account.map_or("Signed in".into(), |account| format!("Signed in · {account}")))
                }
                Some(read) => (
                    AgentState::SignedOut,
                    read.message
                        .as_deref()
                        .filter(|_| read.status == UsageStatus::Error)
                        .unwrap_or("Installed · not signed in")
                        .to_string(),
                ),
            };
            AgentRow { provider, state, detail, account: None }
        })
        .collect()
}

/// `agentRows`' account half over the plan reads: an installed agent's chosen account (else its first) says whether
/// it is signing in, signed out or signed in, as `accounts:list` reports it.
pub fn apply_accounts(rows: &mut [AgentRow], accounts: &serde_json::Value) {
    for row in rows.iter_mut().filter(|row| !matches!(row.state, AgentState::Missing | AgentState::Outdated)) {
        let Some(id) = super::act::account_of(accounts, row.provider) else { continue };
        let group = accounts["providers"].as_array().and_then(|groups| groups.iter().find(|group| group["provider"] == row.provider));
        let account = group.and_then(|group| group["accounts"].as_array()?.iter().find(|account| account["id"] == id.as_str()));
        let Some(account) = account else { continue };
        let message = account["message"].as_str().filter(|message| !message.is_empty());
        (row.state, row.detail) = match account["state"].as_str() {
            Some("signing-in") => (AgentState::SigningIn, SIGNING_IN.into()),
            Some("error") => (AgentState::SignedOut, message.unwrap_or("Installed · not signed in").into()),
            Some("signed-out") => (AgentState::SignedOut, "Installed · not signed in".into()),
            Some("ready") if row.state != AgentState::Ready => {
                let plan = account["plan"].as_str().filter(|plan| !plan.is_empty());
                (AgentState::Ready, plan.map_or("Signed in".into(), |plan| format!("Signed in · {plan} plan")))
            }
            _ => (row.state, std::mem::take(&mut row.detail)),
        };
        row.account = Some(id);
    }
}

fn host(site: &str) -> &str {
    site.trim_start_matches("https://").split('/').next().unwrap_or(site)
}

fn detail(s: &State, row: &AgentRow) -> String {
    let installed = self_installed(row.provider);
    match (&installed, row.state) {
        _ if s.onboarding.copied == Some(row.provider) => "Copied. Run it in a terminal, then come back here.".into(),
        (Some(how), AgentState::Missing) if how.install.is_some() => format!("Not found on {THIS_COMPUTER} · install it with Homebrew"),
        (Some(how), AgentState::Missing) => format!("Not found on {THIS_COMPUTER} · install it from {}", host(how.site)),
        (Some(how), AgentState::Outdated) => format!("Installed · update it with {}", how.update),
        _ => row.detail.clone(),
    }
}

fn action(s: &State, look: Look, row: &AgentRow) -> Option<El> {
    let provider = row.provider;
    let key = format!("onboarding/agent/{provider}/action");
    let missing = matches!(row.state, AgentState::Missing | AgentState::Outdated);
    if let Some(how) = self_installed(provider).filter(|_| missing) {
        let command = if row.state == AgentState::Missing { how.install } else { Some(how.update) };
        let Some(command) = command else {
            let site = how.site;
            return Some(
                Button::new(key, format!("Get {}", provider_name(provider)))
                    .variant(Variant::Secondary)
                    .on_press(move |_: &mut State, tx: &mut Tx| {
                        if let Err(error) = tx.open_url(site) {
                            eprintln!("onboarding: {error}");
                        }
                    })
                    .build(look)
                    .min_w(84.0),
            );
        };
        let copied = s.onboarding.copied == Some(provider);
        return Some(
            Button::new(key, if copied { "Copied" } else { "Copy command" })
                .variant(Variant::Secondary)
                .on_press(move |s: &mut State, tx: &mut Tx| s.onboarding_copy(provider, command, tx))
                .build(look)
                .min_w(84.0),
        );
    }
    let label = match row.state {
        AgentState::Ready => return None,
        AgentState::Missing => "Install",
        AgentState::Outdated => "Update",
        AgentState::SignedOut => "Sign in",
        AgentState::SigningIn => "Cancel",
    };
    Some(
        Button::new(key, label)
            .variant(Variant::Secondary)
            .disabled(s.onboarding.working.is_some() || (row.state == AgentState::SigningIn && row.account.is_none()))
            .on_press(move |s: &mut State, _: &mut Tx| s.onboarding_act(provider))
            .build(look)
            .min_w(84.0),
    )
}

fn agent_row(s: &State, look: Look, agent: &AgentRow, last: bool) -> El {
    let t = look.t;
    let muted = agent.state == AgentState::Missing;
    let words = detail(s, agent);
    let mark = el()
        .size(36.0, 36.0)
        .center()
        .radius(RADIUS_CONTROL)
        .border(1.0, t.line)
        .fill(t.inset)
        .opacity(if muted { 0.6 } else { 1.0 })
        .child(logo(agent.provider, 20.0, t.ink));
    let lines = col()
        .grow(1.0)
        .min_w(0.0)
        .child(
            text(provider_name(agent.provider))
                .font(look.ui(weight(TEXT_15, SEMIBOLD)))
                .color(if muted { t.ink2 } else { t.ink })
                .nowrap()
                .truncate(),
        )
        .child(
            text(words)
                .role("status")
                .font(look.ui(weight(TEXT_13, REGULAR)))
                .color(if muted { t.ink3 } else { t.ink2 })
                .nowrap()
                .truncate(),
        );
    let ready = (agent.state == AgentState::Ready).then(|| {
        row()
            .gap(6.0)
            .center_y()
            .child(icons::glyph(&icons::CHECKMARK_CIRCLE_02, IconSize::S16, t.ink))
            .child(text("Ready").font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
    });
    let line = row()
        .key(format!("onboarding/agent/{}", agent.provider))
        .w_full()
        .px(16.0)
        .py(16.0)
        .gap(12.0)
        .center_y()
        .child(mark)
        .child(lines)
        .children(ready)
        .children(action(s, look, agent));
    if last { line } else { line.border_sides([0.0, 0.0, 1.0, 0.0], t.line) }
}

/// Step 1.
pub fn view(s: &State, look: Look) -> El {
    let t = look.t;
    let rows = &s.onboarding.rows;
    let list = col()
        .key("onboarding/agents")
        .w_full()
        .radius(RADIUS_CARD)
        .clip_rounded(RADIUS_CARD)
        .border(1.0, t.line)
        .fill(t.surface)
        .children(rows.iter().enumerate().map(|(i, row)| agent_row(s, look, row, i + 1 == rows.len())));
    let next = match s.onboarding.ready() {
        Some(row) => format!("Continue with {}", provider_name(row.provider)),
        None => "Continue".into(),
    };
    col()
        .w((s.window()[0] - 64.0).min(520.0))
        .gap(28.0)
        .child(sky::header(
            look,
            Step::Agent,
            "Choose your agent",
            &format!("Milagre runs the coding agents you already use, with their own sign-in. We checked {THIS_COMPUTER} for them."),
        ))
        .child(list)
        .children(sky::inline_error(look, s.onboarding.error.as_deref()))
        .child(
            text("Add more accounts or pick an agent per Project later in Settings › Accounts.")
                .font(look.ui(weight(TEXT_13, REGULAR)))
                .color(t.ink3)
                .w_full()
                .wrap(),
        )
        .child(
            row()
                .w_full()
                .center_y()
                .justify_between()
                .child(
                    Button::new("onboarding/later", "Set up later")
                        .variant(Variant::Quiet)
                        .on_press(|s: &mut State, _: &mut Tx| s.onboarding_step(Step::Project))
                        .build(look)
                        .ml(-12.0),
                )
                .child(
                    Button::new("onboarding/continue", next)
                        .on_press(|s: &mut State, _: &mut Tx| s.onboarding_step(Step::Project))
                        .build(look)
                        .child(icons::glyph(&icons::ARROW_RIGHT_02, IconSize::S16, t.on_ink)),
                ),
        )
}
