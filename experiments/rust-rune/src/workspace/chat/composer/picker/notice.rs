//! What the picker says under its tiles about the shown provider (`ProviderCliNotice`, `ProviderSetupBar` in the
//! picker): a sign-in card, or the CLI's own message with Install, Reinstall or Update; and the install offers behind
//! "+" (`InstallOffer`).

use rune::{El, Span, Tx, col, el, rich, row, text};

use super::cli::{self, CliState};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::elevation::with_shadows;
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CHIP, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::workspace::chat::composer::catalog;

/// The message as text with its backticked parts in the code face on `bg`.
fn message(look: Look, line: &str, ink: rune::Color, bg: rune::Color, ink_code: rune::Color, size: rune::TextStyle) -> El {
    let (mut content, mut spans) = (String::new(), Vec::new());
    for (part, code) in cli::parts(line) {
        let start = content.len();
        content.push_str(&part);
        if code {
            spans.push(Span::new(start, content.len()).mono().size(11.0).color(ink_code).bg(bg, 4.0));
        }
    }
    rich(content, spans).font(look.ui(size)).color(ink)
}

fn setup_card(look: Look, setup: &cli::Setup) -> El {
    let t = look.t;
    let mut buttons = row().gap(4.0).items_center().child(
        Button::new("composer/picker/setup/check", "Check again")
            .variant(Variant::Quiet)
            .size(Size::Sm)
            .on_press(|s: &mut State, _: &mut Tx| s.picker_read_cli())
            .build(look),
    );
    if setup.accounts {
        buttons = buttons.child(
            Button::new("composer/picker/setup/accounts", "Set up account")
                .size(Size::Sm)
                .on_press(|s: &mut State, _: &mut Tx| {
                    s.surfaces.close();
                    s.open_settings(Some(crate::settings::nav::Section::Accounts));
                })
                .build(look),
        );
    }
    let card = row()
        .key("composer/picker/setup")
        .role("status")
        .label(setup.title.clone())
        .w_full()
        .gap(8.0)
        .px(12.0)
        .py(8.0)
        .radius(RADIUS_CARD)
        .fill(t.surface)
        .border(1.0, t.line)
        .child(el().mt(1.0).child(icons::glyph(&icons::ALERT_CIRCLE, IconSize::S16, t.orange_ink)))
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .gap(6.0)
                .child(col().gap(2.0).child(text(setup.title.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink)).child(message(
                    look,
                    &setup.detail,
                    t.ink3,
                    t.inset,
                    t.ink,
                    weight(TEXT_12, REGULAR),
                )))
                .child(buttons),
        );
    with_shadows(card, crate::theme::elevation::shadow_hairline(t)).mb(8.0)
}

fn update_button(s: &State, look: Look, provider: &'static str, label: &str) -> El {
    let t = look.t;
    let picker = &s.composer.picker;
    let busy = picker.updating == Some(provider);
    let status = picker.cli.as_ref().and_then(|all| all.get(provider));
    let words = if busy { cli::working(status).to_owned() } else { format!("{label} {}", cli::action_name(provider)) };
    let button = row()
        .key(format!("composer/picker/update/{provider}"))
        .role("button")
        .label(words.clone())
        .h(28.0)
        .px(10.0)
        .gap(6.0)
        .items_center()
        .radius(RADIUS_CHIP)
        .fill(t.surface)
        .border(1.0, t.line)
        .no_window_drag()
        .children(busy.then(|| crate::ui::spinner(t, 12.0)))
        .child(text(words).font(look.ui(weight(TEXT_12, SEMIBOLD))).color(t.ink));
    let button = with_shadows(button, crate::theme::elevation::shadow_hairline(t));
    if busy {
        button.opacity(crate::ui::button::DISABLED_OPACITY).disabled(true)
    } else {
        button.hover(t.hover).on_press(move |s: &mut State| s.picker_update_cli(provider))
    }
}

/// The notice for `provider`, when its CLI isn't ready.
pub fn provider(s: &State, look: Look, provider: &'static str) -> Option<El> {
    let t = look.t;
    let status = s.composer.picker.cli.as_ref()?.get(provider)?;
    if status.state == CliState::Ready {
        return None;
    }
    let body = if status.state == CliState::LoggedOut {
        setup_card(look, &cli::provider_setup(provider, Some(status))?)
    } else {
        let line = cli::notice(Some(status))?;
        let action = cli::action(provider, Some(status));
        col()
            .key("composer/picker/notice")
            .role("status")
            .w_full()
            .mx(4.0)
            .mb(4.0)
            .gap(8.0)
            .px(10.0)
            .py(8.0)
            .radius(RADIUS_CONTROL)
            .fill(t.inset)
            .child(message(look, &line, t.ink2, t.surface, t.ink, weight(TEXT_12, REGULAR)))
            .children(action.map(|label| row().justify_end().pt(2.0).child(update_button(s, look, provider, label))))
    };
    Some(col().w_full().px(4.0).pt(6.0).child(body))
}

/// The cards behind "+": an agent Milagre doesn't install itself, and the command that does.
pub fn offers(s: &State, look: Look) -> El {
    let t = look.t;
    let copied = s.composer.picker.copied;
    let mut list = col()
        .key("composer/picker/offers")
        .w_full()
        .min_h(0.0)
        .max_h(super::LIST_MAX)
        .shrink()
        .gap(8.0)
        .px(8.0)
        .py(8.0)
        .scroll(rune::ScrollSpec::default());
    for provider in cli::installable(s.composer.picker.cli.as_ref()) {
        let Some(offer) = cli::offer(provider) else { continue };
        let copy = Button::new("composer/picker/offer/copy", if copied { "Copied" } else { "Copy" })
            .variant(Variant::Secondary)
            .size(Size::Xs)
            .on_press(move |s: &mut State, tx: &mut Tx| {
                crate::platform::clipboard::copy_rich_text(tx, offer.command, None);
                s.composer.picker.copied = true;
            })
            .build(look);
        list = list.child(
            col()
                .key(format!("composer/picker/offer/{provider}"))
                .w_full()
                .gap(8.0)
                .px(12.0)
                .py(12.0)
                .radius(RADIUS_CONTROL)
                .border(1.0, t.line)
                .child(
                    row()
                        .gap(8.0)
                        .items_center()
                        .child(catalog::logo_mono(provider, 16.0, t.ink))
                        .child(text(offer.title).font(look.ui(weight(TEXT_13, SEMIBOLD))).color(t.ink)),
                )
                .child(text(offer.detail).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).wrap())
                .child(
                    row()
                        .w_full()
                        .gap(8.0)
                        .items_center()
                        .py(4.0)
                        .pr(4.0)
                        .pl(8.0)
                        .radius(RADIUS_CONTROL)
                        .fill(t.inset)
                        .child(
                            text(offer.command)
                                .font(crate::workspace::panel::changes::kit::mono(look, 11.0))
                                .color(t.ink)
                                .wrap()
                                .grow(1.0)
                                .shrink(),
                        )
                        .child(copy),
                )
                .child(text(offer.after).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3).wrap()),
        );
    }
    list
}
