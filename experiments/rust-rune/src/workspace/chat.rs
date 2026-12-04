//! The Chat area: the open Chat's transcript in the Appearance column over the page, and the composer at its foot.
//! The transcript and composer here are the shell's stand-ins; the Chat packages replace them with Markdown, tool
//! rows, approvals and the rich composer.

use rune::{El, ScrollSpec, col, el, row, text};

use super::model::TranscriptItem;
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CARD;
use crate::theme::typography::{MEDIUM, TEXT_13, weight};
use crate::ui::spinner;

/// The space under the last message and around the composer.
pub const COMPOSER_GAP: f32 = 16.0;
pub const COMPOSER_HEIGHT: f32 = 126.0;
/// The composer's distance from the Chat area's bottom; the frame's `COMPOSER_FOOT` and gutter sit under that.
pub const COMPOSER_BOTTOM: f32 = 0.0;
pub const BUBBLE_RADIUS: f32 = 18.0;
pub const SEND_BUTTON: f32 = 28.0;

fn item(s: &State, look: Look, i: usize, item: &TranscriptItem) -> El {
    let key = format!("chat/item/{i}");
    let t = look.t;
    match item {
        TranscriptItem::User(body) => row().w_full().justify_end().child(
            el().max_w(460.0).px(14.0).py(8.0).radius(BUBBLE_RADIUS).fill(t.field).child(crate::markdown::prompt::prompt(look, &key, body)),
        ),
        TranscriptItem::Assistant(body) => crate::markdown::reply(s, look, i, body),
        TranscriptItem::Activity { summary, running } => row()
            .key(key)
            .gap(8.0)
            .items_center()
            .child(if *running { spinner(t, 13.0) } else { icons::glyph(&icons::AI_BRAIN_01, IconSize::S14, t.ink3) })
            .child(text(summary.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink3).truncate()),
    }
}

fn transcript(s: &State, look: Look, column: f32) -> El {
    col().key("chat/scroll").grow(1.0).w_full().items_center().scroll(ScrollSpec::stick_bottom()).child(
        col()
            .key("chat/column")
            .w_full()
            .max_w(column)
            .gap(20.0)
            .pt(24.0)
            .pb(COMPOSER_GAP)
            .selection_group(true)
            .children(s.model.chat.items.iter().enumerate().map(|(i, it)| item(s, look, i, it))),
    )
}

fn composer(s: &State, look: Look, column: f32) -> El {
    let t = look.t;
    let send = el()
        .key("composer/send")
        .size(SEND_BUTTON, SEND_BUTTON)
        .radius(SEND_BUTTON / 2.0)
        .fill(t.ink)
        .center()
        .role("button")
        .label(if s.model.chat.running { "Stop" } else { "Send" })
        .child(icons::glyph(if s.model.chat.running { &icons::STOP } else { &icons::ARROW_UP_02 }, IconSize::S14, t.on_ink));
    col()
        .key("composer")
        .w_full()
        .max_w(column)
        .h(COMPOSER_HEIGHT)
        .mb(COMPOSER_BOTTOM)
        .padding(14.0)
        .radius(RADIUS_CARD)
        .border(1.0, t.line_strong)
        .fill(t.surface)
        .justify_between()
        .child(text("Steer the agent…").font(look.ap.chat()).color(t.ink4).px(2.0).pt(2.0))
        .child(
            row()
                .items_center()
                .gap(8.0)
                .child(icons::glyph(&icons::ATTACHMENT_01, IconSize::S16, t.ink3))
                .child(el().grow(1.0))
                .child(rune::icon(&icons::LOGO_CLAUDE, 14.0))
                .child(text("Opus · Medium").font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink2))
                .child(send),
        )
}

/// The Chat area: transparent over the page, the transcript's column centred in it and the composer at its foot.
pub fn card(s: &State, look: Look) -> El {
    let area = super::chat_right(s) - super::main_left(s);
    let column = look.ap.column_width(f32::INFINITY);
    col()
        .key("card")
        .grow(1.0)
        .min_h(0.0)
        .w_full()
        .pl(look.ap.column_inset(area))
        .pr(crate::theme::appearance::COLUMN_PAD)
        .items_center()
        .child(transcript(s, look, column))
        .child(composer(s, look, column))
}
