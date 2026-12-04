//! Queued messages (`QueuedMessages.tsx`, `queued-messages.mjs`), docked above the composer: messages sent while a
//! turn runs that wait for it to end, oldest first. A `surface` card at `rounded-card` with `shadow-overlay`, 8 above
//! the composer, a "Queued · when they go" line, and per row the message, its attachments, Send now (Stop and send
//! while a turn runs on a provider that cannot steer) and Remove from queue. Both are off while the Chat takes no
//! messages.

use rune::{El, col, row, text};

use super::catalog;
use crate::app::State;
use crate::data::QueuedMessage;
use crate::icons;
use crate::logic::activity::queued::queue_status;
use crate::platform::dialogs::IMAGE_TYPES;
use crate::theme::Look;
use crate::theme::elevation::{shadow_overlay, with_shadows};
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, IconButton, IconSide, Size, Variant};

/// `attachmentNote`: "2 images, 1 file".
fn attachment_note(message: &QueuedMessage) -> String {
    let image = |path: &str| path.rsplit('.').next().is_some_and(|ext| IMAGE_TYPES.contains(&ext.to_ascii_lowercase().as_str()));
    let images = message.files.iter().filter(|path| image(path)).count();
    let files = message.files.len() - images;
    let count = |n: usize, word: &str| (n > 0).then(|| format!("{n} {word}{}", if n == 1 { "" } else { "s" }));
    [count(images, "image"), count(files, "file")].into_iter().flatten().collect::<Vec<_>>().join(", ")
}

fn entry(look: Look, i: usize, message: &QueuedMessage, stop_and_send: bool, disabled: bool) -> El {
    let t = look.t;
    let body = crate::logic::copy::js::trim(&message.body);
    let shown = if body.is_empty() { "Attachments".to_owned() } else { body.to_owned() };
    let note = attachment_note(message);
    let font = look.ui(weight(TEXT_13, REGULAR));
    let words = row()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .child(text(shown.clone()).font(font).color(t.ink).truncate().shrink())
        .children((!note.is_empty()).then(|| text(format!(" \u{b7} {note}")).font(font).color(t.ink3).nowrap()));
    row()
        .key(format!("composer/queued/{i}"))
        .role("listitem")
        .label(format!("Queued: {shown}"))
        .w_full()
        .px(8.0)
        .py(4.0)
        .gap(8.0)
        .items_center()
        .radius(RADIUS_CONTROL)
        .hover(t.hover)
        .child(words)
        .child(
            Button::new(format!("composer/queued/{i}/send"), if stop_and_send { "Stop and send" } else { "Send now" })
                .variant(Variant::Quiet)
                .size(Size::Xs)
                .disabled(disabled)
                .on_press(move |s: &mut State, _| s.composer_send_queued(i))
                .build(look),
        )
        .child(
            IconButton::new(format!("composer/queued/{i}/remove"), &icons::CANCEL_01, "Remove from queue")
                .size(IconSide::S24)
                .disabled(disabled)
                .on_press(move |s: &mut State, _| s.composer_remove_queued(i))
                .build(look)
                .help("Remove from queue"),
        )
}

/// The card over the composer.
pub fn view(s: &State, look: Look) -> El {
    let t = look.t;
    let c = &s.composer;
    let stop_and_send = c.running && !catalog::can_steer(c.provider);
    let disabled = c.block.is_some();
    let status = queue_status(c.queued.len(), c.queue_held, c.running);
    let card = col()
        .key("composer/queued")
        .role("list")
        .label("Queued messages")
        .w_full()
        .mb(8.0)
        .padding(6.0)
        .radius(RADIUS_CARD)
        .fill(t.surface)
        .child(
            row()
                .px(8.0)
                .pt(2.0)
                .pb(4.0)
                .child(text("Queued").font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2))
                .child(text(format!(" \u{b7} {status}")).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3)),
        )
        .children(c.queued.iter().enumerate().map(|(i, message)| entry(look, i, message, stop_and_send, disabled)));
    with_shadows(card, shadow_overlay(t))
}
