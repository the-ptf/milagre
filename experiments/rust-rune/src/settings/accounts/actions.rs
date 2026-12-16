//! What Settings › Accounts does to the host (`accounts/use-accounts.ts`, `AccountsPage.tsx`): reads of the shown
//! computer, account changes, renaming, sign-in codes, the usage limit switches and a Project's account.

use rune::{TextEdit, Tx};
use serde_json::{Value, json};

use super::add::{self, Add};
use super::list::{managed_provider, row_key};
use super::model::{Scope, Snapshot};
use super::{Model, Pick, SIGN_IN_POLL, code_key, poll_computer};
use crate::app::State;
use crate::data::LOCAL;
use crate::settings::nav::Section;
use crate::settings::usage::plan;

fn message(error: &anyhow::Error, fallback: &str) -> String {
    let text = error.to_string();
    if text.trim().is_empty() { fallback.into() } else { text }
}

const LOAD_FAILED: &str = "Could not load accounts. Check the computer connection, then refresh.";

impl State {
    /// The shown computer's name when it is a paired one.
    pub fn accounts_computer_name(&self) -> Option<String> {
        let id = &self.settings.pages.accounts.computer;
        self.settings_computers().into_iter().find(|(c, _, _)| c == id).map(|(_, name, _)| name)
    }

    /// How the page names the shown computer: a paired one's name, else this one's.
    pub fn accounts_computer_label(&self) -> String {
        self.accounts_computer_name().unwrap_or_else(|| {
            let this = self.settings_this_mac();
            if this.is_empty() { "this computer".into() } else { this }
        })
    }

    fn accounts_online(&self) -> bool {
        let id = &self.settings.pages.accounts.computer;
        id == LOCAL || self.settings_computers().iter().any(|(c, _, online)| c == id && *online)
    }

    /// Reads the shown computer's accounts, its Antigravity CLI, usage, Projects and usage limit switches.
    pub fn accounts_read_computer(&mut self) {
        if self.accounts_online() {
            self.accounts_read(false, true);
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
        self.accounts_read_scopes();
        self.accounts_read_usage(false);
    }

    /// The window came back to the front while Accounts shows: the saved list again, then the default accounts
    /// rechecked (`openAccounts`).
    pub fn accounts_focused(&mut self) {
        if self.settings_showing(Section::Accounts) && self.accounts_online() {
            self.accounts_read(false, true);
        }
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
        self.accounts_read(refresh, false);
    }

    fn accounts_read(&mut self, refresh: bool, terminal: bool) {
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
                        None => LOAD_FAILED.into(),
                    })
                }
            }
            if terminal {
                s.accounts_recheck_terminal();
            }
        });
    }

    fn accounts_recheck_terminal(&mut self) {
        let computer = self.settings.pages.accounts.computer.clone();
        let shown = computer.clone();
        self.settings_request("accounts/terminal", &computer, "accounts:list", json!(["terminal"]), move |s, answer| {
            if let (Ok(value), true) = (answer, s.settings.pages.accounts.computer == shown) {
                s.accounts_snapshot(Snapshot::read(&value));
            }
        });
    }

    /// Check again: the list read again, fresh.
    pub fn accounts_check(&mut self) {
        let computer = self.settings.pages.accounts.computer.clone();
        self.settings.pages.accounts.checking = true;
        self.settings_request("accounts/check", &computer.clone(), "accounts:list", json!([true]), move |s, answer| {
            let page = &mut s.settings.pages.accounts;
            page.checking = false;
            if page.computer != computer {
                return;
            }
            match answer {
                Ok(value) => s.accounts_snapshot(Snapshot::read(&value)),
                Err(_) => s.settings.pages.accounts.error = Some(LOAD_FAILED.into()),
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

    /// Shows `computer`'s accounts and limits.
    pub fn accounts_choose_computer(&mut self, computer: &str) {
        self.settings.pages.accounts = Model { computer: computer.into(), pushes: self.settings.pages.accounts.pushes, ..Model::default() };
        self.accounts_read_computer();
    }

    /// Picks what the detail shows.
    pub fn accounts_pick(&mut self, pick: Pick) {
        let page = &mut self.settings.pages.accounts;
        if page.shown().as_ref() != Some(&pick) {
            page.renaming = None;
            page.projects_query = TextEdit::default();
            page.assign_error = None;
        }
        page.pick = Some(pick);
    }

    /// Picks the account `id` of `provider`.
    pub fn accounts_pick_added(&mut self, provider: &str, id: &str) {
        self.accounts_pick(Pick::Account(row_key(provider, id)));
    }

    /// Opens the Add account dialog on the first provider Milagre can add to.
    pub fn accounts_open_dialog(&mut self, tx: &mut Tx) {
        let page = &mut self.settings.pages.accounts;
        let Some(snapshot) = page.snapshot.as_ref() else { return };
        let provider = snapshot
            .providers
            .iter()
            .find(|group| managed_provider(group) && group.installed)
            .or(snapshot.providers.first())
            .map(|group| group.provider.clone())
            .unwrap_or_default();
        page.error = None;
        page.dialog = Some(Add { provider, ..Add::default() });
        tx.focus(add::NAME, false);
    }

    /// Continue to sign in: adds the account the dialog names.
    pub fn accounts_submit_add(&mut self) {
        let page = &self.settings.pages.accounts;
        let Some(add) = &page.dialog else { return };
        let ready = page.snapshot.as_ref().is_some_and(|snapshot| {
            snapshot.providers.iter().any(|group| group.provider == add.provider && managed_provider(group) && group.installed)
        });
        let label: String = add.label.text.trim().chars().take(80).collect();
        if page.busy || !ready || label.is_empty() {
            return;
        }
        let provider = add.provider.clone();
        self.accounts_act("add", &provider, &label);
    }

    /// `accountAction`: add, select, login, cancel or remove on the shown computer. A new account is picked.
    pub fn accounts_act(&mut self, action: &str, provider: &str, value: &str) {
        let before: Vec<String> = self
            .settings
            .pages
            .accounts
            .snapshot
            .as_ref()
            .and_then(|snapshot| snapshot.providers.iter().find(|group| group.provider == provider))
            .map(|group| group.accounts.iter().map(|account| account.id.clone()).collect())
            .unwrap_or_default();
        let page = &mut self.settings.pages.accounts;
        page.error = None;
        page.busy = true;
        let computer = page.computer.clone();
        let (action, shown, provider_id) = (action.to_string(), computer.clone(), provider.to_string());
        let slot = format!("accounts/act/{provider}/{value}");
        self.settings_request(slot, &computer, &format!("accounts:{action}"), json!([provider, value]), move |s, answer| {
            if s.settings.pages.accounts.computer != shown {
                return;
            }
            s.settings.pages.accounts.busy = false;
            match answer {
                Ok(answer) => {
                    let snapshot = Snapshot::read(&answer);
                    let added = (action == "add")
                        .then(|| {
                            snapshot
                                .providers
                                .iter()
                                .find(|group| group.provider == provider_id)
                                .and_then(|group| group.accounts.iter().find(|account| !before.contains(&account.id)))
                                .map(|account| account.id.clone())
                        })
                        .flatten();
                    s.accounts_snapshot(snapshot);
                    if action == "add" {
                        s.settings.pages.accounts.dialog = None;
                    }
                    if let Some(id) = added {
                        s.accounts_pick_added(&provider_id, &id);
                    }
                }
                Err(error) => s.settings.pages.accounts.error = Some(message(&error, "Could not update this account. Try again.")),
            }
            s.accounts_read_scopes();
        });
    }

    /// Starts renaming the picked account: its name becomes a field.
    pub fn accounts_start_rename(&mut self, name: &str, tx: &mut Tx) {
        let mut edit = TextEdit::new(name.to_string());
        edit.anchor = 0;
        edit.focus = edit.text.len();
        self.settings.pages.accounts.renaming = Some(edit);
        tx.focus(super::detail::RENAME, false);
    }

    /// Enter or a click away: renames the picked account unless nothing changed. An empty name takes the built-in
    /// one back.
    pub fn accounts_commit_rename(&mut self) {
        let page = &mut self.settings.pages.accounts;
        let Some(edit) = page.renaming.take() else { return };
        let Some(Pick::Account(key)) = page.shown() else { return };
        let Some((provider, id)) = key.split_once(':') else { return };
        let Some(account) = page
            .snapshot
            .as_ref()
            .and_then(|snapshot| snapshot.providers.iter().find(|group| group.provider == provider))
            .and_then(|group| group.accounts.iter().find(|account| account.id == id))
        else {
            return;
        };
        let next: String = edit.text.trim().chars().take(80).collect();
        if next == super::list::account_name(provider, account) || (next.is_empty() && !account.renamed) {
            return;
        }
        let (provider, id) = (provider.to_string(), id.to_string());
        self.accounts_rename(&provider, &id, &next);
    }

    /// `renameAccount`.
    pub fn accounts_rename(&mut self, provider: &str, id: &str, label: &str) {
        let page = &mut self.settings.pages.accounts;
        page.error = None;
        page.busy = true;
        let computer = page.computer.clone();
        let shown = computer.clone();
        let slot = format!("accounts/rename/{provider}/{id}");
        self.settings_request(slot, &computer, "accounts:rename", json!([provider, id, label]), move |s, answer| {
            if s.settings.pages.accounts.computer != shown {
                return;
            }
            s.settings.pages.accounts.busy = false;
            match answer {
                Ok(answer) => s.accounts_snapshot(Snapshot::read(&answer)),
                Err(error) => s.settings.pages.accounts.error = Some(message(&error, "Could not update this account. Try again.")),
            }
            s.accounts_read_scopes();
        });
    }

    /// Sends the sign-in code typed for `account`.
    pub fn accounts_send_code(&mut self, provider: &str, account: &str) {
        let key = code_key(provider, account);
        let page = &mut self.settings.pages.accounts;
        let code = page.codes.get(&key).map(|edit| edit.text.clone()).unwrap_or_default();
        if code.trim().is_empty() {
            return;
        }
        page.code_errors.remove(&key);
        let computer = page.computer.clone();
        let slot = format!("accounts/code/{key}");
        let shown = computer.clone();
        self.settings_request(slot, &computer, "accounts:code", json!([provider, account, code]), move |s, answer| match answer {
            Ok(answer) => {
                let page = &mut s.settings.pages.accounts;
                page.codes.remove(&key);
                if page.computer == shown {
                    page.snapshot = Some(Snapshot::read(&answer));
                }
                s.accounts_read_scopes();
            }
            Err(error) => {
                s.settings.pages.accounts.code_errors.insert(key, message(&error, "Could not send the code. Try again."));
            }
        });
    }

    /// `saveLimitAutoSwitch`: saved first, shown once the host answers.
    pub fn accounts_set_auto_switch(&mut self, on: bool) {
        self.accounts_save_limit("accounts/switch", "limits:auto-switch:save", on, |page, value| {
            page.auto_switch = Some(value["autoSwitch"] == true);
        });
    }

    /// `saveLimitResumeAtReset`.
    pub fn accounts_set_resume(&mut self, on: bool) {
        self.accounts_save_limit("accounts/resume", "limits:resume-at-reset:save", on, |page, value| {
            page.resume = value["resumeAtReset"].as_bool().or(page.resume);
        });
    }

    fn accounts_save_limit(&mut self, slot: &str, method: &str, on: bool, keep: fn(&mut Model, Value)) {
        let page = &mut self.settings.pages.accounts;
        if page.limits_saving {
            return;
        }
        page.limits_saving = true;
        page.limits_error = None;
        self.accounts_request(slot, method, json!([on]), move |page, answer| {
            page.limits_saving = false;
            match answer {
                Ok(value) => keep(page, value),
                Err(error) => page.limits_error = Some(format!("Could not save: {error}")),
            }
        });
    }

    /// `listAccountScopes` on the shown computer.
    pub fn accounts_read_scopes(&mut self) {
        self.accounts_request("accounts/scopes", "accounts:scopes", json!([]), |page, answer| match answer {
            Ok(value) => {
                page.scopes = Some(Scope::read_all(&value));
                page.scope_error = None;
            }
            Err(error) => page.scope_error = Some(error.to_string()),
        });
    }

    /// `assignProjectAccount`: `target` of `None` follows the computer default. The answer goes into the list at
    /// once and the list is read again.
    pub fn accounts_assign(&mut self, scope: &str, provider: &str, target: Option<String>) {
        let page = &mut self.settings.pages.accounts;
        page.assigning = Some(scope.into());
        page.assign_error = None;
        let (key, provider_id) = (scope.to_string(), provider.to_string());
        let args = json!([scope, provider, target.map_or(Value::Null, Value::from)]);
        self.accounts_request("accounts/assign", "accounts:assign", args, move |page, answer| {
            page.assigning = None;
            match answer {
                Ok(result) => page.apply_assignment(&key, &provider_id, &result),
                Err(error) => page.assign_error = Some(error.to_string()),
            }
        });
        self.accounts_read_scopes();
    }

    /// `useAccountUsage`: the saved numbers, then a fresh read (`refresh` reads at once).
    pub fn accounts_read_usage(&mut self, refresh: bool) {
        if !refresh {
            self.accounts_request("accounts/usage-cached", "usage:accounts:cached", json!([]), |page, cached| {
                if let (Ok(cached), None) = (cached, &page.usage) {
                    page.usage = Some(plan::read(&cached));
                }
            });
        }
        self.accounts_request("accounts/usage", "usage:accounts:read", json!([]), |page, answer| {
            if let Ok(value) = answer {
                page.usage = Some(plan::read(&value));
            } else if let Some(entries) = page.usage.as_mut() {
                plan::keep_last_known(entries);
            }
        });
    }
}

impl Model {
    /// `applyAccountAssignment`: the account `result` says `provider` now uses on `scope`, and its cleanup warnings.
    pub fn apply_assignment(&mut self, scope: &str, provider: &str, result: &Value) {
        let effective = result["providers"]
            .as_array()
            .and_then(|groups| groups.iter().find(|group| group["provider"] == provider))
            .and_then(|group| group["effectiveId"].as_str().map(str::to_owned));
        let warnings: std::collections::BTreeMap<String, String> = match result["cleanupWarnings"].as_object() {
            Some(map) => map.iter().filter_map(|(key, value)| Some((key.clone(), value.as_str()?.to_owned()))).collect(),
            None => result["cleanupWarning"].as_str().map(|warning| (provider.to_owned(), warning.to_owned())).into_iter().collect(),
        };
        if let Some(found) = self.scopes.as_mut().and_then(|scopes| scopes.iter_mut().find(|found| found.key == scope)) {
            if let Some(effective) = effective {
                found.accounts.insert(provider.to_owned(), effective);
            }
            found.cleanup_warnings = warnings;
        }
    }
}
