//! Named states for Rune's headless runs: `milagre-rune --snap out.png --scene NAME --theme dark --size 1440x900`.
//! `--list-scenes` prints them. Each modifies the fixture's first state. Add one per state a package wants to show
//! or compare; `snapshot::tests` renders every scene once.

use crate::app::{PanelTab, State};
use crate::theme::ColorMode;
use crate::ui::gallery;
use crate::workspace::panel::changes::scenes as review;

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
    ("panel-changes", review::changes),
    ("panel-changes-small", review::changes_small),
    ("panel-changes-clean", review::changes_clean),
    ("panel-commits", review::commits),
    ("panel-comparison", review::comparison),
    ("panel-pr-ready", review::pr_ready),
    ("panel-pr-pending", review::pr_pending),
    ("panel-pr-draft", review::pr_draft),
    ("panel-pr-blocked", review::pr_blocked),
    ("panel-pr-merged", review::pr_merged),
    ("panel-pr-closed", review::pr_closed),
    ("panel-pr-files", review::pr_files),
    ("panel-pr-menu", review::pr_menu),
    ("panel-diff", review::diff),
    ("panel-diff-split", review::diff_split),
    ("panel-diff-pr", review::diff_pr),
    ("panel-git", review::git_dialog),
    ("panel-git-base", review::git_dialog_base),
    ("panel-git-open-pr", review::git_dialog_open_pr),
    ("panel-git-hook", review::git_dialog_hook),
    ("panel-git-done", review::git_dialog_done),
];

#[cfg(test)]
mod tests;
