//! The effective table as framework-neutral key bindings: a chord string, the command id it runs and the condition it
//! runs under. Nothing is registered here; the window's key router owns that.
//!
//! The mapping:
//! - A key string becomes a chord with its platform modifiers spelled out, in the order ctrl, alt, shift, super:
//!   `mod+shift+d` is `shift+super+d` on a Mac and `ctrl+shift+d` elsewhere, `cmd` is `super` everywhere,
//!   `mod+alt+arrowleft` is `alt+super+left`, the plus key is `plus`. The grammar is Rune's `Chord` string (checked
//!   against its parser in the tests): `super` is ⌘ on a Mac and the logo key elsewhere, `ctrl` is the Control key.
//! - A rule's `when` stays a [`WhenNode`]; [`ChordBinding::applies`] evaluates it against the window's
//!   [`WhenContext`], so a name the context does not hold is false.
//! - The desktop's `shortcutCommand` gate: a command whose last rule has no Cmd, Ctrl, Alt or function key never runs
//!   while a field has the keyboard (`editableFocus` in the context). [`ChordBinding::typing_gate`] carries it.
//! - Order is precedence: the last binding that matches the pressed chord and applies wins, as in the TS's "last
//!   matching rule wins". [`command_for_chord`] walks the list that way.
//! - `mod_either` (the window's habit of letting `mod` be Cmd or Ctrl on any platform): for each `mod` rule an extra
//!   binding with the other modifier is emitted, all of them before the exact bindings, so an exact rule for that key
//!   always beats them, as in `commandForEvent`'s two passes.
//!
//! The key router has two ways in. With a DOM-shaped [`super::KeyEvent`] built from the platform event, it calls
//! [`super::rules::shortcut_command`], the TypeScript's own matching. With chords (menus, key equivalents, a chord
//! matcher), it parses each [`ChordBinding::chord`] once and asks [`command_for_chord`] which command a press runs.

use super::keys::{KeyShortcut, has_command_modifier, resolved_meta_ctrl};
use super::rules::{CompiledRule, KeybindingRule, compile_rules};
use super::when::{WhenContext, WhenNode, evaluate_when};
use std::collections::HashMap;

/// One key binding: a chord, its command and when it runs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChordBinding {
    /// The chord, e.g. `shift+super+d`.
    pub chord: String,
    /// The command id, e.g. `changes.toggle`.
    pub command: String,
    /// The rule's `when`, or `None` for a binding that applies everywhere.
    pub when: Option<WhenNode>,
    /// Whether the binding stays off while a field has the keyboard (`editableFocus`).
    pub typing_gate: bool,
}

impl ChordBinding {
    /// Whether the binding runs in `context`: its `when` holds and, for a gated binding, no field has the keyboard.
    pub fn applies(&self, context: &WhenContext) -> bool {
        self.when.as_ref().is_none_or(|when| evaluate_when(when, context)) && !(self.typing_gate && context.is_true("editableFocus"))
    }
}

#[derive(Debug, Clone, Copy, Default)]
pub struct ChordOptions {
    /// Also bind `mod` rules to the other platform modifier (Ctrl on a Mac, Super elsewhere), at lower priority.
    pub mod_either: bool,
}

fn chord_key(key: &str) -> &str {
    match key {
        "arrowleft" => "left",
        "arrowright" => "right",
        "arrowup" => "up",
        "arrowdown" => "down",
        "+" => "plus",
        other => other,
    }
}

/// The chord for a shortcut on a platform, modifiers in the order ctrl, alt, shift, super.
pub fn chord_for(shortcut: &KeyShortcut, mac: bool) -> String {
    let (meta, ctrl) = resolved_meta_ctrl(shortcut, mac);
    chord_from(meta, ctrl, shortcut)
}

fn chord_from(meta: bool, ctrl: bool, shortcut: &KeyShortcut) -> String {
    let mut parts: Vec<&str> = Vec::new();
    if ctrl {
        parts.push("ctrl");
    }
    if shortcut.alt {
        parts.push("alt");
    }
    if shortcut.shift {
        parts.push("shift");
    }
    if meta {
        parts.push("super");
    }
    parts.push(chord_key(&shortcut.key));
    parts.join("+")
}

fn binding(rule: &CompiledRule, chord: String, gated: &HashMap<&str, bool>) -> ChordBinding {
    ChordBinding { chord, command: rule.rule.command.clone(), when: rule.when_tree.clone(), typing_gate: gated[rule.rule.command.as_str()] }
}

/// The effective table as chord bindings, in precedence order (later wins). Rules whose key or `when` does not parse
/// are left out, as `compile_rules` does.
pub fn chord_bindings(rules: &[KeybindingRule], mac: bool, options: ChordOptions) -> Vec<ChordBinding> {
    let compiled = compile_rules(rules);
    let mut gated: HashMap<&str, bool> = HashMap::new();
    for rule in &compiled {
        gated.insert(rule.rule.command.as_str(), !has_command_modifier(&rule.rule.key));
    }
    let mut out = Vec::new();
    if options.mod_either {
        for rule in &compiled {
            let shortcut = &rule.shortcut;
            if shortcut.mod_key && !shortcut.meta && !shortcut.ctrl {
                out.push(binding(rule, chord_from(!mac, mac, shortcut), &gated));
            }
        }
    }
    for rule in &compiled {
        out.push(binding(rule, chord_for(&rule.shortcut, mac), &gated));
    }
    out
}

/// Just the `(chord, command id)` pairs of [`chord_bindings`], for a caller that checks conditions itself.
pub fn chord_pairs(rules: &[KeybindingRule], mac: bool, options: ChordOptions) -> Vec<(String, String)> {
    chord_bindings(rules, mac, options).into_iter().map(|b| (b.chord, b.command)).collect()
}

/// The command a press runs: the last binding whose chord `pressed` accepts and that applies in `context`.
pub fn command_for_chord<'a>(
    bindings: &'a [ChordBinding],
    context: &WhenContext,
    mut pressed: impl FnMut(&str) -> bool,
) -> Option<&'a str> {
    bindings.iter().rev().find(|binding| binding.applies(context) && pressed(&binding.chord)).map(|binding| binding.command.as_str())
}
