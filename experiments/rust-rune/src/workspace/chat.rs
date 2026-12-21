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
const COMPOSER_HEIGHT: f32 = 128.0;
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
    let [_, chat_y, _, chat_h] = s.composer_anchors.chat;
    let [_, dock_y, _, dock_h] = s.composer_anchors.dock;
    let composer = if chat_h > 0.0 && dock_h > 0.0 { chat_y + chat_h - dock_y } else { COMPOSER_HEIGHT + composer::COMPOSER_BOTTOM };
    composer + pills::ROW_HEIGHT + pills::ROW_GAP + PANEL_LIFT
}

/// The pills row and the composer, floating over the transcript's foot (`[data-composer-dock]`), so the transcript
/// scrolls under them and pads its end by their height.
fn dock(s: &State, look: Look, column: f32, inset: f32, layer: &mut Layer) -> El {
    col()
        .key("chat/dock")
        .pin(Some(0.0), None, Some(0.0), Some(0.0))
        .paint_order(1)
        .pl(inset)
        .pr(crate::theme::appearance::COLUMN_PAD)
        .items_center()
        .on_layout_tx(keep_dock_height)
        .child(pills::row_view(s, look, column))
        .child(composer::view(s, look, column, layer))
}

/// The dock's measured height, or its rest height (a pills row and the composer) before the first layout.
fn dock_height(s: &State) -> f32 {
    match *s.dock_height {
        0.0 => pills::ROW_HEIGHT + pills::ROW_GAP + COMPOSER_HEIGHT + composer::COMPOSER_BOTTOM,
        measured => measured,
    }
}

fn keep_dock_height(s: &mut State, rect: [f32; 4], tx: &mut rune::Tx) {
    let height = rect[3].ceil();
    if height == *rune::Tracked::untracked(&s.dock_height) {
        tx.live_only();
    } else {
        *s.dock_height = height;
    }
}

/// The Chat area, filling the space between the sidebar card and the panel cards, with `.chat-column`'s inset.
pub fn card(s: &State, look: Look, layer: &mut Layer) -> El {
    let area = super::chat_right(s) - super::main_left(s);
    let column = look.ap.column_width(f32::INFINITY);
    let inset = look.ap.column_inset(area);
    let card = col()
        .key("card")
        .grow(1.0)
        .min_h(0.0)
        .w_full()
        .pl(inset)
        .pr(crate::theme::appearance::COLUMN_PAD)
        .items_center()
        .on_layout_tx(composer::Anchors::keep(|a| &mut a.chat))
        .on_drop_files(|s: &mut State, paths, tx| {
            s.composer.drop_over = false;
            s.composer_attach(paths.to_vec());
            tx.focus(composer::INPUT, true);
        })
        .on_drop_hover_within(|s: &mut State, over, _| s.composer.drop_over = over);
    let card = if s.composer.new_chat.is_some() {
        card.child(composer::new_chat_view(s, look, column, layer))
    } else {
        let to_edge = s.open.is_some() && !*s.terminal_open && !super::dock::PanelKind::ALL.into_iter().any(|panel| s.dock.is_open(panel));
        let foot = dock_height(s) + COMPOSER_GAP;
        let body = transcript::load::view(s, look, foot).unwrap_or_else(|| transcript::transcript(s, column, foot, to_edge));
        card.child(body).child(dock(s, look, column, inset, layer))
    };
    card.children(crate::ui::drop_zone::overlay(look, "card/drop", s.composer.drop_over))
        .children(find::bar(s, look))
        .children(find::quote_button(s, look).filter(|_| !s.chat_column.find.open))
        .children(pills::overlay(s, look, column, panel_bottom(s)))
}
