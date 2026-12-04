//! The Chat card: `page` under the top row with a hairline and rounded top corners, the open Chat's transcript in
//! the Appearance column, and the [`composer`] at its foot; while the new-Chat tray is open, the tray instead. The
//! transcript here is the shell's stand-in; the Chat packages replace it with Markdown, tool rows and approvals.

pub mod composer;

pub mod find;
pub mod pills;
pub mod transcript;

use rune::{El, col};

use super::{CARD_BORDER, CARD_RADIUS};
use crate::app::State;
use crate::theme::Look;
use crate::ui::overlay::Layer;

/// The space under the last message and around the composer.
pub const COMPOSER_GAP: f32 = 16.0;
/// The composer's height at rest, until layout has measured it.
const COMPOSER_HEIGHT: f32 = 126.0;
/// The composer's distance from the window's bottom.
pub const COMPOSER_BOTTOM: f32 = 24.0;
pub const BUBBLE_RADIUS: f32 = 18.0;
pub const SEND_BUTTON: f32 = 28.0;
/// The space between a pill's panel and the pill row.
const PANEL_LIFT: f32 = 8.0;

/// What draws over the whole window from the Chat column: the image lightbox.
pub fn overlays(s: &State, look: Look, cx: &rune::Cx<State>) -> Option<El> {
    transcript::images::lightbox(s, look, cx)
}

/// How far above the Chat card's foot a pill's panel ends: over the pill row, which sits on the composer as layout
/// measured it (its rest height and bottom gap before the first layout).
fn panel_bottom(s: &State) -> f32 {
    let [_, chat_y, _, chat_h] = s.composer.anchors.chat;
    let [_, dock_y, _, dock_h] = s.composer.anchors.dock;
    let composer = if chat_h > 0.0 && dock_h > 0.0 { chat_y + chat_h - dock_y } else { COMPOSER_HEIGHT + COMPOSER_BOTTOM };
    composer + pills::ROW_HEIGHT + pills::ROW_GAP + PANEL_LIFT
}

/// The card, filling the space between the left column and the panel.
pub fn card(s: &State, look: Look, layer: &mut Layer) -> El {
    let t = look.t;
    let column = look.ap.column_width(f32::INFINITY);
    col()
        .key("card")
        .grow(1.0)
        .h_full()
        .items_center()
        .fill(t.page)
        .corners([CARD_RADIUS, CARD_RADIUS, 0.0, 0.0])
        .border_sides([CARD_BORDER, CARD_BORDER, 0.0, CARD_BORDER], t.line)
        .clip_corners([CARD_RADIUS, CARD_RADIUS, 0.0, 0.0])
        .on_layout(|s: &mut State, rect| s.composer.anchors.chat = rect)
        .children(s.composer.new_chat.is_none().then(|| transcript::transcript(s, column)))
        .children(s.composer.new_chat.is_none().then(|| pills::row_view(s, look, column)))
        .children(transcript::question::dock(s, look, column).filter(|_| s.composer.new_chat.is_none()))
        .child(if s.composer.new_chat.is_some() {
            composer::new_chat_view(s, look, column, layer)
        } else {
            composer::view(s, look, column, layer)
        })
        .children(find::bar(s, look))
        .children(find::quote_button(s, look).filter(|_| !s.chat_column.find.open))
        .children(pills::overlay(s, look, column, panel_bottom(s)))
}
