//! The window's shell, design A: an integrated sidebar and top row on `canvas`, the Chat card on `page` under the
//! top row from the sidebar's right edge to the panel, and the side panel on `canvas`.
//!
//! ```text
//! ┌ traffic lights ─ top row: bar buttons ─ New Chat │ Chat title · Project ─────── ◫ │ Details  PR  Designs ┐
//! │ sidebar (304)                                    ╭ Chat card ───────────────────╮ │ panel (320)          │
//! │ Chat rows                                        │ transcript, composer          │ │ Details sections     │
//! │ Done · usage · footer                            │                               │ │                      │
//! ```
//!
//! Each region is its own module and draws from [`ShellModel`] and the [`State`] flags only.

pub mod chat;
pub mod dock;
pub mod model;
pub mod panel;
pub mod sidebar;
pub mod top_bar;

#[cfg(test)]
mod tests;

pub use model::ShellModel;

use rune::{Cx, El, col, row};

use crate::app::State;
use crate::theme::Look;
use crate::ui::overlay::{self, Layer};

/// The top row's height; its buttons centre on [`TOP_ROW_CENTRE`], as the traffic lights do.
pub const TOP_ROW: f32 = 46.0;
pub const TOP_ROW_CENTRE: f32 = 23.0;
pub const SIDEBAR_WIDTH: f32 = 304.0;
/// The collapsed sidebar: a rail of icon buttons.
pub const RAIL_WIDTH: f32 = 44.0;
pub const PANEL_WIDTH: f32 = 320.0;
/// The Chat card's top corners.
pub const CARD_RADIUS: f32 = 12.0;
/// Space between the card and the panel, or the window's edge when the panel is closed.
pub const CARD_GAP: f32 = 8.0;
pub const CARD_BORDER: f32 = 1.0;

/// The whole window.
pub fn view(s: &State, cx: &mut Cx<State>) -> El {
    if let Some(g) = &s.gallery {
        return crate::ui::gallery::view(s, g, cx);
    }
    let look: Look = s.look(cx.system_dark());
    let t = look.t;
    overlay::install(cx, look);
    let mut layer = Layer::new();
    let body = row()
        .grow(1.0)
        .w_full()
        .child(if s.sidebar_open { sidebar::view(s, look) } else { sidebar::rail(look) })
        .child(chat::card(s, look, &mut layer).mr(if s.panel_open { CARD_GAP / 2.0 } else { CARD_GAP }))
        .children(s.panel_open.then(|| panel::view(s, look)));
    let base = col().key("window").w_full().h_full().fill(t.canvas).child(top_bar::view(s, look)).child(body);
    layer.extend(sidebar::overlays(s, look));
    layer.extend(chat::overlays(s, look, cx));
    let window = overlay::mount(base, layer, |s: &mut State| &mut s.surfaces);
    crate::settings::mount(s, look, window, cx)
}
