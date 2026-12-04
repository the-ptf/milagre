//! The sidebar's floating card (`SidebarNav`'s `<aside>`): `surface` with the card shadow and the panel grain, 12
//! points in from the window's left and bottom, under the 44-point strip, 224 to 420 wide and resized on its right
//! edge, or a 44-point rail when collapsed.
//!
//! - Open: the Search row (Search, Filters, Add Project, New chat), the Chat list, Done, then the footer (Plan usage
//!   and Pull requests on the left, Settings on the right).
//! - Collapsed: a tile per Chat and New chat at the top; Settings, Pull requests, Plan usage, Filters and Add Project
//!   up from the bottom.

use rune::{Color, Cursor, El, Phase, ScrollSpec, col, el, row, text_input};

use super::layout::SIDEBAR_MIN_WIDTH;
use super::{CHROME_HEIGHT, GUTTER, backdrop, shortcut, sidebar, sidebar_width};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::platform::commands::Command;
use crate::theme::Look;
use crate::theme::elevation::{lifted, shadow_card};
use crate::theme::metrics::{CONTROL_MD, RADIUS_CONTROL, RADIUS_WINDOW};
use crate::theme::typography::{REGULAR, TEXT_13, weight};
use crate::ui::button::{IconButton, IconSide};
use crate::ui::project_tile;

/// The Search row's height under its 8-point inset (`mx-2 mb-1 h-9`).
pub const SEARCH_ROW: f32 = 36.0;
pub const INSET: f32 = 8.0;
/// The footer's vertical padding (`py-1.5`).
pub const FOOTER_PAD: f32 = 6.0;
/// The gap above the footer when the sidebar shows no usage (`mt-3`).
pub const FOOTER_GAP: f32 = 12.0;
/// The rail's tiles and their pitch.
pub const RAIL_TILE: f32 = 32.0;
pub const RAIL_GAP: f32 = 4.0;
/// How wide the edge's grab area is, straddling the card's right edge.
pub const HANDLE: f32 = 8.0;

fn button(s: &State, look: Look, key: &str, icon: &'static rune::Icon, label: &str, command: Option<Command>) -> El {
    let b = IconButton::new(key, icon, label).size(IconSide::S32).shortcut(command.and_then(|c| shortcut(s, c)));
    match command {
        Some(command) => b.on_press(move |s: &mut State, tx| s.run_command(command, tx)),
        None => b,
    }
    .build(look)
}

fn filters(s: &State, look: Look) -> El {
    button(s, look, "sidebar/filters", &icons::FILTER, "Filters", None)
}

fn add_project(s: &State, look: Look) -> El {
    button(s, look, "sidebar/add-project", &icons::FOLDER_ADD, "Add Project", Some(Command::AddProject))
}

fn plan_usage(s: &State, look: Look) -> El {
    button(s, look, "sidebar/usage", &icons::DASHBOARD_SPEED_02, "Plan usage", Some(Command::OpenUsage))
}

fn pull_requests(s: &State, look: Look) -> El {
    button(s, look, "sidebar/pull-requests", &icons::GIT_PULL_REQUEST, "Pull requests", None)
}

fn settings(s: &State, look: Look) -> El {
    button(s, look, "sidebar/settings", &icons::SETTINGS_01, "Settings", Some(Command::OpenSettings))
}

/// The bare search field: a Search glyph, then the query; a Clear button while there is one.
fn search_field(s: &State, look: Look) -> El {
    let t = look.t;
    let input = text_input(&s.search, look.sidebar(weight(TEXT_13, REGULAR)))
        .key("sidebar/search")
        .label("Search Chats")
        .placeholder("Search", t.ink3)
        .caret(t.ink, t.accent.alpha(0.25))
        .color(t.ink)
        .single_line()
        .grow(1.0)
        .min_w(0.0)
        .on_edit(|s: &mut State| &mut s.search);
    let clear = (!s.search.text.is_empty()).then(|| {
        el().key("sidebar/search-clear")
            .size(16.0, 16.0)
            .center()
            .no_window_drag()
            .hover_group_pointer()
            .role("button")
            .label("Clear search")
            .on_press(|s: &mut State| s.search = rune::TextEdit::new(""))
            .child(icons::glyph(&icons::CANCEL_01, IconSize::S14, t.ink3).group_color(t.ink))
    });
    row()
        .key("sidebar/search-box")
        .h(CONTROL_MD)
        .grow(1.0)
        .min_w(0.0)
        .pl(8.0)
        .pr(6.0)
        .gap(8.0)
        .items_center()
        .radius(RADIUS_CONTROL)
        .child(icons::glyph(&icons::SEARCH_01, IconSize::S16, t.ink3))
        .child(input)
        .children(clear)
}

fn search_row(s: &State, look: Look) -> El {
    row()
        .key("sidebar/search-row")
        .h(SEARCH_ROW)
        .mx(INSET)
        .mb(4.0)
        .gap(2.0)
        .items_center()
        .child(search_field(s, look))
        .child(filters(s, look))
        .child(add_project(s, look))
        .child(button(s, look, "sidebar/new-chat", &icons::PENCIL_EDIT_02, "New chat", Some(Command::NewChat)))
}

fn footer(s: &State, look: Look) -> El {
    row()
        .key("sidebar/footer")
        .mx(INSET)
        .mt(FOOTER_GAP)
        .py(FOOTER_PAD)
        .items_center()
        .justify_between()
        .child(row().gap(4.0).items_center().child(plan_usage(s, look)).child(pull_requests(s, look)))
        .child(settings(s, look))
}

fn open(s: &State, look: Look) -> El {
    col()
        .w_full()
        .h_full()
        .child(search_row(s, look))
        .child(sidebar::list(s, look))
        .child(sidebar::done_row(s, look).mt(4.0))
        .child(footer(s, look))
}

fn rail_tile(s: &State, look: Look, i: usize) -> El {
    let t = look.t;
    let r = &s.model.rows[i];
    let key = r.key.clone();
    let selected = s.open.as_deref() == Some(r.key.as_str());
    let tile =
        if r.chats_home { icons::glyph(&icons::BUBBLE_CHAT, IconSize::S16, t.ink3) } else { project_tile(look, &r.initial, r.tile, 24.0) };
    el().key(format!("rail/{}", r.key))
        .size(RAIL_TILE, RAIL_TILE)
        .center()
        .radius(RADIUS_CONTROL)
        .fill(if selected { t.hover2 } else { Color::TRANSPARENT })
        .hover(t.hover)
        .role("button")
        .label(format!("{}, {}", r.project, r.title))
        .help(r.title.clone())
        .checked(selected)
        .on_press(move |s: &mut State| s.open_chat(&key))
        .child(tile)
}

fn rail(s: &State, look: Look) -> El {
    let t = look.t;
    let new_chat = el()
        .key("rail/new-chat")
        .size(28.0, 28.0)
        .center()
        .radius(RADIUS_CONTROL)
        .hover(t.hover)
        .hover_group_pointer()
        .no_window_drag()
        .role("button")
        .label("New chat")
        .help("New chat")
        .help_keys(shortcut(s, Command::NewChat))
        .on_press_tx(|s: &mut State, tx: &mut rune::Tx| s.run_command(Command::NewChat, tx))
        .child(icons::glyph(&icons::ADD_01, IconSize::S16, t.ink3).group_color(t.ink));
    let tiles = col()
        .key("rail/tiles")
        .w_full()
        .items_center()
        .gap(RAIL_GAP)
        .pt(INSET)
        .children((0..s.model.rows.len()).map(|i| rail_tile(s, look, i)))
        .child(el().size(RAIL_TILE, RAIL_TILE).mt(RAIL_GAP).center().child(new_chat));
    let bottom = col()
        .key("rail/footer")
        .items_center()
        .gap(RAIL_GAP)
        .py(FOOTER_PAD)
        .child(settings(s, look))
        .child(pull_requests(s, look))
        .child(plan_usage(s, look))
        .child(filters(s, look))
        .child(add_project(s, look));
    col()
        .key("rail")
        .w_full()
        .h_full()
        .items_center()
        .child(col().key("rail/scroll").grow(1.0).min_h(0.0).w_full().scroll(ScrollSpec::default()).child(tiles))
        .child(bottom)
}

/// The edge's grab area: a drag sets the width, a double press resets it to 224 (`ResizeHandle`).
fn handle(s: &State) -> El {
    let width = sidebar_width(s);
    el().key("sidebar/resize")
        .absolute(GUTTER + width - HANDLE / 2.0, CHROME_HEIGHT)
        .w(HANDLE)
        .h((s.window[1] - CHROME_HEIGHT - GUTTER).max(0.0))
        .cursor(Cursor::ResizeEw)
        .no_window_drag()
        .role("separator")
        .label("Resize sidebar")
        .on_double_press(|s: &mut State| s.layout.commit_sidebar_width(SIDEBAR_MIN_WIDTH))
        .on_drag(|s: &mut State, drag: &mut rune::Drag, _: &mut rune::Tx| match drag.phase {
            Phase::Down => drag.data = s.layout.sidebar_width,
            Phase::Move => s.layout.drag_sidebar_width(drag.data + drag.dx),
            Phase::Up if drag.cancelled() => s.layout.drag_sidebar_width(drag.data),
            Phase::Up => s.layout.commit_sidebar_width(drag.data + drag.dx),
        })
}

/// The card, and its resize handle while it is open.
pub fn view(s: &State, look: Look) -> Vec<El> {
    let t = look.t;
    let frame = el()
        .key("sidebar")
        .absolute(GUTTER, CHROME_HEIGHT)
        .w(sidebar_width(s))
        .h((s.window[1] - CHROME_HEIGHT - GUTTER).max(0.0))
        .fill(t.surface)
        .role("navigation")
        .label("Workspace navigation");
    let body = el().children(backdrop::panel_grain(look)).child(if s.sidebar_open { open(s, look) } else { rail(s, look) });
    let card = lifted(frame, RADIUS_WINDOW, shadow_card(t), body);
    let mut out = vec![card];
    if s.sidebar_open {
        out.push(handle(s));
    }
    out
}
