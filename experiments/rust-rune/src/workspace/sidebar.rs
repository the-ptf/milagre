//! The sidebar's Chat list (virtual rows, filtered by the Search field) and its Done row. The card around them, the
//! Search row, the footer and the rail are `sidebar_card`'s.

use std::borrow::Cow;

use rune::{Color, El, GrowthSpec, ScrollSpec, col, row, text};

use super::model::ChatRow;
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::logic::marks::{ChatMark, MarkIcon, chat_mark_presentation};
use crate::theme::metrics::RADIUS_CONTROL;
use crate::theme::typography::{REGULAR, TEXT_12, TEXT_13, TEXT_14, weight};
use crate::theme::{Look, Theme};
use crate::ui::{dot, project_tile, spinner, tone_color};

pub const ROW_INSET: f32 = 8.0;
pub const ROW_HEIGHT: f32 = 54.0;
pub const ROW_GAP: f32 = 2.0;
pub const ROW_PAD_X: f32 = 14.0;
pub const ROW_PAD_TOP: f32 = 8.0;
pub const DONE_ROW: f32 = 36.0;
/// The fade over the list's last rows, above the Done row.
pub const LIST_FADE: f32 = 24.0;

fn mark_icon(t: &Theme, mark: ChatMark) -> El {
    let p = chat_mark_presentation(mark);
    let color = tone_color(t, p.tone);
    let glyph = |icon| icons::glyph(icon, IconSize::S16, color);
    match p.icon {
        MarkIcon::Bubble => glyph(&icons::BUBBLE_CHAT_QUESTION),
        MarkIcon::ShieldAlert => glyph(&icons::SHIELD_QUESTION_MARK),
        MarkIcon::Link => glyph(&icons::LINK_04),
        MarkIcon::Alert => glyph(&icons::ALERT_CIRCLE),
        MarkIcon::Spinner => spinner(t, 13.0),
        MarkIcon::Ring => glyph(&icons::DASHED_LINE_CIRCLE),
        MarkIcon::Dot => dot(color, 8.0),
    }
    .label(p.label)
}

fn trailing(look: Look, r: &ChatRow) -> El {
    if r.mark == ChatMark::Idle {
        text(r.age.clone()).font(look.sidebar(weight(TEXT_12, REGULAR))).color(look.t.ink4)
    } else {
        mark_icon(look.t, r.mark)
    }
}

fn meta(look: Look, r: &ChatRow) -> El {
    let t = look.t;
    let small = look.sidebar(weight(TEXT_12, REGULAR));
    let computer = if r.offline { format!("{}, offline", r.computer) } else { r.computer.clone() };
    let computer_ink = if r.offline { t.orange } else { t.ink4 };
    let tile =
        if r.chats_home { icons::glyph(&icons::BUBBLE_CHAT, IconSize::S14, t.ink3) } else { project_tile(look, &r.initial, r.tile, 14.0) };
    row()
        .gap(6.0)
        .items_center()
        .child(tile)
        .child(text(r.project.clone()).font(small).color(t.ink3).truncate().shrink())
        .child(icons::glyph(&icons::LAPTOP, IconSize::S12, computer_ink).ml(4.0))
        .child(text(computer).font(small).color(computer_ink).truncate().shrink())
}

/// A Chat row's height: its two lines grow with the sidebar text size.
pub fn row_height(look: Look) -> f32 {
    ROW_HEIGHT + 2.0 * look.ap.sidebar_delta
}

/// One Chat row.
pub fn chat_row(look: Look, r: &ChatRow, selected: bool) -> El {
    let t = look.t;
    let title_ink = if r.offline { t.ink3 } else { t.ink };
    let key = r.key.clone();
    col()
        .h(row_height(look))
        .mx(ROW_INSET)
        .px(ROW_PAD_X)
        .pt(ROW_PAD_TOP)
        .gap(2.0)
        .radius(RADIUS_CONTROL)
        .fill(if selected { t.hover2 } else { Color::TRANSPARENT })
        .hover(t.hover)
        .role("button")
        .checked(selected)
        .on_press(move |s: &mut State| s.open_chat(&key))
        .child(
            row()
                .items_center()
                .gap(8.0)
                .child(text(r.title.clone()).font(look.sidebar(TEXT_14)).color(title_ink).truncate().shrink().grow(1.0))
                .child(trailing(look, r)),
        )
        .child(meta(look, r))
}

/// The rows the Search field leaves, by index: a case-insensitive match on the title or the Project.
pub fn visible_rows(s: &State) -> Vec<usize> {
    let needle = s.search.text.trim().to_lowercase();
    let rows = s.model.rows.iter().enumerate();
    if needle.is_empty() {
        return rows.map(|(i, _)| i).collect();
    }
    rows.filter(|(_, r)| r.title.to_lowercase().contains(&needle) || r.project.to_lowercase().contains(&needle)).map(|(i, _)| i).collect()
}

/// The Chat list, filling the space it gets.
pub fn list(s: &State, look: Look) -> El {
    let visible = visible_rows(s);
    if visible.is_empty() && !s.search.text.trim().is_empty() {
        let empty = text("No Chats match your search.").font(look.sidebar(weight(TEXT_13, REGULAR))).color(look.t.ink3);
        return col().key("sidebar/scroll").grow(1.0).w_full().child(row().mx(ROW_INSET).h(32.0).pl(8.0).items_center().child(empty));
    }
    let count = visible.len();
    col().key("sidebar/scroll").grow(1.0).w_full().clip_fade(0.0, 0.0, 0.0, LIST_FADE).scroll(ScrollSpec::default()).child(
        col().key("sidebar/rows").w_full().gap(ROW_GAP).growth(GrowthSpec::default()).virtual_rows(
            count,
            row_height(look) + ROW_GAP,
            |s: &State, i| Cow::Borrowed(s.model.rows[visible_rows(s)[i]].key.as_str()),
            move |s: &State, i| {
                let r = &s.model.rows[visible_rows(s)[i]];
                chat_row(look, r, s.open.as_deref() == Some(r.key.as_str()))
            },
        ),
    )
}

/// The Done row under the list.
pub fn done_row(s: &State, look: Look) -> El {
    let t = look.t;
    row()
        .key("sidebar/done")
        .h(DONE_ROW)
        .mx(ROW_INSET)
        .px(10.0)
        .gap(8.0)
        .items_center()
        .radius(RADIUS_CONTROL)
        .hover(t.hover)
        .role("button")
        .child(icons::glyph(&icons::ARROW_RIGHT_01, IconSize::S12, t.ink3))
        .child(text("Done").font(look.sidebar(TEXT_14)).color(t.ink2))
        .child(text(s.model.done.to_string()).font(look.sidebar(weight(TEXT_14, REGULAR))).color(t.ink4))
}
