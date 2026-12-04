//! The Chat area: transparent over the page, the open Chat's [`transcript`] in the Appearance column, the [`pills`]
//! row over the [`composer`] at its foot (which asks the agent's questions), and the [`find`] bar; while the new-Chat
//! tray is open, the tray instead.

pub mod composer;

pub mod find;
pub mod pills;
pub mod transcript;

use rune::{El, col};

use crate::app::State;
use crate::theme::Look;
use crate::ui::overlay::Layer;

/// The space under the last message and around the composer.
pub const COMPOSER_GAP: f32 = 16.0;
/// The composer's height at rest, until layout has measured it.
const COMPOSER_HEIGHT: f32 = 126.0;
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
    let composer = if chat_h > 0.0 && dock_h > 0.0 { chat_y + chat_h - dock_y } else { COMPOSER_HEIGHT + composer::COMPOSER_BOTTOM };
    composer + pills::ROW_HEIGHT + pills::ROW_GAP + PANEL_LIFT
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
        .on_layout(|s: &mut State, rect| s.composer.anchors.chat = rect)
        .children(s.composer.new_chat.is_none().then(|| transcript::transcript(s, column)))
        .children(s.composer.new_chat.is_none().then(|| pills::row_view(s, look, column)))
        .child(if s.composer.new_chat.is_some() {
            composer::new_chat_view(s, look, column, layer)
        } else {
            composer::view(s, look, column, layer)
        })
        .children(find::bar(s, look))
        .children(find::quote_button(s, look).filter(|_| !s.chat_column.find.open))
        .children(pills::overlay(s, look, column, panel_bottom(s)))
}
