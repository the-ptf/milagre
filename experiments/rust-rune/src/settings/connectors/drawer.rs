//! A connector's drawer (`ConnectorDrawer.tsx`): what it needs from you, the Email mailboxes or Linear's settings,
//! which accounts may use it, its tool names, and Edit, Sign in again, Sign out and Remove.

use rune::{El, Tx, col, el, row, text};

use super::copy::*;
use super::fields::{chip, connector_tile, modal, section, status, toggle};
use super::{Connector, Model, catalog};
use crate::app::State;
use crate::icons;
use crate::settings::browser::parts::mono;
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CARD, RADIUS_WINDOW};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_12, TEXT_13, TEXT_15, weight};
use crate::ui::button::{Button, IconButton, Size, Variant};
use crate::ui::overlay::Layer;
use crate::ui::scroll::scroll_area;

fn close(s: &mut State, _: &mut Tx) {
    s.connectors_close();
}

/// The connector the drawer shows: the one opened, else Linear's when search landed on one of its rows.
pub fn opened<'a>(s: &State, model: &'a Model) -> Option<&'a Connector> {
    match &model.open {
        Some(id) => model.find(id),
        None if !model.linear_dismissed && s.settings.highlight.as_deref().is_some_and(|h| LINEAR_TITLES.contains(&h)) => {
            model.connectors.as_ref()?.iter().find(|c| c.kind == "linear")
        }
        None => None,
    }
}

fn note(look: Look, words: &str, red: bool, action: Option<El>) -> El {
    let t = look.t;
    row()
        .key("settings/connectors/drawer/needs-you")
        .w_full()
        .radius(RADIUS_CARD)
        .fill(if red { t.red_tint } else { t.orange_tint })
        .px(14.0)
        .py(12.0)
        .gap(12.0)
        .center_y()
        .child(
            text(words)
                .font(look.ui(weight(TEXT_13, REGULAR)))
                .color(if red { t.red_ink } else { t.orange_ink })
                .grow(1.0)
                .min_w(0.0)
                .wrap_anywhere(),
        )
        .children(action)
}

fn small(look: Look, key: String, label: &str, variant: Variant, disabled: bool, f: impl Fn(&mut State, &mut Tx) + 'static) -> El {
    Button::new(key, label).variant(variant).size(Size::Sm).disabled(disabled).on_press(f).build(look)
}

fn needs_you(look: Look, model: &Model, c: &Connector) -> Option<El> {
    let id = c.id.clone();
    if c.state == "failed" {
        return Some(note(
            look,
            &catalog::state_line(c),
            true,
            Some(small(
                look,
                format!("settings/connectors/retry/{}", c.id),
                "Retry",
                Variant::Secondary,
                false,
                move |s: &mut State, _| s.connectors_check(&id),
            )),
        ));
    }
    if !c.needs_you() {
        return None;
    }
    let signing_in = model.signing_in.as_deref() == Some(c.id.as_str());
    let words = if signing_in {
        SIGNING_IN.to_string()
    } else if c.state == "needs-app" {
        needs_app(&c.name)
    } else {
        not_signed_in(&c.name)
    };
    let action = if signing_in {
        Some(small(look, format!("settings/connectors/cancel/{}", c.id), "Cancel", Variant::Secondary, false, |s: &mut State, _| {
            s.connectors_cancel_sign_in()
        }))
    } else if c.state == "needs-app" {
        Some(small(look, format!("settings/connectors/add-app/{}", c.id), "Add app", Variant::Primary, false, move |s: &mut State, _| {
            s.connectors_edit(&id)
        }))
    } else {
        (c.kind != "command").then(|| {
            small(
                look,
                format!("settings/connectors/sign-in/{}", c.id),
                "Sign in",
                Variant::Primary,
                model.signing_in.is_some(),
                move |s: &mut State, _| s.connectors_sign_in(&id),
            )
        })
    };
    Some(note(look, &words, false, action))
}

fn mailboxes(look: Look, c: &Connector) -> El {
    let t = look.t;
    col()
        .key("settings/connectors/mailboxes")
        .w_full()
        .gap(4.0)
        .child(section(look, MAILBOXES))
        .children(c.mailboxes.iter().map(|m| {
            let address = m.address.clone();
            row()
                .key(format!("settings/connectors/mailbox/{}", m.address))
                .w_full()
                .min_h(40.0)
                .gap(12.0)
                .center_y()
                .child(
                    col()
                        .grow(1.0)
                        .min_w(0.0)
                        .child(text(&m.address).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink).truncate())
                        .child(text(format!("{}:{}", m.host, m.port)).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).truncate()),
                )
                .child(
                    Button::new(format!("settings/connectors/forget/{}", m.address), "Forget")
                        .variant(Variant::DangerGhost)
                        .on_press(move |s: &mut State, _: &mut Tx| s.connectors_forget_mailbox(&address))
                        .build(look),
                )
        }))
        .child(
            Button::new("settings/connectors/add-mailbox", ADD_MAILBOX)
                .variant(Variant::Secondary)
                .on_press(|s: &mut State, _: &mut Tx| s.connectors_add(Some("email".into())))
                .build(look)
                .mt(4.0),
        )
}

fn access(look: Look, model: &Model, c: &Connector) -> El {
    let t = look.t;
    let mut out = col().w_full().gap(8.0).child(section(look, ACCESS_TITLE));
    if model.accounts.is_empty() {
        out = out.child(text(ACCESS_NONE).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).w_full().wrap());
    } else {
        let groups = c.groups();
        let several = groups.len() > 1;
        for group in groups {
            let mut card = col().w_full().radius(RADIUS_CARD).border(1.0, t.line).px(12.0).py(4.0);
            if several {
                card = card.child(text(&group.name).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2).pt(6.0).pb(2.0));
            }
            for account in &model.accounts {
                let label = catalog::account_name(account);
                let on = Connector::allows(&group.off, &account.key());
                let key = [Some(c.id.clone()), group.id.clone(), Some(account.key())].into_iter().flatten().collect::<Vec<_>>().join(":");
                let (id, account_c, workspace) = (c.id.clone(), account.clone(), group.id.clone());
                card = card.child(
                    row()
                        .w_full()
                        .min_h(36.0)
                        .gap(12.0)
                        .center_y()
                        .child(text(&label).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink).grow(1.0).min_w(0.0).truncate())
                        .child(toggle(
                            look,
                            format!("settings/connectors/access/{key}"),
                            &format!("{} for {label}", group.name),
                            on,
                            move |s| s.connectors_set_access(&id, &account_c, !on, workspace.as_deref()),
                        )),
                );
            }
            out = out.child(card);
        }
    }
    out.child(text(ACCESS_NOTE).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).w_full().wrap())
}

fn for_agents(look: Look, c: &Connector) -> El {
    let t = look.t;
    let lead = if c.state == "connected" { format!("{} tools, named ", c.tools.unwrap_or(0)) } else { "Its tools will be named ".into() };
    let mut words = row()
        .w_full()
        .flex_wrap()
        .center_y()
        .child(text(lead).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2))
        .child(text(format!("{}…", catalog::tool_prefix(c))).font(mono(look, 12.0)).color(t.ink2).px(4.0).radius(4.0).fill(t.field));
    if !c.built_in() {
        words = words.child(text(format!(" · {}", catalog::subtitle(c))).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink3).truncate());
    }
    col().w_full().gap(4.0).child(section(look, FOR_AGENTS)).child(words)
}

fn footer(look: Look, model: &Model, c: &Connector) -> El {
    let t = look.t;
    let bar = row().w_full().px(20.0).py(12.0).gap(8.0).center_y().border_sides([1.0, 0.0, 0.0, 0.0], t.line);
    let id = c.id.clone();
    if model.confirming_remove {
        return bar
            .key("settings/connectors/remove-question")
            .child(text(remove_question(&c.name)).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink).grow(1.0).min_w(0.0).wrap())
            .child(small(look, "settings/connectors/remove-cancel".into(), "Cancel", Variant::Secondary, false, |s: &mut State, _| {
                s.settings.pages.connectors.confirming_remove = false
            }))
            .child(small(look, "settings/connectors/remove-confirm".into(), "Remove", Variant::Danger, false, move |s: &mut State, _| {
                s.connectors_remove(&id)
            }));
    }
    let signs_in = c.kind == "url" && !c.needs_you();
    let remove = match c.kind.as_str() {
        "email" => Some("Forget all mailboxes"),
        "linear" => None,
        _ => Some("Remove"),
    };
    let (edit_id, again_id, out_id) = (c.id.clone(), c.id.clone(), c.id.clone());
    bar.children((!c.built_in()).then(|| {
        small(look, format!("settings/connectors/edit/{}", c.id), "Edit", Variant::Secondary, false, move |s: &mut State, _| {
            s.connectors_edit(&edit_id)
        })
    }))
    .children(signs_in.then(|| {
        small(
            look,
            format!("settings/connectors/sign-in-again/{}", c.id),
            "Sign in again",
            Variant::Secondary,
            model.signing_in.is_some(),
            move |s: &mut State, _| s.connectors_sign_in(&again_id),
        )
    }))
    .child(el().grow(1.0))
    .children(signs_in.then(|| {
        small(look, format!("settings/connectors/sign-out/{}", c.id), "Sign out", Variant::Quiet, false, move |s: &mut State, _| {
            s.connectors_sign_out(&out_id)
        })
    }))
    .children(remove.map(|label| {
        small(look, format!("settings/connectors/remove/{}", c.id), label, Variant::DangerGhost, false, |s: &mut State, _| {
            s.settings.pages.connectors.confirming_remove = true
        })
    }))
}

/// Draws the open connector's drawer into `layer`.
pub fn draw(look: Look, s: &State, layer: &mut Layer) {
    let t = look.t;
    let model = &s.settings.pages.connectors;
    let Some(c) = opened(s, model) else { return };
    let head = row()
        .w_full()
        .px(20.0)
        .py(16.0)
        .gap(12.0)
        .center_y()
        .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
        .child(connector_tile(look, c, false, true))
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .gap(2.0)
                .child(
                    row()
                        .gap(8.0)
                        .center_y()
                        .child(text(&c.name).font(look.ui(weight(TEXT_15, SEMIBOLD))).color(t.ink).truncate())
                        .children(c.built_in().then(|| chip(look, BUILT_IN, false))),
                )
                .child(status(look, c)),
        )
        .child(IconButton::new("settings/connectors/drawer/close", &icons::CANCEL_01, "Close").on_press(close).build(look));
    let mut body = col().w_full().px(20.0).py(20.0).gap(20.0).children(needs_you(look, model, c));
    if c.kind == "email" {
        body = body.child(mailboxes(look, c));
    }
    if c.kind == "linear" {
        body = body
            .child(col().w_full().radius(RADIUS_CARD).border(1.0, t.line).clip_rounded(RADIUS_CARD).child(super::linear::rows(look, s)));
    }
    body = body.child(access(look, model, c)).child(for_agents(look, c));
    let surface = col()
        .key(format!("settings/connectors/drawer/{}", c.id))
        .role("dialog")
        .label(c.name.as_str())
        .w(440.0)
        .h_full()
        .radius(RADIUS_WINDOW)
        .fill(t.surface)
        .clip_rounded(RADIUS_WINDOW)
        .child(head)
        .child(scroll_area(look, "settings/connectors/drawer/scroll", body, 0.0).grow(1.0))
        .child(footer(look, model, c));
    modal(look, "settings/connectors/drawer", surface, close, layer, true);
}
