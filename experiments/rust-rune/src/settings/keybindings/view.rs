//! The Keybindings page (`KeybindingsSettings.tsx`): Applying to, search with Open keybindings.json and Add
//! keybinding, notices, a group per command group with a row per command (its key chips, the recorder while one
//! records, Add a key, When, Back to default, the sentence of a key waiting on the user, a condition field per key),
//! Advanced and Reset all.

use rune::{El, Key, KeyEvent, Tx, col, el, row, text, text_input};
use rune_kit::ShortcutRecorder;

use super::logic::{
    CONDITIONS_DESCRIPTION, INTRO, INTRO_ALL, IS_MAC, WHEN_INVALID, WHEN_PLACEHOLDER, label, matches, own, pending_message,
    reset_all_prompt, unknown_message, when_check,
};
use super::{ALL, Keys, RECORDER, recorder};
use crate::app::State;
use crate::data::LOCAL;
use crate::icons::{self, IconSize};
use crate::logic::keybindings::KEYBINDING_COMMANDS;
use crate::logic::keybindings::catalog::{CommandGroup, KeybindingCommand};
use crate::logic::keybindings::rules::{RuleDraft, is_default};
use crate::settings::rows::{Opt, check, group, lit, page_title, row_key, select_menu};
use crate::theme::elevation::{shadow_btn, with_shadows};
use crate::theme::metrics::{CONTROL_MD, CONTROL_SM, CONTROL_XS, RADIUS_CARD, RADIUS_CONTROL, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_10, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::theme::{Look, kit};
use crate::ui::button::{Button, IconButton, IconSide, Size, Variant};
use crate::ui::overlay::Layer;

const GROUPS: [CommandGroup; 4] = [CommandGroup::General, CommandGroup::Navigation, CommandGroup::Chat, CommandGroup::Panels];

/// A command row's key, for Add keybinding to scroll to.
pub fn row_id(command: &str) -> String {
    format!("settings/kb/{command}")
}

/// `ShortcutKeys`: the key as one keycap, 20 high (16 `compact`), surface with `shadow-btn`, 11 semibold `ink-2`.
pub fn keycap(look: Look, key: &str, compact: bool) -> El {
    let t = look.t;
    let (side, style) = if compact { (16.0, TEXT_10) } else { (20.0, TEXT_11) };
    let cap = row()
        .h(side)
        .min_w(side)
        .px(if compact { 2.0 } else { 4.0 })
        .center()
        .radius(RADIUS_INLINE)
        .fill(t.surface)
        .child(text(label(key)).font(look.ui(weight(style, SEMIBOLD))).color(t.ink2).nowrap());
    with_shadows(cap, shadow_btn(t))
}

fn mono(look: Look, style: rune::TextStyle) -> rune::TextStyle {
    style.family(look.ap.mono_font.map_or(rune::Family::SystemMono, rune::Family::Named))
}

fn chip(look: Look, command: &'static str, index: usize, rule: &RuleDraft) -> El {
    let t = look.t;
    let words = label(&rule.key);
    let tip = match &rule.when {
        Some(when) => format!("{} when {when}", rule.key),
        None => rule.key.clone(),
    };
    let button = row()
        .key(format!("settings/kb/{command}/key/{index}"))
        .role("button")
        .label(words.clone())
        .help(tip)
        .focusable(true)
        .padding(2.0)
        .gap(4.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .hover(t.hover)
        .no_window_drag()
        .child(keycap(look, &rule.key, false))
        .children(
            rule.when
                .as_ref()
                .map(|when| text(when.clone()).font(mono(look, weight(TEXT_11, REGULAR))).color(t.ink3).max_w(120.0).truncate()),
        )
        .on_press_tx(move |s: &mut State, tx: &mut Tx| s.record_key(command, Some(index), tx));
    let remove = row()
        .key(format!("settings/kb/{command}/remove/{index}"))
        .role("button")
        .label(format!("Remove {words}"))
        .focusable(true)
        .size(16.0, 16.0)
        .center()
        .radius(8.0)
        .fill(t.ink)
        .absolute(-6.0, -6.0)
        .no_window_drag()
        .child(icons::glyph(&icons::CANCEL_01, IconSize::S12, t.on_ink))
        .on_press(move |s: &mut State| s.remove_key(command, index));
    el().key(format!("settings/kb/{command}/chip/{index}")).hover_group().child(button).child(remove.group_opacity(0.0, 1.0))
}

/// The recording chip (`Press keys… Esc cancels`), over rune-kit's recorder, which holds focus and reads the chord.
fn recording(look: Look, keys: &Keys, title: &str) -> El {
    let t = look.t;
    let listener = ShortcutRecorder::new(RECORDER, &keys.recorder, recorder)
        .label(title)
        .allow_unmodified()
        .width(150.0)
        .on_change(|s: &mut State, shortcut, _| {
            s.recorded(shortcut);
            Ok(())
        })
        .build(&kit(look))
        .absolute(0.0, -4.0)
        .opacity(0.0);
    row()
        .key("settings/kb/recording")
        .h(CONTROL_XS)
        .px(8.0)
        .gap(6.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .border(1.0, t.accent)
        .clip_rounded(RADIUS_CONTROL)
        .child(listener)
        .child(text("Press keys…").font(look.ui(weight(TEXT_12, REGULAR))).color(t.accent_ink).nowrap())
        .child(text("Esc cancels").font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).nowrap())
}

fn pending_box(look: Look, keys: &Keys) -> El {
    let t = look.t;
    let Some(pending) = &keys.pending else { return el() };
    let error = pending.error.is_some();
    let cancel = Button::new("settings/kb/pending-cancel", if error { "OK" } else { "Cancel" })
        .variant(Variant::Ghost)
        .size(Size::Xs)
        .on_press(|s: &mut State, _| s.settings.keys.pending = None);
    let replace =
        (!error).then(|| Button::new("settings/kb/replace", "Replace").size(Size::Xs).on_press(|s: &mut State, _| s.replace_pending()));
    row()
        .key("settings/kb/pending")
        .role("alert")
        .mt(8.0)
        .w_full()
        .px(10.0)
        .py(6.0)
        .gap(12.0)
        .center_y()
        .justify_between()
        .radius(RADIUS_CONTROL)
        .fill(t.field)
        .child(text(pending_message(pending)).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).grow(1.0).min_w(0.0).wrap())
        .child(row().gap(4.0).child(cancel.build(look)).children(replace.map(|b| b.build(look))))
}

fn when_keys(command: &'static str, index: usize, saved: String) -> impl Fn(&mut State, &KeyEvent, &mut Tx) -> bool + 'static {
    move |s, ev, _| {
        if ev.key == Key::Escape {
            s.restore_when(command, index, &saved);
            return true;
        }
        false
    }
}

/// `WhenField`: the key, then its condition; Enter or blur saves a valid one, Escape restores the saved one.
fn when_field(look: Look, s: &State, command: &'static str, index: usize, rule: &RuleDraft) -> El {
    let t = look.t;
    let saved = rule.when.clone().unwrap_or_default();
    let edit = s.settings.keys.when_shown(command, index, &saved);
    let check = when_check(&edit.text);
    let words = label(&rule.key);
    let (source, commit, blur) = (saved.clone(), saved.clone(), saved.clone());
    let input = text_input(&edit, mono(look, weight(TEXT_12, REGULAR)))
        .key(format!("settings/kb/{command}/when/{index}"))
        .label(format!("Condition for {words}"))
        .placeholder(WHEN_PLACEHOLDER, t.ink3)
        .caret(t.ink, t.accent.alpha(0.25))
        .color(t.ink)
        .single_line()
        .grow(1.0)
        .min_w(0.0)
        .on_edit(move |s: &mut State| s.settings.keys.when_draft(command, index, &source))
        .on_input_key(when_keys(command, index, saved.clone()))
        .on_submit(move |s: &mut State, _: &mut Tx| s.commit_when(command, index, &commit))
        .on_focus_change(move |s: &mut State, focused, _: &mut Tx| {
            if !focused {
                s.commit_when(command, index, &blur);
            }
        });
    let invalid = check.invalid && !edit.focused;
    let field = row()
        .h(CONTROL_SM)
        .px(8.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .fill(t.field)
        .border(1.0, if invalid { t.red } else { t.line_strong })
        .child(input);
    let message = if check.invalid {
        Some(text(WHEN_INVALID).role("alert").font(look.ui(weight(TEXT_12, REGULAR))).color(t.red_ink).mt(4.0).wrap())
    } else {
        (!check.unknown.is_empty())
            .then(|| text(unknown_message(&check.unknown)).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3).mt(4.0).wrap())
    };
    row()
        .gap(8.0)
        .w_full()
        .child(row().w(88.0).h(CONTROL_SM).center_y().child(el().grow(1.0)).child(keycap(look, &rule.key, true)))
        .child(col().grow(1.0).min_w(0.0).child(field).children(message))
}

fn controls(look: Look, s: &State, command: &'static KeybindingCommand, mine: &[RuleDraft]) -> El {
    let t = look.t;
    let keys = &s.settings.keys;
    let id = command.id;
    let recording_at = keys.recording().filter(|r| r.command == id).map(|r| r.index);
    let mut controls = row().gap(6.0).center_y().flex_wrap().justify_end();
    for (index, rule) in mine.iter().enumerate() {
        controls = if recording_at == Some(Some(index)) {
            controls.child(recording(look, keys, command.title))
        } else {
            controls.child(chip(look, id, index, rule))
        };
    }
    controls = if recording_at == Some(None) {
        controls.child(recording(look, keys, command.title))
    } else if mine.is_empty() {
        controls.child(
            Button::new(format!("settings/kb/{id}/add"), "Unbound · Add key")
                .variant(Variant::Quiet)
                .size(Size::Xs)
                .on_press(move |s: &mut State, tx: &mut Tx| s.record_key(id, None, tx))
                .build(look),
        )
    } else {
        controls.child(
            IconButton::new(format!("settings/kb/{id}/add"), &icons::PLUS_SIGN, format!("Add a key for {}", command.title))
                .size(IconSide::S24)
                .on_press(move |s: &mut State, tx: &mut Tx| s.record_key(id, None, tx))
                .build(look),
        )
    };
    if keys.advanced && !mine.is_empty() {
        let open = keys.when_open.iter().any(|c| c == id);
        let when = row()
            .key(format!("settings/kb/{id}/conditions"))
            .role("button")
            .label("When")
            .expanded(open)
            .focusable(true)
            .h(CONTROL_XS)
            .px(8.0)
            .center_y()
            .radius(RADIUS_CONTROL)
            .no_window_drag()
            .child(text("When").font(look.ui(weight(TEXT_12, MEDIUM))).color(if open { t.ink } else { t.ink2 }))
            .on_press(move |s: &mut State| s.toggle_when(id));
        controls = controls.child(if open { when.fill(t.hover2) } else { when.hover(t.hover) });
    }
    let customized = !is_default(&keys.state.rules, id);
    let reset = IconButton::new(format!("settings/kb/{id}/reset"), &icons::UNDO_02, format!("Reset {}", command.title))
        .size(IconSide::S24)
        .disabled(!customized)
        .on_press(move |s: &mut State, _: &mut Tx| s.reset_command(id))
        .build(look);
    controls.child(if customized { reset } else { reset.opacity(0.0).a11y_hidden() })
}

fn command_row(look: Look, s: &State, command: &'static KeybindingCommand) -> El {
    let t = look.t;
    let keys = &s.settings.keys;
    let mine = own(&keys.state.rules, command.id);
    let head = row()
        .min_h(CONTROL_MD)
        .w_full()
        .gap(16.0)
        .center_y()
        .justify_between()
        .child(
            col()
                .min_w(0.0)
                .gap(2.0)
                .child(text(command.title).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
                .child(text(command.id).font(mono(look, weight(TEXT_11, REGULAR))).color(t.ink3).truncate()),
        )
        .child(controls(look, s, command, &mine));
    let mut body = col().key(row_id(command.id)).role("group").label(command.title).w_full().px(16.0).py(8.0).child(head);
    if keys.pending.as_ref().is_some_and(|p| p.recording.command == command.id) {
        body = body.child(pending_box(look, keys));
    }
    if keys.advanced && !mine.is_empty() && keys.when_open.iter().any(|c| c == command.id) {
        body = body.child(
            col().mt(8.0).gap(6.0).w_full().children(mine.iter().enumerate().map(|(i, rule)| when_field(look, s, command.id, i, rule))),
        );
    }
    let body = body.key(row_key(command.title));
    if lit(s, command.title) { body.fill(t.hover2) } else { body }
}

fn scope(look: Look, s: &State, layer: &mut Layer) -> El {
    let t = look.t;
    let computers = s.settings_computers();
    let this_mac = s.keys_name(LOCAL);
    let this_computer = if IS_MAC { "This Mac" } else { "This computer" };
    let online = computers.iter().filter(|(_, _, online)| *online).count();
    let mut ids = vec![ALL.to_string(), LOCAL.to_string()];
    let mut options = vec![
        Opt {
            label: "All computers".into(),
            description: Some(if online > 0 { format!("{this_computer} and {online} more") } else { this_computer.into() }),
            ..Opt::default()
        },
        Opt { label: this_mac, description: Some(this_computer.into()), ..Opt::default() },
    ];
    for (id, name, up) in computers {
        ids.push(id);
        options.push(Opt { label: name, description: Some(if up { "Online" } else { "Offline" }.into()), disabled: !up, ..Opt::default() });
    }
    let selected = ids.iter().position(|id| *id == s.settings.keys.computer).unwrap_or(0);
    let value = options[selected].label.clone();
    let trigger = move |open: bool| {
        row()
            .key("settings/kb/scope-value")
            .role("button")
            .label(format!("Computers: {value}"))
            .focusable(true)
            .h(CONTROL_XS)
            .px(4.0)
            .gap(4.0)
            .center_y()
            .radius(RADIUS_CONTROL)
            .fill(if open { t.hover2 } else { rune::Color::TRANSPARENT })
            .hover(t.hover)
            .no_window_drag()
            .child(text(value).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
            .child(icons::glyph(&icons::ARROW_DOWN_01, IconSize::S14, t.ink3))
    };
    select_menu(look, s, "settings/kb/scope", "Computers", options, selected, 260.0, layer, trigger, move |s: &mut State, i, _| {
        s.settings.keys.stop();
        s.read_keybindings(&ids[i]);
    })
}

fn search_row(look: Look, s: &State, layer: &mut Layer) -> El {
    let t = look.t;
    let keys = &s.settings.keys;
    let input = text_input(&keys.query, look.ui(weight(TEXT_13, REGULAR)))
        .key("settings/kb/search")
        .label("Search keybindings")
        .placeholder("Search keybindings", t.ink3)
        .caret(t.ink, t.accent.alpha(0.25))
        .color(t.ink)
        .single_line()
        .grow(1.0)
        .min_w(0.0)
        .on_edit(|s: &mut State| &mut s.settings.keys.query);
    let field = row()
        .key("settings/kb/search-box")
        .grow(1.0)
        .min_w(0.0)
        .h(36.0)
        .px(10.0)
        .gap(8.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .fill(t.field)
        .border(1.0, t.line_strong)
        .child(icons::glyph(&icons::SEARCH_01, IconSize::S14, t.ink3))
        .child(input);
    let open_file = (keys.shown() == LOCAL).then(|| {
        with_shadows(
            row()
                .key("settings/kb/open-file")
                .role("button")
                .label("Open keybindings.json")
                .help("Open keybindings.json")
                .focusable(true)
                .size(CONTROL_MD, CONTROL_MD)
                .center()
                .radius(RADIUS_CONTROL)
                .fill(t.surface)
                .hover(t.hover)
                .no_window_drag()
                .child(icons::glyph(&icons::FILE_EDIT, IconSize::S16, t.ink2))
                .on_press_tx(|s: &mut State, tx: &mut Tx| s.open_keybindings_file(tx)),
            shadow_btn(t),
        )
    });
    let options: Vec<Opt> = std::iter::once(Opt { label: "Add keybinding".into(), disabled: true, ..Opt::default() })
        .chain(KEYBINDING_COMMANDS.iter().map(|c| Opt { label: c.title.into(), group: Some(c.group.title()), ..Opt::default() }))
        .collect();
    let trigger = move |open: bool| {
        let trigger = row()
            .key("settings/kb/add-value")
            .role("button")
            .label("Add keybinding")
            .focusable(true)
            .h(36.0)
            .px(12.0)
            .gap(8.0)
            .center_y()
            .radius(RADIUS_CONTROL)
            .fill(if open { t.hover2 } else { t.field })
            .border(1.0, t.line_strong)
            .no_window_drag()
            .child(icons::glyph(&icons::PLUS_SIGN, IconSize::S14, t.ink2))
            .child(text("Add keybinding").font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
            .child(icons::glyph(&icons::ARROW_DOWN_01, IconSize::S14, t.ink3));
        if open { trigger } else { trigger.hover(t.hover) }
    };
    let add = select_menu(look, s, "settings/kb/add", "Add keybinding", options, 0, 300.0, layer, trigger, |s: &mut State, i, tx| {
        if let Some(command) = i.checked_sub(1).and_then(|at| KEYBINDING_COMMANDS.get(at)) {
            s.add_keybinding(command.id, tx);
        }
    });
    row().mt(20.0).w_full().gap(8.0).center_y().child(field).children(open_file).child(add)
}

fn notice(look: Look, key: String, body: El) -> El {
    let t = look.t;
    row()
        .key(key)
        .role("alert")
        .mt(16.0)
        .w_full()
        .px(12.0)
        .py(8.0)
        .gap(8.0)
        .radius(RADIUS_CARD)
        .fill(t.field)
        .child(el().mt(1.0).child(icons::glyph(&icons::ALERT_02, IconSize::S14, t.orange)))
        .child(body.grow(1.0).min_w(0.0))
}

fn notices(look: Look, s: &State) -> Vec<El> {
    let t = look.t;
    let keys = &s.settings.keys;
    let words = |w: String| text(w).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).w_full().wrap();
    let mut out = Vec::new();
    if let Some(error) = &keys.read_error {
        out.push(notice(
            look,
            "settings/kb/read-error".into(),
            words(format!("Couldn't read keybindings on {}: {error}", s.keys_name(keys.shown()))),
        ));
    }
    if !keys.state.issues.is_empty() {
        let list = col()
            .w_full()
            .child(text("keybindings.json has problems.").font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2))
            .children(keys.state.issues.iter().map(|issue| words(format!("• {issue}")).mt(4.0)));
        out.push(notice(look, "settings/kb/issues".into(), list));
    }
    for (i, failure) in keys.failures.iter().enumerate() {
        out.push(notice(look, format!("settings/kb/failure/{i}"), words(format!("Couldn't save on {failure}"))));
    }
    out
}

fn reset_all(look: Look, s: &State) -> El {
    let t = look.t;
    let keys = &s.settings.keys;
    let line =
        row().key(row_key("Reset all to defaults")).mt(24.0).px(4.0).w_full().gap(8.0).center_y().justify_end().radius(RADIUS_CONTROL);
    let line = if lit(s, "Reset all to defaults") { line.fill(t.hover2) } else { line };
    if keys.confirm_reset {
        let every = keys.computer == ALL && s.settings_computers().iter().any(|(_, _, online)| *online);
        return line
            .child(text(reset_all_prompt(every)).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2))
            .child(
                Button::new("settings/kb/reset-all-cancel", "Cancel")
                    .variant(Variant::Ghost)
                    .size(Size::Xs)
                    .on_press(|s: &mut State, _| s.settings.keys.confirm_reset = false)
                    .build(look),
            )
            .child(
                Button::new("settings/kb/reset-all-confirm", "Reset all")
                    .variant(Variant::Danger)
                    .size(Size::Xs)
                    .on_press(|s: &mut State, _| s.reset_all_keys())
                    .build(look),
            );
    }
    line.child(
        Button::new("settings/kb/reset-all", "Reset all to defaults")
            .variant(Variant::Link)
            .size(Size::Xs)
            .on_press(|s: &mut State, _| s.settings.keys.confirm_reset = true)
            .build(look)
            .mr(-8.0),
    )
}

pub fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    let t = look.t;
    let keys = &s.settings.keys;
    let query = keys.query.text.trim().to_string();
    let every = keys.computer == ALL && s.settings_computers().iter().any(|(_, _, online)| *online);
    let intro = format!("{INTRO}{}", if every { INTRO_ALL } else { "" });
    let mut page = col()
        .w_full()
        .child(page_title(look, "Keybindings"))
        .child(
            row()
                .mt(4.0)
                .gap(4.0)
                .center_y()
                .child(text("Applying to").font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2))
                .child(scope(look, s, layer)),
        )
        .child(text(intro).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).mt(4.0).w_full().wrap())
        .child(search_row(look, s, layer))
        .children(notices(look, s));
    let mut shown = 0;
    for command_group in GROUPS {
        let rows: Vec<El> = KEYBINDING_COMMANDS
            .iter()
            .filter(|c| c.group == command_group && matches(c, &keys.state.rules, &query, IS_MAC))
            .map(|c| command_row(look, s, c))
            .collect();
        if rows.is_empty() {
            continue;
        }
        shown += rows.len();
        page = page.child(group(look, s, Some(command_group.title()), None, rows));
    }
    if shown == 0 {
        page = page.child(
            text(format!("No keybindings match “{query}”"))
                .key("settings/kb/empty")
                .role("status")
                .font(look.ui(weight(TEXT_13, MEDIUM)))
                .color(t.ink2)
                .mt(24.0)
                .py(24.0)
                .w_full()
                .align(rune::Align::Center),
        );
    }
    page.child(group(
        look,
        s,
        Some("Advanced"),
        None,
        vec![check(look, s, "Conditions", Some(CONDITIONS_DESCRIPTION), keys.advanced, |s, on| s.settings.keys.advanced = on)],
    ))
    .child(reset_all(look, s))
}
