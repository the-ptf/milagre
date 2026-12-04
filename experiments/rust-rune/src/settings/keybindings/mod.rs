//! Settings › Keybindings (WP-41, `KeybindingsSettings.tsx`): every command with its keys, a search, Add keybinding,
//! recording a key with rune-kit's shortcut recorder, conflicts with Replace, unbinding, conditions under Advanced,
//! reset per command and for all, on this computer, one paired computer or every online one. Edits go to each
//! computer's host through [`crate::data::DataSource`]; this computer's land in the window's key router at once.
//!
//! - `logic.rs`: ownership of rules, capture, edits, search and the `when` checks (pure).
//! - `view.rs`: the page.

pub mod logic;
pub mod view;

pub use view::page;

use std::collections::HashMap;

use rune::{Shortcut, TextEdit, Tx};
use rune_kit::ShortcutRecorderState;

use crate::app::State;
use crate::data::{LOCAL, Polled, poll_once};
use crate::logic::keybindings::{KeybindingRule, KeybindingsState, default_keybindings};
use crate::platform::keys::Keymap;
use logic::{
    Captured, Edit, IS_MAC, Pending, Recording, apply_edit, capture, remove_edit, reset_edit, rule_shortcut, save_edit, shortcut_event,
    when_edit,
};

/// The recorder's key.
pub const RECORDER: &str = "settings/kb/recorder";
/// Applying to every online computer.
pub const ALL: &str = "all";

/// The page as the window holds it.
#[derive(Clone, Debug)]
pub struct Keys {
    /// Where edits go: [`ALL`], [`LOCAL`] or a paired computer's id.
    pub computer: String,
    /// The rules of the computer shown: this one under [`ALL`].
    pub state: KeybindingsState,
    pub read_error: Option<String>,
    /// "Name: why" for each computer the last edit couldn't be saved on.
    pub failures: Vec<String>,
    pub query: TextEdit,
    pub recording: Option<Recording>,
    pub recorder: ShortcutRecorderState,
    pub pending: Option<Pending>,
    /// Conditions are shown and edited while this is on.
    pub advanced: bool,
    /// The commands whose When fields are open.
    pub when_open: Vec<String>,
    /// Each condition field as typed, by command and rule, with the saved condition the typing started from.
    pub whens: HashMap<(String, usize), (String, TextEdit)>,
    pub confirm_reset: bool,
}

impl Default for Keys {
    fn default() -> Self {
        Keys {
            computer: ALL.to_string(),
            state: KeybindingsState { rules: default_keybindings(), ..KeybindingsState::default() },
            read_error: None,
            failures: Vec::new(),
            query: TextEdit::default(),
            recording: None,
            recorder: ShortcutRecorderState::default(),
            pending: None,
            advanced: false,
            when_open: Vec::new(),
            whens: HashMap::new(),
            confirm_reset: false,
        }
    }
}

impl Keys {
    /// The key being recorded, while the recorder still listens.
    pub fn recording(&self) -> Option<&Recording> {
        self.recording.as_ref().filter(|_| self.recorder.is_recording())
    }

    /// The computer whose rules the page shows.
    pub fn shown(&self) -> &str {
        if self.computer == ALL { LOCAL } else { &self.computer }
    }

    /// Stops recording and drops anything waiting on the user.
    pub fn stop(&mut self) {
        self.recorder.cancel();
        self.recording = None;
        self.pending = None;
    }

    /// The condition field of `command`'s rule `index`: what was typed while it still starts from `saved`, else
    /// `saved`.
    pub fn when_shown(&self, command: &str, index: usize, saved: &str) -> TextEdit {
        match self.whens.get(&(command.to_string(), index)) {
            Some((source, edit)) if source == saved => edit.clone(),
            _ => TextEdit::new(saved),
        }
    }

    fn when_draft(&mut self, command: &str, index: usize, saved: &str) -> &mut TextEdit {
        let entry = self.whens.entry((command.to_string(), index)).or_insert_with(|| (saved.to_string(), TextEdit::new(saved)));
        if entry.0 != saved {
            let focused = entry.1.focused;
            let mut edit = TextEdit::new(saved);
            edit.focused = focused;
            edit.anchor = saved.len();
            edit.focus = saved.len();
            *entry = (saved.to_string(), edit);
        }
        &mut entry.1
    }
}

fn recorder(s: &mut State) -> &mut ShortcutRecorderState {
    &mut s.settings.keys.recorder
}

impl State {
    /// Shows `scope`'s keybindings (this computer's under [`ALL`]), and this computer's in the key router.
    pub fn read_keybindings(&mut self, scope: &str) {
        let keys = &mut self.settings.keys;
        keys.computer = scope.to_string();
        keys.failures.clear();
        let shown = keys.shown().to_string();
        match poll_once(self.source.read_keybindings(shown.as_str().into())) {
            Polled::Ready(Ok(state)) => {
                keys.state = state;
                keys.read_error = None;
            }
            Polled::Ready(Err(error)) => keys.read_error = Some(error.to_string()),
            Polled::Pending(_) => keys.read_error = Some("Reading keybindings…".into()),
        }
        if shown == LOCAL && keys.read_error.is_none() {
            self.host.keymap = Keymap::new(&self.settings.keys.state.rules);
        }
    }

    /// The computers an edit goes to: this one and every online one under [`ALL`].
    pub fn keys_targets(&self) -> Vec<String> {
        let scope = &self.settings.keys.computer;
        if scope != ALL {
            return vec![scope.clone()];
        }
        let online = self.settings_computers().into_iter().filter(|(_, _, online)| *online).map(|(id, _, _)| id);
        std::iter::once(LOCAL.to_string()).chain(online).collect()
    }

    /// A computer's name as the page says it.
    pub fn keys_name(&self, id: &str) -> String {
        if id == LOCAL {
            return super::nav::this_mac_label(&self.settings_this_mac()).replace(" (this Mac)", "");
        }
        self.settings_computers().into_iter().find(|(c, _, _)| c == id).map_or_else(|| "Computer".into(), |(_, name, _)| name)
    }

    /// Starts recording a key for `command`: rule `index`, or a new one.
    pub fn record_key(&mut self, command: &str, index: Option<usize>, tx: &mut Tx) {
        let keys = &mut self.settings.keys;
        let current = index.and_then(|i| logic::own(&keys.state.rules, command).get(i).and_then(|rule| rule_shortcut(&rule.key)));
        keys.pending = None;
        keys.recording = Some(Recording { command: command.to_string(), index });
        keys.recorder = ShortcutRecorderState::new(current);
        keys.recorder.begin();
        tx.focus(RECORDER, true);
    }

    /// Add keybinding: records a new key for `command` and brings its row into view.
    pub fn add_keybinding(&mut self, command: &str, tx: &mut Tx) {
        self.settings.keys.query = TextEdit::default();
        self.record_key(command, None, tx);
        tx.scroll_center(view::row_id(command));
    }

    /// The recorder proposed `shortcut` (`None` for Backspace): save it, ask about it, or take the key off.
    pub fn recorded(&mut self, shortcut: Option<&Shortcut>) {
        let keys = &mut self.settings.keys;
        let Some(recording) = keys.recording.take() else { return };
        let captured = match shortcut {
            Some(shortcut) => capture(&keys.state.rules, &recording, &shortcut_event(shortcut), IS_MAC),
            None if recording.index.is_some() => Captured::Remove,
            None => Captured::Cancel,
        };
        match captured {
            Captured::Cancel | Captured::Ignore => {}
            Captured::Remove => {
                if let Some(index) = recording.index {
                    self.remove_key(&recording.command, index);
                }
            }
            Captured::Save(key) => self.apply_keys(move |rules| save_edit(rules, &recording, &key, &[], IS_MAC)),
            Captured::Ask(pending) => keys.pending = Some(pending),
        }
    }

    /// Replace on a conflict: takes the key from the commands that had it.
    pub fn replace_pending(&mut self) {
        let Some(pending) = self.settings.keys.pending.take() else { return };
        self.apply_keys(move |rules| save_edit(rules, &pending.recording, &pending.key, &pending.conflicts, IS_MAC));
    }

    pub fn remove_key(&mut self, command: &str, index: usize) {
        self.settings.keys.stop();
        self.apply_keys(|rules| remove_edit(rules, command, index));
    }

    pub fn reset_command(&mut self, command: &str) {
        self.apply_keys(|_| reset_edit(command));
    }

    /// Saves the condition typed for `command`'s rule `index`, when it reads as one and differs from `saved`.
    pub fn commit_when(&mut self, command: &str, index: usize, saved: &str) {
        let typed = self.settings.keys.when_draft(command, index, saved).text.clone();
        if logic::when_check(&typed).invalid || typed.trim() == saved {
            return;
        }
        self.apply_keys(|rules| when_edit(rules, command, index, &typed));
    }

    /// Escape in a condition field: back to the saved condition.
    pub fn restore_when(&mut self, command: &str, index: usize, saved: &str) {
        let edit = self.settings.keys.when_draft(command, index, saved);
        let focused = edit.focused;
        *edit = TextEdit::new(saved);
        edit.focused = focused;
    }

    /// Opens or closes `command`'s When fields.
    pub fn toggle_when(&mut self, command: &str) {
        let open = &mut self.settings.keys.when_open;
        match open.iter().position(|c| c == command) {
            Some(at) => {
                open.remove(at);
            }
            None => open.push(command.to_string()),
        }
    }

    /// Reset all to defaults, after its confirmation, on every target.
    pub fn reset_all_keys(&mut self) {
        self.settings.keys.confirm_reset = false;
        let shown = self.settings.keys.shown().to_string();
        let mut failures = Vec::new();
        for id in self.keys_targets() {
            match poll_once(self.source.reset_keybindings(id.as_str().into())) {
                Polled::Ready(Ok(state)) if id == shown => self.settings.keys.state = state,
                Polled::Ready(Err(error)) => failures.push(format!("{}: {error}", self.keys_name(&id))),
                _ => {}
            }
        }
        self.settings.keys.failures = failures;
        self.sync_keymap();
    }

    /// Makes `edit` of each target's rules: shown at once on the computer shown, then written command by command.
    pub fn apply_keys(&mut self, edit: impl Fn(&[KeybindingRule]) -> Edit) {
        let shown = self.settings.keys.shown().to_string();
        let mut failures = Vec::new();
        for id in self.keys_targets() {
            let current = if id == shown {
                Ok(self.settings.keys.state.rules.clone())
            } else {
                match poll_once(self.source.read_keybindings(id.as_str().into())) {
                    Polled::Ready(Ok(state)) if !state.rules.is_empty() => Ok(state.rules),
                    Polled::Ready(Err(error)) => Err(error.to_string()),
                    _ => Err("its Milagre has no keybindings yet; update it first.".to_string()),
                }
            };
            let rules = match current {
                Ok(rules) => rules,
                Err(why) => {
                    failures.push(format!("{}: {why}", self.keys_name(&id)));
                    continue;
                }
            };
            let changes = edit(&rules);
            if id == shown {
                self.settings.keys.state.rules = apply_edit(&rules, &changes);
                self.sync_keymap();
            }
            for (command, next) in changes {
                match poll_once(self.source.set_keybinding_command(id.as_str().into(), command, next)) {
                    Polled::Ready(Ok(state)) if id == shown => self.settings.keys.state = state,
                    Polled::Ready(Err(error)) => failures.push(format!("{}: {error}", self.keys_name(&id))),
                    _ => {}
                }
            }
        }
        self.settings.keys.failures = failures;
        self.sync_keymap();
    }

    /// Open keybindings.json in its default app.
    pub fn open_keybindings_file(&mut self, tx: &mut Tx) {
        let path = &self.settings.keys.state.path;
        let path = match path.strip_prefix("~/") {
            Some(rest) => format!("{}/{rest}", std::env::var("HOME").unwrap_or_default()),
            None => path.clone(),
        };
        if !path.is_empty() {
            let _ = tx.open_url(&format!("file://{path}"));
        }
    }

    fn sync_keymap(&mut self) {
        if self.settings.keys.shown() == LOCAL {
            self.host.keymap = Keymap::new(&self.settings.keys.state.rules);
        }
    }
}
