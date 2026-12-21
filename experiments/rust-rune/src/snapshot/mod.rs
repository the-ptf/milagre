//! Named states for Rune's headless runs: `milagre-rune --snap out.png --scene NAME --theme dark --size 1440x900`.
//! `--list-scenes` prints them. Each modifies the fixture's first state. Add one per state a package wants to show
//! or compare; `snapshot::tests` renders every scene once.

use crate::app::State;
use crate::settings::scenes as settings;
use crate::theme::ColorMode;
use crate::ui::gallery;
use crate::workspace::chat::composer::dictation::scenes as dictation;
use crate::workspace::chat::composer::scenes as composer;
use crate::workspace::dock::PanelKind;
use crate::workspace::panel::changes::scenes as review;
use crate::workspace::panel::terminal::scenes as terminal_scenes;
use crate::workspace::sidebar::scenes as sidebar;

fn shell(_: &mut State) {}

fn light(s: &mut State) {
    s.ap.mode = ColorMode::Light;
}

fn dark(s: &mut State) {
    s.ap.mode = ColorMode::Dark;
}

fn sidebar_collapsed(s: &mut State) {
    *s.sidebar_open = false;
}

fn close_panels(s: &mut State) {
    s.layout.details_open = false;
    *s.terminal_open = false;
    for kind in s.dock.open_panels() {
        s.dock.close(kind);
    }
}

fn panel_closed(s: &mut State) {
    close_panels(s);
}

fn focus(s: &mut State) {
    *s.sidebar_open = false;
    close_panels(s);
}

fn details(s: &mut State) {
    s.layout.details_open = true;
}

fn details_folded(s: &mut State) {
    s.layout.details_open = true;
    s.details_folds.insert("Background tasks");
}

fn panel_changes(s: &mut State) {
    s.toggle_dock(PanelKind::Changes);
}

fn panel_browser(s: &mut State) {
    s.toggle_dock(PanelKind::Browser);
}

fn chat_narrow(s: &mut State) {
    s.open_dock(PanelKind::Changes);
    s.open_dock(PanelKind::Browser);
}

fn panel_artifact(s: &mut State) {
    crate::workspace::panel::designs::scenes::open(s);
}

fn terminal(s: &mut State) {
    *s.terminal_open = true;
}

fn appearance_large(s: &mut State) {
    s.ap.chat_size = 16.0;
    s.ap.sidebar_delta = 2.0;
    s.ap.chat_width = Some(904.0);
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
    ("details", details),
    ("details-folded", details_folded),
    ("panel-changes", panel_changes),
    ("panel-browser", panel_browser),
    ("chat-narrow", chat_narrow),
    ("panel-browser-tabs", crate::workspace::panel::browser::scenes::tabs),
    ("panel-browser-servers", crate::workspace::panel::browser::scenes::servers),
    ("panel-browser-error", crate::workspace::panel::browser::scenes::error),
    ("panel-browser-expanded", crate::workspace::panel::browser::scenes::expanded),
    ("panel-browser-comments", crate::workspace::panel::browser::comments::scenes::drafts),
    ("panel-browser-comment-options", crate::workspace::panel::browser::comments::scenes::options),
    ("sim-comments", crate::workspace::panel::simulator::comments::scenes::drafts),
    ("sim-comment-pins", crate::workspace::panel::simulator::comments::scenes::pins),
    ("workspace-tabs", crate::workspace::tabs::scenes::family),
    ("workspace-tabs-folded", crate::workspace::tabs::scenes::folded),
    ("workspace-tabs-overflow", crate::workspace::tabs::scenes::overflow),
    ("workspace-tabs-link", crate::workspace::tabs::scenes::link),
    ("workspace-tabs-light", crate::workspace::tabs::scenes::family_light),
    ("workspace-tabs-card", crate::workspace::tabs::scenes::card),
    ("workspace-tabs-menu", crate::workspace::tabs::scenes::menu),
    ("workspace-tabs-page", crate::workspace::tabs::scenes::page),
    ("workspace-tabs-new-tab", crate::workspace::tabs::scenes::new_tab),
    ("workspace-tabs-close-main", crate::workspace::tabs::scenes::close_main),
    ("workspace-tabs-terminal", crate::workspace::tabs::scenes::terminal),
    ("workspace-tabs-paradise", crate::workspace::tabs::scenes::paradise),
    ("workspace-tabs-worktree-chat", crate::workspace::tabs::scenes::worktree_chat),
    ("workspace-tabs-back-in-tab", crate::workspace::tabs::scenes::back_in_tab),
    ("panel-artifact", panel_artifact),
    ("designs-canvas", crate::workspace::panel::designs::scenes::canvas),
    ("designs-hover", crate::workspace::panel::designs::scenes::hover),
    ("designs-comment", crate::workspace::panel::designs::scenes::comment),
    ("designs-draft", crate::workspace::panel::designs::scenes::draft),
    ("designs-delete", crate::workspace::panel::designs::scenes::delete),
    ("designs-chosen", crate::workspace::panel::designs::scenes::chosen),
    ("designs-replay", crate::workspace::panel::designs::scenes::replay),
    ("designs-empty", crate::workspace::panel::designs::scenes::empty),
    ("designs-zoomed", crate::workspace::panel::designs::scenes::zoomed),
    ("designs-expanded", crate::workspace::panel::designs::scenes::expanded),
    ("designs-library", crate::workspace::panel::designs::scenes::library),
    ("designs-page-menu", crate::workspace::panel::designs::scenes::page_menu),
    ("designs-page-system", crate::workspace::panel::designs::scenes::page_system),
    ("designs-page-decisions", crate::workspace::panel::designs::scenes::page_decisions),
    ("designs-page-library", crate::workspace::panel::designs::scenes::page_library),
    ("designs-page-chats", crate::workspace::panel::designs::scenes::page_chats),
    ("terminal", terminal),
    ("terminal-commands", terminal_scenes::commands),
    ("terminal-light", terminal_scenes::light),
    ("terminal-busy-close", terminal_scenes::busy_close),
    ("terminal-menu", terminal_scenes::menu),
    ("terminal-shell", terminal_scenes::shell),
    ("terminal-link", terminal_scenes::link),
    ("composer-idle", composer::idle),
    ("composer-pills", composer::pills),
    ("composer-menu-at", composer::menu_at),
    ("composer-menu-slash", composer::menu_slash),
    ("composer-menu-loading", composer::menu_loading),
    ("composer-attachments", composer::attachments),
    ("composer-running-queue", composer::running_queue),
    ("composer-btw", composer::btw),
    ("composer-btw-running", composer::btw_running),
    ("composer-question", composer::question),
    ("composer-picker", composer::picker),
    ("composer-picker-pi", composer::picker_pi),
    ("composer-babysit-waiting", composer::babysit_waiting),
    ("composer-babysit-open", composer::babysit_open),
    ("composer-babysit-question", composer::babysit_question),
    ("composer-babysit-approval", composer::babysit_approval),
    ("composer-babysit-ready", composer::babysit_ready),
    ("composer-babysit-asking", composer::babysit_asking),
    ("composer-babysit-merged", composer::babysit_merged),
    ("composer-picker-favorites", composer::picker_favorites),
    ("composer-picker-pinned", composer::picker_pinned),
    ("composer-picker-search", composer::picker_search),
    ("composer-picker-notice", composer::picker_notice),
    ("composer-picker-signed-out", composer::picker_signed_out),
    ("composer-picker-install", composer::picker_install),
    ("composer-context-card", composer::context_card),
    ("composer-new-chat", composer::new_chat),
    ("composer-new-chat-menu", composer::new_chat_menu),
    ("composer-pr-pill", composer::pr_pill),
    ("composer-archived", composer::archived),
    ("pills-documents", crate::workspace::chat::pills::documents::scenes::pill),
    ("pills-documents-list", crate::workspace::chat::pills::documents::scenes::list),
    ("pills-documents-offer", crate::workspace::chat::pills::documents::scenes::offer),
    ("suggestion-pending", crate::workspace::chat::composer::suggestion::scenes::pending),
    ("suggestion-accepted", crate::workspace::chat::composer::suggestion::scenes::accepted),
    ("dictation-idle", dictation::idle),
    ("dictation-download", dictation::download),
    ("dictation-recording", dictation::recording),
    ("dictation-transcribing", dictation::transcribing),
    ("dictation-fixing", dictation::fixing),
    ("dictation-permission", dictation::permission),
    ("dictation-failed", dictation::failed),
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
    ("md-blocks", crate::markdown::corpus::blocks),
    ("md-lists", crate::markdown::corpus::lists),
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
    ("settings-project-page", crate::settings::projects::scene),
    ("settings-project-repository", crate::settings::projects::scene_repository),
    ("settings-project-remove", crate::settings::projects::scene_remove),
    ("settings-search", settings::search),
    ("settings-voice", crate::settings::voice::scene),
    ("settings-models", crate::settings::models::scene),
    ("settings-models-context", crate::settings::models::scene_context),
    ("settings-models-error", crate::settings::models::scene_error),
    ("settings-accounts", crate::settings::accounts::scene),
    ("settings-accounts-signing-in", crate::settings::accounts::scene_signing_in),
    ("settings-accounts-remote", crate::settings::accounts::scene_remote),
    ("settings-accounts-add", crate::settings::accounts::scene_add),
    ("settings-accounts-terminal", crate::settings::accounts::scene_terminal),
    ("settings-accounts-limits", crate::settings::accounts::scene_limits),
    ("settings-accounts-rename", crate::settings::accounts::scene_rename),
    ("settings-accounts-error", crate::settings::accounts::scene_error),
    ("settings-usage", crate::settings::usage::scene),
    ("settings-usage-analytics", crate::settings::usage::scene_analytics),
    ("settings-usage-day", crate::settings::usage::scene_day),
    ("settings-usage-sweep", crate::settings::usage::scene_sweep),
    ("settings-usage-empty", crate::settings::usage::scene_empty),
    ("settings-usage-error", crate::settings::usage::scene_error),
    ("settings-skills", crate::settings::skills::scene),
    ("settings-skills-detail", crate::settings::skills::scene_detail),
    ("settings-connectors", crate::settings::connectors::scene),
    ("settings-connectors-drawer", crate::settings::connectors::scene_drawer),
    ("settings-connectors-gallery", crate::settings::connectors::scene_gallery),
    ("settings-connectors-setup", crate::settings::connectors::scene_setup),
    ("settings-connectors-mcp", crate::settings::connectors::scene_mcp),
    ("settings-connectors-empty", crate::settings::connectors::scene_empty),
    ("settings-secrets", crate::settings::secrets::scene),
    ("settings-secrets-add", crate::settings::secrets::scene_add),
    ("settings-secrets-log", crate::settings::secrets::scene_log),
    ("settings-secrets-locked", crate::settings::secrets::scene_locked),
    ("settings-secrets-empty", crate::settings::secrets::scene_empty),
    ("settings-browser", crate::settings::browser::scene),
    ("settings-worktrees", crate::settings::worktrees::scene),
    ("settings-worktrees-babysit", crate::settings::worktrees::scene_babysit),
    ("settings-worktrees-cleanup", crate::settings::worktrees::scene_cleanup),
    ("settings-worktrees-cleanup-empty", crate::settings::worktrees::scene_cleanup_empty),
    ("settings-worktrees-import", crate::settings::worktrees::scene_import),
    ("settings-devices", crate::settings::devices::scene),
    ("settings-devices-pairing", crate::settings::devices::scene_pairing),
    ("settings-devices-off", crate::settings::devices::scene_off),
    ("settings-fleet", crate::settings::fleet::scenes::member),
    ("settings-fleet-requests", crate::settings::fleet::scenes::requests),
    ("settings-fleet-none", crate::settings::fleet::scenes::none),
    ("settings-fleet-pending", crate::settings::fleet::scenes::pending),
    ("settings-fleet-unavailable", crate::settings::fleet::scenes::unavailable),
    ("settings-fleet-off", crate::settings::fleet::scenes::off),
    ("settings-fleet-add", crate::settings::fleet::scenes::add),
    ("settings-fleet-join", crate::settings::fleet::scenes::join),
    ("settings-fleet-access", crate::settings::fleet::scenes::access),
    ("settings-fleet-leave", crate::settings::fleet::scenes::leave),
    ("settings-fleet-list", crate::settings::fleet::scenes::list),
    ("settings-fleet-popover", crate::settings::fleet::scenes::popover),
    ("settings-fleet-direct", crate::settings::fleet::scenes::direct),
    ("settings-fleet-prompt", crate::settings::fleet::scenes::prompt),
    ("settings-fleet-answered", crate::settings::fleet::scenes::answered),
    ("settings-computer", crate::settings::computers::scene_computer),
    ("settings-computer-offline", crate::settings::computers::scene_offline),
    ("settings-this-mac-map", crate::settings::computers::scene),
    ("settings-this-mac-list", crate::settings::computers::scene_list),
    ("routines", crate::routines::scenes::list),
    ("routines-menu", crate::routines::scenes::row_menu),
    ("routines-delete", crate::routines::scenes::delete_question),
    ("routines-empty", crate::routines::scenes::empty),
    ("routine-page", crate::routines::scenes::page),
    ("canvas", crate::canvas::scenes::canvas),
    ("canvas-selected", crate::canvas::scenes::selected),
    ("canvas-chat-mode", crate::canvas::scenes::chat_mode),
    ("canvas-needs-you", crate::canvas::scenes::needs_you),
    ("canvas-zoomed", crate::canvas::scenes::zoomed),
    ("link", crate::canvas::scenes::link),
    ("link-new-chat", crate::canvas::scenes::link_new_chat),
    ("link-changes", crate::canvas::scenes::link_changes),
    ("link-canvas", crate::canvas::scenes::link_canvas),
    ("routine-heartbeat", crate::routines::scenes::heartbeat),
    ("routine-run-chat", crate::routines::scenes::run_chat),
    ("routine-editor", crate::routines::scenes::editor_new),
    ("routine-editor-schedule", crate::routines::scenes::editor_schedule),
    ("routine-editor-timezone", crate::routines::scenes::editor_timezone),
    ("routine-editor-linear", crate::routines::scenes::editor_linear),
    ("routine-editor-edit", crate::routines::scenes::editor_edit),
    ("flow-page", crate::routines::scenes::flow_page),
    ("flow-inspector", crate::routines::scenes::flow_inspector),
    ("flow-run", crate::routines::scenes::flow_run),
    ("flow-publish", crate::routines::scenes::flow_publish),
    ("flow-runs", crate::routines::scenes::flow_runs),
    ("flow-settings", crate::routines::scenes::flow_settings),
    ("flow-empty", crate::routines::scenes::flow_empty),
    ("flow-step-menu", crate::routines::scenes::flow_step_menu),
    ("sim-list", crate::workspace::panel::simulator::scenes::list),
    ("sim-attaching", crate::workspace::panel::simulator::scenes::attaching),
    ("sim-docked", crate::workspace::panel::simulator::scenes::docked),
    ("sim-picker", crate::workspace::panel::simulator::scenes::picker),
    ("sim-duo", crate::workspace::panel::simulator::scenes::duo),
    ("sim-typing", crate::workspace::panel::simulator::scenes::typing),
    ("sim-connecting", crate::workspace::panel::simulator::scenes::connecting),
    ("sim-error", crate::workspace::panel::simulator::scenes::error),
    ("sim-view-only", crate::workspace::panel::simulator::scenes::view_only),
    ("sim-landscape", crate::workspace::panel::simulator::scenes::landscape),
    ("sim-focus", crate::workspace::panel::simulator::scenes::focus),
    ("settings-computer-use", crate::settings::computers::scene_computer_use),
    ("settings-angelo", crate::settings::angelo::scene),
    ("settings-angelo-memory", crate::settings::angelo::scene_memory),
    ("settings-angelo-ideas", crate::settings::angelo::scene_ideas),
    ("settings-angelo-starting", crate::settings::angelo::scene_starting),
    ("settings-angelo-stepping", crate::settings::angelo::scene_stepping),
    ("settings-angelo-babysitting", crate::settings::angelo::scene_babysitting),
    ("sidebar-menu", sidebar::menu),
    ("sidebar-menu-open-in", sidebar::menu_open_in),
    ("sidebar-rename", sidebar::rename),
    ("sidebar-toast", sidebar::toast),
    ("sidebar-group-project", sidebar::group_project),
    ("sidebar-scope-menu", sidebar::scope_menu),
    ("sidebar-pin-zone", sidebar::pin_zone),
    ("sidebar-remove-project", sidebar::remove_project),
    ("sidebar-long-lines", sidebar::long_lines),
    ("sidebar-layout-menu", sidebar::layout_menu),
    ("sidebar-snoozed", sidebar::snoozed),
    ("sidebar-rail-card", sidebar::rail_card),
    ("sidebar-free-drag", sidebar::free_drag),
    ("sidebar-no-angelo", sidebar::no_angelo),
    ("sidebar-new-menu", sidebar::new_menu),
    ("sidebar-rail-filters", sidebar::rail_filters),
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
    ("chat-failed", crate::workspace::chat::transcript::scenes::failed),
    ("chat-running", crate::workspace::chat::transcript::scenes::running),
    ("chat-loading", crate::workspace::chat::transcript::scenes::loading),
    ("chat-load-failed", crate::workspace::chat::transcript::scenes::load_failed),
    ("chat-edge-fade", crate::workspace::chat::transcript::scenes::edge_fade),
    ("chat-approval-foot", crate::workspace::chat::transcript::scenes::approval_foot),
    ("chat-tasks", crate::workspace::chat::transcript::scenes::tasks),
    ("chat-agents", crate::workspace::chat::transcript::scenes::agents),
    ("chat-undo", crate::workspace::chat::transcript::scenes::undo),
    ("chat-find", crate::workspace::chat::transcript::scenes::find),
    ("panel-changes-files", review::changes),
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
    ("palette", crate::palette::scenes::palette),
    ("palette-query", crate::palette::scenes::query),
    ("palette-chats", crate::palette::scenes::chats),
    ("palette-empty", crate::palette::scenes::empty),
    ("palette-messages", crate::palette::scenes::messages),
    ("palette-messages-short", crate::palette::scenes::messages_short),
    ("add-project", crate::palette::scenes::add_project),
    ("add-project-clone", crate::palette::scenes::add_project_clone),
    ("new-worktree", crate::palette::scenes::new_worktree),
    ("new-worktree-started", crate::palette::scenes::new_worktree_started),
    ("new-worktree-images", crate::palette::scenes::new_worktree_images),
    ("github-issues", crate::palette::scenes::github_issues),
    ("link-issue", crate::palette::scenes::link_issue),
    ("pull-requests", crate::pull_requests::scenes::list),
    ("pull-requests-pane", crate::pull_requests::scenes::pane),
    ("pull-requests-findings", crate::pull_requests::scenes::findings),
    ("pull-requests-filters", crate::pull_requests::scenes::filters),
    ("pull-requests-search", crate::pull_requests::scenes::search),
    ("pull-requests-empty", crate::pull_requests::scenes::empty),
    ("angelo", crate::angelo::scenes::empty),
    ("angelo-thread", crate::angelo::scenes::thread),
    ("angelo-thread-prompt", crate::angelo::scenes::thread_prompt),
    ("angelo-idea-done", crate::angelo::scenes::idea_done),
    ("angelo-merge-confirm", crate::angelo::scenes::merge_confirm),
    ("angelo-reply", crate::angelo::scenes::reply),
    ("angelo-photos", crate::angelo::scenes::photos),
    ("angelo-sent-photo", crate::angelo::scenes::sent_photo),
    ("angelo-photo-preview", crate::angelo::scenes::photo_preview),
    ("angelo-tour", crate::angelo::scenes::tour),
    ("angelo-tour-route", crate::angelo::scenes::tour_route),
    ("angelo-tour-approval", crate::angelo::scenes::tour_approval),
    ("angelo-tour-consent", crate::angelo::scenes::tour_consent),
    ("angelo-tour-summary", crate::angelo::scenes::tour_summary),
    ("angelo-started", crate::angelo::scenes::started),
    ("angelo-today", crate::angelo::scenes::today),
    ("angelo-pill-menu", crate::angelo::scenes::pill_menu),
    ("angelo-board", crate::angelo::scenes::board),
    ("angelo-board-menu", crate::angelo::scenes::board_menu),
    ("angelo-routines", crate::angelo::scenes::routines),
    ("angelo-pane", crate::angelo::scenes::pane),
    ("angelo-pane-why", crate::angelo::scenes::pane_why),
    ("angelo-pane-route-card", crate::angelo::scenes::pane_route_card),
    ("angelo-pane-terminal", crate::angelo::scenes::pane_terminal),
    ("angelo-pane-reroute", crate::angelo::scenes::pane_reroute),
    ("angelo-queue", crate::angelo::scenes::queue),
    ("angelo-queue-project", crate::angelo::scenes::queue_project),
    ("angelo-queue-approval", crate::angelo::scenes::queue_approval),
    ("angelo-row-waiting", crate::angelo::scenes::row_waiting),
    ("angelo-quick", crate::angelo::scenes::quick),
    ("onboarding-intro", crate::onboarding::scenes::intro),
    ("onboarding-agent", crate::onboarding::scenes::agent),
    ("onboarding-project", crate::onboarding::scenes::project),
    ("onboarding-project-create", crate::onboarding::scenes::project_create),
    ("first-chat", crate::onboarding::scenes::first_chat),
    ("update-card", crate::notices::scenes::update_card),
    ("update-pill", crate::notices::scenes::update_pill),
    ("update-downloading", crate::notices::scenes::update_downloading),
    ("update-failed", crate::notices::scenes::update_failed),
    ("provider-update", crate::notices::scenes::provider_update),
    ("updates-list", crate::notices::scenes::updates_list),
    ("notice", crate::notices::scenes::notice),
    ("toasts", crate::notices::scenes::toasts),
    ("save-failure", crate::notices::scenes::save_failure),
    ("splash", crate::onboarding::scenes::splash),
    ("onboarding-signing-in", crate::onboarding::scenes::signing_in),
];

#[cfg(test)]
mod tests;
