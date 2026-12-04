//! Queued messages (`QueuedMessages.tsx`, `queued-messages.mjs`), docked above the composer: messages sent while a
//! turn runs that wait for it to end, oldest first. A `surface` card at `rounded-card` with `shadow-raised`, a
//! "Queued · when they go" line, and per row Send now (Stop and send when the provider cannot steer) and Remove.

use rune::{El, col, row, text};

use super::{Composer, catalog};
use crate::app::State;
use crate::icons;
use crate::logic::activity::queued::queue_status;
use crate::theme::Look;
use crate::theme::elevation::{shadow_raised, with_shadows};
use crate::theme::metrics::{RADIUS_CARD, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, IconButton, IconSide, Size, Variant};

fn entry(look: Look, i: usize, body: &str, files: usize, stop_and_send: bool) -> El {
    let t = look.t;
    let shown = if body.trim().is_empty() { format!("{files} attachments") } else { body.lines().next().unwrap_or_default().to_owned() };
    row()
        .key(format!("composer/queued/{i}"))
        .role("group")
        .label(format!("Queued: {shown}"))
        .w_full()
        .h(36.0)
        .px(8.0)
        .gap(8.0)
        .items_center()
        .radius(RADIUS_INLINE)
        .hover(t.hover)
        .child(text(shown).font(look.ui(TEXT_13)).color(t.ink).truncate().grow(1.0).shrink())
        .child(
            Button::new(format!("composer/queued/{i}/send"), if stop_and_send { "Stop and send" } else { "Send now" })
                .variant(Variant::Quiet)
                .size(Size::Xs)
                .on_press(move |s: &mut State, _| s.composer_send_queued(i))
                .build(look),
        )
        .child(
            IconButton::new(format!("composer/queued/{i}/remove"), &icons::CANCEL_01, "Remove queued message")
                .size(IconSide::S24)
                .on_press(move |s: &mut State, _| s.composer_remove_queued(i))
                .build(look),
        )
}

/// The card over the composer.
pub fn view(c: &Composer, look: Look) -> El {
    let t = look.t;
    let stop_and_send = !catalog::can_steer(c.provider);
    let status = queue_status(c.queued.len(), c.queue_held, c.running);
    let card = col()
        .key("composer/queued")
        .role("list")
        .label("Queued messages")
        .w_full()
        .padding(6.0)
        .radius(RADIUS_CARD)
        .fill(t.surface)
        .border(1.0, t.line)
        .child(
            row()
                .px(8.0)
                .pt(2.0)
                .pb(4.0)
                .gap(4.0)
                .child(text("Queued").font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2))
                .child(text(format!("\u{b7} {status}")).font(look.ui(TEXT_12)).color(t.ink3)),
        )
        .children(c.queued.iter().enumerate().map(|(i, message)| entry(look, i, &message.body, message.files.len(), stop_and_send)));
    with_shadows(card, shadow_raised(t))
}
