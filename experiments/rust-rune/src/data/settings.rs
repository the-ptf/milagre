//! Settings and keybindings as a source keeps them in memory: the desktop's settings object (`AppSettings` in
//! `apps/desktop/app/src/lib/settings.ts`, which the renderer keeps in localStorage) and each computer's
//! keybindings (`keybindings:read`, `:set-command`, `:reset`). The fixture answers from it; the live source keeps the
//! settings that have no daemon method in it.

use std::collections::HashMap;
use std::sync::Mutex;

use serde_json::{Map, Value};

use crate::logic::keybindings::rules::{RuleDraft, with_command_rules};
use crate::logic::keybindings::{KeybindingsState, default_keybindings};

/// The settings object: keys and values as `AppSettings` names them (`theme`, `colorTheme`, `appearance`, ...).
pub type SettingsMap = Map<String, Value>;

/// Where a computer keeps its keybindings, as the host names it.
pub const KEYBINDINGS_PATH: &str = "~/.milagre/keybindings.json";

#[derive(Debug, Default)]
pub struct MemorySettings {
    settings: Mutex<SettingsMap>,
    keys: Mutex<HashMap<String, KeybindingsState>>,
}

fn defaults() -> KeybindingsState {
    KeybindingsState { path: KEYBINDINGS_PATH.into(), rules: default_keybindings(), issues: Vec::new() }
}

impl MemorySettings {
    /// Settings that start as `saved`, as a source that keeps them in a file starts.
    pub fn with_saved(saved: SettingsMap) -> MemorySettings {
        MemorySettings { settings: Mutex::new(saved), keys: Mutex::default() }
    }

    /// The settings saved so far; keys never saved are left out, so a reader uses its defaults.
    pub fn read(&self) -> SettingsMap {
        self.settings.lock().unwrap_or_else(|p| p.into_inner()).clone()
    }

    /// Merges `patch` over the saved settings and answers the whole object.
    pub fn save(&self, patch: SettingsMap) -> SettingsMap {
        let mut settings = self.settings.lock().unwrap_or_else(|p| p.into_inner());
        settings.extend(patch);
        settings.clone()
    }

    /// `keybindings:read` on `computer`: the defaults until something is written.
    pub fn keybindings(&self, computer: &str) -> KeybindingsState {
        self.keys.lock().unwrap_or_else(|p| p.into_inner()).get(computer).cloned().unwrap_or_else(defaults)
    }

    /// `keybindings:set-command [command, rules]`: the command's rules replaced, added last.
    pub fn set_command(&self, computer: &str, command: &str, rules: &[RuleDraft]) -> KeybindingsState {
        let mut keys = self.keys.lock().unwrap_or_else(|p| p.into_inner());
        let state = keys.entry(computer.to_string()).or_insert_with(defaults);
        state.rules = with_command_rules(&state.rules, command, rules);
        state.clone()
    }

    /// `keybindings:reset`: every command back to its defaults.
    pub fn reset(&self, computer: &str) -> KeybindingsState {
        let mut keys = self.keys.lock().unwrap_or_else(|p| p.into_inner());
        keys.insert(computer.to_string(), defaults());
        defaults()
    }

    /// Replaces a computer's keybindings outright, as a fixture with a customised file starts.
    pub fn put_keybindings(&self, computer: &str, state: KeybindingsState) {
        self.keys.lock().unwrap_or_else(|p| p.into_inner()).insert(computer.to_string(), state);
    }
}
