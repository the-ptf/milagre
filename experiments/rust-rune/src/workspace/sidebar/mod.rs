//! The sidebar: the search row, the Chat list (virtual rows: group headings, Chat rows, open Subchats), the undo
//! toast, the Done section, plan usage and the footer; the rail it collapses to; and its overlays (a row's menu,
//! Filters, the Link popovers), which the window mounts above everything.
//!
//! | File        | What                                                                            |
//! | ----------- | ------------------------------------------------------------------------------- |
//! | `list.rs`   | The data it reads and the lists drawn from it (pins, order, groups, Subchats)  |
//! | `state.rs`  | [`SidebarState`] and the actions, each applied at once and sent as a write     |
//! | `row.rs`    | A Chat row in both styles, its marks, its rename field, drag and drop          |
//! | `menu.rs`   | A row's context menu                                                            |
//! | `undo.rs`   | The undo book and its toast                                                     |
//! | `drag.rs`   | Drag and drop, by pointer and by keyboard                                       |
//! | `done.rs`   | The Done section: its toggle, countdowns, computer lines and Reopen             |
//! | `links.rs`  | Canvas Links: the rules, the Create Link popover and the pickers               |
//! | `search.rs` | The search row and the Filters menu                                             |
//! | `scope.rs`  | A Project heading, its More menu and the Remove Project dialog                 |
//! | `scenes.rs` | Its snapshot scenes                                                             |

pub mod done;
pub mod drag;
pub mod link_popover;
pub mod links;
pub mod list;
pub mod menu;
pub mod row;
pub mod scenes;
pub mod scope;
pub mod search;
pub mod state;
pub mod undo;

#[cfg(test)]
mod drag_tests;
#[cfg(test)]
mod menu_tests;
#[cfg(test)]
mod scope_tests;
#[cfg(test)]
mod tests;

use std::borrow::Cow;

use rune::{El, GrowthSpec, KeyEvent, ScrollSpec, Tx, col, el, row, text};

pub use self::row::{CLASSIC_HEIGHT, ROW_HEIGHT, ROW_PAD_TOP, ROW_PAD_X, chat_row, row_height};
pub use self::state::{RowStyle, SidebarState};

use self::list::Entry;
use super::{RAIL_WIDTH, SIDEBAR_WIDTH};
use crate::app::State;
use crate::data::Provider;
use crate::icons;
use crate::theme::Look;
use crate::theme::metrics::{CONTROL_MD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, TEXT_13, weight};
use crate::ui::{TOP_BUTTON, icon_button};

/// The Chat list's scroll view.
pub const LIST_SCROLL: &str = "sidebar/scroll";
pub const ROW_INSET: f32 = 8.0;
pub const ROW_GAP: f32 = 1.0;
/// A heading's height (`h-8`), and the room under the "Pinned" label and the pin zone (`mb-1`) and under a grouped
/// list's pinned rows (`mb-2`, less the row gap).
pub const GROUP_ROW: f32 = 32.0;
pub const PINNED_LABEL_GAP: f32 = 4.0;
pub const PINNED_GAP: f32 = 7.0;
pub const USAGE_ROW: f32 = 32.0;
pub const FOOTER: f32 = 44.0;
pub const METER: f32 = 48.0;
/// The fade over the list's last rows, above the Done row.
pub const LIST_FADE: f32 = 24.0;
pub const METER_GAP: f32 = 8.0;

/// "Pinned" (`mx-2 mb-1 h-8 pl-2`, 12 px medium ink-3).
fn pinned_label(look: Look) -> El {
    row()
        .h(GROUP_ROW)
        .mx(ROW_INSET)
        .mb(PINNED_LABEL_GAP)
        .pl(8.0)
        .items_center()
        .child(text("Pinned").font(look.sidebar(weight(TEXT_12, MEDIUM))).color(look.t.ink3))
}

/// While a drag is on and nothing is pinned: "Pinned" over a dashed "Drop here to pin" zone that pins what lands on
/// it, accent while the drag is over it.
fn pin_zone(s: &State, look: Look) -> Option<El> {
    let drag = s.sidebar.drag.as_ref().filter(|drag| !drag.keyboard)?;
    if s.sidebar.lists.entries.iter().any(|entry| entry.row().is_some_and(|row| row.pinned)) {
        return None;
    }
    let t = look.t;
    let over = drag.target.as_ref().is_some_and(|target| target.key == drag::PIN_ZONE);
    let zone = row()
        .key(drag::PIN_ZONE)
        .h(GROUP_ROW)
        .mx(ROW_INSET)
        .mb(PINNED_LABEL_GAP)
        .justify_center()
        .items_center()
        .radius(RADIUS_CONTROL)
        .border(1.0, if over { t.accent } else { t.line_strong })
        .border_dash(4.0, 3.0)
        .fill(if over { t.accent_tint } else { rune::Color::TRANSPARENT })
        .accepts_payload(|_: &State, payload: &rune::DragPayload| payload.downcast_ref::<drag::ChatDrag>().is_some())
        .on_payload_hover(|s: &mut State, hover: &rune::PayloadHover, _| s.sidebar_drag_over_zone(hover))
        .on_payload_drop_as::<State, drag::ChatDrag>(|s: &mut State, _: &drag::ChatDrag, _, _| s.sidebar_drop_on_zone())
        .child(text("Drop here to pin").font(look.sidebar(weight(TEXT_12, REGULAR))).color(if over { t.accent_ink } else { t.ink3 }));
    Some(col().key("sidebar/pin-area").w_full().child(pinned_label(look)).child(zone))
}

fn item_key(entry: &Entry) -> String {
    match entry {
        Entry::Chat { row, .. } => format!("sidebar/item/{}", row.key),
        _ => entry.key(),
    }
}

fn entry(s: &State, look: Look, entry: &Entry) -> El {
    match entry {
        Entry::Group(group) => scope::head(s, look, group),
        Entry::PinnedLabel => pinned_label(look).key(list::PINNED_LABEL),
        Entry::PinnedGap => el().key(list::PINNED_GAP).h(PINNED_GAP),
        Entry::Chat { row, depth, family } => chat_row(s, look, row, *depth, *family),
    }
}

fn list(s: &State, look: Look) -> El {
    let lists = &s.sidebar.lists;
    let count = lists.entries.len();
    let version = (s.sidebar.generation, s.sidebar.style as u8, s.sidebar.show.branch, look.ap.sidebar_delta.to_bits());
    let scroll = col().key(LIST_SCROLL).grow(1.0).w_full().clip_fade(0.0, 0.0, 0.0, LIST_FADE).scroll(ScrollSpec::default());
    if lists.no_match {
        return scroll.child(
            text("No Chats match your search.")
                .key("sidebar/no-match")
                .font(look.sidebar(weight(TEXT_13, REGULAR)))
                .color(look.t.ink3)
                .mx(18.0)
                .mt(12.0),
        );
    }
    scroll.child(
        col()
            .key("sidebar/rows")
            .role("list")
            .label("Chats")
            .w_full()
            .gap(ROW_GAP)
            .growth(GrowthSpec::default())
            .virtual_rows(
                count,
                row::row_pitch(look, s.sidebar.style) + ROW_GAP,
                |s: &State, i| Cow::Owned(item_key(&s.sidebar.lists.entries[i])),
                move |s: &State, i| entry(s, look, &s.sidebar.lists.entries[i]),
            )
            .virtual_rows_version(version),
    )
}

fn provider_logo(provider: Provider) -> &'static rune::Icon {
    match provider {
        Provider::Claude => &icons::LOGO_CLAUDE,
        Provider::Codex => &icons::LOGO_CODEX,
        Provider::Antigravity => &icons::LOGO_ANTIGRAVITY,
        Provider::Kiro => &icons::LOGO_KIRO,
    }
}

fn meter(look: Look, label: &str, used: f32, width: f32) -> El {
    let t = look.t;
    let fill = if used >= 95.0 {
        t.red
    } else if used >= 80.0 {
        t.orange
    } else {
        t.ink3
    };
    let small = look.sidebar(TEXT_12);
    col()
        .w(width)
        .gap(3.0)
        .items_end()
        .child(
            row()
                .gap(4.0)
                .child(text(format!("{}%", used.round())).font(small).color(t.ink2))
                .child(text(label.to_owned()).font(look.sidebar(weight(TEXT_12, REGULAR))).color(t.ink4)),
        )
        .child(
            el().w_full()
                .h(2.0)
                .radius(1.0)
                .fill(t.line)
                .child(el().w(width * used.clamp(0.0, 100.0) / 100.0).h(2.0).radius(1.0).fill(fill)),
        )
}

fn usage_row(look: Look, provider: Provider, windows: &[(String, f32)]) -> El {
    let t = look.t;
    let meters = match windows {
        [one] => vec![meter(look, &one.0, one.1, 2.0 * METER + METER_GAP)],
        many => many.iter().take(2).map(|(label, used)| meter(look, label, *used, METER)).collect(),
    };
    row()
        .h(USAGE_ROW)
        .px(12.0)
        .items_center()
        .child(rune::icon(provider_logo(provider), 16.0))
        .child(text(provider.name()).font(look.sidebar(TEXT_13)).color(t.ink2).ml(4.0).grow(1.0))
        .child(row().gap(METER_GAP).children(meters))
}

fn usage(s: &State, look: Look) -> Option<El> {
    (s.settings.store.sidebar_usage_pick() != "off").then(|| usage_list(s, look))
}

fn usage_list(s: &State, look: Look) -> El {
    col()
        .key("sidebar/usage")
        .pt(8.0)
        .children(s.model.usage.iter().filter(|u| !u.windows.is_empty()).map(|u| usage_row(look, u.provider, &u.windows)))
}

fn footer(look: Look) -> El {
    row().h(FOOTER).px(12.0).gap(4.0).items_center().child(el().grow(1.0)).child(
        icon_button(look, "sidebar/settings", &icons::SETTINGS_01, "Settings", CONTROL_MD).on_press(|s: &mut State| s.open_settings(None)),
    )
}

fn announcement(s: &State) -> El {
    el().key("sidebar/announce")
        .size(1.0, 1.0)
        .absolute(0.0, 0.0)
        .role("status")
        .label(s.sidebar.announcement.clone())
        .live_region(rune::LiveRegion::Polite)
}

/// The open sidebar.
pub fn view(s: &State, look: Look) -> El {
    let kit = crate::theme::kit(look);
    col()
        .key("sidebar")
        .role("navigation")
        .label("Sidebar")
        .w(SIDEBAR_WIDTH)
        .h_full()
        .child(announcement(s))
        .child(search::view(s, look, &kit))
        .children(pin_zone(s, look))
        .child(list(s, look))
        .children(done::section(s, look))
        .children(usage(s, look))
        .child(footer(look))
}

/// The collapsed sidebar: New Chat and Settings.
pub fn rail(look: Look) -> El {
    col()
        .key("rail")
        .w(RAIL_WIDTH)
        .h_full()
        .items_center()
        .pt(8.0)
        .pb(6.0)
        .child(icon_button(look, "rail/new-chat", &icons::PENCIL_EDIT_02, "New Chat", TOP_BUTTON))
        .child(el().grow(1.0))
        .child(
            icon_button(look, "rail/settings", &icons::SETTINGS_01, "Settings", CONTROL_MD).on_press(|s: &mut State| s.open_settings(None)),
        )
}

/// The sidebar's overlays (a row's menu, Filters, the Link popovers), for the window's overlay layer.
pub fn overlays(s: &State, look: Look) -> Vec<El> {
    let mut layer = Vec::new();
    if !s.sidebar_open {
        return layer;
    }
    let kit = crate::theme::kit(look);
    let running = s.sidebar.book.history.toast().is_some_and(|toast| s.sidebar.toast_until.is_some_and(|(id, _)| id == toast.id));
    let right = if s.panel_open { super::PANEL_WIDTH + super::CARD_GAP } else { 0.0 };
    layer.extend(undo::toast(look, &s.sidebar.book, running, SIDEBAR_WIDTH, right));
    menu::overlay(s, &kit, &mut layer);
    scope::overlay(s, &kit, &mut layer);
    search::overlay(s, &kit, &mut layer);
    link_popover::overlay(s, look, &kit, &mut layer);
    layer
}

/// ⌘Z / ⇧⌘Z outside a text field: the sidebar's undo history. Returns whether the key was taken.
pub fn undo_key(s: &mut State, key: &KeyEvent, tx: &mut Tx) -> bool {
    if tx.text_focused() || !key.is_command('z') {
        return false;
    }
    s.sidebar.book.tick(tx.clock());
    if key.mods.shift { s.sidebar_redo() } else { s.sidebar_undo() }
}
