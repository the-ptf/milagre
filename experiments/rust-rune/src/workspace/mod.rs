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
pub mod tabs;
pub mod top_bar;

#[cfg(test)]
mod tests;

pub use model::ShellModel;

use rune::{Cx, El, Tx, col, el, row};

use crate::app::State;
use crate::platform::commands::Command;
use crate::theme::Look;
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
    if *s.sidebar_open { s.layout.sidebar_width } else { RAIL_WIDTH }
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
    (s.window()[0] - main_left(s) - GUTTER).max(0.0)
}

/// The room `panelsToClose` measures before it opens a panel: the window right of where the Chat starts.
pub fn close_room(s: &State) -> f32 {
    (s.window()[0] - main_left(s)).max(0.0)
}

/// Whether Routines takes the Chat's place: the whole width, with no panel cards, Details or Terminals, as main's
/// `view === "routines"` shows.
pub fn page_shown(s: &State) -> bool {
    s.routines.open || s.pull_requests.open || s.angelo.open
}

/// The Chat area's width in a dock area `room` wide: all of it while a page shows.
pub fn chat_area_width(s: &State, room: f32) -> f32 {
    if page_shown(s) { room } else { dock::cards::chat_width(&s.dock, room) }
}

/// Where the Chat area ends: left of the open panel cards.
pub fn chat_right(s: &State) -> f32 {
    main_left(s) + chat_area_width(s, dock_room(s))
}

/// The key hint for `command` in a tooltip ("⌘B"), from the keymap the menu bar shows.
pub fn shortcut(s: &State, command: Command) -> Option<String> {
    let chord = s.host.keymap.menu_chord(command)?;
    crate::logic::keybindings::keys::key_label_for(chord, cfg!(target_os = "macos"))
}

/// The Chat area and the panel cards beside it, under the strip. The Chat area runs to the window's foot, where the
/// composer keeps its own margin; the panel cards and the Terminals drawer stop a gutter short of it.
fn main(s: &State, look: Look, layer: &mut Layer) -> El {
    let left = main_left(s);
    let room = dock_room(s);
    if s.pull_requests.open || s.angelo.open {
        let page = if s.angelo.open { crate::angelo::view::view(s, look, layer) } else { crate::pull_requests::view::view(s, look, layer) };
        return row().key("main").absolute(left, CHROME_HEIGHT).w(room).h((s.window()[1] - CHROME_HEIGHT).max(0.0)).child(page);
    }
    let page = page_shown(s);
    let stage = tabs::stage::terminal_stage(s);
    let full_terminal = stage == Some(false);
    let terminal = !page && (stage == Some(true) || (*s.terminal_open && !tabs::sync::strip_shown(s)));
    let chat = col()
        .key("main/chat")
        .h_full()
        .w(chat_area_width(s, room))
        .pb(if terminal || full_terminal { GUTTER } else { 0.0 })
        .child(if full_terminal {
            panel::terminal::full_stage(s, look, layer)
        } else {
            panel::diff::card(s, look, layer).unwrap_or_else(|| {
                if s.designs_page_open() {
                    panel::designs::page::view(s, look, layer)
                } else if s.routines.open {
                    crate::routines::view(s, look, layer)
                } else {
                    chat::card(s, look, layer)
                }
            })
        })
        .children(terminal.then(|| panel::terminal::drawer(s, look, layer)));
    if page {
        return row().key("main").absolute(left, CHROME_HEIGHT).w(room).h((s.window()[1] - CHROME_HEIGHT).max(0.0)).child(chat);
    }
    row()
        .key("main")
        .absolute(left, CHROME_HEIGHT)
        .w(room)
        .h((s.window()[1] - CHROME_HEIGHT).max(0.0))
        .child(chat)
        .child(row().key("main/dock").h_full().pb(GUTTER).children(dock::cards::cards_with(
            look,
            &s.dock,
            room,
            |kind| match kind {
                PanelKind::Changes => (
                    Some(panel::changes::header(s, look)),
                    crate::link::changes::panel(s, look).unwrap_or_else(|| panel::changes::panel(s, look, layer)),
                ),
                PanelKind::Browser => panel::browser::content(s, look, !s.browser.expanded, layer),
                PanelKind::Simulator => panel::simulator::content(s, look),
                PanelKind::Artifacts => panel::designs::content(s, look, layer, !s.designs.expanded),
            },
            |s: &mut State| &mut s.dock,
        )))
        .children(panel::browser::expanded_card(s, look, layer))
        .children(panel::designs::expanded_card(s, look, layer))
}

/// The whole window.
pub fn view(s: &State, cx: &mut Cx<State>) -> El {
    let (width, height) = cx.window_size();
    s.drawn_window.set([width, height]);
    if let Some(g) = &s.gallery {
        return crate::ui::gallery::view(s, g, cx);
    }
    let look: Look = s.look(cx.system_dark());
    overlay::install(cx, look);
    if s.onboarding.active && !s.boot.waiting {
        return crate::onboarding::view(s, look, cx);
    }
    let mut layer = Layer::new();
    let base = el()
        .key("window")
        .w_full()
        .h_full()
        .on_key_up(chat::composer::dictation::shortcut::key_up)
        .fill(look.t.page)
        .on_layout_tx(|s: &mut State, rect: [f32; 4], tx: &mut Tx| {
            if !s.window_resized([rect[2], rect[3]]) {
                tx.live_only();
            }
        })
        .child(backdrop::view(look, s.window()))
        .child(if s.canvas.open { crate::canvas::view::view(s, look) } else { main(s, look, &mut layer) })
        .children(tabs::new_tab::view(s, look))
        .children(sidebar_card::view(s, look))
        .children((!s.canvas.open && !page_shown(s)).then(|| details::view(s, look)).flatten())
        .children(panel::simulator::focus_card(s, look))
        .child(top_bar::view(s, look, &mut layer))
        .children(crate::ui::splash::overlay(*s.boot, look));
    tabs::card::close_dialog(s, look, &mut layer);
    crate::canvas::chrome::overlays(s, look, &mut layer);
    layer.extend(sidebar::overlays(s, look));
    layer.extend(crate::angelo::row::overlays(s, look));
    layer.extend(crate::angelo::started::overlay(s, look));
    layer.extend(crate::angelo::photos::overlay(s, look, cx));

    layer.extend(chat::overlays(s, look, cx));
    panel::simulator::overlays(s, look, &mut layer);
    crate::notices::overlay(s, look, &mut layer);
    panel::pr::commit::dialog(s, look, &mut layer);
    crate::dialogs::overlay(s, look, &mut layer);
    if !s.settings.open {
        crate::palette::overlay(s, look, &mut layer);
        crate::angelo::quick::overlay(s, look, &mut layer);
    }
    let window = overlay::mount(base, layer, |s: &mut State| &mut s.surfaces);
    crate::settings::mount(s, look, window, cx)
}
