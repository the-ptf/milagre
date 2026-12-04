//! The dock on screen: the Chat, then one rune-kit `SplitPane` per open panel, each panel a `canvas` column under a
//! 44 header (the Changes slot's holds the panel tabs), and the toggles that open them.

use rune::{El, Icon, Tx, col, row, text};
use rune_kit::shell::SplitPane;

use super::{Dock, DockTab, MIN_CHAT_WIDTH, PanelKind};
use crate::icons;
use crate::theme::metrics::HEADER_HEIGHT;
use crate::theme::typography::{SEMIBOLD, TEXT_13, weight};
use crate::theme::{Look, kit};
use crate::ui::button::{IconButton, IconSide, Toggle};
use crate::ui::choice::{Tab, tabs};

/// The line between two dock columns.
pub const DIVIDER: f32 = 1.0;
/// How far either side of the line a drag can grab it.
const HANDLE: f32 = 9.0;

/// How a dock view reaches its [`Dock`] from handlers.
pub type DockAccess<S> = fn(&mut S) -> &mut Dock;

fn icon(kind: PanelKind) -> &'static Icon {
    match kind {
        PanelKind::Changes => &icons::FILE_DIFF,
        PanelKind::Simulator => &icons::SMARTPHONE,
        PanelKind::Browser => &icons::GLOBE_02,
        PanelKind::Artifacts => &icons::PAINT_BOARD,
    }
}

const TAB_KEYS: [&str; 4] = ["dock-tab/details", "dock-tab/changes", "dock-tab/pr", "dock-tab/designs"];

fn header<S: 'static>(look: Look, dock: &Dock, kind: PanelKind, access: DockAccess<S>) -> El {
    let t = look.t;
    let title = if kind == PanelKind::Changes {
        let items: Vec<Tab> = DockTab::ALL.iter().zip(TAB_KEYS).map(|(tab, key)| Tab { key, label: tab.label(), icon: None }).collect();
        let selected = DockTab::ALL.iter().position(|tab| *tab == dock.tab).unwrap_or(0);
        tabs(look, "dock-tabs", "Panel", &items, selected, move |s: &mut S, i, _: &mut Tx| access(s).tab = DockTab::ALL[i])
    } else {
        text(kind.label()).font(look.ui(weight(TEXT_13, SEMIBOLD))).color(t.ink)
    };
    let close = IconButton::new(format!("dock/{}/close", kind.name()), &icons::CANCEL_01, format!("Close {}", kind.label()))
        .size(IconSide::S24)
        .on_press(move |s: &mut S, _: &mut Tx| access(s).close(kind))
        .build(look);
    row().h(HEADER_HEIGHT).w_full().px(8.0).gap(4.0).center_y().justify_between().child(title).child(close)
}

fn panel<S: 'static>(look: Look, dock: &Dock, kind: PanelKind, body: El, access: DockAccess<S>) -> El {
    col()
        .key(format!("dock/{}", kind.name()))
        .role("region")
        .label(kind.label())
        .h_full()
        .fill(look.t.canvas)
        .child(header(look, dock, kind, access))
        .child(col().w_full().grow(1.0).min_h(0.0).child(body))
}

/// `chat` with the open panels docked to its right in a `room`-wide area; `body` draws each panel's content.
pub fn view<S: 'static>(look: Look, dock: &Dock, room: f32, chat: El, body: impl Fn(PanelKind) -> El, access: DockAccess<S>) -> El {
    let widths = dock.widths(room - DIVIDER * dock.open_panels().len() as f32);
    let k = kit(look);
    let mut left = chat.key("dock/chat").min_w(MIN_CHAT_WIDTH.min(room));
    let mut span = dock.chat_width(room - DIVIDER * widths.len() as f32);
    let mut min_left = MIN_CHAT_WIDTH;
    for (kind, width) in widths {
        let avail = span + width;
        let content = panel(look, dock, kind, body(kind), access);
        left = SplitPane::horizontal(span / avail, left, content)
            .key(format!("dock/split/{}", kind.name()))
            .min_sizes(min_left, kind.rule().min)
            .divider_width(DIVIDER)
            .handle_size(HANDLE)
            .divider_color(look.t.line)
            .label(format!("Resize {}", kind.label()))
            .on_change(move |s: &mut S, ratio: f32| access(s).set_width(kind, (1.0 - ratio) * avail))
            .on_double_press(move |s: &mut S| access(s).reset_width(kind))
            .build(&k);
        span = avail + DIVIDER;
        min_left += kind.rule().min + DIVIDER;
    }
    left.w_full().h_full()
}

/// The panel toggles: one icon button per panel kind, pressed while it is open.
pub fn toggles<S: 'static>(look: Look, dock: &Dock, room: f32, access: DockAccess<S>) -> El {
    PanelKind::ALL.into_iter().rev().fold(row().key("dock-toggles").gap(2.0).center_y(), |r, kind| {
        let state = if dock.is_open(kind) { Toggle::On } else { Toggle::Off };
        r.child(
            IconButton::new(format!("toggle/{}", kind.name()), icon(kind), kind.label())
                .toggle(state)
                .on_press(move |s: &mut S, _: &mut Tx| access(s).toggle(kind, room))
                .build(look),
        )
    })
}
