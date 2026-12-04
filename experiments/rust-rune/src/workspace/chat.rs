//! The Chat area: transparent over the page, the open Chat's transcript in the Appearance column, and the
//! [`composer`] at its foot; while the new-Chat tray is open, the tray instead. The transcript here is the shell's
//! stand-in; the Chat packages replace it with Markdown, tool rows and approvals.

pub mod composer;

use rune::{El, ScrollSpec, col, el, row, text};

use super::model::TranscriptItem;
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::typography::{MEDIUM, TEXT_13, weight};
use crate::ui::overlay::Layer;
use crate::ui::spinner;

/// The space under the last message and around the composer.
pub const COMPOSER_GAP: f32 = 16.0;
pub const COMPOSER_HEIGHT: f32 = 126.0;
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

/// The Chat area, filling the space between the sidebar card and the panel cards, with `.chat-column`'s inset.
pub fn card(s: &State, look: Look, layer: &mut Layer) -> El {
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
        .children(s.composer.new_chat.is_none().then(|| transcript(s, look, column)))
        .child(if s.composer.new_chat.is_some() {
            composer::new_chat_view(s, look, column, layer)
        } else {
            composer::view(s, look, column, layer)
        })
}
