//! The Secrets dialogs' fields (`SecretFields.tsx`): a labelled block, the masked value or a file, the Projects a
//! secret reaches, and the three opt-ins.

use rune::{El, TextEdit, Tx, col, el, row, text, text_input};

use super::Form;
use super::copy::{
    ALL_PROJECTS, AMBIENT, ASK_EACH_USE, CHOOSE_FILE, CHOSEN_PROJECTS, FILE, NO_PROJECTS, PROJECTS, UNATTENDED, VALUE, VALUE_PLACEHOLDER,
};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::settings::browser::parts::{inline_error, mono};
use crate::settings::rows::check_box;
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CONTROL;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, IconButton, IconSide, Size, Toggle, Variant};
use crate::ui::choice::{SegmentSize, radio_group, segmented};
use crate::ui::field::{FieldLook, FieldSize, field};

fn form(s: &mut State) -> &mut Form {
    &mut s.settings.pages.secrets.form
}

/// `FIELD_LABEL`: `text-12` medium `ink-2`.
pub fn label(look: Look, words: &str) -> El {
    text(words).font(look.ui(weight(TEXT_12, MEDIUM))).color(look.t.ink2)
}

/// `FieldBlock`: a label over its field, 6 apart.
pub fn block(look: Look, words: &str, body: Vec<El>) -> El {
    col().w_full().gap(6.0).child(label(look, words)).children(body)
}

/// A plain text field at the dialog's width.
pub fn line(
    look: Look,
    key: &str,
    value: &TextEdit,
    spec: FieldLook,
    edit: impl for<'a> Fn(&'a mut State) -> &'a mut TextEdit + 'static,
) -> El {
    field(look, key, value, FieldSize::Md, spec, edit).w_full()
}

fn masked(look: Look, f: &Form, placeholder: &str) -> El {
    let t = look.t;
    let input = text_input(&f.value, mono(look, 13.0))
        .key("settings/secrets/value")
        .label(VALUE)
        .placeholder(placeholder, t.ink3)
        .caret(t.ink, t.accent.alpha(0.25))
        .color(t.ink)
        .on_edit(|s: &mut State| &mut s.settings.pages.secrets.form.value)
        .secure()
        .revealed(f.revealed)
        .grow(1.0)
        .min_w(0.0);
    let revealed = f.revealed;
    let toggle = IconButton::new(
        "settings/secrets/reveal",
        if revealed { &icons::VIEW_OFF } else { &icons::VIEW },
        if revealed { "Hide secret" } else { "Show secret" },
    )
    .size(IconSide::S28)
    .toggle(if revealed { Toggle::On } else { Toggle::Off })
    .disabled(f.value.text.is_empty())
    .on_press(move |s: &mut State, _: &mut Tx| form(s).revealed = !revealed)
    .build(look);
    row()
        .key("settings/secrets/value-box")
        .w_full()
        .min_h(68.0)
        .pl(10.0)
        .pr(4.0)
        .py(4.0)
        .gap(4.0)
        .radius(RADIUS_CONTROL)
        .border(1.0, t.line)
        .fill(t.field)
        .child(col().grow(1.0).min_w(0.0).py(4.0).child(input))
        .child(toggle)
}

/// `SourceField`: the value, masked while typed, or a file on this computer.
pub fn source(look: Look, f: &Form, allow_file: bool, value_label: Option<&str>) -> El {
    let t = look.t;
    let title = if f.file_mode { FILE } else { value_label.unwrap_or(VALUE) };
    let mut head = row().w_full().justify_between().center_y().gap(12.0).child(label(look, title));
    if allow_file {
        head = head.child(segmented(
            look,
            "settings/secrets/source",
            &format!("{VALUE} or {FILE}"),
            &[VALUE, FILE],
            usize::from(f.file_mode),
            SegmentSize::Small,
            |s: &mut State, i, _| {
                let f = form(s);
                f.file_mode = i == 1;
                f.revealed = false;
                f.value = TextEdit::new("").secure();
                f.file = None;
            },
        ));
    }
    let body = if f.file_mode {
        let choose = Button::new("settings/secrets/choose-file", CHOOSE_FILE)
            .variant(Variant::Secondary)
            .size(Size::Md)
            .on_press(|_: &mut State, tx: &mut Tx| State::secrets_pick_source(tx))
            .build(look);
        row().min_h(36.0).gap(10.0).center_y().child(choose).children(f.file.as_ref().map(|file| {
            row()
                .gap(6.0)
                .center_y()
                .min_w(0.0)
                .child(icons::glyph(&icons::FILE_01, IconSize::S14, t.ink3))
                .child(text(&file.file_name).font(mono(look, 12.0)).color(t.ink2).truncate())
        }))
    } else {
        masked(look, f, if value_label.is_some() { "" } else { VALUE_PLACEHOLDER })
    };
    col().w_full().gap(6.0).child(head).child(body)
}

/// `ScopeField`: All Projects, or a checked list of the Projects with a Git origin; origins already in scope stay.
pub fn scope(look: Look, f: &Form, choices: &[(String, String)]) -> El {
    let t = look.t;
    let chosen = f.scope.clone().unwrap_or_default();
    let mut listed: Vec<(String, String)> = choices.to_vec();
    for origin in &chosen {
        if !listed.iter().any(|(o, _)| o == origin) {
            listed.push((origin.clone(), origin.clone()));
        }
    }
    let radios = radio_group(
        look,
        "settings/secrets/scope",
        PROJECTS,
        &[ALL_PROJECTS, CHOSEN_PROJECTS],
        usize::from(f.scope.is_some()),
        |s: &mut State, i, _| {
            let f = form(s);
            f.scope = (i == 1).then(|| f.last_chosen.clone());
        },
    );
    let mut out = col().w_full().gap(8.0).child(label(look, PROJECTS)).child(radios);
    if f.scope.is_some() {
        let mut list = col().w_full().max_h(176.0).radius(RADIUS_CONTROL).border(1.0, t.line).clip_rounded(RADIUS_CONTROL);
        for (i, (origin, name)) in listed.iter().enumerate() {
            let on = chosen.contains(origin);
            let origin_owned = origin.clone();
            list = list.child(
                row()
                    .key(format!("settings/secrets/project/{i}"))
                    .role("checkbox")
                    .label(name.as_str())
                    .checked(on)
                    .focusable(true)
                    .no_window_drag()
                    .min_h(40.0)
                    .px(12.0)
                    .py(6.0)
                    .gap(10.0)
                    .center_y()
                    .hover(t.hover)
                    .on_press(move |s: &mut State| {
                        let f = form(s);
                        let mut next = f.scope.clone().unwrap_or_default();
                        if on {
                            next.retain(|o| o != &origin_owned);
                        } else {
                            next.push(origin_owned.clone());
                        }
                        f.last_chosen = next.clone();
                        f.scope = Some(next);
                    })
                    .child(check_box(look, on))
                    .child(
                        col()
                            .min_w(0.0)
                            .child(text(name).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink).truncate())
                            .children((name != origin).then(|| text(origin).font(mono(look, 11.0)).color(t.ink3).truncate())),
                    ),
            );
        }
        let mut indented = col().w_full().pl(26.0).gap(6.0).child(list);
        if chosen.is_empty() {
            indented = indented.child(inline_error(look, NO_PROJECTS, 12.0));
        }
        out = out.child(indented);
    }
    out
}

fn opt_in(look: Look, key: &str, (title, help): (&str, &str), on: bool, disabled: bool, warning: bool, toggle: fn(&mut Form, bool)) -> El {
    let t = look.t;
    let r =
        row()
            .key(format!("settings/secrets/opt-in/{key}"))
            .role("checkbox")
            .label(title)
            .checked(on && !disabled)
            .focusable(!disabled)
            .no_window_drag()
            .w_full()
            .gap(10.0)
            .child(el().mt(2.0).child(check_box(look, on && !disabled)))
            .child(col().grow(1.0).min_w(0.0).gap(2.0).child(text(title).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink)).child(
                text(help).font(look.ui(weight(TEXT_12, REGULAR))).color(if warning { t.orange_ink } else { t.ink3 }).w_full().wrap(),
            ));
    if disabled { r.opacity(0.6) } else { r.on_press(move |s: &mut State| toggle(form(s), !on)) }
}

/// `OptInsField`: the three opt-ins, each off by default; a file can't be kept in the environment, a login has only
/// unattended runs.
pub fn opt_ins(look: Look, f: &Form, file: bool, login: bool) -> El {
    let mut out = col().w_full().gap(12.0);
    if !login {
        out = out
            .child(opt_in(look, "ambient", AMBIENT, f.ambient, file, false, |f, on| {
                f.ambient = on;
                if on {
                    f.ask_each_use = false;
                }
            }))
            .child(opt_in(look, "ask-each-use", ASK_EACH_USE, f.ask_each_use, false, false, |f, on| {
                f.ask_each_use = on;
                if on {
                    f.ambient = false;
                }
            }));
    }
    out.child(opt_in(look, "unattended", UNATTENDED, f.unattended, false, true, |f, on| f.unattended = on))
}

/// The remove-export opt-in of Import passwords.
pub fn remove_export(look: Look, f: &Form) -> El {
    opt_in(look, "remove-export", (super::copy::REMOVE_EXPORT, super::copy::DELETE_EXPORT), f.remove_export, false, false, |f, on| {
        f.remove_export = on;
    })
}
