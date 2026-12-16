//! Cases ported from `keybindings.test.mjs`, plus the shortcut gate, the catalogue, labels, chord output and the
//! rules the TS leaves untested.

use super::catalog::KEYBINDING_COMMANDS;
use super::chords::{ChordOptions, chord_bindings, chord_for, chord_pairs, command_for_chord};
use super::keys::{canonical_key, format_key, has_command_modifier, key_from_event};
use super::rules::*;
use super::when::{WHEN_KEYS, when_names};
use super::*;
use std::collections::HashSet;

fn press(key: &str) -> KeyEvent {
    KeyEvent { key: key.into(), ..Default::default() }
}

fn press_code(key: &str, code: &str) -> KeyEvent {
    KeyEvent { key: key.into(), code: code.into(), ..Default::default() }
}

fn meta(mut e: KeyEvent) -> KeyEvent {
    e.meta_key = true;
    e
}
fn ctrl(mut e: KeyEvent) -> KeyEvent {
    e.ctrl_key = true;
    e
}
fn alt(mut e: KeyEvent) -> KeyEvent {
    e.alt_key = true;
    e
}
fn shift(mut e: KeyEvent) -> KeyEvent {
    e.shift_key = true;
    e
}

fn ctx(names: &[&str]) -> WhenContext {
    names.iter().fold(WhenContext::new(), |c, n| c.with(n))
}

fn sc(key: &str, m: bool, meta: bool, ctrl: bool, alt: bool, shift: bool) -> KeyShortcut {
    KeyShortcut { key: key.into(), mod_key: m, meta, ctrl, alt, shift }
}

#[test]
fn every_command_has_a_unique_id_and_a_key_it_can_read() {
    let ids: Vec<_> = KEYBINDING_COMMANDS.iter().map(|c| c.id).collect();
    assert_eq!(ids.iter().collect::<HashSet<_>>().len(), ids.len());
    for rule in default_keybindings() {
        assert!(parse_key(&rule.key).is_some(), "{}", rule.key);
    }
}

#[test]
fn the_catalogue_matches_the_ts_in_size_order_and_flags() {
    let ids: Vec<_> = KEYBINDING_COMMANDS.iter().map(|c| c.id).filter(|id| !id.starts_with("chat.jump.")).collect();
    assert_eq!(
        ids,
        [
            "commandPalette.toggle",
            "messages.search",
            "chat.new",
            "worktree.new",
            "project.add",
            "settings.open",
            "theme.toggle",
            "sidebar.toggle",
            "canvas.open",
            "usage.open",
            "orchestrator.open",
            "pull-requests.open",
            "chat.parent",
            "chat.find",
            "chat.sendStay",
            "chat.quote",
            "dictation.toggle",
            "changes.toggle",
            "terminal.toggle",
            "terminal.new",
            "artifacts.toggle",
            "browser.toggle",
            "browser.reopenTab",
            "simulator.toggle",
            "simulator.focus",
        ],
        "main's order, without the Chat grid's two commands"
    );
    assert_eq!(KEYBINDING_COMMANDS.len(), 34);
    assert_eq!(KEYBINDING_COMMANDS[0].defaults, &["mod+k"]);
    let jump: Vec<_> = KEYBINDING_COMMANDS.iter().filter(|c| c.id.starts_with("chat.jump.")).collect();
    assert_eq!(jump.len(), 9);
    assert_eq!(jump[4].title, "Open Chat 5");
    assert_eq!(jump[4].defaults, &["mod+5"]);
    let forward: Vec<_> = KEYBINDING_COMMANDS.iter().filter(|c| c.forward).map(|c| c.id).collect();
    assert_eq!(
        forward,
        [
            "worktree.new",
            "settings.open",
            "theme.toggle",
            "canvas.open",
            "usage.open",
            "orchestrator.open",
            "pull-requests.open",
            "changes.toggle",
            "artifacts.toggle",
            "browser.toggle",
            "browser.reopenTab",
            "simulator.toggle",
            "simulator.focus"
        ]
    );
    let mobile: Vec<_> = KEYBINDING_COMMANDS.iter().filter(|c| c.mobile && !c.id.starts_with("chat.jump.")).map(|c| c.id).collect();
    assert_eq!(
        mobile,
        [
            "commandPalette.toggle",
            "messages.search",
            "chat.new",
            "worktree.new",
            "settings.open",
            "sidebar.toggle",
            "chat.parent",
            "chat.sendStay",
            "dictation.toggle",
            "changes.toggle"
        ]
    );
    let defaults = |id: &str| keybinding_command(id).map(|c| c.defaults[0]);
    assert_eq!(defaults("chat.quote"), Some("mod+shift+'"));
    assert_eq!(defaults("theme.toggle"), Some("mod+shift+m"));
    assert_eq!(defaults("browser.reopenTab"), Some("mod+shift+t"));
    assert_eq!(defaults("orchestrator.open"), Some("mod+shift+space"));
    assert_eq!(defaults("chat.sendStay"), Some("mod+enter"));
    assert_eq!(keybinding_command("artifacts.toggle").map(|c| c.title), Some("Show or hide the Artifact panel"));
    assert!(keybinding_command("designs.toggle").is_none(), "main retired it");
    assert!(keybinding_command("nope").is_none());
    assert_eq!(default_rules_for("chat.new"), vec![KeybindingRule::new("mod+n", "chat.new")]);
    assert!(default_rules_for("nope").is_empty());
    assert_eq!(WHEN_KEYS.len(), 7);
}

#[test]
fn parse_key_reads_modifiers_aliases_and_the_plus_key() {
    assert_eq!(parse_key("Mod+Shift+D"), Some(sc("d", true, false, false, false, true)));
    assert_eq!(parse_key("cmd+left").map(|s| s.key), Some("arrowleft".into()));
    assert_eq!(parse_key("mod++").map(|s| s.key), Some("+".into()));
    assert_eq!(parse_key("mod+shift"), None);
    assert_eq!(parse_key("mod+k+j"), None);
    assert_eq!(parse_key("mod+nope"), None);
    assert_eq!(parse_key(""), None);
}

#[test]
fn parse_key_edge_cases() {
    assert_eq!(parse_key("  Command+Option+Esc ").map(|s| (s.meta, s.alt, s.key)), Some((true, true, "escape".into())));
    assert_eq!(parse_key("super+return").map(|s| (s.meta, s.key)), Some((true, "enter".into())));
    assert_eq!(parse_key("control+del").map(|s| (s.ctrl, s.key)), Some((true, "delete".into())));
    assert_eq!(parse_key("mod+plus").map(|s| s.key), Some("+".into()));
    assert_eq!(parse_key("mod+comma").map(|s| s.key), Some(",".into()));
    assert_eq!(parse_key("mod+period").map(|s| s.key), Some(".".into()));
    assert_eq!(parse_key("f19").map(|s| s.key), Some("f19".into()));
    assert_eq!(parse_key("f20"), None);
    assert_eq!(parse_key("f0"), None);
    assert_eq!(parse_key("f01"), None);
    assert_eq!(parse_key("++"), None);
    assert_eq!(parse_key("mod+"), None);
    assert_eq!(parse_key("mod+😀"), None, "a key longer than one UTF-16 unit");
    assert_eq!(parse_key(&format!("mod+{}", "a".repeat(70))), None);
    assert_eq!(parse_key("mod+shift+'").map(|s| s.key), Some("'".into()));
    // A modifier name is only a modifier before the last part.
    assert_eq!(parse_key("shift"), None);
}

#[test]
fn format_and_canonical_keys() {
    assert_eq!(format_key(&sc("d", true, true, true, true, true)), "mod+cmd+ctrl+alt+shift+d");
    assert_eq!(canonical_key("mod+k", true), canonical_key("cmd+K", true));
    assert_eq!(canonical_key("mod+k", false), canonical_key("ctrl+k", false));
    assert_ne!(canonical_key("mod+k", true), canonical_key("ctrl+k", true));
    assert_eq!(canonical_key("bad key", true), None);
}

#[test]
fn key_from_event_reads_punctuation_and_alt_letters_from_the_physical_key() {
    assert_eq!(key_from_event(&shift(meta(press("D"))), true).as_deref(), Some("mod+shift+d"));
    let mut e = shift(meta(press_code("<", "Comma")));
    assert_eq!(key_from_event(&e, true).as_deref(), Some("mod+shift+,"));
    e = alt(meta(press_code("˚", "KeyK")));
    assert_eq!(key_from_event(&e, true).as_deref(), Some("mod+alt+k"));
    e = alt(ctrl(press("ArrowLeft")));
    assert_eq!(key_from_event(&e, false).as_deref(), Some("mod+alt+arrowleft"));
    assert_eq!(key_from_event(&meta(press("Meta")), true), None);
    // The keys of the table the physical-code path covers.
    assert_eq!(key_from_event(&meta(press_code("{", "BracketLeft")), true).as_deref(), Some("mod+["));
    assert_eq!(key_from_event(&meta(press_code("1", "Digit1")), true).as_deref(), Some("mod+1"));
    assert_eq!(key_from_event(&alt(press(" ")), true).as_deref(), Some("alt+space"));
    assert_eq!(key_from_event(&press("F5"), true).as_deref(), Some("f5"));
    assert_eq!(key_from_event(&press("Dead"), true), None);
    // A Mac distinguishes Ctrl from Cmd; elsewhere Meta is its own modifier.
    assert_eq!(key_from_event(&ctrl(press("k")), true).as_deref(), Some("ctrl+k"));
    assert_eq!(key_from_event(&meta(press("k")), false).as_deref(), Some("cmd+k"));
}

#[test]
fn key_label_for_draws_mac_glyphs_in_menu_order_and_words_elsewhere() {
    assert_eq!(key_label_for("mod+shift+d", true).as_deref(), Some("⇧⌘D"));
    assert_eq!(key_label_for("mod+alt+arrowleft", true).as_deref(), Some("⌥⌘←"));
    assert_eq!(key_label_for("ctrl+alt+shift+mod+k", true).as_deref(), Some("⌃⌥⇧⌘K"));
    assert_eq!(key_label_for("mod+shift+d", false).as_deref(), Some("Ctrl+Shift+D"));
    assert_eq!(key_label_for("bad", true), None);
    assert_eq!(key_label_for("alt+space", true).as_deref(), Some("⌥Space"));
    assert_eq!(key_label_for("cmd+alt+k", false).as_deref(), Some("Meta+Alt+K"));
    assert_eq!(key_label_for("mod+enter", true).as_deref(), Some("⌘↵"));
    assert_eq!(key_label_for("f5", true).as_deref(), Some("F5"));
}

#[test]
fn has_command_modifier_refuses_keys_that_fire_while_typing() {
    assert!(!has_command_modifier("k"));
    assert!(!has_command_modifier("shift+k"));
    assert!(has_command_modifier("alt+k"));
    assert!(has_command_modifier("f5"));
    assert!(!has_command_modifier("nope+nope"));
}

#[test]
fn parse_when_and_evaluate_when_handle_not_and_or_and_parentheses() {
    let tree = parse_when("chatView && !(terminalFocus || editableFocus)").expect("parses");
    assert!(evaluate_when(&tree, &ctx(&["chatView"])));
    assert!(!evaluate_when(&tree, &ctx(&["chatView", "terminalFocus"])));
    assert!(!evaluate_when(&parse_when("unknownKey").expect("parses"), &ctx(&[])));
    assert_eq!(parse_when("a &&"), None);
    assert_eq!(parse_when("(a"), None);
    assert_eq!(parse_when("a b"), None);
}

#[test]
fn when_edge_cases() {
    assert_eq!(parse_when(""), None);
    assert_eq!(parse_when("   "), None);
    assert_eq!(parse_when("a & b"), None);
    assert_eq!(parse_when("a | b"), None);
    assert_eq!(parse_when("!"), None);
    assert_eq!(parse_when("1a"), None);
    assert_eq!(parse_when("()"), None);
    assert_eq!(parse_when(&"a ".repeat(200)), None, "over 256 characters");
    // || binds looser than &&.
    let t = parse_when("a || b && c").expect("parses");
    assert!(evaluate_when(&t, &ctx(&["a"])));
    assert!(!evaluate_when(&t, &ctx(&["b"])));
    assert!(evaluate_when(&t, &ctx(&["b", "c"])));
    // Dots are part of a name.
    assert_eq!(when_names(&parse_when("a.b && !(c || a.b)").expect("parses")), vec!["a.b", "c", "a.b"]);
    // 32 nested parentheses parse; 33 do not.
    let nest = |n: usize| format!("{}x{}", "(".repeat(n), ")".repeat(n));
    assert!(parse_when(&nest(32)).is_some());
    assert!(parse_when(&nest(33)).is_none());
    // Setting a name false is the same as not setting it.
    let mut c = ctx(&["a"]);
    c.set("a", false);
    assert!(!evaluate_when(&parse_when("a").expect("parses"), &c));
}

fn raw(key: &str, command: &str, when: Option<&str>) -> RawRule {
    RawRule { key: key.into(), command: command.into(), when: when.map(str::to_string) }
}

#[test]
fn read_rules_keeps_valid_rules_and_says_what_it_left_out() {
    let (rules, issues) = read_rules(&[
        raw("mod+g", "terminal.toggle", None),
        raw("mod+g", "nope", None),
        raw("", "chat.new", None),
        raw("mod+t", "terminal.new", Some("terminalFocus &&")),
    ]);
    assert_eq!(rules, vec![KeybindingRule::new("mod+g", "terminal.toggle")]);
    assert_eq!(
        issues,
        vec![
            "Rule 2 has an unknown command \"nope\".",
            "Rule 3 has a key Milagre can't read: \"\".",
            "Rule 4 has a when it can't read: \"terminalFocus &&\".",
        ]
    );
    let (rules, issues) = read_rules(&[raw("mod+shift+e", "designs.toggle", None), raw("mod+j", "terminal.toggle", None)]);
    assert_eq!(rules, vec![KeybindingRule::new("mod+j", "terminal.toggle")]);
    assert!(issues.is_empty(), "a rule for a retired command is dropped without an issue: {issues:?}");
}

#[test]
fn read_rules_trims_and_caps() {
    let (rules, _) = read_rules(&[raw("  mod+g ", "chat.new", Some(" chatView "))]);
    assert_eq!(rules[0].key, "mod+g");
    assert_eq!(rules[0].when.as_deref(), Some("chatView"));
    let many: Vec<_> = (0..300).map(|_| raw("mod+g", "chat.new", None)).collect();
    let (rules, issues) = read_rules(&many);
    assert_eq!(rules.len(), 256);
    assert_eq!(issues, vec!["Only the first 256 rules are read."]);
    // An empty when is not a when: it is rejected as unreadable.
    assert!(read_rule(&raw("mod+g", "chat.new", Some(""))).is_err());
}

#[test]
fn the_last_matching_rule_wins_and_when_gates_it() {
    let compiled = compile_rules(&[
        KeybindingRule::new("mod+k", "commandPalette.toggle"),
        KeybindingRule::new("mod+k", "terminal.new").with_when("terminalFocus"),
    ]);
    let event = meta(press("k"));
    assert_eq!(command_for_event(&compiled, &event, &ctx(&[]), true), Some("commandPalette.toggle"));
    assert_eq!(command_for_event(&compiled, &event, &ctx(&["terminalFocus"]), true), Some("terminal.new"));
    assert_eq!(command_for_event(&compiled, &shift(meta(press("k"))), &ctx(&[]), true), None);
    // mod takes either Cmd or Ctrl, as the window always did, but not both.
    assert_eq!(command_for_event(&compiled, &ctrl(press("k")), &ctx(&[]), true), Some("commandPalette.toggle"));
    assert_eq!(command_for_event(&compiled, &ctrl(meta(press("k"))), &ctx(&[]), true), None);
    // A rule naming the pressed modifier wins over a later mod rule that only allows it.
    let both = compile_rules(&[KeybindingRule::new("ctrl+k", "chat.new"), KeybindingRule::new("mod+k", "commandPalette.toggle")]);
    assert_eq!(command_for_event(&both, &ctrl(press("k")), &ctx(&[]), true), Some("chat.new"));
    assert_eq!(command_for_event(&both, &meta(press("k")), &ctx(&[]), true), Some("commandPalette.toggle"));
}

#[test]
fn compile_rules_drops_what_does_not_parse() {
    let compiled = compile_rules(&[
        KeybindingRule::new("bad+", "chat.new"),
        KeybindingRule::new("mod+n", "chat.new").with_when("a &&"),
        KeybindingRule::new("mod+n", "chat.new").with_when(""),
        KeybindingRule::new("mod+m", "chat.new"),
    ]);
    assert_eq!(compiled.len(), 2);
    assert!(compiled[0].when_tree.is_none(), "an empty when is no when");
}

#[test]
fn shortcut_command_keeps_typing_typing() {
    let compiled = compile_rules(&[KeybindingRule::new("k", "chat.find"), KeybindingRule::new("mod+f", "chat.find")]);
    let editing = ctx(&["editableFocus"]);
    // The command's last rule has a modifier, so it runs in a field.
    assert_eq!(shortcut_command(&compiled, &meta(press("f")), &editing, true), Some("chat.find"));
    // The bare "k" rule is not the last one, but the command's last rule decides: it runs (as in the TS).
    assert_eq!(shortcut_command(&compiled, &press("k"), &editing, true), Some("chat.find"));
    let bare = compile_rules(&[KeybindingRule::new("mod+f", "chat.find"), KeybindingRule::new("k", "chat.find")]);
    assert_eq!(shortcut_command(&bare, &press("k"), &editing, true), None);
    assert_eq!(shortcut_command(&bare, &press("k"), &ctx(&[]), true), Some("chat.find"));
    assert_eq!(shortcut_command(&bare, &press("z"), &editing, true), None);
}

#[test]
fn conflicts_for_names_the_other_commands_on_the_same_key_and_when() {
    let rules = default_keybindings();
    assert_eq!(conflicts_for(&rules, "cmd+K", "chat.new", None, true), vec!["commandPalette.toggle"]);
    assert!(conflicts_for(&rules, "mod+k", "commandPalette.toggle", None, true).is_empty());
    assert!(conflicts_for(&rules, "mod+k", "chat.new", Some("terminalFocus"), true).is_empty());
    assert!(conflicts_for(&rules, "nonsense+", "chat.new", None, true).is_empty());
    // cmd and ctrl differ on a Mac, and are the same key as mod elsewhere.
    assert!(conflicts_for(&rules, "ctrl+k", "chat.new", None, true).is_empty());
    assert_eq!(conflicts_for(&rules, "ctrl+k", "chat.new", None, false), vec!["commandPalette.toggle"]);
    // Each conflicting command once.
    let doubled = vec![KeybindingRule::new("mod+g", "chat.find"), KeybindingRule::new("cmd+g", "chat.find")];
    assert_eq!(conflicts_for(&doubled, "mod+g", "chat.new", None, true), vec!["chat.find"]);
}

#[test]
fn with_command_rules_replaces_a_commands_rules_at_the_end_and_is_default_notices() {
    let rules = default_keybindings();
    assert!(is_default(&rules, "chat.new"));
    let next = with_command_rules(&rules, "chat.new", &[RuleDraft::new("mod+shift+n")]);
    assert_eq!(next.last(), Some(&KeybindingRule::new("mod+shift+n", "chat.new")));
    assert_eq!(next.iter().filter(|r| r.command == "chat.new").count(), 1);
    assert!(!is_default(&next, "chat.new"));
    assert_eq!(primary_key_for(&next, "chat.new", None), Some("mod+shift+n"));
    assert_eq!(primary_key_for(&with_command_rules(&rules, "chat.new", &[]), "chat.new", None), None);
    // A default key with a when is no longer the default.
    let gated = with_command_rules(&rules, "chat.new", &[RuleDraft { key: "mod+n".into(), when: Some("chatView".into()) }]);
    assert!(!is_default(&gated, "chat.new"));
}

#[test]
fn primary_key_for_takes_the_last_rule_whose_when_holds() {
    let rules = vec![KeybindingRule::new("mod+1", "chat.new"), KeybindingRule::new("mod+2", "chat.new").with_when("terminalFocus")];
    assert_eq!(primary_key_for(&rules, "chat.new", None), Some("mod+2"));
    assert_eq!(primary_key_for(&rules, "chat.new", Some(&ctx(&[]))), Some("mod+1"));
    assert_eq!(primary_key_for(&rules, "chat.new", Some(&ctx(&["terminalFocus"]))), Some("mod+2"));
    assert_eq!(keys_for(&rules, "chat.new"), vec!["mod+1", "mod+2"]);
}

#[test]
fn add_new_defaults_adds_unseen_commands_once_and_keeps_removed_ones_unbound() {
    let first = add_new_defaults(&[], &[]);
    assert_eq!(first.rules, default_keybindings());
    assert!(first.added);
    let unbound = with_command_rules(&first.rules, "chat.new", &[]);
    let again = add_new_defaults(&unbound, &first.seen);
    assert!(!again.added);
    assert!(!again.rules.iter().any(|r| r.command == "chat.new"));
    // A newer Milagre brings simulator.focus: added once, after the rules there are.
    let without = with_command_rules(&unbound, "simulator.focus", &[]);
    let seen_without: Vec<String> = first.seen.iter().filter(|id| *id != "simulator.focus").cloned().collect();
    let newer = add_new_defaults(&without, &seen_without);
    assert_eq!(newer.rules.last(), Some(&KeybindingRule::new("mod+shift+f", "simulator.focus")));
    assert!(!newer.rules.iter().any(|r| r.command == "chat.new"));
    // An unseen command the file already binds keeps only its own rules.
    let kept = add_new_defaults(&with_command_rules(&without, "simulator.focus", &[RuleDraft::new("mod+e")]), &seen_without);
    let mine: Vec<_> = kept.rules.iter().filter(|r| r.command == "simulator.focus").collect();
    assert_eq!(mine, vec![&KeybindingRule::new("mod+e", "simulator.focus")]);
    assert!(!kept.added);
    assert!(kept.seen.iter().any(|id| id == "simulator.focus"));
    // Seen ids keep their order and are not repeated.
    let dup = add_new_defaults(&[], &["x".to_string(), "x".to_string()]);
    assert_eq!(&dup.seen[..2], ["x".to_string(), "commandPalette.toggle".to_string()]);
}

#[test]
fn reopening_a_browser_tab_takes_shift_cmd_t_and_moves_a_default_theme_shortcut_off_it() {
    let seen: Vec<String> = add_new_defaults(&[], &[]).seen.into_iter().filter(|id| id != "browser.reopenTab").collect();
    let mut old: Vec<KeybindingRule> =
        default_keybindings().into_iter().filter(|r| r.command != "browser.reopenTab" && r.command != "theme.toggle").collect();
    old.push(KeybindingRule::new("mod+shift+t", "theme.toggle"));
    let moved = add_new_defaults(&old, &seen);
    let theme: Vec<_> = moved.rules.iter().filter(|r| r.command == "theme.toggle").collect();
    assert_eq!(theme, vec![&KeybindingRule::new("mod+shift+m", "theme.toggle")]);
    assert_eq!(moved.rules.last().map(|r| r.command.as_str()), Some("browser.reopenTab"));
    assert!(conflicts_for(&moved.rules, "mod+shift+t", "browser.reopenTab", None, true).is_empty());
    let custom = add_new_defaults(
        &with_command_rules(&old, "theme.toggle", &[RuleDraft { key: "mod+shift+t".into(), when: Some("chatView".into()) }]),
        &seen,
    );
    let theme: Vec<_> = custom.rules.iter().filter(|r| r.command == "theme.toggle").collect();
    assert_eq!(theme, vec![&KeybindingRule::new("mod+shift+t", "theme.toggle").with_when("chatView")], "a shortcut the user changed stays");
}

#[test]
fn chat_jump_helpers() {
    assert_eq!(chat_jump_index(Some("chat.jump.1")), Some(0));
    assert_eq!(chat_jump_index(Some("chat.jump.9")), Some(8));
    assert_eq!(chat_jump_index(Some("chat.jump.10")), None);
    assert_eq!(chat_jump_index(Some("chat.jump.0")), None);
    assert_eq!(chat_jump_index(Some("chat.new")), None);
    assert_eq!(chat_jump_index(None), None);
    assert_eq!(chat_jump_command(2), "chat.jump.3");
    assert!(keybinding_command(&chat_jump_command(8)).is_some());
}

// ---- Chords ------------------------------------------------------------------------------------------------------

fn pairs(rules: &[KeybindingRule], mac: bool) -> Vec<(String, String)> {
    chord_pairs(rules, mac, ChordOptions::default())
}

#[test]
fn chords_spell_out_the_platform_modifiers() {
    let chord = |key: &str, mac| chord_for(&parse_key(key).expect("key"), mac);
    assert_eq!(chord("mod+shift+d", true), "shift+super+d");
    assert_eq!(chord("mod+shift+d", false), "ctrl+shift+d");
    assert_eq!(chord("mod+alt+arrowleft", true), "alt+super+left");
    assert_eq!(chord("alt+space", true), "alt+space");
    assert_eq!(chord("mod+,", true), "super+,");
    assert_eq!(chord("mod+[", true), "super+[");
    assert_eq!(chord("mod+shift+'", true), "shift+super+'");
    assert_eq!(chord("ctrl+alt+shift+cmd+k", true), "ctrl+alt+shift+super+k");
    assert_eq!(chord("cmd+k", false), "super+k");
    assert_eq!(chord("mod+-", true), "super+-");
    assert_eq!(chord("mod++", true), "super+plus");
    assert_eq!(chord("f5", true), "f5");
    assert_eq!(chord("mod+pagedown", true), "super+pagedown");
}

#[test]
fn every_default_becomes_one_chord() {
    let all = pairs(&default_keybindings(), true);
    assert_eq!(all.len(), 34);
    assert_eq!(all[0], ("super+k".to_string(), "commandPalette.toggle".to_string()));
    assert!(all.iter().any(|(k, c)| k == "super+1" && c == "chat.jump.1"));
    assert!(all.iter().any(|(k, c)| k == "super+b" && c == "sidebar.toggle"));
    assert!(all.iter().any(|(k, c)| k == "alt+space" && c == "dictation.toggle"));
    assert_eq!(all.iter().map(|(k, _)| k).collect::<HashSet<_>>().len(), all.len());
}

#[test]
fn chords_parse_as_rune_chords_with_the_keys_the_rule_names() {
    use rune::{Chord, KeyPlatform};
    let mut rules = default_keybindings();
    for key in ["mod+alt+arrowleft", "mod++", "mod+-", "ctrl+alt+shift+cmd+k", "cmd+k", "alt+space", "f5", "mod+shift+'"] {
        rules.push(KeybindingRule::new(key, "chat.new"));
    }
    for (mac, platform) in [(true, KeyPlatform::Mac), (false, KeyPlatform::Linux), (false, KeyPlatform::Windows)] {
        for (rule, binding) in rules.iter().zip(chord_bindings(&rules, mac, ChordOptions::default())) {
            let ours = Chord::parse(&binding.chord).unwrap_or_else(|e| panic!("{e}"));
            let theirs = Chord::parse(&rule.key).unwrap_or_else(|e| panic!("{e}"));
            assert!(ours.same_keys(&theirs, platform), "{} as {} on {platform:?}", rule.key, binding.chord);
        }
    }
}

#[test]
fn bindings_carry_when_and_the_typing_gate() {
    let rules = vec![
        KeybindingRule::new("mod+k", "commandPalette.toggle"),
        KeybindingRule::new("mod+t", "terminal.new").with_when("terminalFocus"),
        KeybindingRule::new("mod+f", "chat.find").with_when("chatView && !(terminalFocus || editableFocus)"),
        KeybindingRule::new("x", "chat.quote"),
        KeybindingRule::new("y", "changes.toggle").with_when("a.b || c"),
        KeybindingRule::new("mod+y", "chat.parent").with_when("bad &&"),
    ];
    let bindings = chord_bindings(&rules, true, ChordOptions::default());
    let shape: Vec<_> = bindings.iter().map(|b| (b.chord.as_str(), b.command.as_str(), b.when.is_some(), b.typing_gate)).collect();
    assert_eq!(
        shape,
        vec![
            ("super+k", "commandPalette.toggle", false, false),
            ("super+t", "terminal.new", true, false),
            ("super+f", "chat.find", true, false),
            ("x", "chat.quote", false, true),
            ("y", "changes.toggle", true, true),
        ],
        "the unparseable rule is left out"
    );
    let empty = ctx(&[]);
    let typing = ctx(&["editableFocus"]);
    assert!(bindings[0].applies(&empty) && bindings[0].applies(&typing));
    assert!(!bindings[1].applies(&empty) && bindings[1].applies(&ctx(&["terminalFocus"])));
    assert!(bindings[2].applies(&ctx(&["chatView"])));
    assert!(!bindings[2].applies(&ctx(&["chatView", "editableFocus"])));
    assert!(bindings[3].applies(&empty) && !bindings[3].applies(&typing));
    assert!(bindings[4].applies(&ctx(&["a.b"])) && !bindings[4].applies(&ctx(&["a.b", "editableFocus"])));
}

#[test]
fn chord_gate_follows_the_commands_last_rule() {
    let rules = vec![KeybindingRule::new("x", "chat.quote"), KeybindingRule::new("mod+q", "chat.quote")];
    let bindings = chord_bindings(&rules, true, ChordOptions::default());
    assert!(bindings.iter().all(|b| !b.typing_gate));
}

#[test]
fn chord_user_overrides_come_in_file_order_so_the_last_rule_wins() {
    let merged = with_command_rules(&default_keybindings(), "chat.new", &[RuleDraft::new("mod+shift+n")]);
    let all = pairs(&merged, true);
    assert!(!all.iter().any(|(k, c)| k == "super+n" && c == "chat.new"));
    assert_eq!(all.last(), Some(&("shift+super+n".to_string(), "chat.new".to_string())));
    let clash = chord_bindings(
        &[KeybindingRule::new("mod+k", "chat.new"), KeybindingRule::new("mod+k", "chat.find")],
        true,
        ChordOptions::default(),
    );
    assert_eq!(command_for_chord(&clash, &ctx(&[]), |chord| chord == "super+k"), Some("chat.find"));
}

#[test]
fn command_for_chord_skips_bindings_that_do_not_apply() {
    let rules = vec![KeybindingRule::new("mod+k", "chat.new"), KeybindingRule::new("mod+k", "terminal.new").with_when("terminalFocus")];
    let bindings = chord_bindings(&rules, true, ChordOptions::default());
    assert_eq!(command_for_chord(&bindings, &ctx(&[]), |chord| chord == "super+k"), Some("chat.new"));
    assert_eq!(command_for_chord(&bindings, &ctx(&["terminalFocus"]), |chord| chord == "super+k"), Some("terminal.new"));
    assert_eq!(command_for_chord(&bindings, &ctx(&[]), |chord| chord == "super+j"), None);
}

#[test]
fn chord_mod_either_binds_the_other_modifier_first() {
    let rules = vec![KeybindingRule::new("mod+k", "commandPalette.toggle"), KeybindingRule::new("ctrl+j", "terminal.toggle")];
    let all = chord_pairs(&rules, true, ChordOptions { mod_either: true });
    assert_eq!(
        all,
        vec![
            ("ctrl+k".to_string(), "commandPalette.toggle".to_string()),
            ("super+k".to_string(), "commandPalette.toggle".to_string()),
            ("ctrl+j".to_string(), "terminal.toggle".to_string()),
        ]
    );
    let other = chord_pairs(&rules, false, ChordOptions { mod_either: true });
    assert_eq!(other[0].0, "super+k");
    assert_eq!(other[1].0, "ctrl+k");
}
