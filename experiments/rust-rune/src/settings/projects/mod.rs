//! Settings › a Project's page (`settings/ProjectSettings.tsx`, `ProjectGitSettings.tsx`, `MainSyncSetting`,
//! `settings/ProjectValidationSettings.tsx`, `RemoveProjectDialog.tsx`): Appearance, Sidebar, Worktrees, Branches,
//! New worktrees, Validation and Remove Project, for the Project the nav chose on this computer.

pub mod branch_policy;
pub mod branches;
pub mod files;
pub mod general;
pub mod validation;

#[cfg(test)]
mod tests;

use rune::{El, col};
use serde_json::json;

use super::Target;
use super::rows::page_title;
use crate::app::State;
use crate::data::LOCAL;
use crate::theme::Look;
use crate::ui::overlay::Layer;

/// How long typing must pause before a field saves (`ProjectSettings`' 600 ms).
pub const SAVE_AFTER: f64 = 0.6;
/// How long typing must pause before Files to copy shows what its patterns match (300 ms).
pub const PREVIEW_AFTER: f64 = 0.3;
/// How often the Worktrees sync line's "5 min ago" counts on.
pub const NOW_EVERY: f64 = 30.0;

/// What the page shows, read when it opens.
#[derive(Clone, Debug, Default)]
pub struct Model {
    pub path: String,
    pub name: String,
    pub icon_error: Option<String>,
    /// `project:recent`'s `hidden`; `None` until read.
    pub hidden: Option<bool>,
    pub hidden_error: Option<String>,
    /// `MainSyncSettings`.
    pub sync: Option<serde_json::Value>,
    pub sync_error: Option<String>,
    /// The time the sync line counts from, moved on every [`NOW_EVERY`] seconds.
    pub now: i64,
    pub branches: branches::Branches,
    pub files: files::Files,
    pub setup: files::Setup,
    pub validation: validation::Validation,
    pub removing: Option<general::Removing>,
}

/// Reads the page's data for the Project the window's settings target.
pub fn load(s: &mut State) {
    let Target::Project(path) = s.settings.target.clone() else {
        s.settings.pages.projects = Model::default();
        return;
    };
    let name = s
        .settings_projects()
        .into_iter()
        .find(|p| *p.path == *path)
        .map(|p| p.name.to_string())
        .unwrap_or_else(|| path.rsplit('/').next().unwrap_or(&path).to_string());
    s.settings.pages.projects = Model { name, now: s.settings_now(), path: path.clone(), ..Model::default() };
    let shown = path.clone();
    s.settings_request("project/recent", LOCAL, "project:recent", json!([]), move |s, answer| {
        if s.settings.pages.projects.path == shown {
            s.settings.pages.projects.hidden = Some(answer.map(|list| general::hidden_in(&list, &shown)).unwrap_or(false));
        }
    });
    project_read(s, &path, "main-sync:read", |page, answer| match answer {
        Ok(sync) => page.sync = Some(sync),
        Err(error) => page.sync_error = Some(error.to_string()),
    });
    project_read(s, &path, "project-git:read", |page, answer| page.branches = branches::Branches::read(answer));
    project_read(s, &path, "files-to-copy:read", |page, answer| page.files = files::Files::read(answer));
    project_read(s, &path, "worktree-setup:read", |page, answer| page.setup = files::Setup::read(answer));
    project_read(s, &path, "project-validation:read", |page, answer| page.validation = validation::Validation::read(answer));
    s.timers.every("settings/project/now", NOW_EVERY, |s| {
        s.settings.pages.projects.now = s.settings_now();
        s.settings_showing(super::nav::Section::Project)
    });
}

/// Calls `method` on the Project at `path` and hands its answer to the page, unless the page moved to another Project
/// meanwhile.
fn project_read(s: &mut State, path: &str, method: &str, then: impl FnOnce(&mut Model, anyhow::Result<serde_json::Value>) + 'static) {
    let shown = path.to_string();
    s.settings_request(format!("project/{method}"), LOCAL, method, json!([path]), move |s, answer| {
        if s.settings.pages.projects.path == shown {
            then(&mut s.settings.pages.projects, answer);
        }
    });
}

pub fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    let model = &s.settings.pages.projects;
    general::remove_dialog(look, s, layer);
    col()
        .w_full()
        .child(page_title(look, if model.name.is_empty() { "Project" } else { &model.name }))
        .children(general::top(look, s, layer))
        .child(branches::view(look, s))
        .child(files::view(look, s))
        .child(validation::view(look, s))
        .child(general::remove(look, s))
}

fn open(s: &mut State) {
    s.settings.clock = Some(crate::data::fixture::NOW);
    super::scenes::project(s);
    s.settings.query.focused = false;
}

/// The first recent Project's page.
pub fn scene(s: &mut State) {
    open(s);
}

/// The site Project, whose repository sets its branches, files and setup.
pub fn scene_repository(s: &mut State) {
    open(s);
    s.settings_go(super::nav::Section::Project, Target::Project("/fixture/site".into()));
    s.settings.query.focused = false;
}

/// Remove Project asking first.
pub fn scene_remove(s: &mut State) {
    open(s);
    s.project_remove_open(true);
}
