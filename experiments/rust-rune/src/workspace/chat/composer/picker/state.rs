//! The picker's own state: the tab it shows, its search, the row the keys reached and the effort previewed on it, the
//! starred models, what the computer says about each CLI, and the account chip's Project accounts.

use std::collections::BTreeMap;

use rune::TextEdit;

use super::cli::Statuses;
use crate::settings::accounts::model::ScopeSnapshot;

/// The footer's account chip: the Project's accounts on its computer (`accounts:scope`).
#[derive(Clone, Debug, Default)]
pub struct Accounts {
    pub computer: String,
    pub scope: String,
    pub snapshot: Option<ScopeSnapshot>,
    pub warnings: BTreeMap<String, String>,
    pub error: Option<String>,
    pub busy: bool,
}

#[derive(Clone, Debug, Default)]
pub struct PickerState {
    pub provider: Option<&'static str>,
    pub favorites: bool,
    pub adding: bool,
    pub search: TextEdit,
    pub active: Option<String>,
    pub preview: Option<(String, &'static str)>,
    pub peek: Option<(String, usize)>,
    pub permissions: bool,
    pub accounts_menu: bool,
    pub pins: Vec<String>,
    pub cli: Option<Statuses>,
    pub updating: Option<&'static str>,
    pub copied: bool,
    pub accounts: Accounts,
}
