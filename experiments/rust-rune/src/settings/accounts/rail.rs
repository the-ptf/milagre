//! The list beside the detail (`accounts/AccountList.tsx`): every account, Add account, the providers signed in from
//! a terminal, and the Usage limits rule.

use rune::{El, col, el, row, text};

use super::list::{account_rows, account_status, account_title, listed_terminal_rows, row_key};
use super::parts::{default_chip, provider_tile, status_line};
use super::{Pick, State};
use crate::icons::{self, IconSize};
use crate::settings::styles::Styled;
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CONTROL;
use crate::theme::typography::{MEDIUM, TEXT_12, weight};
use crate::workspace::chat::composer::catalog::{logo, provider_name};

/// The list column's width (`minmax(220px, 300px)`).
pub const WIDTH: f32 = 300.0;

fn item(look: Look, key: String, label: String, current: bool, min_h: f32, body: El) -> El {
    let t = look.t;
    let e = row()
        .key(key)
        .role("button")
        .label(label)
        .w_full()
        .min_h(min_h)
        .px(10.0)
        .py(8.0)
        .gap(12.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .no_window_drag()
        .focusable(true)
        .child(body);
    if current { e.fill(t.hover2).current(rune::Current::True) } else { e.hover(t.hover) }
}

fn heading(look: Look, words: &str) -> El {
    row()
        .min_h(32.0)
        .px(10.0)
        .pt(12.0)
        .pb(4.0)
        .center_y()
        .child(text(words.to_string()).font(look.ui(weight(TEXT_12, MEDIUM))).color(look.t.ink3).role("heading").level(3))
}

/// The list for `pick`.
pub fn view(s: &State, look: Look, pick: Option<&Pick>) -> El {
    let t = look.t;
    let page = &s.settings.pages.accounts;
    let snapshot = page.snapshot.as_ref();
    let installed = |provider: &str| {
        snapshot.and_then(|snapshot| snapshot.providers.iter().find(|group| group.provider == provider)).is_none_or(|group| group.installed)
    };
    let mut nav = col().key("settings/accounts/list").role("navigation").label("Accounts").w_full().gap(1.0).pr(12.0);
    for row_ in snapshot.map(account_rows).unwrap_or_default() {
        let key = row_key(row_.provider, &row_.account.id);
        let (status, tone) = account_status(row_.provider, row_.account, installed(row_.provider));
        let title = account_title(row_.provider, row_.account);
        let current = matches!(pick, Some(Pick::Account(chosen)) if *chosen == key);
        let words = col()
            .grow(1.0)
            .min_w(0.0)
            .gap(2.0)
            .child(
                row()
                    .gap(6.0)
                    .center_y()
                    .min_w(0.0)
                    .child(text(title.clone()).medium13(look).min_w(0.0).truncate())
                    .children(row_.is_default.then(|| default_chip(look))),
            )
            .child(status_line(look, tone, &status));
        let target = key.clone();
        nav = nav.child(
            item(
                look,
                format!("settings/accounts/row/{key}"),
                title,
                current,
                56.0,
                row().gap(12.0).center_y().min_w(0.0).child(provider_tile(look, row_.provider, 32.0)).child(words),
            )
            .on_press(move |s: &mut State| s.accounts_pick(Pick::Account(target.clone()))),
        );
    }
    let add = row()
        .gap(12.0)
        .center_y()
        .child(el().size(32.0, 32.0).center().child(icons::glyph(&icons::ADD_01, IconSize::S16, t.ink3)))
        .child(text("Add account").font(look.ui(crate::theme::typography::TEXT_13)).color(t.ink2));
    nav = nav.child(
        item(look, "settings/accounts/add-row".into(), "Add account".into(), false, 40.0, add)
            .on_press_tx(|s: &mut State, tx: &mut rune::Tx| s.accounts_open_dialog(tx)),
    );
    let terminal = snapshot.map(listed_terminal_rows).unwrap_or_default();
    if !terminal.is_empty() {
        nav = nav.child(heading(look, "Signed in from a terminal"));
    }
    for entry in terminal {
        let provider = entry.provider.clone();
        let current = matches!(pick, Some(Pick::Terminal(chosen)) if *chosen == provider);
        let body = row().gap(12.0).center_y().min_w(0.0).child(logo(&provider, 18.0, t.ink)).child(
            row()
                .gap(6.0)
                .min_w(0.0)
                .child(text(provider_name(&provider)).medium13(look))
                .child(text(entry.detail.clone()).hint12(look).min_w(0.0).truncate()),
        );
        nav = nav.child(
            item(look, format!("settings/accounts/terminal/{provider}"), provider_name(&provider).into(), current, 40.0, body)
                .on_press(move |s: &mut State| s.accounts_pick(Pick::Terminal(provider.clone()))),
        );
    }
    nav = nav.child(heading(look, "Rules"));
    let limits = match page.auto_switch {
        None => "Checking…",
        Some(true) => "Auto-switch on",
        Some(false) => "Auto-switch off",
    };
    let body = row()
        .gap(12.0)
        .center_y()
        .min_w(0.0)
        .child(el().size(32.0, 32.0).radius(RADIUS_CONTROL).fill(t.field).center().a11y_hidden().child(icons::glyph(
            &icons::DASHBOARD_SPEED_02,
            IconSize::S16,
            t.ink2,
        )))
        .child(col().min_w(0.0).gap(2.0).child(text("Usage limits").medium13(look).truncate()).child(text(limits).hint12(look).truncate()));
    nav = nav.child(
        item(look, "settings/accounts/limits-row".into(), "Usage limits".into(), matches!(pick, Some(Pick::Limits)), 56.0, body)
            .on_press(|s: &mut State| s.accounts_pick(Pick::Limits)),
    );
    nav.w(WIDTH).shrink().border_sides([0.0, 1.0, 0.0, 0.0], t.line)
}
