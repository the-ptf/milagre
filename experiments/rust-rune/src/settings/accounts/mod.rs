//! Settings › Accounts (`AccountsPage.tsx`): the Computer menu, a list of that computer's accounts with Add account,
//! the providers signed in from a terminal and the Usage limits rule, and the detail of what is picked
//! (`accounts/*`).

mod actions;
pub mod add;
pub mod computer;
pub mod detail;
pub mod limits;
pub mod list;
pub mod model;
pub mod parts;
pub mod picker;
pub mod projects;
pub mod rail;
pub mod terminal;
pub mod usage;

#[cfg(test)]
mod tests;

use std::collections::BTreeMap;

use rune::{El, TextEdit, col, row, text};
use serde_json::json;

use super::nav::Section;
use super::rows::{page_title, row_key, select_w};
use super::styles::Styled;
use super::usage::plan::Entry;
use crate::app::State;
use crate::data::LOCAL;
use crate::theme::Look;
use crate::ui::overlay::Layer;
use list::{account_rows, row_key as account_key};
use model::{Scope, Snapshot};

/// What the detail shows.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Pick {
    /// An account, by `<provider>:<id>`.
    Account(String),
    /// A provider signed in from a terminal.
    Terminal(String),
    /// The Usage limits rule.
    Limits,
}

/// What the page shows, read when it opens.
#[derive(Clone, Debug, Default)]
pub struct Model {
    /// The computer whose accounts show: [`LOCAL`] or a paired computer's id.
    pub computer: String,
    pub snapshot: Option<Snapshot>,
    pub error: Option<String>,
    pub pick: Option<Pick>,
    /// The Add account dialog, while it is open.
    pub dialog: Option<add::Add>,
    /// The name being typed for the picked account.
    pub renaming: Option<TextEdit>,
    /// An account change is on its way.
    pub busy: bool,
    /// Check again was pressed and the list is being read.
    pub checking: bool,
    /// The terminal command Copy last copied.
    pub copied: Option<String>,
    /// Sign-in codes being typed, by `<provider>/<account id>`, and why sending one failed.
    pub codes: BTreeMap<String, TextEdit>,
    pub code_errors: BTreeMap<String, String>,
    /// Antigravity's CLI state on the computer (`agent:cli-status`), once read.
    pub antigravity: Option<String>,
    /// Pi's install command was copied; Copy reads Copied from then on (`InstallOffer`).
    pub pi_copied: bool,
    /// `None` until read.
    pub auto_switch: Option<bool>,
    pub resume: Option<bool>,
    pub limits_error: Option<String>,
    pub limits_saving: bool,
    /// The ban-risk question is open.
    pub confirming: bool,
    /// The Projects and Links, once read.
    pub scopes: Option<Vec<Scope>>,
    pub scope_error: Option<String>,
    pub projects_query: TextEdit,
    /// The key of the Project or Link whose account is being saved.
    pub assigning: Option<String>,
    pub assign_error: Option<String>,
    /// The computer's plan usage (`useAccountUsage`), once read.
    pub usage: Option<Vec<Entry>>,
    /// The `accounts:changed` pushes the page was read after.
    pub pushes: u64,
}

impl Model {
    /// What the detail shows: the pick, else the default account of the first provider, as `AccountsBrowser` does. An
    /// account that is gone shows nothing.
    pub fn shown(&self) -> Option<Pick> {
        let snapshot = self.snapshot.as_ref()?;
        let rows = account_rows(snapshot);
        match &self.pick {
            Some(Pick::Account(key)) => {
                rows.iter().any(|row| account_key(row.provider, &row.account.id) == *key).then(|| Pick::Account(key.clone()))
            }
            Some(pick) => Some(pick.clone()),
            None => {
                rows.iter().find(|row| row.is_default).or(rows.first()).map(|row| Pick::Account(account_key(row.provider, &row.account.id)))
            }
        }
    }
}

/// The host said its accounts changed (`onAccountsChanged`): the open page reads them again.
pub fn follow(s: &mut State) -> bool {
    let pushes = s.source.topic("accounts:changed");
    if !s.settings_showing(Section::Accounts) || pushes == s.settings.pages.accounts.pushes {
        return false;
    }
    s.settings.pages.accounts.pushes = pushes;
    s.accounts_list(false);
    s.accounts_read_scopes();
    s.accounts_read_usage(false);
    true
}

/// How often an account signing in is read again until it finishes (`useAccounts`' 1500 ms).
pub const SIGN_IN_POLL: f64 = 1.5;

fn poll_computer(s: &mut State) -> bool {
    if !s.settings_showing(Section::Accounts) {
        return false;
    }
    s.accounts_list(false);
    s.settings.pages.accounts.snapshot.as_ref().is_some_and(Snapshot::signing_in)
}

/// The key a sign-in code is kept under.
pub fn code_key(provider: &str, account: &str) -> String {
    format!("{provider}/{account}")
}

/// Reads the page's data into the window's settings.
pub fn load(s: &mut State) {
    s.settings.pages.accounts = Model { computer: LOCAL.into(), pushes: s.source.topic("accounts:changed"), ..Model::default() };
    s.accounts_read_computer();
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

fn detail_view(s: &State, look: Look) -> El {
    let page = &s.settings.pages.accounts;
    let shown = match page.shown() {
        Some(Pick::Limits) => Some(limits::view(s, look)),
        Some(Pick::Terminal(provider)) => terminal::view(s, look, &provider),
        Some(Pick::Account(key)) => key.split_once(':').and_then(|(provider, id)| detail::view(s, look, provider, id)),
        None => None,
    };
    let body = match (&page.snapshot, shown) {
        (None, _) => Some(text("Checking accounts…").quiet13(look).role("status").padding(24.0)),
        (_, shown) => shown,
    };
    col().key("settings/accounts/detail").grow(1.0).min_w(0.0).children(body)
}

pub fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    let page = &s.settings.pages.accounts;
    add::draw(s, look, layer);
    limits::confirm(s, look, layer);
    let shown = page.shown();
    col()
        .key("settings/accounts")
        .w_full()
        .child(
            row()
                .w_full()
                .min_h(32.0)
                .pr(48.0)
                .gap(16.0)
                .center_y()
                .justify_between()
                .child(page_title(look, "Accounts"))
                .children(computer_menu(s, look, layer)),
        )
        .children(
            page.error
                .as_ref()
                .filter(|_| page.dialog.is_none())
                .map(|error| computer::inline_error(look, error, crate::theme::typography::TEXT_13).w_full().mt(16.0)),
        )
        .child(row().w_full().mt(20.0).child(rail::view(s, look, shown.as_ref())).child(detail_view(s, look)))
}

/// The page as its snapshot scene shows it.
pub fn scene(s: &mut State) {
    crate::settings::scenes::open(s, Section::Accounts);
}

/// A Claude account being added: its sign-in code form open.
pub fn scene_signing_in(s: &mut State) {
    scene(s);
    s.accounts_act("add", "claude", "Personal");
    s.accounts_pick_added("claude", "added-1");
}

/// The Add account dialog.
pub fn scene_add(s: &mut State) {
    scene(s);
    s.settings.pages.accounts.dialog = Some(add::Add { provider: "codex".into(), ..add::Add::default() });
}

/// A provider signed in from a terminal.
pub fn scene_terminal(s: &mut State) {
    scene(s);
    s.settings.pages.accounts.pick = Some(Pick::Terminal("kiro".into()));
}

/// The Usage limits rule with Switch accounts at usage limits on.
pub fn scene_limits(s: &mut State) {
    scene(s);
    s.accounts_set_auto_switch(true);
    s.settings.pages.accounts.pick = Some(Pick::Limits);
}

/// A signed-in account being renamed.
pub fn scene_rename(s: &mut State) {
    scene(s);
    s.settings.pages.accounts.pick = Some(Pick::Account(account_key("codex", "personal")));
    s.settings.pages.accounts.renaming = Some(TextEdit::new("Personal"));
}

/// The page on a paired computer.
pub fn scene_remote(s: &mut State) {
    scene(s);
    s.accounts_choose_computer(crate::data::fixture::HARBOR);
}

/// The page when the computer's accounts couldn't be read.
pub fn scene_error(s: &mut State) {
    let _ = s.settings_call(LOCAL, "fixture:fail", json!(["accounts:list"]));
    scene(s);
}
