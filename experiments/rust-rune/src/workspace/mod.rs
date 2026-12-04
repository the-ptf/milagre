//! The window's shell, as the desktop draws it: cards floating on the page, under a 44-point strip that drags the
//! window.
//!
//! ```text
//! ● ● ●   ◫ ◷ ⌕   Chat title  Project                                       ▤ ▣ ⊟ ◍ ⧉
//! ╭ sidebar card ╮  Chat area (transparent): transcript in      ╭ Details ╮  ╭ panel card ╮
//! │ Search ⏷ ⊞ ✎ │  the 704-point column, composer at the foot  │ (glass) │  │ Changes    │
//! │ Chat rows    │                                               ╰─────────╯  │            │
//! │ Done         │  ╭ Terminals drawer ─────────────────────────╮             │            │
//! │ ◔ ⑂        ⚙ │  ╰────────────────────────────────────────────╯             │            │
//! ╰──────────────╯                                                              ╰────────────╯
//! ```
//!
//! - [`backdrop`]: the page, its dot grid and the film grain.
//! - [`top_bar`]: the bar after the traffic lights, the Chat's title, the corner buttons.
//! - [`sidebar_card`]: the sidebar's card or rail, its Search row and footer; [`sidebar`] the rows inside.
//! - [`chat`]: the transcript and composer; [`dock`] the panel cards; [`details`] the Details overlay.
//!
//! Every region is 12 points from the window's edges and from each other ([`GUTTER`]).

pub mod backdrop;
pub mod chat;
pub mod details;
pub mod dock;
pub mod layout;
pub mod model;
pub mod panel;
pub mod sidebar;
pub mod sidebar_card;
pub mod top_bar;

#[cfg(test)]
mod tests;

pub use model::ShellModel;

use rune::{Cx, El, col, el, row, text};

use crate::app::State;
use crate::icons;
use crate::platform::commands::Command;
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CARD;
use crate::theme::typography::{REGULAR, TEXT_12, weight};
use crate::ui::button::{IconButton, IconSide};
use crate::ui::overlay::{self, Layer};
use dock::PanelKind;

/// The strip over the window (`--window-chrome-height`) and its buttons' top line (`--window-chrome-top`).
pub const CHROME_HEIGHT: f32 = 44.0;
pub const CHROME_TOP: f32 = 6.0;
/// The space between the window's edges and the cards, and between cards.
pub const GUTTER: f32 = 12.0;
/// The collapsed sidebar.
pub const RAIL_WIDTH: f32 = 44.0;
/// The window width at or under which the sidebar collapses itself (`(max-width: 1024px)`).
pub const AUTO_COLLAPSE_WIDTH: f32 = 1024.0;
/// One corner button and the gap after it (`CORNER_PITCH`).
pub const CORNER_PITCH: f32 = 40.0;
/// The Terminals drawer's height.
pub const TERMINAL_HEIGHT: f32 = 280.0;

/// The sidebar card's width: its saved width open, the rail collapsed.
pub fn sidebar_width(s: &State) -> f32 {
    if s.sidebar_open { s.layout.sidebar_width } else { RAIL_WIDTH }
}

/// The sidebar card's right edge.
pub fn sidebar_right(s: &State) -> f32 {
    GUTTER + sidebar_width(s)
}

/// Where the Chat area starts: right of the sidebar card and its gutter.
pub fn main_left(s: &State) -> f32 {
    GUTTER + sidebar_width(s) + GUTTER
}

/// The width the Chat and the panel cards share.
pub fn dock_room(s: &State) -> f32 {
    (s.window[0] - main_left(s) - GUTTER).max(0.0)
}

/// The room `panelsToClose` measures before it opens a panel: the window right of where the Chat starts.
pub fn close_room(s: &State) -> f32 {
    (s.window[0] - main_left(s)).max(0.0)
}

/// Where the Chat area ends: left of the open panel cards.
pub fn chat_right(s: &State) -> f32 {
    main_left(s) + dock::cards::chat_width(&s.dock, dock_room(s))
}

/// The key hint for `command` in a tooltip ("⌘B"), from the keymap the menu bar shows.
pub fn shortcut(s: &State, command: Command) -> Option<String> {
    let chord = s.host.keymap.menu_chord(command)?;
    crate::logic::keybindings::keys::key_label_for(chord, cfg!(target_os = "macos"))
}

fn placeholder(look: Look, what: &str) -> El {
    col().padding(16.0).child(text(format!("{what} lands in its own package.")).font(look.ui(weight(TEXT_12, REGULAR))).color(look.t.ink4))
}

/// What a panel card shows under its header; each panel's package draws its own.
fn panel_body(look: Look, kind: PanelKind) -> El {
    placeholder(look, kind.label())
}

fn terminal(s: &State, look: Look) -> El {
    let t = look.t;
    let header = row()
        .key("terminal/header")
        .h(40.0)
        .w_full()
        .px(6.0)
        .gap(4.0)
        .items_center()
        .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
        .child(
            IconButton::new("terminal/new", &icons::ADD_01, "New Terminal")
                .size(IconSide::S28)
                .shortcut(shortcut(s, Command::NewTerminal))
                .on_press(|s: &mut State, tx| s.run_command(Command::NewTerminal, tx))
                .build(look),
        )
        .child(el().grow(1.0))
        .child(
            IconButton::new("terminal/hide", &icons::ARROW_DOWN_01, "Hide Terminals")
                .size(IconSide::S28)
                .shortcut(shortcut(s, Command::ToggleTerminal))
                .on_press(|s: &mut State, _| s.toggle_terminal())
                .build(look),
        );
    col()
        .key("terminal")
        .role("region")
        .label("Terminals")
        .w_full()
        .h(TERMINAL_HEIGHT)
        .radius(RADIUS_CARD)
        .border(1.0, t.line)
        .fill(t.surface)
        .clip_rounded(RADIUS_CARD)
        .child(header)
        .child(placeholder(look, "Terminals"))
}

/// The Chat area and the panel cards beside it, under the strip. The Chat area runs to the window's foot, where the
/// composer keeps its own margin; the panel cards and the Terminals drawer stop a gutter short of it.
fn main(s: &State, look: Look, layer: &mut Layer) -> El {
    let left = main_left(s);
    let room = dock_room(s);
    let chat = col()
        .key("main/chat")
        .h_full()
        .w(dock::cards::chat_width(&s.dock, room))
        .pb(if s.terminal_open { GUTTER } else { 0.0 })
        .child(panel::diff::card(s, look, layer).unwrap_or_else(|| chat::card(s, look, layer)))
        .children(s.terminal_open.then(|| terminal(s, look)));
    row()
        .key("main")
        .absolute(left, CHROME_HEIGHT)
        .w(room)
        .h((s.window[1] - CHROME_HEIGHT).max(0.0))
        .child(chat)
        .child(row().key("main/dock").h_full().pb(GUTTER).children(dock::cards::cards_with(
            look,
            &s.dock,
            room,
            |kind| match kind {
                PanelKind::Changes => (Some(panel::changes::header(s, look)), panel::changes::panel(s, look, layer)),
                PanelKind::Browser => panel::browser::content(s, look, !s.browser.expanded),
                kind => (None, panel_body(look, kind)),
            },
            |s: &mut State| &mut s.dock,
        )))
        .children(panel::browser::expanded_card(s, look))
}

/// The whole window.
pub fn view(s: &State, cx: &mut Cx<State>) -> El {
    if let Some(g) = &s.gallery {
        return crate::ui::gallery::view(s, g, cx);
    }
    let look: Look = s.look(cx.system_dark());
    overlay::install(cx, look);
    if s.onboarding.active {
        return crate::onboarding::view(s, look, cx);
    }
    let mut layer = Layer::new();
    let base = el()
        .key("window")
        .w_full()
        .h_full()
        .fill(look.t.page)
        .on_layout(|s: &mut State, rect: [f32; 4]| {
            if [rect[2], rect[3]] != s.window {
                s.window_resized([rect[2], rect[3]]);
            }
        })
        .child(backdrop::view(look, s.window))
        .child(main(s, look, &mut layer))
        .children(sidebar_card::view(s, look))
        .children(details::view(s, look))
        .child(top_bar::view(s, look));
    layer.extend(sidebar::overlays(s, look));
    layer.extend(chat::overlays(s, look, cx));
    crate::notices::overlay(s, look, &mut layer);
    panel::pr::commit::dialog(s, look, &mut layer);
    crate::dialogs::overlay(s, look, &mut layer);
    crate::palette::overlay(s, look, &mut layer);
    let window = overlay::mount(base, layer, |s: &mut State| &mut s.surfaces);
    crate::settings::mount(s, look, window, cx)
}
