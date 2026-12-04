//! Settings › Accounts (`AccountsPage.tsx`): the Computer menu, that computer's saved accounts per provider
//! (`AccountsSettings.tsx`), the usage limit switches (`LimitAutoSwitchSetting.tsx`) and the Project account switch
//! (`ProjectAccountsSettings.tsx`).

pub mod computer;
pub mod model;
pub mod project;

#[cfg(test)]
mod tests;

use std::collections::BTreeMap;

use rune::{El, TextEdit, col, row};
use serde_json::{Value, json};

use super::nav::Section;
use super::rows::{choice_group, page_title, row_key, select_w};
use crate::app::State;
use crate::data::LOCAL;
use crate::theme::Look;
use crate::ui::overlay::Layer;
use model::{Scope, ScopeSnapshot, Snapshot};

/// What the page shows, read when it opens.
#[derive(Clone, Debug, Default)]
pub struct Model {
    /// The computer whose accounts show: [`LOCAL`] or a paired computer's id.
    pub computer: String,
    pub snapshot: Option<Snapshot>,
    pub error: Option<String>,
    /// The provider whose Add account form is open.
    pub adding: Option<String>,
    pub label: TextEdit,
    /// Sign-in codes being typed, by `<provider>/<account id>`, and why sending one failed.
    pub codes: BTreeMap<String, TextEdit>,
    pub code_errors: BTreeMap<String, String>,
    /// Antigravity's CLI state on the computer (`agent:cli-status`), once read.
    pub antigravity: Option<String>,
    /// Pi's install command was copied; Copy reads Copied from then on (`InstallOffer`).
    pub pi_copied: bool,
    /// `None` until read.
    pub auto_switch: Option<bool>,
    pub switch_error: Option<String>,
    pub resume: Option<bool>,
    pub resume_error: Option<String>,
    /// The Projects and Links, once read.
    pub scopes: Option<Vec<Scope>>,
    pub scope_error: Option<String>,
    /// The Project or Link the switch shows.
    pub scope: String,
    pub project: Option<ScopeSnapshot>,
    pub project_error: Option<String>,
    /// The `accounts:changed` pushes the page was read after.
    pub pushes: u64,
}

/// The host said its accounts changed (`onAccountsChanged`): the open page reads them again.
pub fn follow(s: &mut State) -> bool {
    let pushes = s.source.topic("accounts:changed");
    if !s.settings_showing(Section::Accounts) || pushes == s.settings.pages.accounts.pushes {
        return false;
    }
    s.settings.pages.accounts.pushes = pushes;
    s.accounts_list(false);
    s.accounts_read_scope();
    true
}

/// How often an account signing in is read again until it finishes (`AccountsSettings`' 1500 ms).
pub const SIGN_IN_POLL: f64 = 1.5;

fn poll_computer(s: &mut State) -> bool {
    if !s.settings_showing(Section::Accounts) {
        return false;
    }
    s.accounts_list(false);
    s.settings.pages.accounts.snapshot.as_ref().is_some_and(Snapshot::signing_in)
}

fn poll_project(s: &mut State) -> bool {
    if !s.settings_showing(Section::Accounts) {
        return false;
    }
    s.accounts_read_scope();
    s.settings.pages.accounts.project.as_ref().is_some_and(ScopeSnapshot::signing_in)
}

/// The key a sign-in code is kept under.
pub fn code_key(provider: &str, account: &str) -> String {
    format!("{provider}/{account}")
}

/// Reads the page's data into the window's settings.
pub fn load(s: &mut State) {
    let open = s.model.chat.key.split('#').next().unwrap_or_default().to_string();
    s.settings.pages.accounts = Model { computer: LOCAL.into(), pushes: s.source.topic("accounts:changed"), ..Model::default() };
    s.accounts_read_computer();
    s.accounts_read_scopes(&open);
}

fn computer_menu(s: &State, look: Look, layer: &mut Layer) -> Option<El> {
    let computers = s.settings_computers();
    if computers.is_empty() {
        return None;
    }
    let this_mac = s.settings_this_mac();
    let mut ids = vec![LOCAL.to_string()];
    let mut labels = vec![if this_mac.is_empty() { "This computer".to_string() } else { this_mac }];
    for (id, name, online) in computers {
        ids.push(id);
        labels.push(if online { name } else { format!("{name} · Offline") });
    }
    let selected = ids.iter().position(|id| *id == s.settings.pages.accounts.computer).unwrap_or(0);
    let refs: Vec<&str> = labels.iter().map(String::as_str).collect();
    let menu = select_w(look, s, "settings/accounts/computer", "Computer", &refs, selected, 200.0, layer, move |s, i, _| {
        s.accounts_choose_computer(&ids[i]);
    });
    Some(row().key(row_key("Computer")).child(menu))
}

pub fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    col()
        .key("settings/accounts")
        .w_full()
        .child(
            row()
                .w_full()
                .gap(16.0)
                .center_y()
                .justify_between()
                .child(page_title(look, "Accounts"))
                .children(computer_menu(s, look, layer)),
        )
        .child(computer::view(s, look))
        .children(project::limits(s, look))
        .child(choice_group(look, s, "Per Project", project::view(s, look, layer)))
}

/// The page as its snapshot scene shows it.
pub fn scene(s: &mut State) {
    s.open_settings(Some(Section::Accounts));
    s.settings.query.focused = false;
}

/// The page with an account being added: its sign-in code form open, and the Add account form for Codex.
pub fn scene_signing_in(s: &mut State) {
    scene(s);
    s.accounts_act("add", "claude", "Personal");
    s.settings.pages.accounts.adding = Some("codex".into());
}

/// The page on a paired computer.
pub fn scene_remote(s: &mut State) {
    scene(s);
    s.accounts_choose_computer(crate::data::fixture::HARBOR);
}

/// The page with the Project account switch on a Link whose choice was removed.
pub fn scene_project(s: &mut State) {
    scene(s);
    let _ = s.settings_call(LOCAL, "accounts:assign", json!(["link:web", "claude", "gone"]));
    s.accounts_set_scope("link:web");
}

/// The page when the computer's accounts couldn't be read.
pub fn scene_error(s: &mut State) {
    let _ = s.settings_call(LOCAL, "fixture:fail", json!(["accounts:list"]));
    scene(s);
}

impl State {
    /// The shown computer's name when it is a paired one.
    pub fn accounts_computer_name(&self) -> Option<String> {
        let id = &self.settings.pages.accounts.computer;
        self.settings_computers().into_iter().find(|(c, _, _)| c == id).map(|(_, name, _)| name)
    }

    fn accounts_online(&self) -> bool {
        let id = &self.settings.pages.accounts.computer;
        id == LOCAL || self.settings_computers().iter().any(|(c, _, online)| c == id && *online)
    }

    /// Reads the shown computer's accounts, its Antigravity CLI and its usage limit switches.
    pub fn accounts_read_computer(&mut self) {
        if self.accounts_online() {
            self.accounts_list(false);
        }
        self.accounts_request("accounts/cli", "agent:cli-status", json!([]), |page, answer| {
            page.antigravity = answer.ok().and_then(|all| all["antigravity"]["state"].as_str().map(str::to_owned));
        });
        self.accounts_request("accounts/switch", "limits:auto-switch:read", json!([]), |page, answer| {
            page.auto_switch = Some(answer.is_ok_and(|value| value["autoSwitch"] == true));
        });
        self.accounts_request("accounts/resume", "limits:resume-at-reset:read", json!([]), |page, answer| {
            page.resume = answer.ok().and_then(|value| value["resumeAtReset"].as_bool());
        });
    }

    /// A call on the shown computer whose answer lands only while that computer still shows.
    fn accounts_request(&mut self, slot: &str, method: &str, args: Value, then: impl FnOnce(&mut Model, anyhow::Result<Value>) + 'static) {
        let computer = self.settings.pages.accounts.computer.clone();
        let shown = computer.clone();
        self.settings_request(slot, &computer, method, args, move |s, answer| {
            if s.settings.pages.accounts.computer == shown {
                then(&mut s.settings.pages.accounts, answer);
            }
        });
    }

    /// `listAccounts(refresh)`.
    pub fn accounts_list(&mut self, refresh: bool) {
        let computer = self.settings.pages.accounts.computer.clone();
        self.settings_request("accounts/list", &computer.clone(), "accounts:list", json!([refresh]), move |s, answer| {
            if s.settings.pages.accounts.computer != computer {
                return;
            }
            match answer {
                Ok(value) => s.accounts_snapshot(Snapshot::read(&value)),
                Err(_) => {
                    let name = s.accounts_computer_name();
                    s.settings.pages.accounts.error = Some(match name {
                        Some(name) => format!("Could not load accounts on {name}. Check that it is online, then refresh."),
                        None => "Could not load accounts. Check the computer connection, then refresh.".into(),
                    })
                }
            }
        });
    }

    fn accounts_snapshot(&mut self, snapshot: Snapshot) {
        if snapshot.signing_in() {
            self.timers.every("settings/accounts/signing-in", SIGN_IN_POLL, poll_computer);
        }
        let page = &mut self.settings.pages.accounts;
        page.snapshot = Some(snapshot);
        page.error = None;
    }

    /// Shows `computer`'s accounts and limits; the Project switch stays on this computer.
    pub fn accounts_choose_computer(&mut self, computer: &str) {
        let page = &mut self.settings.pages.accounts;
        page.computer = computer.into();
        page.snapshot = None;
        page.error = None;
        page.adding = None;
        page.label = TextEdit::default();
        page.codes.clear();
        page.code_errors.clear();
        page.antigravity = None;
        page.auto_switch = None;
        page.switch_error = None;
        page.resume = None;
        page.resume_error = None;
        self.accounts_read_computer();
    }

    /// `accountAction`: add, select, login, cancel or remove on the shown computer.
    pub fn accounts_act(&mut self, action: &str, provider: &str, value: &str) {
        let computer = self.settings.pages.accounts.computer.clone();
        self.settings.pages.accounts.error = None;
        let (action, shown) = (action.to_string(), computer.clone());
        let slot = format!("accounts/act/{provider}/{value}");
        self.settings_request(slot, &computer, &format!("accounts:{action}"), json!([provider, value]), move |s, answer| {
            if s.settings.pages.accounts.computer != shown {
                return;
            }
            match answer {
                Ok(answer) => {
                    s.accounts_snapshot(Snapshot::read(&answer));
                    if action == "add" {
                        let page = &mut s.settings.pages.accounts;
                        page.adding = None;
                        page.label = TextEdit::default();
                    }
                }
                Err(error) => s.settings.pages.accounts.error = Some(message(&error, "Could not update this account. Try again.")),
            }
            if shown == LOCAL {
                s.accounts_read_scope();
            }
        });
    }

    /// Sends the sign-in code typed for `account`; `project` when the Project switch's form sent it.
    pub fn accounts_send_code(&mut self, provider: &str, account: &str, project: bool) {
        let key = code_key(provider, account);
        let page = &mut self.settings.pages.accounts;
        let code = page.codes.get(&key).map(|edit| edit.text.clone()).unwrap_or_default();
        if code.trim().is_empty() {
            return;
        }
        page.code_errors.remove(&key);
        let computer = if project { LOCAL.to_string() } else { page.computer.clone() };
        let shown = page.computer.clone();
        let slot = format!("accounts/code/{key}");
        self.settings_request(slot, &computer, "accounts:code", json!([provider, account, code]), move |s, answer| match answer {
            Ok(answer) => {
                let page = &mut s.settings.pages.accounts;
                page.codes.remove(&key);
                if !project && page.computer == shown {
                    page.snapshot = Some(Snapshot::read(&answer));
                }
                s.accounts_read_scope();
            }
            Err(error) => {
                s.settings.pages.accounts.code_errors.insert(key, message(&error, "Could not send the code. Try again."));
            }
        });
    }

    /// `saveLimitAutoSwitch`: shows the change at once and puts it back when the save fails.
    pub fn accounts_set_auto_switch(&mut self, on: bool) {
        let page = &mut self.settings.pages.accounts;
        page.switch_error = None;
        page.auto_switch = Some(on);
        self.accounts_request("accounts/switch", "limits:auto-switch:save", json!([on]), move |page, answer| match answer {
            Ok(value) => page.auto_switch = Some(value["autoSwitch"] == true),
            Err(error) => {
                page.auto_switch = Some(!on);
                page.switch_error = Some(error.to_string());
            }
        });
    }

    /// `saveLimitResumeAtReset`.
    pub fn accounts_set_resume(&mut self, on: bool) {
        self.settings.pages.accounts.resume_error = None;
        self.accounts_request("accounts/resume", "limits:resume-at-reset:save", json!([on]), |page, answer| match answer {
            Ok(value) => page.resume = value["resumeAtReset"].as_bool().or(page.resume),
            Err(error) => page.resume_error = Some(error.to_string()),
        });
    }

    /// `listAccountScopes`, then the switch on `open` when it is one of them, else the first.
    pub fn accounts_read_scopes(&mut self, open: &str) {
        let open = open.to_string();
        self.settings_request("accounts/scopes", LOCAL, "accounts:scopes", json!([]), move |s, answer| match answer {
            Ok(value) => {
                let scopes = Scope::read_all(&value);
                let scope =
                    scopes.iter().find(|scope| scope.key == open).or(scopes.first()).map(|scope| scope.key.clone()).unwrap_or_default();
                let page = &mut s.settings.pages.accounts;
                page.scopes = Some(scopes);
                page.scope_error = None;
                s.accounts_set_scope(&scope);
            }
            Err(error) => s.settings.pages.accounts.scope_error = Some(error.to_string()),
        });
    }

    /// Shows the Project or Link `key` in the switch.
    pub fn accounts_set_scope(&mut self, key: &str) {
        let page = &mut self.settings.pages.accounts;
        page.scope = key.into();
        page.project = None;
        page.project_error = None;
        self.accounts_read_scope();
    }

    /// `getProjectAccounts` for the switch's scope.
    pub fn accounts_read_scope(&mut self) {
        let scope = self.settings.pages.accounts.scope.clone();
        if scope.is_empty() {
            return;
        }
        let shown = scope.clone();
        self.settings_request("accounts/scope", LOCAL, "accounts:scope", json!([scope, false]), move |s, answer| {
            let page = &mut s.settings.pages.accounts;
            if page.scope != shown {
                return;
            }
            match answer {
                Ok(value) => {
                    page.project = Some(ScopeSnapshot::read(&value)).filter(|snapshot| snapshot.scope_key == shown);
                    page.project_error = None;
                    if page.project.as_ref().is_some_and(ScopeSnapshot::signing_in) {
                        s.timers.every("settings/accounts/project-signing-in", SIGN_IN_POLL, poll_project);
                    }
                }
                Err(error) => page.project_error = Some(error.to_string()),
            }
        });
    }

    /// `assignProjectAccount`: `None` follows the computer default.
    pub fn accounts_assign(&mut self, provider: &str, account: Option<String>) {
        let scope = self.settings.pages.accounts.scope.clone();
        let account = account.map_or(Value::Null, Value::from);
        let slot = format!("accounts/assign/{provider}");
        self.settings_request(slot, LOCAL, "accounts:assign", json!([scope, provider, account]), |s, answer| match answer {
            Ok(_) => s.accounts_read_scope(),
            Err(error) => s.settings.pages.accounts.project_error = Some(error.to_string()),
        });
    }

    /// Re-authenticate from the Project switch: signs the scope's account in on this computer.
    pub fn accounts_project_login(&mut self, provider: &str, account: &str) {
        let slot = format!("accounts/login/{provider}/{account}");
        self.settings_request(slot, LOCAL, "accounts:login", json!([provider, account]), |s, answer| match answer {
            Ok(answer) => {
                if s.settings.pages.accounts.computer == LOCAL {
                    s.settings.pages.accounts.snapshot = Some(Snapshot::read(&answer));
                }
                s.accounts_read_scope();
            }
            Err(error) => s.settings.pages.accounts.project_error = Some(error.to_string()),
        });
    }
}

fn message(error: &anyhow::Error, fallback: &str) -> String {
    let text = error.to_string();
    if text.trim().is_empty() { fallback.into() } else { text }
}
