//! The sidebar: the Chat list (virtual rows: group headings, Chat rows, open Subchats), the undo toast, the Done
//! section, plan usage and the footer; the rail it collapses to; and its overlays (a row's menu, Filters, the + menu,
//! the Link popovers), which the window mounts above everything.
//!
//! | File          | What                                                                          |
//! | ------------- | ----------------------------------------------------------------------------- |
//! | `list.rs`     | The data it reads and the lists drawn from it (pins, order, groups, Subchats) |
//! | `state.rs`    | [`SidebarState`] and the actions, each applied at once and sent as a write    |
//! | `row.rs`      | A Chat row, its marks, its rename field, drag and drop         |
//! | `menu.rs`     | A row's context menu                                                          |
//! | `undo.rs`     | The undo book and its toast                                                   |
//! | `drag.rs`     | Drag and drop, by pointer and by keyboard                                     |
//! | `done.rs`     | The Done section: its toggle, countdowns, computer lines and Reopen           |
//! | `links.rs`    | Canvas Links: the rules, the Create Link popover and the pickers              |
//! | `filters.rs`  | The footer's Filters button and its menu                                      |
//! | `layout_menu.rs` | Right-click the sidebar: the Chat list layout and Chat order                |
//! | `new_menu.rs` | The footer's +: New Chat and Add Project…                                     |
//! | `scope.rs`    | A Project heading, its More menu and the Remove Project dialog                |
//! | `scenes.rs`   | Its snapshot scenes                                                           |

pub mod done;
pub mod drag;
pub mod filters;
pub(crate) mod fold;
pub mod free;
pub mod kept;
pub mod layout_menu;
pub mod link_popover;
pub mod links;
pub mod list;
pub mod menu;
pub mod new_menu;
pub mod rail;
pub mod row;
pub mod scenes;
pub mod scope;
pub mod snooze;
pub mod state;
pub mod undo;

#[cfg(test)]
mod drag_tests;
#[cfg(test)]
mod footer_tests;
#[cfg(test)]
mod free_tests;
#[cfg(test)]
mod kept_tests;
#[cfg(test)]
mod layout_menu_tests;
#[cfg(test)]
mod menu_tests;
#[cfg(test)]
mod rail_tests;
#[cfg(test)]
mod scope_tests;
#[cfg(test)]
mod snooze_tests;
#[cfg(test)]
mod tests;

use std::borrow::Cow;

use rune::{El, GrowthSpec, KeyEvent, ScrollSpec, Tx, col, el, row, text};

pub use self::row::{ROW_HEIGHT, ROW_PAD_TOP, ROW_PAD_X, chat_row};
pub use self::state::SidebarState;

use self::list::Entry;
use crate::app::State;
use crate::data::Provider;
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CONTROL;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, TEXT_13, weight};

/// The Chat list's scroll view.
pub const LIST_SCROLL: &str = "sidebar/scroll";
pub const ROW_INSET: f32 = 8.0;
pub const ROW_GAP: f32 = 1.0;
/// `.sidebar-scroll:first-child`'s `padding-top`: the list's room above its first row when Angelo's row isn't there.
pub const LIST_TOP_INSET: f32 = 8.0;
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
        .on_payload_hover(|s: &mut State, hover: &rune::PayloadHover, tx: &mut rune::Tx| {
            drag::unless_moved(s, tx, |s| s.sidebar_drag_over_zone(hover))
        })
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
        Entry::Gap => free::gap_row(s, look),
    }
}

fn list(s: &State, look: Look) -> El {
    let lists = &s.sidebar.lists;
    let count = lists.entries.len();
    let version = (s.sidebar.generation, s.sidebar.show.branch, look.ap.sidebar_delta.to_bits());
    let scroll = col().key(LIST_SCROLL).grow(1.0).w_full().clip_fade(0.0, 0.0, 0.0, LIST_FADE).scroll(ScrollSpec::default());
    let top = (!s.angelo_enabled()).then(|| el().key("sidebar/top-inset").h(LIST_TOP_INSET));
    scroll.children(top).child(
        col()
            .key("sidebar/rows")
            .role("list")
            .label("Chats")
            .w_full()
            .gap(ROW_GAP)
            .growth(GrowthSpec::default())
            .virtual_rows(
                count,
                row::row_pitch() + ROW_GAP,
                |s: &State, i| Cow::Owned(item_key(&s.sidebar.lists.entries[i])),
                move |s: &State, i| entry(s, look, &s.sidebar.lists.entries[i]),
            )
            .virtual_rows_version(version),
    )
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
        .child(crate::workspace::chat::composer::catalog::logo(provider.id(), 16.0, t.ink2))
        .child(text(provider.name()).font(look.sidebar(TEXT_13)).color(t.ink2).ml(4.0).grow(1.0))
        .child(row().gap(METER_GAP).children(meters))
}

/// The usage list's key; the footer's Plan usage button is `sidebar/usage`.
pub const USAGE_LIST: &str = "sidebar/usage-list";

/// Whether the sidebar shows plan usage as `shown` (`useSidebarUsage`): Show in sidebar's pick, once a provider has
/// numbers.
pub fn usage_shown(s: &State, shown: &str) -> bool {
    let pick = match s.settings.store.sidebar_usage_pick() {
        "compact" => "meters",
        pick => pick,
    };
    pick == shown && s.model.usage.iter().any(|u| !u.windows.is_empty())
}

fn usage(s: &State, look: Look) -> Option<El> {
    usage_shown(s, "meters").then(|| usage_list(s, look))
}

fn usage_list(s: &State, look: Look) -> El {
    col()
        .key(USAGE_LIST)
        .pt(8.0)
        .children(s.model.usage.iter().filter(|u| !u.windows.is_empty()).map(|u| usage_row(look, u.provider, &u.windows)))
}

fn announcement(s: &State) -> El {
    el().key("sidebar/announce")
        .size(1.0, 1.0)
        .absolute(0.0, 0.0)
        .role("status")
        .label(s.sidebar.announcement.clone())
        .live_region(rune::LiveRegion::Polite)
}

/// The open sidebar's contents, over `footer`; the card around them is `sidebar_card`'s.
pub fn view(s: &State, look: Look, footer: El) -> El {
    col()
        .key("sidebar/content")
        .w_full()
        .h_full()
        .child(announcement(s))
        .children(crate::angelo::row::view(s, look))
        .children(pin_zone(s, look))
        .child(list(s, look))
        .children(snooze::section(s, look))
        .children(done::section(s, look))
        .children(usage(s, look))
        .child(footer)
}

/// Whether the new-Chat tray holds the Chat card, which leaves no row selected. Read without tracking the composer, so
/// typing doesn't build the sidebar again; the sidebar card's zone takes it as an input instead.
pub fn new_chat_open(s: &State) -> bool {
    rune::Tracked::untracked(&s.composer).new_chat.is_some()
}

/// The sidebar's overlays (a row's menu, Filters, the + menu, the Link popovers), for the window's overlay layer; the
/// rail has only Filters and the + menu.
pub fn overlays(s: &State, look: Look) -> Vec<El> {
    let mut layer = Vec::new();
    let kit = crate::theme::kit(look);
    filters::overlay(s, &kit, &mut layer);
    new_menu::overlay(s, look, &mut layer);
    crate::updates::overlay(s, look, &mut layer);
    let right = s.window()[0] - super::chat_right(s);
    layer.extend(undo::toast(look, &s.sidebar.book, super::main_left(s), right));
    layout_menu::overlay(s, &kit, &mut layer);
    snooze::overlay(s, &kit, &mut layer);
    rail::overlay(s, look, &mut layer);
    if !*s.sidebar_open {
        return layer;
    }
    menu::overlay(s, &kit, &mut layer);
    scope::overlay(s, &kit, &mut layer);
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
