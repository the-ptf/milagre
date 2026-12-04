//! Named states for Rune's headless runs: `milagre-rune --snap out.png --scene NAME --theme dark --size 1440x900`.
//! `--list-scenes` prints them. Each modifies the fixture's first state. Add one per state a package wants to show
//! or compare; `snapshot::tests` renders every scene once.

use crate::app::{PanelTab, State};
use crate::settings::scenes as settings;
use crate::theme::ColorMode;
use crate::ui::gallery;
use crate::workspace::chat::composer::scenes as composer;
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
    ("composer-idle", composer::idle),
    ("composer-pills", composer::pills),
    ("composer-menu-at", composer::menu_at),
    ("composer-menu-slash", composer::menu_slash),
    ("composer-attachments", composer::attachments),
    ("composer-running-queue", composer::running_queue),
    ("composer-question", composer::question),
    ("composer-picker", composer::picker),
    ("composer-picker-pi", composer::picker_pi),
    ("composer-context-card", composer::context_card),
    ("composer-new-chat", composer::new_chat),
    ("composer-pr-pill", composer::pr_pill),
    ("composer-archived", composer::archived),
    ("gallery", gallery::scene_gallery),
    ("gallery-menu", gallery::scene_menu),
    ("gallery-select", gallery::scene_select),
    ("gallery-context", gallery::scene_context),
    ("gallery-popover", gallery::scene_popover),
    ("gallery-dialog", gallery::scene_dialog),
    ("gallery-sheet", gallery::scene_sheet),
    ("gallery-dock", gallery::scene_dock),
    ("md", crate::markdown::corpus::rich),
    ("md-kinds", crate::markdown::corpus::kinds),
    ("md-diagrams", crate::markdown::corpus::diagrams),
    ("md-genui", crate::markdown::corpus::genui),
    ("md-prompts", crate::markdown::corpus::prompts),
    ("md-streaming", crate::markdown::corpus::streaming),
    ("settings-general", settings::general),
    ("settings-appearance", settings::appearance),
    ("settings-custom-theme", settings::custom_theme),
    ("settings-chat", settings::chat),
    ("settings-notifications", settings::notifications),
    ("settings-keybindings", settings::keybindings),
    ("settings-church", settings::church),
    ("settings-about", settings::about),
    ("settings-this-mac", settings::this_mac),
    ("settings-project", settings::project),
    ("settings-search", settings::search),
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
    ("chat-fold", crate::workspace::chat::transcript::scenes::fold_open),
    ("chat-tasks", crate::workspace::chat::transcript::scenes::tasks),
    ("chat-agents", crate::workspace::chat::transcript::scenes::agents),
    ("chat-undo", crate::workspace::chat::transcript::scenes::undo),
    ("chat-find", crate::workspace::chat::transcript::scenes::find),
];

#[cfg(test)]
mod tests;
