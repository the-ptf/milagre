//! The rules behind Settings › Accounts' list and detail (`packages/shared/src/account-list.ts`): how an account is
//! named and described, which providers Milagre manages and which sign in from a terminal, and the Projects an
//! account serves.

use super::model::{Account, AccountState, Group, Scope, Snapshot};
use crate::logic::identity::capabilities::provider_capabilities;
use crate::workspace::chat::composer::catalog::provider_name;

/// `TERMINAL_SIGN_IN`.
pub const TERMINAL_SIGN_IN: [(&str, &str); 6] = [
    ("claude", "claude auth login"),
    ("codex", "codex login"),
    ("kiro", "kiro-cli login"),
    ("grok", "grok login"),
    ("opencode", "opencode auth login"),
    ("pi", "pi auth login"),
];

/// `TERMINAL_SIGN_IN[provider]`.
pub fn terminal_command(provider: &str) -> Option<&'static str> {
    TERMINAL_SIGN_IN.iter().find(|(id, _)| *id == provider).map(|(_, command)| *command)
}

/// `AccountTone`: the status dot's colour.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tone {
    Ready,
    Cli,
    Warning,
    Error,
    Muted,
}

/// `isCliLogin`.
pub fn is_cli_login(provider: &str, id: &str) -> bool {
    id == "default" && (provider == "claude" || provider == "codex")
}

/// `accountName`.
pub fn account_name(provider: &str, account: &Account) -> String {
    if account.renamed {
        return account.label.clone();
    }
    if is_cli_login(provider, &account.id) {
        return "Terminal".into();
    }
    if account.id == "default" && provider == "antigravity" { "Main".into() } else { account.label.clone() }
}

/// `accountTitle`.
pub fn account_title(provider: &str, account: &Account) -> String {
    format!("{} · {}", provider_name(provider), account_name(provider, account))
}

/// `planLabel`.
pub fn plan_label(plan: Option<&str>) -> String {
    let value = plan.map(|plan| plan.replace('_', " ")).unwrap_or_default();
    let value = value.trim();
    let mut chars = value.chars();
    chars.next().map(|first| first.to_uppercase().chain(chars).collect()).unwrap_or_default()
}

/// `accountStatus`.
pub fn account_status(provider: &str, account: &Account, installed: bool) -> (String, Tone) {
    if !installed {
        return ("Not installed".into(), Tone::Muted);
    }
    if account.missing {
        return ("Removed".into(), Tone::Error);
    }
    let plan = plan_label(account.plan.as_deref());
    let with_plan = |label: &str| if plan.is_empty() { label.to_string() } else { format!("{label} · {plan}") };
    match account.state {
        AccountState::SigningIn => ("Signing in…".into(), Tone::Warning),
        AccountState::Ready if is_cli_login(provider, &account.id) => (with_plan("CLI login"), Tone::Cli),
        AccountState::Ready => (with_plan("Signed in"), Tone::Ready),
        AccountState::SignedOut => ("Not signed in".into(), Tone::Warning),
        AccountState::Error => ("Needs attention".into(), Tone::Error),
        AccountState::Unknown => ("Checking…".into(), Tone::Muted),
    }
}

/// `managedProvider`: Milagre keeps its accounts, and it can reach the provider.
pub fn managed_provider(group: &Group) -> bool {
    let capabilities = provider_capabilities(Some(&group.provider));
    capabilities.add_accounts && (group.installed || capabilities.managed_install)
}

/// `AccountRow`.
#[derive(Clone, Debug)]
pub struct Row<'a> {
    pub provider: &'a str,
    pub account: &'a Account,
    pub is_default: bool,
}

/// `accountRows`.
pub fn account_rows(snapshot: &Snapshot) -> Vec<Row<'_>> {
    snapshot
        .providers
        .iter()
        .filter(|group| managed_provider(group))
        .flat_map(|group| {
            group.accounts.iter().map(|account| Row { provider: &group.provider, account, is_default: group.selected_id == account.id })
        })
        .collect()
}

/// `TerminalRow`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TerminalRow {
    pub provider: String,
    pub detail: String,
    pub tone: Tone,
    pub installed: bool,
}

/// `terminalRows`.
pub fn terminal_rows(snapshot: &Snapshot) -> Vec<TerminalRow> {
    snapshot
        .providers
        .iter()
        .filter(|group| !managed_provider(group))
        .map(|group| {
            let account = group.accounts.iter().find(|entry| entry.id == "default").or(group.accounts.first());
            let row =
                |detail: &str, tone, installed| TerminalRow { provider: group.provider.clone(), detail: detail.into(), tone, installed };
            match account {
                Some(account) if group.installed => match account.state {
                    AccountState::Ready => {
                        let detail = account
                            .email
                            .clone()
                            .or_else(|| Some(plan_label(account.plan.as_deref())).filter(|plan| !plan.is_empty()))
                            .unwrap_or_else(|| "Signed in".into());
                        row(&detail, Tone::Ready, true)
                    }
                    AccountState::Unknown => row("Checking…", Tone::Muted, true),
                    _ => row("Not signed in", Tone::Warning, true),
                },
                _ => row("Not installed", Tone::Muted, false),
            }
        })
        .collect()
}

/// `listedTerminalRows`.
pub fn listed_terminal_rows(snapshot: &Snapshot) -> Vec<TerminalRow> {
    terminal_rows(snapshot).into_iter().filter(|row| row.installed).collect()
}

/// `rowKey`.
pub fn row_key(provider: &str, id: &str) -> String {
    format!("{provider}:{id}")
}

/// `ProjectChoice`.
#[derive(Clone, Debug)]
pub struct Choice<'a> {
    pub scope: &'a Scope,
    pub on: bool,
    pub elsewhere: Option<String>,
    pub cli: bool,
}

/// `projectChoices`: the Projects and Links matching `query`, those on this account first, and how many are on.
pub fn project_choices<'a>(
    scopes: &'a [Scope],
    provider: &str,
    account_id: &str,
    snapshot: Option<&Snapshot>,
    query: &str,
) -> (Vec<Choice<'a>>, usize, usize) {
    let group = snapshot.and_then(|snapshot| snapshot.providers.iter().find(|entry| entry.provider == provider));
    let default_id = group.map(|group| group.selected_id.as_str()).filter(|id| !id.is_empty()).unwrap_or("default");
    let label = |id: &str| {
        if is_cli_login(provider, id) {
            return "CLI login".to_string();
        }
        match group.and_then(|group| group.accounts.iter().find(|entry| entry.id == id)) {
            Some(account) => account_title(provider, account),
            None => "Removed account".into(),
        }
    };
    let all: Vec<Choice> = scopes
        .iter()
        .map(|scope| {
            let effective = scope.accounts.get(provider).map(String::as_str).unwrap_or(default_id);
            let on = effective == account_id;
            Choice {
                scope,
                on,
                elsewhere: (!(on || effective == default_id)).then(|| label(effective)),
                cli: !on && is_cli_login(provider, effective),
            }
        })
        .collect();
    let on = all.iter().filter(|choice| choice.on).count();
    let total = all.len();
    let needle = query.trim().to_lowercase();
    let shown: Vec<Choice> =
        all.into_iter().filter(|choice| needle.is_empty() || choice.scope.name.to_lowercase().contains(&needle)).collect();
    let (mut first, rest): (Vec<Choice>, Vec<Choice>) = shown.into_iter().partition(|choice| choice.on);
    first.extend(rest);
    (first, on, total)
}

/// `toggleTarget`: what a click assigns. `None` does nothing (the default account stays on); `Some(None)` follows
/// the computer default.
pub fn toggle_target(choice: &Choice, account_id: &str, default_id: &str) -> Option<Option<String>> {
    if !choice.on {
        return Some((account_id != default_id).then(|| account_id.to_string()));
    }
    if account_id == default_id { None } else { Some(None) }
}

/// `switchOrder`: the providers with more than one signed-in account and those accounts' names, in the order the
/// host switches through them.
pub fn switch_order(snapshot: &Snapshot) -> Vec<(String, Vec<String>)> {
    let ready: Vec<Row> = account_rows(snapshot).into_iter().filter(|row| row.account.state == AccountState::Ready).collect();
    let mut providers: Vec<&str> = Vec::new();
    for row in &ready {
        if !providers.contains(&row.provider) {
            providers.push(row.provider);
        }
    }
    providers
        .into_iter()
        .map(|provider| {
            let names = ready.iter().filter(|row| row.provider == provider).map(|row| account_name(row.provider, row.account)).collect();
            (provider.to_string(), names)
        })
        .filter(|(_, names): &(String, Vec<String>)| names.len() > 1)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn snapshot() -> Snapshot {
        Snapshot::read(&json!({ "providers": [
            { "provider": "codex", "installed": true, "selectedId": "personal", "accounts": [
                { "id": "default", "label": "Connected CLI account", "state": "ready", "plan": "plus", "email": "a@x.dev" },
                { "id": "personal", "label": "Personal", "state": "ready", "plan": "pro" },
                { "id": "work", "label": "Work", "state": "signed-out" },
            ] },
            { "provider": "antigravity", "installed": false, "selectedId": "default", "accounts": [
                { "id": "default", "label": "Default account", "state": "unknown" },
            ] },
            { "provider": "kiro", "installed": true, "selectedId": "default", "accounts": [
                { "id": "default", "label": "Connected CLI account", "state": "ready", "email": "k@x.dev" },
            ] },
            { "provider": "grok", "installed": false, "selectedId": "default", "accounts": [
                { "id": "default", "label": "Connected CLI account", "state": "unknown" },
            ] },
            { "provider": "claude", "installed": false, "selectedId": "default", "accounts": [
                { "id": "default", "label": "Connected CLI account", "state": "unknown" },
            ] },
        ] }))
    }

    #[test]
    fn the_terminals_own_login_reads_as_the_cli_login_with_its_plan() {
        let snapshot = snapshot();
        let accounts = &snapshot.providers[0].accounts;
        assert_eq!(account_title("codex", &accounts[0]), "Codex · Terminal");
        assert_eq!(account_status("codex", &accounts[0], true), ("CLI login · Plus".into(), Tone::Cli));
        assert_eq!(account_status("codex", &accounts[1], true), ("Signed in · Pro".into(), Tone::Ready));
        assert_eq!(account_status("codex", &accounts[2], true), ("Not signed in".into(), Tone::Warning));
        assert_eq!(account_status("codex", &accounts[1], false), ("Not installed".into(), Tone::Muted));
    }

    #[test]
    fn a_renamed_default_keeps_its_name() {
        let mut account = snapshot().providers[0].accounts[0].clone();
        account.renamed = true;
        account.label = "Office".into();
        assert_eq!(account_name("codex", &account), "Office");
        let main = Account { id: "default".into(), label: "Default account".into(), ..Account::default() };
        assert_eq!(account_name("antigravity", &main), "Main");
    }

    #[test]
    fn managed_providers_list_as_accounts_and_the_rest_from_a_terminal() {
        let snapshot = snapshot();
        let rows: Vec<String> = account_rows(&snapshot).iter().map(|row| row_key(row.provider, &row.account.id)).collect();
        assert_eq!(rows, ["codex:default", "codex:personal", "codex:work", "antigravity:default"]);
        assert!(account_rows(&snapshot).iter().any(|row| row.provider == "codex" && row.account.id == "personal" && row.is_default));
        let listed = listed_terminal_rows(&snapshot);
        assert_eq!(listed.iter().map(|row| row.provider.as_str()).collect::<Vec<_>>(), ["kiro"]);
        let all = terminal_rows(&snapshot);
        assert_eq!(all.iter().find(|row| row.provider == "kiro").map(|row| row.detail.as_str()), Some("k@x.dev"));
        assert_eq!(all.iter().find(|row| row.provider == "grok").map(|row| row.detail.as_str()), Some("Not installed"));
    }

    #[test]
    fn projects_on_an_account_come_first() {
        let snapshot = snapshot();
        let scope = |key: &str, name: &str, account: Option<&str>| Scope {
            key: key.into(),
            name: name.into(),
            accounts: account.map(|id| ("codex".to_string(), id.to_string())).into_iter().collect(),
            ..Scope::default()
        };
        let scopes = vec![scope("a", "Alpha", Some("default")), scope("b", "Beta", None), scope("c", "Gamma", Some("work"))];
        let (choices, on, total) = project_choices(&scopes, "codex", "personal", Some(&snapshot), "");
        assert_eq!((on, total), (1, 3));
        assert_eq!(choices.iter().map(|choice| choice.scope.name.as_str()).collect::<Vec<_>>(), ["Beta", "Alpha", "Gamma"]);
        assert!(choices[1].cli);
        assert_eq!(choices[2].elsewhere.as_deref(), Some("Codex · Work"));
        let (found, _, _) = project_choices(&scopes, "codex", "personal", Some(&snapshot), " ga");
        assert_eq!(found.len(), 1);
        assert_eq!(toggle_target(&choices[0], "personal", "personal"), None);
        assert_eq!(toggle_target(&choices[1], "personal", "personal"), Some(None));
        assert_eq!(toggle_target(&choices[1], "personal", "default"), Some(Some("personal".into())));
    }

    #[test]
    fn the_switch_order_lists_providers_with_several_signed_in_accounts() {
        assert_eq!(switch_order(&snapshot()), vec![("codex".to_string(), vec!["Terminal".to_string(), "Personal".to_string()])]);
    }

    #[test]
    fn the_sign_in_commands_match_the_shared_table() {
        let Some(source) = crate::logic::copy::source::shared("account-list.ts") else { return };
        let table = crate::logic::copy::source::string_pairs(&source, "export const TERMINAL_SIGN_IN");
        let ported: Vec<(String, String)> = TERMINAL_SIGN_IN.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect();
        assert_eq!(table, ported);
    }
}
