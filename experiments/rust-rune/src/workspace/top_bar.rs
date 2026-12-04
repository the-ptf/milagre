//! The top row: the bar buttons after the traffic lights (sidebar, Routines, Link Projects, Search) and New Chat
//! over the sidebar, the open Chat's title and Project over the card with the panel toggle at its right edge, and
//! the panel's tabs over the panel. The whole row drags the window except its controls.

use rune::{El, Icon, el, row, text};

use super::{CARD_GAP, PANEL_WIDTH, SIDEBAR_WIDTH, TOP_ROW};
use crate::app::{PanelTab, State};
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::{CONTROL_MD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_13, weight};
use crate::ui::{TOP_BUTTON, dot, icon_button};

/// Where the first bar button starts: past the traffic lights.
pub const BAR_LEFT: f32 = 80.0;
pub const BAR_GAP: f32 = 8.0;
/// New Chat's distance from the sidebar's right edge.
pub const NEW_CHAT_INSET: f32 = 10.0;
/// Where the bar buttons end, with a gap: the title never starts before it.
pub const BAR_END: f32 = BAR_LEFT + 4.0 * TOP_BUTTON + 3.0 * BAR_GAP + BAR_GAP;

fn bar_buttons(s: &State, look: Look) -> El {
    let sidebar_icon = if s.sidebar_open { &icons::SIDEBAR_LEFT_01 } else { &icons::SIDEBAR_RIGHT_01 };
    let routines = el()
        .child(icon_button(look, "bar/routines", &icons::TIME_SCHEDULE, "Routines", TOP_BUTTON))
        .child(dot(look.t.accent, 6.0).absolute(18.0, 4.0));
    row()
        .gap(BAR_GAP)
        .items_center()
        .child(icon_button(look, "bar/sidebar", sidebar_icon, "Show or hide the sidebar", TOP_BUTTON).on_press(State::toggle_sidebar))
        .child(routines)
        .child(icon_button(look, "bar/link", &icons::LINK_04, "Link Projects", TOP_BUTTON))
        .child(icon_button(look, "bar/search", &icons::SEARCH_01, "Search", TOP_BUTTON))
}

fn lead(s: &State, look: Look) -> El {
    let width = if s.sidebar_open { SIDEBAR_WIDTH } else { BAR_END };
    row().w(width).h_full().items_center().pl(BAR_LEFT).pr(NEW_CHAT_INSET).justify_between().child(bar_buttons(s, look)).children(
        s.sidebar_open.then(|| {
            icon_button(look, "bar/new-chat", &icons::PENCIL_EDIT_02, "New Chat", TOP_BUTTON).on_press_tx(State::composer_new_chat)
        }),
    )
}

fn title(s: &State, look: Look) -> El {
    let t = look.t;
    let chat = &s.model.chat;
    row()
        .key("bar/title")
        .grow(1.0)
        .h_full()
        .items_center()
        .gap(8.0)
        .child(text(chat.title.clone()).font(look.ui(TEXT_13)).color(t.ink).truncate().shrink())
        .child(text(chat.project.clone()).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink3).truncate())
        .child(el().grow(1.0))
        .child(
            icon_button(look, "bar/panel", &icons::LAYOUT_TWO_COLUMN, "Show or hide the panel", CONTROL_MD).on_press(State::toggle_panel),
        )
        .mr(if s.panel_open { CARD_GAP / 2.0 } else { CARD_GAP })
}

fn tab(look: Look, key: &str, icon: &'static Icon, label: &str, active: bool, to: PanelTab) -> El {
    let t = look.t;
    row()
        .key(key)
        .h(TOP_BUTTON)
        .px(8.0)
        .gap(6.0)
        .items_center()
        .radius(RADIUS_CONTROL)
        .fill(if active { t.hover2 } else { rune::Color::TRANSPARENT })
        .hover(t.hover)
        .no_window_drag()
        .role("tab")
        .checked(active)
        .on_press(move |s: &mut State| s.panel_tab = to)
        .child(icons::glyph(icon, IconSize::S16, if active { t.ink } else { t.ink3 }))
        .child(text(label).font(look.ui(weight(TEXT_13, MEDIUM))).color(if active { t.ink } else { t.ink2 }))
}

fn tabs(s: &State, look: Look) -> El {
    let tab = |key, icon, label, to| tab(look, key, icon, label, s.panel_tab == to, to);
    row()
        .w(PANEL_WIDTH)
        .h_full()
        .items_center()
        .gap(2.0)
        .pl(8.0)
        .clip_rounded(0.0)
        .child(tab("tab/details", &icons::LEFT_TO_RIGHT_LIST_BULLET, "Details", PanelTab::Details))
        .child(tab("tab/pr", &icons::GIT_PULL_REQUEST, "PR", PanelTab::PullRequest))
        .child(tab("tab/designs", &icons::PAINT_BOARD, "Designs", PanelTab::Designs))
        .child(tab("tab/artifact", &icons::FILE_01, "Artifact", PanelTab::Artifact))
}

pub fn view(s: &State, look: Look) -> El {
    row()
        .key("top-row")
        .w_full()
        .h(TOP_ROW)
        .items_center()
        .window_drag()
        .child(lead(s, look))
        .child(title(s, look))
        .children(s.panel_open.then(|| tabs(s, look)))
}
