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
use std::rc::Rc;

use rune::{Shortcut, TextEdit, Tx};
use rune_kit::ShortcutRecorderState;

use crate::app::State;
use crate::data::LOCAL;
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
    /// The `keybindings:changed` pushes the rules were read after.
    pub pushes: u64,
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
            pushes: 0,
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
    /// The host said its keybindings changed (another window, the phone, a CLI): the rules and the window's keymap
    /// are read again, unless a shortcut is being recorded or saved.
    pub fn follow_keybindings(&mut self) -> bool {
        let pushes = self.source.topic("keybindings:changed");
        let keys = &self.settings.keys;
        if pushes == keys.pushes || keys.recording.is_some() || keys.pending.is_some() {
            return false;
        }
        self.settings.keys.pushes = pushes;
        let computer = self.settings.keys.computer.clone();
        self.read_keybindings(&computer);
        true
    }

    pub fn read_keybindings(&mut self, scope: &str) {
        let keys = &mut self.settings.keys;
        let before = keys.shown().to_string();
        keys.computer = scope.to_string();
        keys.failures.clear();
        keys.read_error = None;
        let shown = keys.shown().to_string();
        if shown != before {
            keys.state = KeybindingsState::default();
        }
        let read = self.source.read_keybindings(shown.as_str().into());
        self.settings_await("keybindings/read", read, move |s, answer| {
            if s.settings.keys.shown() != shown {
                return;
            }
            match answer {
                Ok(state) => s.settings.keys.state = state,
                Err(error) => s.settings.keys.read_error = Some(error.to_string()),
            }
            if shown == LOCAL && s.settings.keys.read_error.is_none() {
                s.host.keymap = Keymap::new(&s.settings.keys.state.rules);
            }
        });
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
        let command = command.to_string();
        self.apply_keys(move |rules| remove_edit(rules, &command, index));
    }

    pub fn reset_command(&mut self, command: &str) {
        let command = command.to_string();
        self.apply_keys(move |_| reset_edit(&command));
    }

    /// Saves the condition typed for `command`'s rule `index`, when it reads as one and differs from `saved`.
    pub fn commit_when(&mut self, command: &str, index: usize, saved: &str) {
        let typed = self.settings.keys.when_draft(command, index, saved).text.clone();
        if logic::when_check(&typed).invalid || typed.trim() == saved {
            return;
        }
        let command = command.to_string();
        self.apply_keys(move |rules| when_edit(rules, &command, index, &typed));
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
        self.settings.keys.failures.clear();
        for id in self.keys_targets() {
            let reset = self.source.reset_keybindings(id.as_str().into());
            self.settings_await(format!("keybindings/reset/{id}"), reset, move |s, answer| s.keys_written(&id, answer));
        }
    }

    /// Makes `edit` of each target's rules: shown at once on the computer shown, then written command by command.
    pub fn apply_keys(&mut self, edit: impl Fn(&[KeybindingRule]) -> Edit + 'static) {
        let edit = Rc::new(edit);
        let shown = self.settings.keys.shown().to_string();
        self.settings.keys.failures.clear();
        for id in self.keys_targets() {
            if id == shown {
                let rules = self.settings.keys.state.rules.clone();
                let changes = edit(&rules);
                self.settings.keys.state.rules = apply_edit(&rules, &changes);
                self.sync_keymap();
                self.write_keys(&id, changes);
                continue;
            }
            let (edit, read) = (edit.clone(), self.source.read_keybindings(id.as_str().into()));
            self.settings_await(format!("keybindings/apply/{id}"), read, move |s, answer| match answer {
                Ok(state) if !state.rules.is_empty() => s.write_keys(&id, edit(&state.rules)),
                Ok(_) => s.keys_failed(&id, "its Milagre has no keybindings yet; update it first."),
                Err(error) => s.keys_failed(&id, &error.to_string()),
            });
        }
    }

    fn write_keys(&mut self, id: &str, changes: Edit) {
        for (command, next) in changes {
            let write = self.source.set_keybinding_command(id.into(), command.clone(), next);
            let target = id.to_string();
            self.settings_await(format!("keybindings/write/{id}/{command}"), write, move |s, answer| s.keys_written(&target, answer));
        }
    }

    fn keys_written(&mut self, id: &str, answer: anyhow::Result<KeybindingsState>) {
        match answer {
            Ok(state) if self.settings.keys.shown() == id => {
                self.settings.keys.state = state;
                self.sync_keymap();
            }
            Ok(_) => {}
            Err(error) => self.keys_failed(id, &error.to_string()),
        }
    }

    fn keys_failed(&mut self, id: &str, why: &str) {
        let line = format!("{}: {why}", self.keys_name(id));
        self.settings.keys.failures.push(line);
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
