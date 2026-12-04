//! The Secrets page: the intro, the vault's secrets (or its lock), the logins, and who it is shared with.

use rune::{El, Tx, col, el, row, text};

use super::copy::*;
use super::{Dialog, Model, Secret};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::settings::browser::parts::{inline_error, mono};
use crate::settings::browser::{ago, now};
use crate::settings::rows::{check_box_when, group_with, page_title, row_key};
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_10, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, IconButton, Size, Variant};
use crate::ui::overlay::Layer;

fn badge(look: Look, label: &str) -> El {
    let t = look.t;
    let warning = label == UNATTENDED_FLAG;
    row()
        .px(6.0)
        .py(2.0)
        .radius(999.0)
        .fill(if warning { t.orange_tint } else { t.field })
        .child(text(label).font(look.ui(weight(TEXT_10, MEDIUM))).color(if warning { t.orange_ink } else { t.ink2 }).nowrap())
}

fn scope_line(s: &State, secret: &Secret, choices: &[(String, String)]) -> String {
    match secret.projects.as_deref() {
        Some([origin]) => choices.iter().find(|(o, _)| o == origin).map_or_else(|| origin.clone(), |(_, name)| name.clone()),
        projects => scope_text(projects),
    }
    .to_string()
        + &format!(" · {}", secret.last_used_at.map_or_else(|| NEVER_USED.to_string(), |at| last_used(&ago(at, now(s)))))
}

fn icon(look: Look, key: String, glyph: &'static rune::Icon, label: &str, dialog: Dialog) -> El {
    IconButton::new(key, glyph, label).on_press(move |s: &mut State, _: &mut Tx| s.secrets_open(dialog.clone())).build(look)
}

fn secret_row(look: Look, s: &State, i: usize, secret: &Secret, choices: &[(String, String)], here: &str) -> El {
    let t = look.t;
    let flags = flags(secret.ambient, secret.ask_each_use, secret.unattended);
    let login = secret.login.as_ref();
    let mut head = row().w_full().flex_wrap().gap(8.0).center_y();
    head = match login {
        Some(login) => head.child(text(login_host(&login.origin)).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).truncate()).child(
            text(if login.username.is_empty() { NOBODY } else { &login.username })
                .font(look.ui(weight(TEXT_12, REGULAR)))
                .color(t.ink2)
                .truncate(),
        ),
        None => {
            let detail = if secret.kind == "file" { secret.file_name.clone() } else { secret.hint.as_ref().map(|h| format!("…{h}")) };
            head.child(text(&secret.name).font(weight(mono(look, 13.0), MEDIUM)).color(t.ink).truncate())
                .children(detail.map(|d| text(d).font(mono(look, 12.0)).color(t.ink3).truncate()))
        }
    };
    head = head.children(flags.iter().map(|f| badge(look, f)));
    let mut meta = scope_line(s, secret, choices);
    if login.is_none() && !secret.changed_on.is_empty() && secret.changed_on != here {
        meta = format!("{meta} · {}", changed_on(&secret.changed_on));
    }
    let name = secret.name.clone();
    let prefix = format!("settings/secrets/{}/{i}", if login.is_some() { "login" } else { "secret" });
    let mut buttons = row().gap(2.0).center_y().child(icon(
        look,
        format!("{prefix}/replace"),
        &icons::KEY_01,
        if login.is_some() { REPLACE_PASSWORD } else { REPLACE },
        Dialog::Replace(name.clone()),
    ));
    buttons = buttons.child(icon(look, format!("{prefix}/edit"), &icons::EDIT_02, EDIT, Dialog::Edit(name.clone())));
    if login.is_none() {
        let log_name = name.clone();
        buttons = buttons.child(
            IconButton::new(format!("{prefix}/log"), &icons::CLOCK_01, LOG)
                .on_press(move |s: &mut State, _: &mut Tx| s.secrets_show_log(&log_name))
                .build(look),
        );
    }
    buttons = buttons.child(icon(look, format!("{prefix}/delete"), &icons::DELETE_02, REMOVE, Dialog::Delete(name)));
    row()
        .key(prefix.clone())
        .role("group")
        .label(secret.title())
        .w_full()
        .px(16.0)
        .py(12.0)
        .gap(12.0)
        .center_y()
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .gap(4.0)
                .child(head)
                .children(secret.note.as_ref().map(|n| text(n).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).w_full().wrap()))
                .child(text(meta).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).w_full().truncate()),
        )
        .child(buttons)
}

pub(super) fn skeleton(look: Look, bars: usize) -> El {
    col().w_full().padding(16.0).gap(8.0).children((0..bars).map(|_| el().w_full().h(36.0).radius(RADIUS_CONTROL).fill(look.t.field)))
}

fn empty(look: Look, key: &str, words: &str) -> El {
    let t = look.t;
    col()
        .key(key)
        .w_full()
        .px(24.0)
        .py(40.0)
        .gap(4.0)
        .center()
        .child(icons::glyph(&icons::KEY_01, IconSize::S18, t.ink4).mb(4.0))
        .child(text(words).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).wrap())
}

fn actions(look: Look, unlocked: bool, import: (&str, fn(&mut Tx)), add: (&str, Dialog)) -> El {
    let (import_label, pick) = import;
    let (add_label, dialog) = add;
    row()
        .gap(8.0)
        .child(
            el().key(row_key(import_label)).child(
                Button::new(format!("settings/secrets/import/{import_label}"), import_label)
                    .variant(Variant::Secondary)
                    .size(Size::Sm)
                    .disabled(!unlocked)
                    .on_press(move |_: &mut State, tx: &mut Tx| pick(tx))
                    .build(look),
            ),
        )
        .child(
            el().key(row_key(add_label)).child(
                Button::new(format!("settings/secrets/add/{add_label}"), add_label)
                    .size(Size::Sm)
                    .disabled(!unlocked)
                    .on_press(move |s: &mut State, _: &mut Tx| s.secrets_open(dialog.clone()))
                    .build(look),
            ),
        )
}

fn rows_or(look: Look, model: &Model, list: Vec<El>, bars: usize, empty_key: &str, empty_words: &str) -> Vec<El> {
    if model.secrets.is_none() {
        vec![skeleton(look, bars)]
    } else if list.is_empty() {
        vec![empty(look, empty_key, empty_words)]
    } else {
        list
    }
}

fn sharing(look: Look, s: &State, model: &Model) -> El {
    let t = look.t;
    let busy = s.settings_loading(super::actions::SHARE);
    let rows: Vec<El> = if model.sharing.is_empty() {
        vec![text(SHARING_EMPTY).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink3).px(16.0).py(12.0).w_full().wrap()]
    } else {
        model
            .sharing
            .iter()
            .map(|peer| {
                let (id, on) = (peer.id.clone(), peer.shared);
                let line = row()
                    .key(format!("settings/secrets/share/{}", peer.id))
                    .role("checkbox")
                    .label(peer.name.as_str())
                    .checked(on)
                    .no_window_drag()
                    .w_full()
                    .min_h(48.0)
                    .px(16.0)
                    .py(8.0)
                    .gap(12.0)
                    .center_y();
                let line = if busy {
                    line.disabled(true)
                } else {
                    line.focusable(true).hover(t.hover).on_press(move |s: &mut State| s.secrets_share(&id, !on))
                };
                line.child(check_box_when(look, on, !busy).key(format!("settings/secrets/share/{}/box", peer.id)))
                    .child(col().grow(1.0).min_w(0.0).child(text(&peer.name).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink)).children(
                        peer.pending_removal.then(|| text(removing(&peer.name)).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3)),
                    ))
                    .child(
                        row()
                            .gap(6.0)
                            .center_y()
                            .child(el().size(6.0, 6.0).radius(3.0).fill(if peer.online { t.green } else { t.ink4 }))
                            .child(text(if peer.online { ONLINE } else { OFFLINE }).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3)),
                    )
            })
            .collect()
    };
    let footer = (!model.sharing.is_empty()).then_some(SHARING_INTRO);
    let mut out = group_with(look, s, Some(SHARING_TITLE), None, footer, rows);
    if let Some(e) = &model.sharing_error {
        out = out.child(inline_error(look, e, 12.0).mt(8.0).px(4.0));
    }
    out
}

pub fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    let t = look.t;
    let model = &s.settings.pages.secrets;
    let unlocked = model.unlocked == Some(true);
    let locked = model.unlocked == Some(false);
    let choices: Vec<(String, String)> =
        s.settings_projects().into_iter().filter_map(|p| p.origin.map(|o| (o.to_string(), p.name.to_string()))).collect();
    let here = s.settings_this_mac();
    let mut page = col()
        .w_full()
        .child(page_title(look, TITLE))
        .child(text(INTRO).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2).mt(8.0).w_full().wrap())
        .child(text(USAGE).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).mt(6.0).w_full().wrap());
    if locked {
        page = page.child(
            row()
                .key("settings/secrets/locked")
                .mt(24.0)
                .w_full()
                .padding(16.0)
                .gap(12.0)
                .radius(RADIUS_CARD)
                .border(1.0, t.line)
                .fill(t.surface)
                .child(el().mt(2.0).child(icons::glyph(&icons::LOCK_KEY, IconSize::S16, t.ink3)))
                .child(text(LOCKED).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2).grow(1.0).min_w(0.0).wrap()),
        );
    } else {
        let plain: Vec<El> = model.plain().iter().enumerate().map(|(i, secret)| secret_row(look, s, i, secret, &choices, &here)).collect();
        let action = actions(look, unlocked, (IMPORT_ENV, State::secrets_pick_env), (ADD, Dialog::Add));
        page = page.child(group_with(look, s, None, Some(action), None, rows_or(look, model, plain, 2, "settings/secrets/empty", EMPTY)));
        let logins: Vec<El> =
            model.logins().iter().enumerate().map(|(i, secret)| secret_row(look, s, i, secret, &choices, &here)).collect();
        let action = actions(look, unlocked, (IMPORT_PASSWORDS, State::secrets_pick_logins), (ADD_LOGIN, Dialog::AddLogin));
        let footer = format!("{EXPORT_HELP} {DELETE_EXPORT}");
        page = page.child(text(LOGINS_INTRO).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2).mt(24.0).px(4.0).w_full().wrap()).child(
            group_with(
                look,
                s,
                Some(LOGINS_TITLE),
                Some(action),
                Some(&footer),
                rows_or(look, model, logins, 1, "settings/secrets/logins-empty", LOGINS_EMPTY),
            ),
        );
    }
    if let Some(e) = &model.error {
        page = page.child(inline_error(look, e, 13.0).mt(16.0));
    }
    page = page.child(sharing(look, s, model));
    super::dialogs::draw(look, s, layer);
    page
}
