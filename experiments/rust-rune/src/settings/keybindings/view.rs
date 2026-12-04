//! The Keybindings page: Applying to, search, a group per command group with a row per command (its key chips, the
//! recorder while one records, Add another key, Back to default, a condition per key under Advanced), the sentence
//! and buttons of a key waiting on the user, Advanced and Reset all.

use rune::{El, Tx, col, el, row, text};
use rune_kit::ShortcutRecorder;

use super::logic::{
    CONDITIONS_DESCRIPTION, IS_MAC, RESET_ALL_PROMPT, WHEN_INVALID, WHEN_PLACEHOLDER, label, matches, own, pending_message,
    unknown_message, when_check,
};
use super::{Keys, RECORDER, recorder};
use crate::app::State;
use crate::data::LOCAL;
use crate::icons::{self, IconSize};
use crate::logic::keybindings::KEYBINDING_COMMANDS;
use crate::logic::keybindings::catalog::{CommandGroup, KeybindingCommand};
use crate::logic::keybindings::rules::is_default;
use crate::settings::rows::{check, group, lit, note, page_title, row_key, select};
use crate::theme::metrics::{CONTROL_SM, RADIUS_CHIP, RADIUS_CONTROL, ROW_TWO_LINE};
use crate::theme::typography::{MEDIUM, TEXT_12, TEXT_13, weight};
use crate::theme::{Look, kit};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::field::{FieldLook, FieldSize, field};
use crate::ui::icon_button;
use crate::ui::overlay::Layer;

const GROUPS: [CommandGroup; 4] = [CommandGroup::General, CommandGroup::Navigation, CommandGroup::Chat, CommandGroup::Panels];

fn chip_key(command: &str, index: usize) -> String {
    format!("settings/kb/{command}/key/{index}")
}

fn chip(look: Look, command: &'static str, index: usize, key: &str) -> El {
    let t = look.t;
    let words = label(key);
    row()
        .key(chip_key(command, index))
        .role("button")
        .label(format!("{words}, change"))
        .focusable(true)
        .h(24.0)
        .px(8.0)
        .center()
        .radius(RADIUS_CHIP)
        .fill(t.field)
        .border(1.0, t.line)
        .hover(t.hover2)
        .no_window_drag()
        .child(text(words).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink).nowrap())
        .on_press_tx(move |s: &mut State, tx: &mut Tx| s.record_key(command, Some(index), tx))
}

fn recorder_el(look: Look, keys: &Keys, title: &str) -> El {
    ShortcutRecorder::new(RECORDER, &keys.recorder, recorder)
        .label(title)
        .allow_unmodified()
        .width(160.0)
        .on_change(|s: &mut State, shortcut, _| {
            s.recorded(shortcut);
            Ok(())
        })
        .build(&kit(look))
}

fn when_line(look: Look, s: &State, command: &'static str, index: usize, when: Option<&str>) -> El {
    let t = look.t;
    let keys = &s.settings.keys;
    let editing = keys.when.as_ref().filter(|(c, i, _)| *c == command && *i == index);
    if let Some((_, _, edit)) = editing {
        let check = when_check(&edit.text);
        let input = field(
            look,
            &format!("settings/kb/{command}/when/{index}"),
            edit,
            FieldSize::Sm,
            FieldLook { label: "When", placeholder: WHEN_PLACEHOLDER, invalid: check.invalid },
            |s: &mut State| &mut s.settings.keys.when.as_mut().expect("a condition being edited").2,
        )
        .grow(1.0);
        let save = Button::new(format!("settings/kb/{command}/when-save"), "Save")
            .size(Size::Sm)
            .disabled(check.invalid)
            .on_press(|s: &mut State, _| s.save_when());
        let message = if check.invalid {
            Some(WHEN_INVALID.to_string())
        } else {
            (!check.unknown.is_empty()).then(|| unknown_message(&check.unknown))
        };
        return col()
            .gap(4.0)
            .w_full()
            .child(row().gap(8.0).center_y().child(text("When").font(look.ui(TEXT_12)).color(t.ink3)).child(input).child(save.build(look)))
            .children(message.map(|m| text(m).font(look.ui(TEXT_12)).color(if check.invalid { t.red_ink } else { t.orange_ink }).wrap()));
    }
    let current = when.unwrap_or_default().to_string();
    row()
        .key(format!("settings/kb/{command}/when/{index}"))
        .role("button")
        .label(format!("When: {}", if current.is_empty() { "Always" } else { &current }))
        .focusable(true)
        .gap(6.0)
        .center_y()
        .no_window_drag()
        .child(text("When").font(look.ui(TEXT_12)).color(t.ink3))
        .child(text(if current.is_empty() { "Always".to_string() } else { current.clone() }).font(look.ap.code()).color(t.ink2).truncate())
        .on_press(move |s: &mut State| {
            s.settings.keys.when = Some((command.to_string(), index, rune::TextEdit::new(current.clone())));
        })
}

fn pending_line(look: Look, keys: &Keys) -> El {
    let t = look.t;
    let Some(pending) = &keys.pending else { return el() };
    let error = pending.error.is_some();
    let cancel = Button::new("settings/kb/pending-cancel", if error { "OK" } else { "Cancel" })
        .variant(Variant::Ghost)
        .size(Size::Xs)
        .on_press(|s: &mut State, _| s.settings.keys.pending = None);
    let replace = (!error).then(|| {
        Button::new("settings/kb/replace", "Replace")
            .variant(Variant::Primary)
            .size(Size::Xs)
            .on_press(|s: &mut State, _| s.replace_pending())
    });
    row()
        .key("settings/kb/pending")
        .role("alert")
        .gap(8.0)
        .center_y()
        .w_full()
        .child(text(pending_message(pending)).font(look.ui(TEXT_12)).color(if error { t.red_ink } else { t.orange_ink }).grow(1.0).wrap())
        .child(cancel.build(look))
        .children(replace.map(|b| b.build(look)))
}

fn command_row(look: Look, s: &State, command: &'static KeybindingCommand) -> El {
    let t = look.t;
    let keys = &s.settings.keys;
    let rules = &keys.state.rules;
    let mine = own(rules, command.id);
    let recording = keys.recording().filter(|r| r.command == command.id);
    let mut chips = row().gap(6.0).center_y().flex_wrap();
    for (index, rule) in mine.iter().enumerate() {
        chips = if recording.is_some_and(|r| r.index == Some(index)) {
            chips.child(recorder_el(look, keys, command.title))
        } else {
            chips.child(chip(look, command.id, index, &rule.key))
        };
    }
    if recording.is_some_and(|r| r.index.is_none()) {
        chips = chips.child(recorder_el(look, keys, command.title));
    }
    let id = command.id;
    chips = chips.child(
        icon_button(
            look,
            &format!("settings/kb/{id}/add"),
            &icons::PLUS_SIGN,
            &format!("Add another key to {}", command.title),
            CONTROL_SM,
        )
        .on_press_tx(move |s: &mut State, tx: &mut Tx| s.record_key(id, None, tx)),
    );
    if !is_default(rules, id) {
        chips = chips.child(
            icon_button(
                look,
                &format!("settings/kb/{id}/reset"),
                &icons::REFRESH_01,
                &format!("Back to default for {}", command.title),
                CONTROL_SM,
            )
            .on_press(move |s: &mut State| s.reset_command(id)),
        );
    }
    if let Some(index) = mine.len().checked_sub(1).filter(|_| recording.is_none()) {
        chips = chips.child(
            icon_button(
                look,
                &format!("settings/kb/{id}/unbind"),
                &icons::CANCEL_01,
                &format!("Remove {}", label(&mine[index].key)),
                CONTROL_SM,
            )
            .on_press(move |s: &mut State| s.remove_key(id, index)),
        );
    }
    let waiting = keys.pending.as_ref().is_some_and(|p| p.recording.command == id);
    let mut body =
        col().key(row_key(command.title)).role("group").label(command.title).min_h(ROW_TWO_LINE).w_full().px(16.0).py(8.0).gap(6.0).child(
            row()
                .gap(16.0)
                .center_y()
                .w_full()
                .child(text(command.title).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).grow(1.0).truncate())
                .child(chips),
        );
    if keys.advanced {
        for (index, rule) in mine.iter().enumerate() {
            body = body.child(
                row().gap(8.0).center_y().child(text(label(&rule.key)).font(look.ui(TEXT_12)).color(t.ink3).w(64.0)).child(when_line(
                    look,
                    s,
                    id,
                    index,
                    rule.when.as_deref(),
                )),
            );
        }
    }
    if waiting {
        body = body.child(pending_line(look, keys));
    }
    if lit(s, command.title) { body.fill(t.hover2) } else { body }
}

fn scope(look: Look, s: &State, layer: &mut Layer) -> El {
    let computers = s.settings_computers();
    let mut names = vec![if IS_MAC { "This Mac".to_string() } else { "This computer".to_string() }];
    names.extend(computers.iter().map(|(_, name, _)| name.clone()));
    let refs: Vec<&str> = names.iter().map(String::as_str).collect();
    let current = computers.iter().position(|(id, _, _)| *id == s.settings.keys.computer).map_or(0, |i| i + 1);
    let ids: Vec<String> = std::iter::once(LOCAL.to_string()).chain(computers.into_iter().map(|(id, _, _)| id)).collect();
    select(look, s, "settings/kb/scope", "Applying to", &refs, current, layer, move |s: &mut State, i, _| {
        s.settings.keys.stop();
        s.read_keybindings(&ids[i]);
    })
}

fn search(look: Look, keys: &Keys) -> El {
    field(
        look,
        "settings/kb/search",
        &keys.query,
        FieldSize::Md,
        FieldLook { label: "Search keybindings", placeholder: "Search keybindings", invalid: false },
        |s: &mut State| &mut s.settings.keys.query,
    )
    .grow(1.0)
}

fn reset_all(look: Look, s: &State) -> El {
    let t = look.t;
    if s.settings.keys.confirm_reset {
        return row()
            .key(row_key("Reset all to defaults"))
            .mt(24.0)
            .gap(8.0)
            .center_y()
            .child(text(RESET_ALL_PROMPT).font(look.ui(TEXT_13)).color(t.ink2).grow(1.0))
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
    let button = Button::new("settings/kb/reset-all", "Reset all to defaults")
        .variant(Variant::Link)
        .size(Size::Xs)
        .on_press(|s: &mut State, _| s.settings.keys.confirm_reset = true);
    let r = row().key(row_key("Reset all to defaults")).mt(24.0).radius(RADIUS_CONTROL).child(button.build(look));
    if lit(s, "Reset all to defaults") { r.fill(t.hover2) } else { r }
}

pub fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    let t = look.t;
    let keys = &s.settings.keys;
    let query = keys.query.text.trim().to_string();
    let mut page = col()
        .w_full()
        .child(page_title(look, "Keybindings"))
        .child(
            row().mt(16.0).gap(8.0).center_y().child(text("Applying to").font(look.ui(TEXT_13)).color(t.ink2)).child(scope(look, s, layer)),
        )
        .child(row().mt(12.0).gap(8.0).center_y().w_full().child(search(look, keys)).child(icons::glyph(
            &icons::KEYBOARD,
            IconSize::S16,
            t.ink3,
        )));
    if let Some(error) = keys.read_error.as_ref().or(keys.write_error.as_ref()) {
        page = page.child(text(error.clone()).font(look.ui(TEXT_12)).color(t.red_ink).mt(8.0).role("alert").wrap());
    }
    for issue in &keys.state.issues {
        page = page.child(note(look, issue).mt(4.0));
    }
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
        page = page.child(note(look, "No keybindings match.").mt(16.0).role("status"));
    }
    page.child(group(
        look,
        s,
        Some("Advanced"),
        None,
        vec![check(look, s, "Conditions", Some(CONDITIONS_DESCRIPTION), keys.advanced, |s, on| {
            s.settings.keys.advanced = on;
            s.settings.keys.when = None;
        })],
    ))
    .child(reset_all(look, s))
}
