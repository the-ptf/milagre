//! Settings › Worktrees (`WorktreesSettings` in `Settings.tsx`, `settings/MainSyncSettings.tsx`,
//! `settings/WorktreeCleanup.tsx`, `settings/ImportDialog.tsx`, `settings/BabysitPrsSettings.tsx`): the source-branch
//! sync default, folder detection, Import, Clean up worktrees and the Babysit PRs sub-page.

pub mod babysit;
pub mod cleanup;
pub mod import;
pub mod parts;

#[cfg(test)]
mod tests;

use rune::{El, Tx, col, text};
use serde_json::json;

use super::nav::Section;
use super::rows::{check, group, page_title, setting};
use crate::app::State;
use crate::data::LOCAL;
use crate::theme::Look;
use crate::theme::typography::TEXT_12;
use crate::ui::overlay::Layer;
pub use parts::now;
use parts::secondary;

pub const MAIN_SYNC_TITLE: &str = "Sync source branch before new Worktrees";
pub const MAIN_SYNC_HINT: &str = "Fast-forwards the source branch from its remote. Skipped when it has local changes or commits.";
const DETECT_TITLE: &str = "Detect repositories in a folder";
const DETECT_HINT: &str = "When a folder you add holds repositories, offer to add them as Projects with a Link that groups them.";

/// What the page shows, read when it opens.
#[derive(Clone, Debug, Default)]
pub struct Model {
    /// `main-sync:default:read`; off when it can't be read.
    pub sync_main: bool,
    pub sync_error: Option<String>,
    /// `folder-repos:detect:read`; on when it can't be read.
    pub detect: bool,
    pub detect_error: Option<String>,
    pub babysit: babysit::Babysit,
    pub cleanup: Option<cleanup::Cleanup>,
    pub import: Option<import::Import>,
    /// What the last cleanup did, where main shows a toast.
    pub notice: Option<String>,
}

/// Reads the page's data into the window's settings.
pub fn load(s: &mut State) {
    s.settings.pages.worktrees = Model { sync_main: false, detect: true, ..Model::default() };
    s.settings_request("worktrees/sync", LOCAL, "main-sync:default:read", json!([]), |s, answer| {
        s.settings.pages.worktrees.sync_main = answer.ok().and_then(|v| v["syncMain"].as_bool()).unwrap_or(false);
    });
    s.settings_request("worktrees/detect", LOCAL, "folder-repos:detect:read", json!([]), |s, answer| {
        s.settings.pages.worktrees.detect = answer.map(|v| v["detectRepositories"] != false).unwrap_or(true);
    });
    s.babysit_read();
}

impl State {
    /// Sync source branch before new Worktrees: shown at once, put back when the save fails.
    pub fn worktrees_set_sync(&mut self, on: bool) {
        self.settings.pages.worktrees.sync_main = on;
        self.settings_request("worktrees/sync", LOCAL, "main-sync:default:save", json!([on]), move |s, answer| {
            let page = &mut s.settings.pages.worktrees;
            match answer {
                Ok(v) => {
                    page.sync_main = v["syncMain"].as_bool().unwrap_or(on);
                    page.sync_error = None;
                }
                Err(error) => {
                    page.sync_main = !on;
                    page.sync_error = Some(error.to_string());
                }
            }
        });
    }

    /// Detect repositories in a folder: shown at once, put back when the save fails.
    pub fn worktrees_set_detect(&mut self, on: bool) {
        self.settings.pages.worktrees.detect = on;
        self.settings_request("worktrees/detect", LOCAL, "folder-repos:detect:save", json!([on]), move |s, answer| {
            let page = &mut s.settings.pages.worktrees;
            match answer {
                Ok(_) => page.detect_error = None,
                Err(error) => {
                    page.detect = !on;
                    page.detect_error = Some(error.to_string());
                }
            }
        });
    }
}

fn error_line(look: Look, error: &Option<String>) -> Option<El> {
    error.as_ref().map(|e| text(e.clone()).font(look.ui(TEXT_12)).color(look.t.red_ink).role("alert").px(16.0).pb(12.0).w_full().wrap())
}

fn with_error(row: El, error: Option<El>) -> El {
    match error {
        Some(error) => col().w_full().child(row).child(error),
        None => row,
    }
}

pub fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    let page = &s.settings.pages.worktrees;
    cleanup::modal(look, s, layer);
    import::modal(look, s, layer);
    if page.babysit.open {
        return babysit::page(look, s, layer);
    }
    let sync = check(look, s, MAIN_SYNC_TITLE, Some(MAIN_SYNC_HINT), page.sync_main, |s, on| s.worktrees_set_sync(on));
    let detect = check(look, s, DETECT_TITLE, Some(DETECT_HINT), page.detect, |s, on| s.worktrees_set_detect(on));
    let import = setting(
        look,
        s,
        import::IMPORT_TITLE,
        Some(import::IMPORT_INTRO),
        secondary("settings/worktrees/import", "Import…", false)
            .on_press(|s: &mut State, _: &mut Tx| s.worktrees_open_import())
            .build(look),
    );
    let review = setting(
        look,
        s,
        cleanup::CLEANUP_TITLE,
        Some(cleanup::CLEANUP_INTRO),
        secondary("settings/worktrees/cleanup", "Review", false)
            .on_press(|s: &mut State, _: &mut Tx| s.worktrees_open_cleanup())
            .build(look),
    );
    let review = with_error(
        review,
        page.notice.as_ref().map(|n| {
            text(n.clone())
                .key("settings/worktrees/notice")
                .font(look.ui(TEXT_12))
                .color(look.t.ink2)
                .role("status")
                .px(16.0)
                .pb(12.0)
                .w_full()
                .wrap()
        }),
    );
    col()
        .w_full()
        .child(page_title(look, Section::Worktrees.title()))
        .child(group(look, s, Some("Main branch"), None, vec![with_error(sync, error_line(look, &page.sync_error))]))
        .child(group(look, s, Some("Add Project"), None, vec![with_error(detect, error_line(look, &page.detect_error)), import]))
        .child(group(look, s, Some("Storage"), Some("Each Project's page sets how its new Worktrees are named and set up."), vec![review]))
        .child(group(look, s, Some("Pull requests"), None, vec![babysit::row_button(look, s)]))
}

fn open(s: &mut State) {
    s.open_settings(Some(Section::Worktrees));
    s.settings.query.focused = false;
    s.settings.clock = Some(crate::data::fixture::NOW);
}

/// The page as its snapshot scene shows it.
pub fn scene(s: &mut State) {
    open(s);
}

/// The Babysit PRs sub-page, a few settings changed.
pub fn scene_babysit(s: &mut State) {
    open(s);
    s.babysit_open(true);
    s.babysit_change(json!({ "enabled": true, "wake": ["comments", "checks", "conflicts", "behind"], "level": 4, "ownRule": true, "ownRuleText": "The PR has the ready-to-merge label" }));
}

/// Clean up worktrees with worktrees in both groups.
pub fn scene_cleanup(s: &mut State) {
    open(s);
    s.worktrees_open_cleanup();
}

/// Clean up worktrees at 90 days after the old ones went.
pub fn scene_cleanup_empty(s: &mut State) {
    open(s);
    s.worktrees_open_cleanup();
    s.worktrees_remove_idle();
    s.worktrees_open_cleanup();
    s.worktrees_cleanup_days(90);
}

/// Import with T3 Code and Paseo found.
pub fn scene_import(s: &mut State) {
    open(s);
    s.worktrees_open_import();
}
