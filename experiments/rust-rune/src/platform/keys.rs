//! The window's key router: the effective keybindings (`logic::keybindings`) as Rune chords, matched against each
//! key the focused element and modals leave (`AppSpec::on_key`), in the window's `when` context.
//!
//! The order is the desktop's: the last rule that matches and applies wins, rules on `mod` also take the other
//! platform modifier at lower priority (`commandForEvent`'s two passes), and a rule with no Cmd, Ctrl, Alt or
//! function key stays off while a field has the keyboard (`shortcutCommand`). The menu bar shows the same chords
//! ([`Keymap::menu_chord`]) and lets this router see its keys first.

use rune::{Chord, KeyEvent, KeyPlatform, Shortcut, Tx};

use super::commands::Command;
use crate::app::State;
use crate::logic::keybindings::{
    ChordBinding, ChordOptions, KeybindingRule, WhenContext, chord_bindings, command_for_chord, default_keybindings,
};

const MAC: bool = cfg!(target_os = "macos");

/// The bindings the window matches, each with its chord parsed once.
#[derive(Clone, Debug)]
pub struct Keymap {
    bindings: Vec<ChordBinding>,
    chords: Vec<Option<Chord>>,
    exact: Vec<ChordBinding>,
}

impl Default for Keymap {
    fn default() -> Self {
        Self::new(&default_keybindings())
    }
}

impl Keymap {
    /// The keymap for a computer's rules (`keybindings:read`).
    pub fn new(rules: &[KeybindingRule]) -> Self {
        let bindings = chord_bindings(rules, MAC, ChordOptions { mod_either: true });
        let chords = bindings.iter().map(|b| Chord::parse(&b.chord).ok()).collect();
        let exact = chord_bindings(rules, MAC, ChordOptions::default());
        Self { bindings, chords, exact }
    }

    /// The command id `pressed` runs in `context`; `pressed` says whether a chord matches the key.
    pub fn command_id(&self, context: &WhenContext, mut pressed: impl FnMut(&Chord) -> bool) -> Option<&str> {
        command_for_chord(&self.bindings, context, |chord| {
            let index = self.bindings.iter().position(|b| b.chord == chord);
            index.and_then(|i| self.chords[i].as_ref()).is_some_and(&mut pressed)
        })
    }

    /// The command `key` runs, matched as Rune matches a chord on this platform with no layout (tests, scripts).
    pub fn command_for(&self, key: &KeyEvent, context: &WhenContext) -> Option<Command> {
        self.command_id(context, |chord| chord.matches_on(key, KeyPlatform::current())).and_then(Command::from_id)
    }

    /// The chord a menu item shows for `command`: its last rule that applies everywhere, else its last rule.
    pub fn menu_chord(&self, command: Command) -> Option<&str> {
        let id = command.id()?;
        let of_command = || self.exact.iter().rev().filter(|b| b.command == id);
        of_command().find(|b| b.when.is_none()).or_else(|| of_command().next()).map(|b| b.chord.as_str())
    }

    /// [`Self::menu_chord`] as a menu key equivalent; `None` when the key is one AppKit can't show.
    pub fn menu_shortcut(&self, command: Command) -> Option<Shortcut> {
        let chord = self.menu_chord(command)?;
        Shortcut::parse_on(&shortcut_name(chord), KeyPlatform::Mac).ok()
    }

    /// How many bindings the window matches.
    pub fn len(&self) -> usize {
        self.bindings.len()
    }

    pub fn is_empty(&self) -> bool {
        self.bindings.is_empty()
    }
}

fn shortcut_name(chord: &str) -> String {
    let (mods, key) = chord.rsplit_once('+').filter(|(_, key)| !key.is_empty()).unwrap_or(("", chord));
    let key = match key {
        "," => "comma",
        "." => "period",
        "[" => "bracketleft",
        "]" => "bracketright",
        "'" => "quote",
        ";" => "semicolon",
        "/" => "slash",
        "\\" => "backslash",
        "`" => "backquote",
        "-" => "minus",
        "=" => "equal",
        other => other,
    };
    if mods.is_empty() { key.to_string() } else { format!("{mods}+{key}") }
}

/// The window's `when` context: what has the keyboard and what is on screen.
pub fn context(s: &State, text_focused: bool) -> WhenContext {
    let mut context = WhenContext::new();
    context.set("isMac", MAC);
    context.set("editableFocus", text_focused);
    context.set("chatView", s.open.is_some() && !s.pull_requests.open && (!s.angelo.open || s.angelo.pane.is_some()));
    context.set("terminalFocus", *s.terminal_open && s.terminals.focused);
    context
}

/// `AppSpec::on_key`: runs the command the key is bound to, if any.
pub fn route(s: &mut State, key: &KeyEvent, tx: &mut Tx) -> bool {
    if crate::onboarding::intro_key(s, key, tx)
        || crate::workspace::chat::find::window_key(s, key, tx)
        || crate::routines::escape_key(s, key, tx)
        || crate::pull_requests::escape_key(s, key, tx)
        || crate::angelo::escape_key(s, key, tx)
        || crate::angelo::row::waiting_key(s, key, tx)
        || (tx.focused().is_none() && (s.composer_btw_escape(key, tx) || s.composer_escape(key, tx)))
    {
        return true;
    }
    let context = context(s, tx.text_focused());
    let command = s.host.keymap.command_id(&context, |chord| chord.matches_tx(key, tx)).and_then(Command::from_id);
    match command {
        Some(Command::OpenOrchestrator) => crate::angelo::quick::shortcut(s, tx),
        Some(command) => {
            s.run_command(command, tx);
            true
        }
        None => false,
    }
}
