//! What the Accounts methods answer (`packages/shared/src/account-model.ts`): a computer's `AccountsSnapshot`, the
//! `ProjectAccountScope`s and a scope's `ProjectAccountsSnapshot`, read from their JSON.

use std::collections::BTreeMap;

use serde_json::Value;

/// `ProviderAccount.state`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum AccountState {
    #[default]
    Unknown,
    Ready,
    SignedOut,
    SigningIn,
    Error,
}

impl AccountState {
    fn read(value: &Value) -> AccountState {
        match value.as_str() {
            Some("ready") => AccountState::Ready,
            Some("signed-out") => AccountState::SignedOut,
            Some("signing-in") => AccountState::SigningIn,
            Some("error") => AccountState::Error,
            _ => AccountState::Unknown,
        }
    }

    /// `statusLabel`.
    pub fn status_label(self) -> &'static str {
        match self {
            AccountState::SigningIn => "Signing in",
            AccountState::Error => "Account error",
            AccountState::Unknown => "Not checked",
            _ => "Not signed in",
        }
    }
}

/// `ProviderAccount`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Account {
    pub id: String,
    pub label: String,
    pub state: AccountState,
    pub email: Option<String>,
    pub plan: Option<String>,
    pub message: Option<String>,
    pub sign_in_url: Option<String>,
    pub missing: bool,
    /// The default account carries a name the user gave it.
    pub renamed: bool,
}

fn text(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_owned)
}

impl Account {
    fn read(value: &Value) -> Option<Account> {
        Some(Account {
            id: text(value, "id")?,
            label: text(value, "label").unwrap_or_default(),
            state: AccountState::read(&value["state"]),
            email: text(value, "email"),
            plan: text(value, "plan"),
            message: text(value, "message"),
            sign_in_url: text(value, "signInUrl"),
            missing: value.get("missing") == Some(&Value::Bool(true)),
            renamed: value.get("renamed") == Some(&Value::Bool(true)),
        })
    }

    /// `account.email || account.label`.
    pub fn name(&self) -> &str {
        self.email.as_deref().unwrap_or(&self.label)
    }
}

fn accounts(value: &Value) -> Vec<Account> {
    value["accounts"].as_array().map(|list| list.iter().filter_map(Account::read).collect()).unwrap_or_default()
}

/// One provider in `AccountsSnapshot`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Group {
    pub provider: String,
    /// `installed !== false`.
    pub installed: bool,
    pub selected_id: String,
    pub accounts: Vec<Account>,
}

/// `AccountsSnapshot`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Snapshot {
    pub providers: Vec<Group>,
}

impl Snapshot {
    pub fn read(value: &Value) -> Snapshot {
        let providers = value["providers"]
            .as_array()
            .map(|list| {
                list.iter()
                    .filter_map(|group| {
                        Some(Group {
                            provider: text(group, "provider")?,
                            installed: group.get("installed") != Some(&Value::Bool(false)),
                            selected_id: text(group, "selectedId").unwrap_or_default(),
                            accounts: accounts(group),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();
        Snapshot { providers }
    }

    /// Whether any account is signing in: the page waits on it.
    pub fn signing_in(&self) -> bool {
        self.providers.iter().any(|group| group.accounts.iter().any(|account| account.state == AccountState::SigningIn))
    }
}

/// `ProjectAccountScope`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Scope {
    pub key: String,
    pub name: String,
    pub link: bool,
    /// Its Projects' names, for the avatar stack.
    pub projects: Vec<String>,
    pub chats_home: bool,
    /// The account each provider uses here, where the scope chose one.
    pub accounts: BTreeMap<String, String>,
    pub cleanup_warnings: BTreeMap<String, String>,
}

fn strings(value: &Value) -> BTreeMap<String, String> {
    value
        .as_object()
        .map(|map| map.iter().filter_map(|(key, value)| Some((key.clone(), value.as_str()?.to_owned()))).collect())
        .unwrap_or_default()
}

impl Scope {
    pub fn read_all(value: &Value) -> Vec<Scope> {
        value
            .as_array()
            .map(|list| {
                list.iter()
                    .filter_map(|scope| {
                        Some(Scope {
                            key: text(scope, "key")?,
                            name: text(scope, "name").unwrap_or_default(),
                            link: scope["kind"] == "link",
                            projects: scope["projects"]
                                .as_array()
                                .map(|projects| projects.iter().filter_map(|project| text(project, "name")).collect())
                                .unwrap_or_default(),
                            chats_home: scope.get("chatsHome") == Some(&Value::Bool(true)),
                            accounts: strings(&scope["accounts"]),
                            cleanup_warnings: strings(&scope["cleanupWarnings"]),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default()
    }
}

/// One provider in `ProjectAccountsSnapshot`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ScopeGroup {
    pub provider: String,
    /// The account the scope chose; `None` follows the computer default.
    pub account_id: Option<String>,
    pub effective_id: String,
    pub default_id: String,
    pub accounts: Vec<Account>,
}

impl ScopeGroup {
    pub fn effective(&self) -> Option<&Account> {
        self.accounts.iter().find(|account| account.id == self.effective_id)
    }

    pub fn default_account(&self) -> Option<&Account> {
        self.accounts.iter().find(|account| account.id == self.default_id)
    }

    /// The chosen account is gone or was removed.
    pub fn missing(&self) -> bool {
        self.account_id.is_some() && self.effective().is_none_or(|account| account.missing)
    }
}

/// `ProjectAccountsSnapshot`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ScopeSnapshot {
    pub scope_key: String,
    pub providers: Vec<ScopeGroup>,
}

impl ScopeSnapshot {
    pub fn read(value: &Value) -> ScopeSnapshot {
        let providers = value["providers"]
            .as_array()
            .map(|list| {
                list.iter()
                    .filter_map(|group| {
                        Some(ScopeGroup {
                            provider: text(group, "provider")?,
                            account_id: text(group, "accountId"),
                            effective_id: text(group, "effectiveId").unwrap_or_default(),
                            default_id: text(group, "defaultId").unwrap_or_default(),
                            accounts: accounts(group),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();
        ScopeSnapshot { scope_key: text(value, "scopeKey").unwrap_or_default(), providers }
    }

    pub fn signing_in(&self) -> bool {
        self.providers.iter().any(|group| group.accounts.iter().any(|account| account.state == AccountState::SigningIn))
    }
}
