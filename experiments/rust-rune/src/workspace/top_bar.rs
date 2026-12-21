//! The 44-point strip over the window, which drags it: the sidebar's bar after the traffic lights (sidebar toggle,
//! Routines, Command palette), the open Chat's title and Project (`ChatIdentity`), and the corner buttons at the
//! right edge (`PanelToggles` and the Canvas button), all 32 points and 8 apart on the 6-point top line.

use rune::{El, el, row, text};

use super::{CHROME_HEIGHT, CHROME_TOP, CORNER_PITCH, GUTTER, chat_right, main_left, shortcut};
use crate::app::State;
use crate::icons;
use crate::platform::commands::Command;
use crate::theme::Look;
use crate::theme::metrics::CONTROL_MD;
use crate::theme::typography::{REGULAR, TEXT_13, weight};
use crate::ui::button::{IconButton, IconSide, Toggle};
use crate::workspace::dock::PanelKind;

/// Where the bar's first button starts: `chrome.sidebarLeft`, past the traffic lights.
pub const BAR_LEFT: f32 = 92.0;
pub const BAR_GAP: f32 = 8.0;
/// Where the bar's buttons end.
pub const BAR_END: f32 = BAR_LEFT + 3.0 * CONTROL_MD + 2.0 * BAR_GAP;
/// The title's inset from the Chat area's left edge (`inset-x-3`).
pub const TITLE_INSET: f32 = 12.0;

fn bar(s: &State, look: Look) -> El {
    let open = *s.sidebar_open;
    let toggle_label = if open { "Collapse sidebar" } else { "Expand sidebar" };
    row()
        .key("bar")
        .absolute(BAR_LEFT, CHROME_TOP)
        .gap(BAR_GAP)
        .items_center()
        .child(
            IconButton::new("bar/sidebar", if open { &icons::SIDEBAR_LEFT_01 } else { &icons::SIDEBAR_RIGHT_01 }, toggle_label)
                .size(IconSide::S32)
                .shortcut(shortcut(s, Command::ToggleSidebar))
                .on_press(|s: &mut State, tx| s.run_command(Command::ToggleSidebar, tx))
                .build(look),
        )
        .child(crate::routines::list::bar_button(s, look))
        .child(
            IconButton::new("bar/search", &icons::SEARCH_01, "Command palette")
                .size(IconSide::S32)
                .tooltip("Search commands, Chats and Projects")
                .shortcut(shortcut(s, Command::CommandPalette))
                .on_press(|s: &mut State, tx| s.run_command(Command::CommandPalette, tx))
                .build(look),
        )
}

/// Where the title starts: the Chat area's left inset, never under the bar's buttons.
pub fn title_left(s: &State) -> f32 {
    (main_left(s) + TITLE_INSET).max(BAR_END + BAR_GAP)
}

fn title(s: &State, look: Look, corner_width: f32) -> El {
    let t = look.t;
    let chat = &s.model.info;
    let shown = s.composer.new_chat.is_none();
    let left = title_left(s);
    let width = (chat_right(s) - TITLE_INSET - left).min(s.window()[0] - GUTTER - corner_width - BAR_GAP - left).max(0.0);
    row()
        .key("bar/title")
        .absolute(left, CHROME_TOP)
        .w(width)
        .h(CONTROL_MD)
        .items_center()
        .gap(8.0)
        .children(
            (shown && !chat.title.is_empty()).then(|| text(chat.title.clone()).font(look.ui(TEXT_13)).color(t.ink).truncate().shrink()),
        )
        .children(
            (shown && !chat.project.is_empty())
                .then(|| text(chat.project.clone()).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink3).truncate()),
        )
}

/// The title where a Chat's goes: "Pull requests" or Angelo's name over their pages, else the open Chat's.
fn page_title(s: &State, look: Look, corner_width: f32) -> Option<El> {
    if s.canvas.open {
        return None;
    }
    let page = if s.pull_requests.open {
        Some("Pull requests".to_string())
    } else if s.angelo.open {
        Some(s.angelo.snapshot.name.clone())
    } else {
        None
    };
    match page {
        Some(words) => Some(
            row()
                .key("bar/title")
                .absolute(title_left(s), CHROME_TOP)
                .h(CONTROL_MD)
                .items_center()
                .child(text(words).font(look.ui(TEXT_13)).color(look.t.ink).truncate()),
        ),
        None => (s.open.is_some() && s.composer.new_chat.is_none()).then(|| title(s, look, corner_width)),
    }
}

/// One corner toggle: `label` for assistive technology, "Show …" or "Hide …" as its tooltip.
fn toggle(key: &str, icon: &'static rune::Icon, label: &str, title: &str, open: bool, keys: Option<String>) -> IconButton {
    IconButton::new(key, icon, label)
        .size(IconSide::S32)
        .tooltip(format!("{} {title}", if open { "Hide" } else { "Show" }))
        .shortcut(keys)
        .toggle(if open { Toggle::On } else { Toggle::Off })
}

/// The Canvas button: pressed while the canvas shows (`CanvasButton`).
fn canvas_button(s: &State, look: Look) -> El {
    let open = s.canvas.open;
    IconButton::new("corner/canvas", &icons::FLOW_CONNECTION, "Canvas")
        .size(IconSide::S32)
        .tooltip(if open { "Back to the Chat" } else { "Canvas" })
        .shortcut(shortcut(s, Command::OpenCanvas))
        .toggle(if open { Toggle::On } else { Toggle::Off })
        .on_press(|s: &mut State, tx| s.run_command(Command::OpenCanvas, tx))
        .build(look)
}

fn changes_toggle(s: &State, look: Look) -> El {
    toggle(
        "corner/changes",
        &icons::FILE_DIFF,
        "Toggle changes panel",
        "Changes",
        s.dock.is_open(PanelKind::Changes),
        shortcut(s, Command::ToggleChanges),
    )
    .on_press(|s: &mut State, tx| s.run_command(Command::ToggleChanges, tx))
    .build(look)
}

/// The side panels' toggles: Artifact while its panel is open, Browser, Simulators while the Chat has one.
fn side_toggles(s: &State, look: Look, buttons: &mut Vec<El>) {
    let dock = |kind: PanelKind, key, icon, label, title, command| {
        toggle(key, icon, label, title, s.dock.is_open(kind), shortcut(s, command))
            .on_press(move |s: &mut State, tx| s.run_command(command, tx))
            .build(look)
    };
    let tabbed = crate::workspace::tabs::sync::strip_shown(s);
    if s.dock.is_open(PanelKind::Artifacts) && !tabbed {
        buttons.push(dock(
            PanelKind::Artifacts,
            "corner/artifacts",
            &icons::PAINT_BOARD,
            "Toggle artifact panel",
            "Artifact",
            Command::ToggleArtifacts,
        ));
    }
    if !tabbed {
        buttons.push(dock(
            PanelKind::Browser,
            "corner/browser",
            &icons::GLOBE_02,
            "Toggle browser panel",
            "Browser panel",
            Command::ToggleBrowser,
        ));
    }
    if s.simulator.offered() {
        buttons.push(
            toggle(
                "corner/simulator",
                &icons::SMARTPHONE,
                "Toggle simulator panel",
                "Simulators",
                s.simulator.opened,
                shortcut(s, Command::ToggleSimulator),
            )
            .on_press(|s: &mut State, tx| s.run_command(Command::ToggleSimulator, tx))
            .build(look),
        );
    }
}

/// The corner buttons, left to right: Details, Terminals, Changes, Artifact and Browser, Simulators, then Canvas.
/// Artifact shows while its panel is open, Simulators while the Chat has a simulator attached. Only Canvas shows
/// over the canvas; the Link workspace's corner is its panel toggles, Changes while a Chat shows, and Canvas
/// (`LinkCornerButtons`).
pub fn corner_buttons(s: &State, look: Look) -> Vec<El> {
    let mut buttons = Vec::new();
    if s.angelo.open && s.angelo.pane.is_some() {
        buttons.push(terminal_toggle(s, look));
        return buttons;
    }
    if s.pull_requests.open || s.angelo.open {
        return buttons;
    }
    if s.canvas.open {
        buttons.push(canvas_button(s, look));
        return buttons;
    }
    if s.link.open.is_some() {
        side_toggles(s, look, &mut buttons);
        if s.link_shown() {
            buttons.push(changes_toggle(s, look));
        }
        buttons.push(canvas_button(s, look));
        return buttons;
    }
    if s.open.is_some() && s.composer.new_chat.is_none() {
        let details = s.layout.details_open;
        buttons.push(
            toggle("corner/details", &icons::ALIGN_BOX_MIDDLE_RIGHT, "Toggle details panel", "Details", details, None)
                .on_press(|s: &mut State, _| s.toggle_details())
                .build(look),
        );
        if !crate::workspace::tabs::sync::strip_shown(s) {
            buttons.push(terminal_toggle(s, look));
        }
        buttons.push(changes_toggle(s, look));
        side_toggles(s, look, &mut buttons);
    }
    buttons.push(canvas_button(s, look));
    buttons
}

fn terminal_toggle(s: &State, look: Look) -> El {
    toggle(
        "corner/terminal",
        &icons::COMPUTER_TERMINAL_01,
        "Toggle Terminals panel",
        "Terminals",
        *s.terminal_open,
        shortcut(s, Command::ToggleTerminal),
    )
    .on_press(|s: &mut State, tx| s.run_command(Command::ToggleTerminal, tx))
    .build(look)
}

fn corner(s: &State, look: Look) -> (El, f32, usize) {
    let buttons = corner_buttons(s, look);
    let count = buttons.len();
    let width = count as f32 * CORNER_PITCH - BAR_GAP;
    let left = s.window()[0] - GUTTER - width;
    (row().key("corner").absolute(left, CHROME_TOP).gap(BAR_GAP).items_center().children(buttons), width, count)
}

/// The strip: it drags the window; its controls don't. With Workspace tabs on, the tab strip takes the title's place.
pub fn view(s: &State, look: Look, layer: &mut crate::ui::overlay::Layer) -> El {
    let (corner, corner_width, corner_count) = corner(s, look);
    let tabs = crate::workspace::tabs::sync::strip_shown(s).then(|| crate::workspace::tabs::view::view(s, look, corner_count, layer));
    el().key("top-row")
        .absolute(0.0, 0.0)
        .w(s.window()[0])
        .h(CHROME_HEIGHT)
        .window_drag()
        .child(bar(s, look))
        .children(s.canvas.open.then(|| crate::canvas::chrome::bar(s, look, s.canvas_model().as_ref())))
        .children(if tabs.is_some() { None } else { page_title(s, look, corner_width) })
        .children(tabs)
        .child(corner)
}
