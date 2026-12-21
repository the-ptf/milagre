//! The sidebar's floating card (`SidebarNav`'s `<aside>`): `surface` with the card shadow and the panel grain, 12
//! points in from the window's left and bottom, under the 44-point strip, 224 to 420 wide and resized on its right
//! edge, or a 44-point rail when collapsed.
//!
//! - Open: [`sidebar`]'s Chat list, Done and plan usage, then the footer: the + (New Chat, Add Project…), Filters,
//!   Plan usage and Pull requests on the left, Settings on the right.
//! - Collapsed: a tile per Chat and New chat at the top; the same footer runs up from the bottom, the + lowest and
//!   Settings highest.

use rune::{Color, Cursor, El, Phase, ScrollSpec, col, el, row};

use super::layout::SIDEBAR_MIN_WIDTH;
use super::{CHROME_HEIGHT, GUTTER, backdrop, shortcut, sidebar, sidebar_width};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::platform::commands::Command;
use crate::theme::Look;
use crate::theme::elevation::{lifted, shadow_card};
use crate::theme::metrics::{RADIUS_CONTROL, RADIUS_WINDOW};
use crate::ui::button::{IconButton, IconSide, Toggle};
use crate::ui::project_tile;
use crate::ui::zone::zone;

pub const INSET: f32 = 8.0;
/// The footer's vertical padding (`py-1.5`).
pub const FOOTER_PAD: f32 = 6.0;
/// The gap above the footer when the sidebar shows no usage (`mt-3`), and between its buttons (`gap-1`).
pub const FOOTER_GAP: f32 = 12.0;
pub const FOOTER_GAP_X: f32 = 4.0;
/// The rail's tiles and their pitch.
pub const RAIL_TILE: f32 = 32.0;
pub const RAIL_GAP: f32 = 4.0;
/// How wide the edge's grab area is, straddling the card's right edge.
pub const HANDLE: f32 = 8.0;

fn button(s: &State, look: Look, key: &str, icon: &'static rune::Icon, label: &str, command: Command) -> El {
    IconButton::new(key, icon, label)
        .size(IconSide::S32)
        .shortcut(shortcut(s, command))
        .on_press(move |s: &mut State, tx| s.run_command(command, tx))
        .build(look)
}

fn plan_usage(s: &State, look: Look) -> El {
    button(s, look, "sidebar/usage", &icons::DASHBOARD_SPEED_02, "Plan usage", Command::OpenUsage)
}

fn pull_requests(s: &State, look: Look) -> El {
    let command = Command::OpenPullRequests;
    IconButton::new("sidebar/pull-requests", &icons::GIT_PULL_REQUEST, "Pull requests")
        .size(IconSide::S32)
        .shortcut(shortcut(s, command))
        .toggle(if s.pull_requests.open { Toggle::On } else { Toggle::Off })
        .on_press(move |s: &mut State, tx| s.run_command(command, tx))
        .build(look)
}

fn settings(s: &State, look: Look) -> El {
    button(s, look, "sidebar/settings", &icons::SETTINGS_01, "Settings", Command::OpenSettings)
}

fn footer(s: &State, look: Look) -> El {
    row()
        .key("sidebar/footer")
        .mx(INSET)
        .mt(FOOTER_GAP)
        .py(FOOTER_PAD)
        .items_center()
        .justify_between()
        .child(
            row()
                .gap(FOOTER_GAP_X)
                .items_center()
                .child(sidebar::new_menu::button(s, look))
                .child(sidebar::filters::button(s, look))
                .children(sidebar::usage_shown(s, "button").then(|| plan_usage(s, look)))
                .child(pull_requests(s, look)),
        )
        .child(row().items_center().children(crate::updates::button(s, look)).child(settings(s, look)))
}

fn open(s: &State, look: Look) -> El {
    sidebar::view(s, look, footer(s, look))
}

fn rail_tile(look: Look, (key, title, project): (&str, &str, &str), selected: bool, tile: El) -> El {
    let t = look.t;
    let open = key.to_owned();
    let hovered = key.to_owned();
    el().key(sidebar::rail::tile_key(key))
        .size(RAIL_TILE, RAIL_TILE)
        .center()
        .radius(RADIUS_CONTROL)
        .fill(if selected { t.hover2 } else { Color::TRANSPARENT })
        .hover(t.hover)
        .role("button")
        .label(format!("{project}, {title}"))
        .checked(selected)
        .on_hover_change(move |s: &mut State, on: bool, tx: &mut rune::Tx| s.sidebar_rail_hover(&hovered, on, tx))
        .on_press_tx(move |s: &mut State, tx| sidebar::fold::pick(s, &open, tx))
        .child(tile)
}

fn rail_tiles(s: &State, look: Look) -> Vec<El> {
    let icon = |home, initial: &str, tile| {
        if home { icons::glyph(&icons::BUBBLE_CHAT, IconSize::S16, look.t.ink3) } else { project_tile(look, initial, tile, 24.0) }
    };
    let open = s.open.as_deref();
    sidebar::rail::items(s)
        .into_iter()
        .map(|(r, under)| {
            use crate::logic::marks::ChatMark;
            let t = look.t;
            let asking = |row: &sidebar::list::Row| matches!(row.mark, ChatMark::Question | ChatMark::Waiting);
            let running = |row: &sidebar::list::Row| matches!(row.mark, ChatMark::Running | ChatMark::Background | ChatMark::Delegated);
            let mark = if asking(&r) || under.iter().any(asking) {
                Some(t.orange_ink)
            } else {
                match r.mark {
                    ChatMark::Idle if under.iter().any(running) => Some(t.ink3),
                    ChatMark::Idle if r.failed => Some(t.red),
                    ChatMark::Idle => None,
                    ChatMark::Interrupted => Some(t.orange_ink),
                    ChatMark::Unread => Some(t.accent),
                    _ => Some(t.ink3),
                }
            };
            let tile = rail_tile(
                look,
                (&r.key, &r.title, &r.project),
                open.is_some_and(|key| r.represents(key) || under.iter().any(|sub| sub.key == key)),
                icon(r.chats_home, &r.initial, r.tile),
            );
            tile.children(mark.map(|ink| crate::ui::dot(ink, 8.0).pin(None, Some(2.0), Some(2.0), None)))
        })
        .collect()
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
        .children(rail_tiles(s, look))
        .child(el().size(RAIL_TILE, RAIL_TILE).mt(RAIL_GAP).center().child(new_chat));
    let bottom = col()
        .key("rail/footer")
        .items_center()
        .gap(RAIL_GAP)
        .py(FOOTER_PAD)
        .child(settings(s, look))
        .children(crate::updates::button(s, look))
        .child(pull_requests(s, look))
        .children(sidebar::usage_shown(s, "button").then(|| plan_usage(s, look)))
        .child(sidebar::filters::button(s, look))
        .child(sidebar::new_menu::button(s, look));
    col()
        .key("rail")
        .w_full()
        .h_full()
        .items_center()
        .children(crate::angelo::row::rail(s, look))
        .child(col().key("rail/scroll").grow(1.0).min_h(0.0).w_full().scroll(ScrollSpec::default()).child(tiles))
        .child(bottom)
}

/// The edge's grab area: a drag sets the width, a double press resets it to 224 (`ResizeHandle`).
fn handle(s: &State) -> El {
    let width = sidebar_width(s);
    el().key("sidebar/resize")
        .absolute(GUTTER + width - HANDLE / 2.0, CHROME_HEIGHT)
        .w(HANDLE)
        .h((s.window()[1] - CHROME_HEIGHT - GUTTER).max(0.0))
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

/// The card, and its resize handle while it is open. The card is a zone: typing in the composer or a streaming reply
/// leaves it as it was.
pub fn view(s: &State, look: Look) -> Vec<El> {
    let window = s.window();
    let inputs = (look.stamp(), window.map(f32::to_bits), sidebar::new_chat_open(s));
    let card = zone("sidebar", inputs, || card(s, look));
    let mut out = vec![card];
    if *s.sidebar_open {
        out.push(handle(s));
    }
    out
}

fn card(s: &State, look: Look) -> El {
    let t = look.t;
    let frame = el()
        .key("sidebar")
        .absolute(GUTTER, CHROME_HEIGHT)
        .w(sidebar_width(s))
        .h((s.window()[1] - CHROME_HEIGHT - GUTTER).max(0.0))
        .fill(t.surface)
        .role("navigation")
        .label("Workspace navigation")
        .on_secondary_press(|s: &mut State, at, _| s.sidebar_open_layout_menu(at));
    let body = el().children(backdrop::panel_grain(look)).child(if *s.sidebar_open { open(s, look) } else { rail(s, look) });
    lifted(frame, RADIUS_WINDOW, shadow_card(t), body)
}
