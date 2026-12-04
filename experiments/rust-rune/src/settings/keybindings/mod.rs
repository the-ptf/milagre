//! Settings › Keybindings (WP-41, `KeybindingsSettings.tsx`): every command with its keys, a search, recording a key
//! with rune-kit's shortcut recorder, conflicts with Replace, unbinding, conditions under Advanced, reset per
//! command and for all. Edits go to the computer's host through [`crate::data::DataSource`]; this computer's land in
//! the window's key router at once.
//!
//! - `logic.rs`: ownership of rules, capture, edits, search and the `when` checks (pure).
//! - `view.rs`: the page.

pub mod logic;
pub mod view;

pub use view::page;

use rune::{Shortcut, TextEdit, Tx};
use rune_kit::ShortcutRecorderState;

use crate::app::State;
use crate::data::{LOCAL, Polled, poll_once};
use crate::logic::keybindings::{KeybindingsState, default_keybindings};
use crate::platform::keys::Keymap;
use logic::{
    Captured, Edit, IS_MAC, Pending, Recording, apply_edit, capture, remove_edit, reset_edit, rule_shortcut, save_edit, shortcut_event,
    when_edit,
};

/// The recorder's key.
pub const RECORDER: &str = "settings/kb/recorder";

/// The page as the window holds it.
#[derive(Clone, Debug)]
pub struct Keys {
    /// The computer edits apply to: [`LOCAL`] or a paired computer's id.
    pub computer: String,
    pub state: KeybindingsState,
    pub read_error: Option<String>,
    pub write_error: Option<String>,
    pub query: TextEdit,
    pub recording: Option<Recording>,
    pub recorder: ShortcutRecorderState,
    pub pending: Option<Pending>,
    /// Conditions are shown and edited while this is on.
    pub advanced: bool,
    /// The condition being edited: its command, rule and text.
    pub when: Option<(String, usize, TextEdit)>,
    pub confirm_reset: bool,
}

impl Default for Keys {
    fn default() -> Self {
        Keys {
            computer: LOCAL.to_string(),
            state: KeybindingsState { rules: default_keybindings(), ..KeybindingsState::default() },
            read_error: None,
            write_error: None,
            query: TextEdit::default(),
            recording: None,
            recorder: ShortcutRecorderState::default(),
            pending: None,
            advanced: false,
            when: None,
            confirm_reset: false,
        }
    }
}

impl Keys {
    /// The key being recorded, while the recorder still listens.
    pub fn recording(&self) -> Option<&Recording> {
        self.recording.as_ref().filter(|_| self.recorder.is_recording())
    }

    /// Stops recording and drops anything waiting on the user.
    pub fn stop(&mut self) {
        self.recorder.cancel();
        self.recording = None;
        self.pending = None;
        self.when = None;
    }
}

fn recorder(s: &mut State) -> &mut ShortcutRecorderState {
    &mut s.settings.keys.recorder
}

impl State {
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

    /// The recorder proposed `shortcut` (`None` for Backspace): save it, ask about it, or take the key off.
    pub fn recorded(&mut self, shortcut: Option<&Shortcut>) {
        let keys = &mut self.settings.keys;
        let Some(recording) = keys.recording.take() else { return };
        let captured = match shortcut {
            Some(shortcut) => capture(&keys.state.rules, &recording, &shortcut_event(shortcut), IS_MAC),
            None if recording.index.is_some() => Captured::Remove,
            None => Captured::Cancel,
        };
        let rules = keys.state.rules.clone();
        match captured {
            Captured::Cancel | Captured::Ignore => {}
            Captured::Remove => {
                if let Some(index) = recording.index {
                    self.apply_keys(remove_edit(&rules, &recording.command, index));
                }
            }
            Captured::Save(key) => self.apply_keys(save_edit(&rules, &recording, &key, &[], IS_MAC)),
            Captured::Ask(pending) => keys.pending = Some(pending),
        }
    }

    /// Replace on a conflict: takes the key from the commands that had it.
    pub fn replace_pending(&mut self) {
        let Some(pending) = self.settings.keys.pending.take() else { return };
        let rules = self.settings.keys.state.rules.clone();
        self.apply_keys(save_edit(&rules, &pending.recording, &pending.key, &pending.conflicts, IS_MAC));
    }

    pub fn remove_key(&mut self, command: &str, index: usize) {
        let rules = self.settings.keys.state.rules.clone();
        self.apply_keys(remove_edit(&rules, command, index));
    }

    pub fn reset_command(&mut self, command: &str) {
        self.apply_keys(reset_edit(command));
    }

    /// Saves the condition being edited, when it reads as one.
    pub fn save_when(&mut self) {
        let Some((command, index, edit)) = self.settings.keys.when.take() else { return };
        if logic::when_check(&edit.text).invalid {
            self.settings.keys.when = Some((command, index, edit));
            return;
        }
        let rules = self.settings.keys.state.rules.clone();
        self.apply_keys(when_edit(&rules, &command, index, &edit.text));
    }

    /// Reset all to defaults, after its confirmation.
    pub fn reset_all_keys(&mut self) {
        let computer = self.settings.keys.computer.clone();
        self.settings.keys.confirm_reset = false;
        let answer = poll_once(self.source.reset_keybindings(computer.as_str().into()));
        self.keys_answer(answer);
    }

    /// Shows the edit at once, then asks the host to write it, command by command.
    pub fn apply_keys(&mut self, edit: Edit) {
        let keys = &mut self.settings.keys;
        keys.state.rules = apply_edit(&keys.state.rules, &edit);
        let computer = keys.computer.clone();
        self.sync_keymap();
        for (command, rules) in edit {
            let answer = poll_once(self.source.set_keybinding_command(computer.as_str().into(), command, rules));
            self.keys_answer(answer);
        }
    }

    fn keys_answer(&mut self, answer: Polled<KeybindingsState>) {
        let keys = &mut self.settings.keys;
        match answer {
            Polled::Ready(Ok(state)) => {
                keys.state = state;
                keys.write_error = None;
            }
            Polled::Ready(Err(error)) => keys.write_error = Some(format!("Couldn't save keybindings: {error}")),
            Polled::Pending(_) => {}
        }
        self.sync_keymap();
    }

    fn sync_keymap(&mut self) {
        if self.settings.keys.computer == LOCAL {
            self.host.keymap = Keymap::new(&self.settings.keys.state.rules);
        }
    }
}
