//! `ProviderSetupBar`'s card: the alert icon, the title and what to do, and the buttons at its right.

use rune::{El, Span, Tx, col, row, text};

use super::message_parts;
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::logic::identity::capabilities::provider_capabilities;
use crate::logic::identity::providers::cli_name;
use crate::theme::Look;
use crate::theme::elevation::{shadow_xs, with_shadows};
use crate::theme::metrics::RADIUS_CARD;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::workspace::chat::composer::picker::cli::Setup;

/// The card's `mb-2`.
const MARGIN: f32 = 8.0;

fn detail(look: Look, words: &str) -> El {
    let t = look.t;
    let mut plain = String::new();
    let mut spans = Vec::new();
    for (part, code) in message_parts(words) {
        let start = plain.len();
        plain.push_str(&part);
        if code {
            spans.push(Span::new(start, plain.len()).mono().size(TEXT_11.size).color(t.ink).bg(t.inset, 4.0));
        }
    }
    text(plain).key("composer/provider-setup/detail").font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).spans(spans).w_full().wrap()
}

fn buttons(s: &State, look: Look, provider: &'static str, setup: &Setup) -> El {
    let check = Button::new("composer/provider-setup/check", "Check again")
        .variant(Variant::Quiet)
        .size(Size::Sm)
        .on_press(|s: &mut State, tx: &mut Tx| s.provider_setup_check_again(tx.clock()))
        .build(look);
    let accounts = setup.accounts.then(|| {
        Button::new("composer/provider-setup/accounts", "Set up account")
            .size(Size::Sm)
            .on_press(|s: &mut State, _: &mut Tx| s.open_settings(Some(crate::settings::nav::Section::Accounts)))
            .build(look)
    });
    let install = (s.provider_cli_missing() && provider_capabilities(Some(provider)).managed_install).then(|| {
        let installing = s.provider_cli.installing == Some(provider);
        Button::new(
            "composer/provider-setup/install",
            if installing { "Installing…".to_owned() } else { format!("Install {}", cli_name(Some(provider))) },
        )
        .size(Size::Sm)
        .disabled(installing)
        .on_press(move |s: &mut State, tx: &mut Tx| s.provider_setup_install(provider, tx.clock()))
        .build(look)
    });
    row().gap(4.0).items_center().self_center().child(check).children(accounts).children(install)
}

/// The card, `None` when the provider can run.
pub fn card(s: &State, look: Look) -> Option<El> {
    let t = look.t;
    let setup = s.provider_setup()?;
    let provider = s.composer.provider;
    let body = col()
        .grow(1.0)
        .min_w(0.0)
        .gap(2.0)
        .child(text(setup.title.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).w_full().wrap())
        .child(detail(look, &setup.detail));
    let card = row()
        .key("composer/provider-setup")
        .role("status")
        .label(setup.title.clone())
        .w_full()
        .mb(MARGIN)
        .px(12.0)
        .py(8.0)
        .gap(8.0)
        .items_start()
        .radius(RADIUS_CARD)
        .fill(t.surface)
        .border(1.0, t.line)
        .child(icons::glyph(&icons::ALERT_CIRCLE, IconSize::S16, t.orange_ink).mt(1.0))
        .child(body)
        .child(buttons(s, look, provider, &setup));
    Some(with_shadows(card, shadow_xs()))
}
