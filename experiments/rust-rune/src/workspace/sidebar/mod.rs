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
//! | `links.rs`  | Canvas Links: the rules, the Create Link popover and the pickers               |
//! | `search.rs` | The search row and the Filters menu                                             |
//! | `scenes.rs` | Its snapshot scenes                                                             |

pub mod drag;
pub mod links;
pub mod list;
pub mod menu;
pub mod row;
pub mod scenes;
pub mod search;
pub mod state;
pub mod undo;

#[cfg(test)]
mod drag_tests;
#[cfg(test)]
mod menu_tests;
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
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::{CONTROL_MD, RADIUS_CONTROL};
use crate::theme::typography::{REGULAR, TEXT_12, TEXT_13, TEXT_14, weight};
use crate::ui::{TOP_BUTTON, icon_button};

/// The Chat list's scroll view.
pub const LIST_SCROLL: &str = "sidebar/scroll";
pub const ROW_INSET: f32 = 8.0;
pub const ROW_GAP: f32 = 1.0;
pub const GROUP_ROW: f32 = 32.0;
pub const DONE_ROW: f32 = 36.0;
/// The open Done section's tallest, before it scrolls.
pub const DONE_LIST: f32 = 240.0;
pub const USAGE_ROW: f32 = 32.0;
pub const FOOTER: f32 = 44.0;
pub const METER: f32 = 48.0;
/// The fade over the list's last rows, above the Done row.
pub const LIST_FADE: f32 = 24.0;
pub const METER_GAP: f32 = 8.0;

fn group_row(look: Look, id: &str, label: &str, count: usize, folded: bool, offline: bool) -> El {
    let t = look.t;
    let glyph = if folded { &icons::ARROW_RIGHT_01 } else { &icons::ARROW_DOWN_01 };
    let toggle = id.to_owned();
    let name = if offline { format!("{label}, offline") } else { label.to_owned() };
    row()
        .key(format!("sidebar/group/{id}"))
        .h(GROUP_ROW)
        .mx(ROW_INSET)
        .px(10.0)
        .gap(6.0)
        .items_center()
        .radius(RADIUS_CONTROL)
        .hover(t.hover)
        .role("button")
        .label(name.clone())
        .expanded(!folded)
        .on_press(move |s: &mut State| s.sidebar_toggle_group(&toggle))
        .child(icons::glyph(glyph, IconSize::S12, t.ink3))
        .child(text(name).font(look.sidebar(TEXT_13)).color(if offline { t.orange } else { t.ink2 }).truncate().shrink())
        .child(text(count.to_string()).font(look.sidebar(weight(TEXT_13, REGULAR))).color(t.ink4))
}

fn item_key(entry: &Entry) -> String {
    match entry {
        Entry::Group { .. } => entry.key(),
        Entry::Chat { row, .. } => format!("sidebar/item/{}", row.key),
    }
}

fn entry(s: &State, look: Look, entry: &Entry) -> El {
    match entry {
        Entry::Group { id, label, count, folded, offline } => group_row(look, id, label, *count, *folded, *offline),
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

fn done(s: &State, look: Look) -> El {
    let t = look.t;
    let open = s.sidebar.done_open;
    let rows = &s.sidebar.lists.done;
    let header = row()
        .key("sidebar/done")
        .h(DONE_ROW)
        .mx(ROW_INSET)
        .px(10.0)
        .gap(8.0)
        .items_center()
        .radius(RADIUS_CONTROL)
        .hover(t.hover)
        .role("button")
        .label(format!("Done, {}", rows.len()))
        .expanded(open)
        .on_press(|s: &mut State| s.sidebar_toggle_done())
        .child(icons::glyph(if open { &icons::ARROW_DOWN_01 } else { &icons::ARROW_RIGHT_01 }, IconSize::S12, t.ink3))
        .child(text("Done").font(look.sidebar(TEXT_14)).color(t.ink2))
        .child(text(rows.len().to_string()).font(look.sidebar(weight(TEXT_14, REGULAR))).color(t.ink4));
    let mut section = col().key("sidebar/done-section").w_full().child(header);
    if open {
        section = section.child(
            col()
                .key("sidebar/done-list")
                .role("list")
                .label("Done")
                .w_full()
                .max_h(DONE_LIST)
                .gap(ROW_GAP)
                .scroll(ScrollSpec::default())
                .children(rows.iter().map(|row| chat_row(s, look, row, 0, None))),
        );
    }
    section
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

fn usage(s: &State, look: Look) -> El {
    col()
        .key("sidebar/usage")
        .pt(8.0)
        .children(s.model.usage.iter().filter(|u| !u.windows.is_empty()).map(|u| usage_row(look, u.provider, &u.windows)))
}

fn footer(look: Look) -> El {
    row().h(FOOTER).px(12.0).gap(4.0).items_center().child(el().grow(1.0)).child(icon_button(
        look,
        "sidebar/settings",
        &icons::SETTINGS_01,
        "Settings",
        CONTROL_MD,
    ))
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
        .child(list(s, look))
        .child(undo::toast(look, &s.sidebar.book))
        .child(done(s, look).mt(4.0))
        .child(usage(s, look))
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
        .child(icon_button(look, "rail/settings", &icons::SETTINGS_01, "Settings", CONTROL_MD))
}

/// The sidebar's overlays (a row's menu, Filters, the Link popovers), for the window's overlay layer.
pub fn overlays(s: &State, look: Look) -> Vec<El> {
    let mut layer = Vec::new();
    if !s.sidebar_open {
        return layer;
    }
    let kit = crate::theme::kit(look);
    menu::overlay(s, &kit, &mut layer);
    search::overlay(s, &kit, &mut layer);
    layer.extend(links::overlay(s, look, &kit));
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
