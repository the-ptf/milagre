//! Named states for Rune's headless runs: `milagre-rune --snap out.png --scene NAME --theme dark --size 1440x900`.
//! `--list-scenes` prints them. Each modifies the fixture's first state. Add one per state a package wants to show
//! or compare; `snapshot::tests` renders every scene once.

use crate::app::{PanelTab, State};
use crate::theme::ColorMode;
use crate::workspace::sidebar::scenes as sidebar;

fn shell(_: &mut State) {}

fn light(s: &mut State) {
    s.ap.mode = ColorMode::Light;
}

fn dark(s: &mut State) {
    s.ap.mode = ColorMode::Dark;
}

fn sidebar_collapsed(s: &mut State) {
    s.sidebar_open = false;
}

fn panel_closed(s: &mut State) {
    s.panel_open = false;
}

fn focus(s: &mut State) {
    s.sidebar_open = false;
    s.panel_open = false;
}

fn appearance_large(s: &mut State) {
    s.ap.chat_size = 16.0;
    s.ap.sidebar_delta = 2.0;
    s.ap.chat_width = Some(904.0);
}

fn panel_designs(s: &mut State) {
    s.panel_tab = PanelTab::Designs;
}

/// A scene: its name and what it changes in the first state.
pub type Scene = (&'static str, fn(&mut State));

pub const SCENES: &[Scene] = &[
    ("shell", shell),
    ("light", light),
    ("dark", dark),
    ("sidebar-collapsed", sidebar_collapsed),
    ("panel-closed", panel_closed),
    ("focus", focus),
    ("appearance-large", appearance_large),
    ("panel-designs", panel_designs),
    ("sidebar-menu", sidebar::menu),
    ("sidebar-menu-open-in", sidebar::menu_open_in),
    ("sidebar-rename", sidebar::rename),
    ("sidebar-toast", sidebar::toast),
    ("sidebar-group-project", sidebar::group_project),
    ("sidebar-scope-menu", sidebar::scope_menu),
    ("sidebar-pin-zone", sidebar::pin_zone),
    ("sidebar-remove-project", sidebar::remove_project),
    ("sidebar-title-first", sidebar::title_first),
    ("sidebar-search", sidebar::search),
    ("sidebar-search-empty", sidebar::search_empty),
    ("sidebar-done-open", sidebar::done_open),
    ("sidebar-link-popover", sidebar::link_popover),
    ("sidebar-link-picker", sidebar::link_picker),
    ("sidebar-drag", sidebar::drag),
    ("sidebar-drag-link", sidebar::drag_link),
    ("sidebar-hidden", sidebar::hidden),
    ("sidebar-filters", sidebar::filters),
    ("sidebar-filters-projects", sidebar::filters_projects),
    ("sidebar-filters-computers", sidebar::filters_computers),
];

#[cfg(test)]
mod tests;
