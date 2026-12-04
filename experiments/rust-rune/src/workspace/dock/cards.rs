//! The dock as the desktop draws it: each open panel a floating card right of the Chat, 12 points apart, under the
//! strip and 12 points above the window's bottom: `surface`, the window radius, the card shadow and the panel
//! grain, a 44-point header with a hairline under it. The Simulator's card is `rounded-card` with `shadow-raised`
//! and no grain, as `SimulatorTrack` draws it. The card's left edge resizes it; a double press resets it.

use rune::{Cursor, El, Phase, Tx, col, el, row, text};

use super::{Dock, PanelKind};
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::elevation::{lifted, shadow_card, shadow_raised};
use crate::theme::metrics::{HEADER_HEIGHT, RADIUS_CARD, RADIUS_CONTROL, RADIUS_WINDOW};
use crate::theme::typography::{MEDIUM, TEXT_13, weight};

/// The space between the Chat and a card, and between cards.
pub const CARD_GAP: f32 = 12.0;
/// How wide a card's left edge grabs.
const HANDLE: f32 = 8.0;

/// A panel's glyph, as its corner toggle draws it.
pub fn icon(kind: PanelKind) -> &'static rune::Icon {
    match kind {
        PanelKind::Changes => &icons::FILE_DIFF,
        PanelKind::Simulator => &icons::SMARTPHONE,
        PanelKind::Browser => &icons::GLOBE_02,
        PanelKind::Artifacts => &icons::PAINT_BOARD,
    }
}

/// The header: the panel's name as its selected tab, over a hairline.
fn header(look: Look, kind: PanelKind) -> El {
    let t = look.t;
    let tab = row()
        .key(format!("dock/{}/tab", kind.name()))
        .h(32.0)
        .px(10.0)
        .gap(6.0)
        .items_center()
        .radius(RADIUS_CONTROL)
        .fill(t.hover2)
        .child(icons::glyph(icon(kind), IconSize::S16, t.ink))
        .child(text(kind.label()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink));
    row().h(HEADER_HEIGHT).w_full().px(10.0).items_center().border_sides([0.0, 0.0, 1.0, 0.0], t.line).child(tab)
}

fn edge<S: 'static>(kind: PanelKind, width: f32, access: super::DockAccess<S>) -> El {
    el().key(format!("dock/{}/resize", kind.name()))
        .absolute(-HANDLE / 2.0, 0.0)
        .w(HANDLE)
        .h_full()
        .cursor(Cursor::ResizeEw)
        .no_window_drag()
        .role("separator")
        .label(format!("Resize {}", kind.label()))
        .on_double_press(move |s: &mut S| access(s).reset_width(kind))
        .on_drag(move |s: &mut S, drag: &mut rune::Drag, _: &mut Tx| match drag.phase {
            Phase::Down => drag.data = width,
            Phase::Up if drag.cancelled() => access(s).set_width(kind, drag.data),
            Phase::Move | Phase::Up => access(s).set_width(kind, drag.data - drag.dx),
        })
}

/// One card, `width` wide, `body` under its header.
pub fn card<S: 'static>(look: Look, kind: PanelKind, width: f32, body: El, access: super::DockAccess<S>) -> El {
    card_with(look, kind, width, (None, body), access)
}

/// One card, `width` wide, `body` under `header`, or under the panel's name as its tab when the panel draws no header
/// of its own.
pub fn card_with<S: 'static>(look: Look, kind: PanelKind, width: f32, (head, body): (Option<El>, El), access: super::DockAccess<S>) -> El {
    let t = look.t;
    let frame = el().key(format!("dock/{}", kind.name())).role("region").label(kind.label()).w(width).h_full().fill(t.surface);
    let simulator = kind == PanelKind::Simulator;
    let inner = col()
        .children(crate::workspace::backdrop::panel_grain(look).filter(|_| !simulator))
        .child(head.unwrap_or_else(|| header(look, kind)))
        .child(col().w_full().grow(1.0).min_h(0.0).child(body));
    let (radius, shadows) = if simulator { (RADIUS_CARD, shadow_raised(t)) } else { (RADIUS_WINDOW, shadow_card(t)) };
    lifted(frame, radius, shadows, inner).child(edge(kind, width, access))
}

/// The open panels' cards, left to right, each with the gap before it, for a dock area `room` wide (the Chat and
/// the cards with their gaps).
pub fn cards<S: 'static>(look: Look, dock: &Dock, room: f32, body: impl Fn(PanelKind) -> El, access: super::DockAccess<S>) -> Vec<El> {
    cards_with(look, dock, room, |kind| (None, body(kind)), access)
}

/// [`cards`] where a panel may draw its own header: `content` answers the header, if any, and the body.
pub fn cards_with<S: 'static>(
    look: Look,
    dock: &Dock,
    room: f32,
    mut content: impl FnMut(PanelKind) -> (Option<El>, El),
    access: super::DockAccess<S>,
) -> Vec<El> {
    let gaps = CARD_GAP * dock.open_panels().len() as f32;
    dock.widths(room - gaps).into_iter().map(|(kind, width)| card_with(look, kind, width, content(kind), access).ml(CARD_GAP)).collect()
}

/// The Chat's width beside the open cards in a dock area `room` wide.
pub fn chat_width(dock: &Dock, room: f32) -> f32 {
    let gaps = CARD_GAP * dock.open_panels().len() as f32;
    dock.chat_width(room - gaps)
}
