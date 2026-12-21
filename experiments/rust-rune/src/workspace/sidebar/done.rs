//! The Done section (`DoneSection.tsx`): the sidebar's last section under the Chats, folded by default and hidden
//! when nothing is Done. Its toggle names it and counts it; each row shows its title, the time left before the host
//! archives it, its computer under it with two or more, and Reopen on hover. A press opens the Chat; a secondary
//! press opens its menu, without Rename.

use rune::{Color, El, ScrollSpec, col, row, text};

use super::list::Row;
use crate::app::State;
use crate::icons;
use crate::logic::lists::done::{DONE_DEFAULT_RETENTION_HOURS, DoneChat, done_countdown};
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CONTROL, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_11, TEXT_12, TEXT_13, resize, weight};

/// The section's margins (`mx-2 mt-2 pt-1.5`).
pub const DONE_INSET: f32 = 8.0;
pub const DONE_TOP: f32 = 8.0;
pub const DONE_PAD_TOP: f32 = 6.0;
/// The toggle (`h-7 px-2 gap-1.5`).
pub const DONE_TOGGLE: f32 = 28.0;
pub const DONE_PAD_X: f32 = 8.0;
pub const DONE_TOGGLE_GAP: f32 = 6.0;
/// The open list's tallest before it scrolls (`max-h-[186px]`), its row gap and its foot (`gap-px pb-0.5`).
pub const DONE_LIST: f32 = 186.0;
pub const DONE_ROW_GAP: f32 = 1.0;
pub const DONE_LIST_FOOT: f32 = 2.0;
/// A row: 30 points, 42 with its computer line.
pub const DONE_ROW: f32 = 30.0;
pub const DONE_ROW_COMPUTER: f32 = 42.0;
/// Reopen (`size-5 right-1.5`, `top-[4px]` over a row with its computer line).
pub const REOPEN: f32 = 20.0;
pub const REOPEN_RIGHT: f32 = 6.0;
pub const REOPEN_TOP: f32 = 4.0;
/// The countdown's tip.
pub const COUNTDOWN_TIP: &str = "Time left before it is archived";

pub(super) fn toggle(look: Look, key: &'static str, title: &'static str, open: bool, count: usize, press: fn(&mut State)) -> El {
    let t = look.t;
    row()
        .key(key)
        .h(DONE_TOGGLE)
        .w_full()
        .px(DONE_PAD_X)
        .gap(DONE_TOGGLE_GAP)
        .items_center()
        .radius(RADIUS_CONTROL)
        .hover(t.hover2)
        .hover_group_pointer()
        .role("button")
        .label(format!("{title}, {count}"))
        .expanded(open)
        .on_press(move |s: &mut State| press(s))
        .child(
            rune::icon(if open { &icons::ARROW_DOWN_01 } else { &icons::ARROW_RIGHT_01 }, 14.0)
                .icon_stroke_scale(2.0 / 1.8)
                .color(t.ink3)
                .group_color(t.ink2),
        )
        .child(text(title).font(look.sidebar(weight(resize(TEXT_13, -0.5), MEDIUM))).color(t.ink2))
        .child(text(count.to_string()).font(look.sidebar(weight(TEXT_12, REGULAR))).color(t.ink3).group_color(t.ink2))
}

fn countdown(look: Look, r: &Row, now: i64) -> Option<El> {
    let left = done_countdown(&DoneChat { done_at: r.done_at, archived: false }, DONE_DEFAULT_RETENTION_HOURS, now)?;
    let t = look.t;
    Some(
        row()
            .key("sidebar/countdown")
            .gap(4.0)
            .items_center()
            .help(COUNTDOWN_TIP)
            .group_opacity(1.0, 0.0)
            .child(rune::icon(&icons::HOURGLASS, 11.0).icon_stroke_scale(2.0 / 1.8).color(t.ink3))
            .child(text(left).font(look.sidebar(weight(TEXT_11, MEDIUM))).color(t.ink3)),
    )
}

pub(super) fn computer_line(look: Look, r: &Row) -> El {
    let ink = if r.offline { look.t.orange_ink } else { look.t.ink4 };
    let label = if r.offline { format!("{}, offline", r.computer) } else { r.computer.clone() };
    row()
        .key("sidebar/computer")
        .gap(4.0)
        .min_w(0.0)
        .items_center()
        .child(rune::icon(super::row::computer_icon(r), 11.0).icon_stroke_scale(2.0 / 1.8).color(ink))
        .child(text(label).font(look.sidebar(weight(TEXT_11, REGULAR))).color(ink).truncate().shrink())
}

/// The one action a section row offers on hover, an icon in the time's place (`AsideRow`'s `action`).
pub(super) struct AsideAction {
    pub key: String,
    pub label: String,
    pub help: &'static str,
    pub icon: &'static rune::Icon,
    pub run: Box<dyn Fn(&mut State)>,
}

fn aside_action(look: Look, action: AsideAction, with_computer: bool) -> El {
    let t = look.t;
    let top = if with_computer { REOPEN_TOP } else { (DONE_ROW - REOPEN) / 2.0 };
    let run = action.run;
    row()
        .key(action.key)
        .pin(None, Some(top), Some(REOPEN_RIGHT), None)
        .size(REOPEN, REOPEN)
        .justify_center()
        .items_center()
        .radius(RADIUS_INLINE)
        .group_opacity(0.0, 1.0)
        .hover_alone()
        .role("button")
        .label(action.label)
        .help(action.help)
        .on_press(move |s: &mut State| run(s))
        .child(rune::icon(action.icon, 14.0).icon_stroke_scale(2.0 / 1.8).color(t.ink2).hover(t.ink))
}

pub(super) fn aside_row(look: Look, r: &Row, with_computer: bool, time: Option<El>, action: AsideAction) -> El {
    let t = look.t;
    let (open_key, menu_key) = (r.key.clone(), r.key.clone());
    let title = text(r.title.clone())
        .key("title")
        .font(look.sidebar(weight(TEXT_13, REGULAR)))
        .color(t.ink3)
        .group_color(t.ink2)
        .truncate()
        .grow(1.0)
        .shrink()
        .min_w(0.0);
    let mut line = row().w_full().min_w(0.0).gap(8.0).items_center().child(title);
    if let Some(time) = time {
        line = line.child(time);
    }
    let mut button = col()
        .key(r.key.clone())
        .h(if with_computer { DONE_ROW_COMPUTER } else { DONE_ROW })
        .w_full()
        .px(DONE_PAD_X)
        .justify_center()
        .radius(RADIUS_CONTROL)
        .fill(Color::TRANSPARENT)
        .hover(t.hover2)
        .hover_group_pointer()
        .role("button")
        .label(r.title.clone())
        .focusable(true)
        .press_on_return()
        .on_press_tx(move |s: &mut State, tx| s.pick_chat(&open_key, tx))
        .on_secondary_press(move |s: &mut State, at, _| s.sidebar_open_menu(&menu_key, at))
        .child(line);
    if with_computer {
        button = button.child(computer_line(look, r));
    }
    button.child(aside_action(look, action, with_computer))
}

fn done_row(look: Look, r: &Row, with_computer: bool, now: i64) -> El {
    let key = r.key.clone();
    let action = AsideAction {
        key: format!("sidebar/reopen/{}", r.key),
        label: format!("Reopen {}", r.title),
        help: "Reopen",
        icon: &icons::UNDO_02,
        run: Box::new(move |s| s.sidebar_reopen(&key)),
    };
    aside_row(look, r, with_computer, countdown(look, r, now), action)
}

/// A section's box: its margins, its toggle and, open, its scrolling list of `rows`.
pub(super) fn aside_section(key: &'static str, title: &'static str, toggle: El, open: bool, rows: Vec<El>) -> El {
    let mut out = col().key(key).role("region").label(title).mx(DONE_INSET).mt(DONE_TOP).pt(DONE_PAD_TOP).child(toggle);
    if open {
        out = out.child(
            col()
                .key(key.replace("-section", "-list"))
                .role("list")
                .label(title)
                .w_full()
                .max_h(DONE_LIST)
                .scroll(ScrollSpec::default())
                .child(col().w_full().gap(DONE_ROW_GAP).pb(DONE_LIST_FOOT).children(rows)),
        );
    }
    out
}

/// The Done section, or nothing while no Chat is Done.
pub fn section(s: &State, look: Look) -> Option<El> {
    let rows = &s.sidebar.lists.done;
    if rows.is_empty() {
        return None;
    }
    let open = s.sidebar.done_open;
    let head = toggle(look, "sidebar/done", "Done", open, rows.len(), State::sidebar_toggle_done);
    let with_computer = s.sidebar.data.computers.ids().len() > 1;
    let now = s.sidebar.now;
    let items = if open { rows.iter().map(|r| done_row(look, r, with_computer, now)).collect() } else { Vec::new() };
    Some(aside_section("sidebar/done-section", "Done", head, open, items))
}
