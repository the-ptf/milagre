//! The sidebar: the Chat list (virtual rows), the Done row, plan usage and the footer; and the rail it collapses to.

use std::borrow::Cow;

use rune::{Color, El, GrowthSpec, ScrollSpec, col, el, row, text};

use super::RAIL_WIDTH;
use super::model::{ChatRow, UsageRow};
use crate::app::State;
use crate::data::Provider;
use crate::icons::{self, IconSize};
use crate::logic::marks::{ChatMark, MarkIcon, chat_mark_presentation};
use crate::theme::metrics::{CONTROL_MD, RADIUS_CONTROL};
use crate::theme::typography::{REGULAR, TEXT_12, TEXT_13, TEXT_14, weight};
use crate::theme::{Look, Theme};
use crate::ui::{TOP_BUTTON, dot, icon_button, project_tile, spinner, tone_color};

pub const ROW_INSET: f32 = 8.0;
pub const ROW_HEIGHT: f32 = 54.0;
pub const ROW_GAP: f32 = 2.0;
pub const ROW_PAD_X: f32 = 14.0;
pub const ROW_PAD_TOP: f32 = 8.0;
pub const DONE_ROW: f32 = 36.0;
pub const USAGE_ROW: f32 = 32.0;
pub const FOOTER: f32 = 44.0;
pub const METER: f32 = 48.0;
/// The fade over the list's last rows, above the Done row.
pub const LIST_FADE: f32 = 24.0;
pub const METER_GAP: f32 = 8.0;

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

fn list(s: &State, look: Look) -> El {
    let count = s.model.rows.len();
    col().key("sidebar/scroll").grow(1.0).w_full().clip_fade(0.0, 0.0, 0.0, LIST_FADE).scroll(ScrollSpec::default()).child(
        col().key("sidebar/rows").w_full().gap(ROW_GAP).growth(GrowthSpec::default()).virtual_rows(
            count,
            row_height(look) + ROW_GAP,
            |s: &State, i| Cow::Borrowed(s.model.rows[i].key.as_str()),
            move |s: &State, i| {
                let r = &s.model.rows[i];
                chat_row(look, r, s.open.as_deref() == Some(r.key.as_str()))
            },
        ),
    )
}

fn done_row(s: &State, look: Look) -> El {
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

fn usage_row(look: Look, u: &UsageRow) -> El {
    let t = look.t;
    let meters = match u.windows.as_slice() {
        [one] => vec![meter(look, &one.0, one.1, 2.0 * METER + METER_GAP)],
        many => many.iter().take(2).map(|(label, used)| meter(look, label, *used, METER)).collect(),
    };
    row()
        .h(USAGE_ROW)
        .px(12.0)
        .items_center()
        .child(rune::icon(provider_logo(u.provider), 16.0))
        .child(text(u.provider.name()).font(look.sidebar(TEXT_13)).color(t.ink2).ml(4.0).grow(1.0))
        .child(row().gap(METER_GAP).children(meters))
}

fn footer(look: Look) -> El {
    let filter = el()
        .child(icon_button(look, "sidebar/filters", &icons::FILTER, "Filters", CONTROL_MD))
        .child(dot(look.t.orange, 6.0).absolute(21.0, 6.0));
    row()
        .h(FOOTER)
        .px(12.0)
        .gap(4.0)
        .items_center()
        .child(icon_button(look, "sidebar/add-project", &icons::FOLDER_ADD, "Add Project", CONTROL_MD))
        .child(filter)
        .child(el().grow(1.0))
        .child(
            icon_button(look, "sidebar/settings", &icons::SETTINGS_01, "Settings", CONTROL_MD)
                .on_press(|s: &mut State| s.open_settings(None)),
        )
}

/// The open sidebar.
pub fn view(s: &State, look: Look) -> El {
    col()
        .key("sidebar")
        .w(super::SIDEBAR_WIDTH)
        .h_full()
        .child(list(s, look))
        .child(done_row(s, look).mt(4.0))
        .children((s.settings.store.sidebar_usage_pick() != "off").then(|| {
            col().key("sidebar/usage").pt(8.0).children(s.model.usage.iter().filter(|u| !u.windows.is_empty()).map(|u| usage_row(look, u)))
        }))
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
