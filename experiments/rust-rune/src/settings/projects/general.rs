//! The Project page's own groups (`ProjectSettings.tsx`, `MainSyncSetting`, `RemoveProjectDialog.tsx`): its icon,
//! whether the sidebar shows it, its source branch sync and Remove Project.

use std::path::PathBuf;

use rune::{El, FileDialogOptions, Tx, col, el, row, text};
use serde_json::{Value, json};

use super::Model;
use crate::app::State;
use crate::data::LOCAL;
use crate::logic::identity::project_list::project_initial;
use crate::settings::rows::secondary;
use crate::settings::rows::{check, group, row_key, select, setting};
use crate::settings::worktrees::MAIN_SYNC_TITLE;
use crate::settings::worktrees::parts::danger;
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CARD;
use crate::theme::typography::{MEDIUM, SEMIBOLD, TEXT_12, TEXT_13, TEXT_15, weight};
use crate::ui::button::{Button, Variant};
use crate::ui::overlay::Layer;
use crate::ui::overlay::dialog::{DialogSpec, dialog};

pub const ICON_HINT: &str = "Shown in the sidebar, the project switcher and on your phone. Reset goes back to the repository's own icon.";
pub const SHOW_TITLE: &str = "Show in sidebar";
pub const REMOVE_TITLE: &str = "Remove from Projects list";
const REMOVE_HINT: &str = "Files, Worktrees and saved Chats stay on disk. Add the Project again to bring it back.";
const REMOVE_COPY: &str = "This removes the Project from the list on your computer and paired phones. Files, Worktrees and saved Chats stay on disk. Add the Project again to bring it back. Running Chats keep running.";
const NOT_AN_IMAGE: &str = "This file isn't an image Milagre can read.";
const IMAGE_TYPES: [&str; 5] = ["png", "jpg", "jpeg", "webp", "gif"];

const MINUTE: i64 = 60_000;
const HOUR: i64 = 60 * MINUTE;
const DAY: i64 = 24 * HOUR;

/// `ago`: "just now", "5 min ago", "3 h ago", "2 d ago".
pub fn ago(at: i64, now: i64) -> String {
    let elapsed = now - at;
    match elapsed {
        e if e < MINUTE => "just now".into(),
        e if e < HOUR => format!("{} min ago", e / MINUTE),
        e if e < DAY => format!("{} h ago", e / HOUR),
        e => format!("{} d ago", e / DAY),
    }
}

/// `mainSyncStatusLine`: what the last source branch sync did.
pub fn sync_line(last: &Value, now: i64) -> String {
    if last.is_null() {
        return "Not synced yet".into();
    }
    let when = ago(last["at"].as_i64().unwrap_or(now), now);
    let branch = last["branch"].as_str().unwrap_or_default();
    let message = |fallback: &str| last["message"].as_str().unwrap_or(fallback).to_string();
    match last["outcome"].as_str() {
        Some("updated") => {
            let commit = last["commit"].as_str().map(|c| format!(" ({c})")).unwrap_or_default();
            format!("Synced {branch} {when}{commit}")
        }
        Some("up-to-date") => format!("{branch} was up to date {when}"),
        Some("skipped") => format!("Skipped {when}: {}", message("nothing to do")),
        _ => format!("Couldn't sync {when}: {}", message("unknown error")),
    }
}

/// The Remove Project dialog, open: why the last try failed, if it did.
#[derive(Clone, Debug, Default)]
pub struct Removing {
    pub error: Option<String>,
}

const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn base64(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = (u32::from(chunk[0]) << 16) | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8) | u32::from(*chunk.get(2).unwrap_or(&0));
        for (i, shift) in [18, 12, 6, 0].into_iter().enumerate() {
            out.push(if i <= chunk.len() { ALPHABET[(n >> shift) as usize & 63] as char } else { '=' });
        }
    }
    out
}

/// The image type `bytes` start with, among those main accepts.
pub fn image_type(bytes: &[u8]) -> Option<&'static str> {
    match bytes {
        [0x89, b'P', b'N', b'G', ..] => Some("png"),
        [0xFF, 0xD8, 0xFF, ..] => Some("jpeg"),
        [b'G', b'I', b'F', b'8', ..] => Some("gif"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("webp"),
        _ => None,
    }
}

/// The file as a data URL `project:set-icon` takes, or why it can't be one.
pub fn icon_data_url(bytes: &[u8]) -> Result<String, String> {
    let kind = image_type(bytes).ok_or_else(|| NOT_AN_IMAGE.to_string())?;
    Ok(format!("data:image/{kind};base64,{}", base64(bytes)))
}

fn page(s: &mut State) -> &mut Model {
    &mut s.settings.pages.projects
}

impl State {
    fn project_set_icon(&mut self, icon: Value) {
        let path = page(self).path.clone();
        self.settings_request(ICON, LOCAL, "project:set-icon", json!([path.clone(), icon]), move |s, answer| {
            if page(s).path == path {
                page(s).icon_error = answer.err().map(|e| e.to_string());
            }
        });
    }

    /// Choose image: the Open panel for an image, then its picture as the Project's icon.
    pub fn project_choose_icon(&mut self, tx: &mut Tx) {
        if crate::platform::background() {
            return;
        }
        let options = FileDialogOptions { title: "Choose image".into(), ..FileDialogOptions::default() }.filter("Image", &IMAGE_TYPES);
        tx.open_file(options, |s: &mut State, answer, _: &mut Tx| {
            if let Ok(Some(file)) = answer {
                s.project_icon_file(&file);
            }
        });
    }

    /// The image at `file` as the Project's icon.
    pub fn project_icon_file(&mut self, file: &PathBuf) {
        match std::fs::read(file).map_err(|_| NOT_AN_IMAGE.to_string()).and_then(|bytes| icon_data_url(&bytes)) {
            Ok(url) => self.project_set_icon(Value::String(url)),
            Err(error) => page(self).icon_error = Some(error),
        }
    }

    /// Reset: back to the repository's own icon.
    pub fn project_reset_icon(&mut self) {
        self.project_set_icon(Value::Null);
    }

    /// Show in sidebar: shown at once, put back when the save fails; the sidebar follows.
    pub fn project_show_in_sidebar(&mut self, show: bool) {
        let model = page(self);
        model.hidden_error = None;
        model.hidden = Some(!show);
        let path = model.path.clone();
        let slot = format!("project/hidden/{path}");
        self.settings_request(slot, LOCAL, "project:set-hidden", json!([path.clone(), !show]), move |s, answer| {
            let shown = page(s).path == path;
            match answer {
                Ok(list) => {
                    let hidden = hidden_in(&list, &path);
                    if shown {
                        page(s).hidden = Some(hidden);
                    }
                    for scope in s.sidebar.data.scopes.iter_mut().filter(|d| *d.project.path == *path) {
                        scope.project.hidden = hidden;
                    }
                    s.sidebar.refresh();
                }
                Err(error) if shown => {
                    let model = page(s);
                    model.hidden = Some(show);
                    model.hidden_error = Some(error.to_string());
                }
                Err(_) => {}
            }
        });
    }

    /// The source branch sync choice: 0 follows the default, 1 is on, 2 is off.
    pub fn project_sync_choice(&mut self, choice: usize) {
        let path = page(self).path.clone();
        let override_ = match choice {
            0 => Value::Null,
            1 => Value::Bool(true),
            _ => Value::Bool(false),
        };
        self.settings_request("project/sync", LOCAL, "main-sync:save", json!([path.clone(), override_]), move |s, answer| {
            let model = page(s);
            if model.path != path {
                return;
            }
            match answer {
                Ok(sync) => {
                    model.sync = Some(sync);
                    model.sync_error = None;
                }
                Err(error) => model.sync_error = Some(error.to_string()),
            }
        });
    }

    pub fn project_remove_open(&mut self, open: bool) {
        if !open && self.settings_loading(REMOVE) {
            return;
        }
        page(self).removing = open.then(Removing::default);
    }

    /// Remove Project: the host forgets it, the sidebar drops it and Settings closes. The dialog reads "Removing…"
    /// until then.
    pub fn project_remove_confirm(&mut self) {
        if self.settings_loading(REMOVE) {
            return;
        }
        let path = page(self).path.clone();
        self.settings_request(REMOVE, LOCAL, "project:forget", json!([path.clone()]), move |s, answer| match answer {
            Ok(_) => {
                s.sidebar.data.scopes.retain(|d| *d.project.path != *path);
                s.sidebar.refresh();
                if page(s).path == path {
                    page(s).removing = None;
                    s.close_settings();
                }
            }
            Err(error) => {
                if page(s).path == path {
                    page(s).removing = Some(Removing { error: Some(error.to_string()) });
                }
            }
        });
    }
}

/// The slot of an icon change, which holds Choose image and Reset (`busy`).
const ICON: &str = "project/icon";
/// The slot of Remove Project, which reads "Removing…" and holds the dialog open.
const REMOVE: &str = "project/forget";

/// Whether `project:recent`'s `list` hides `path`.
pub fn hidden_in(list: &Value, path: &str) -> bool {
    list.as_array().into_iter().flatten().find(|p| p["path"] == path).is_some_and(|p| p["hidden"] == true)
}

fn error_under(look: Look, key: &str, error: &Option<String>) -> Option<El> {
    error.as_ref().map(|e| {
        text(e.clone()).key(key.to_string()).font(look.ui(TEXT_12)).color(look.t.red_ink).role("alert").px(16.0).pb(12.0).w_full().wrap()
    })
}

fn with_error(row: El, error: Option<El>) -> El {
    match error {
        Some(error) => col().w_full().child(row).child(error),
        None => row,
    }
}

fn icon_row(look: Look, s: &State, model: &Model) -> El {
    let t = look.t;
    let tile = el()
        .key("settings/project/icon-preview")
        .size(40.0, 40.0)
        .radius(RADIUS_CARD)
        .fill(t.ink)
        .center()
        .a11y_hidden()
        .child(text(project_initial(&model.name)).font(look.ui(weight(TEXT_15, SEMIBOLD))).color(t.surface));
    let line = row()
        .key(row_key("Icon"))
        .role("group")
        .label("Icon")
        .w_full()
        .gap(16.0)
        .center_y()
        .child(tile)
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .gap(2.0)
                .child(text("Icon").font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
                .child(text(ICON_HINT).font(look.ui(TEXT_12)).color(t.ink3).w_full().wrap()),
        )
        .child(
            secondary("settings/project/icon-choose", "Choose image")
                .disabled(s.settings_loading(ICON))
                .on_press(|s: &mut State, tx: &mut Tx| s.project_choose_icon(tx))
                .build(look),
        )
        .child(
            secondary("settings/project/icon-reset", "Reset")
                .disabled(s.settings_loading(ICON))
                .on_press(|s: &mut State, _: &mut Tx| s.project_reset_icon())
                .build(look),
        );
    col().w_full().px(16.0).py(12.0).gap(8.0).child(line).children(
        model.icon_error.as_ref().map(|e| {
            text(e.clone()).key("settings/project/icon-error").font(look.ui(TEXT_12)).color(t.red_ink).role("alert").w_full().wrap()
        }),
    )
}

/// Appearance, Sidebar and Worktrees.
pub fn top(look: Look, s: &State, layer: &mut Layer) -> Vec<El> {
    let model = &s.settings.pages.projects;
    let show_hint = format!(
        "In the sidebar on {}. Filters › Projects chooses them all at once.",
        if cfg!(target_os = "macos") { "this Mac" } else { "this computer" }
    );
    let show = check(look, s, SHOW_TITLE, Some(&show_hint), model.hidden == Some(false), |s, show| s.project_show_in_sidebar(show));
    let default_on = model.sync.as_ref().is_some_and(|v| v["defaultValue"] == true);
    let options = [format!("Default ({})", if default_on { "On" } else { "Off" }), "On".into(), "Off".into()];
    let options: Vec<&str> = options.iter().map(String::as_str).collect();
    let selected = match model.sync.as_ref().map(|v| &v["override"]) {
        Some(Value::Bool(true)) => 1,
        Some(Value::Bool(false)) => 2,
        _ => 0,
    };
    let control =
        select(look, s, "settings/project/main-sync", MAIN_SYNC_TITLE, &options, selected, layer, |s: &mut State, i, _: &mut Tx| {
            s.project_sync_choice(i)
        });
    let status = model.sync.as_ref().map(|v| sync_line(&v["last"], model.now));
    let sync = setting(look, s, MAIN_SYNC_TITLE, status.as_deref(), control);
    vec![
        group(look, s, Some("Appearance"), None, vec![icon_row(look, s, model)]),
        group(
            look,
            s,
            Some("Sidebar"),
            None,
            vec![with_error(show, error_under(look, "settings/project/show-error", &model.hidden_error))],
        ),
        group(
            look,
            s,
            Some("Worktrees"),
            None,
            vec![with_error(sync, error_under(look, "settings/project/sync-error", &model.sync_error))],
        ),
    ]
}

/// The Remove Project group.
pub fn remove(look: Look, s: &State) -> El {
    let button = danger(look, "settings/project/remove", "Remove Project", |s: &mut State, _: &mut Tx| s.project_remove_open(true));
    group(look, s, Some("Remove Project"), None, vec![setting(look, s, REMOVE_TITLE, Some(REMOVE_HINT), button)])
}

/// `RemoveProjectDialog`, while open.
pub fn remove_dialog(look: Look, s: &State, layer: &mut Layer) {
    let model = &s.settings.pages.projects;
    let Some(removing) = &model.removing else { return };
    let title = format!("Remove {}?", model.name);
    let spec =
        DialogSpec { key: "settings/project/remove-dialog", title: &title, description: Some(REMOVE_COPY), width: 440.0, bar: false };
    let close = |s: &mut State, _: &mut Tx| s.project_remove_open(false);
    let busy = s.settings_loading(REMOVE);
    let buttons = vec![
        Button::new("settings/project/remove-cancel", "Cancel").variant(Variant::Ghost).disabled(busy).on_press(close).build(look),
        Button::new("settings/project/remove-confirm", if busy { "Removing…" } else { "Remove Project" })
            .variant(Variant::Danger)
            .disabled(busy)
            .on_press(|s: &mut State, _: &mut Tx| s.project_remove_confirm())
            .build(look),
    ];
    let body = match &removing.error {
        Some(error) => text(error.clone())
            .key("settings/project/remove-error")
            .font(look.ui(TEXT_12))
            .color(look.t.red_ink)
            .role("alert")
            .w_full()
            .wrap(),
        None => el(),
    };
    dialog(look, spec, body, buttons, close, layer);
}
