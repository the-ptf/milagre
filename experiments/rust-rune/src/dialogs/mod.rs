//! The small dialogs the palette and the menu bar open. Add Project (`AddProjectDialog.tsx`): open a folder on
//! this computer, or clone a repository into one. New worktree and the issue pickers live in their own files.

pub mod issues;
pub mod new_worktree;
#[cfg(test)]
mod quick_tests;
#[cfg(test)]
mod tests;

use std::path::PathBuf;

use rune::{El, TextEdit, Tx, col, el, row, text};

use crate::app::State;
use crate::data::{LOCAL, NewProject, OpenProject};
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CARD;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Variant};
use crate::ui::field::{FieldLook, FieldSize, field};
use crate::ui::overlay::Layer;
use crate::ui::overlay::dialog::{DialogSpec, dialog};
use crate::workspace::panel::changes::load::Read;

/// The dialog's key.
pub const ADD_PROJECT: &str = "add-project";
const URL_FIELD: &str = "add-project/url";
const CODE_FOLDER: &str = "~/Code";

/// How Add Project brings a Project in.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum AddMode {
    #[default]
    Open,
    Clone,
}

/// Add Project while it is open.
#[derive(Debug, Default)]
pub struct AddProject {
    pub mode: AddMode,
    pub url: TextEdit,
    /// The folder a clone goes into; `None` is `~/Code`.
    pub parent: Option<PathBuf>,
    pub error: Option<String>,
    /// The folder the host is opening (`Some`) or the clone it is running (`None`).
    pub adding: Option<(Option<PathBuf>, Read<OpenProject>)>,
}

/// The dialogs open in the window.
#[derive(Debug, Default)]
pub struct Dialogs {
    pub add_project: Option<AddProject>,
    pub new_worktree: Option<new_worktree::NewWorktree>,
    pub issues: Option<issues::IssuePicker>,
}

impl Dialogs {
    /// Whether one of them is open.
    pub fn any_open(&self) -> bool {
        self.add_project.is_some() || self.new_worktree.is_some() || self.issues.is_some()
    }
}

impl Dialogs {
    pub fn open_add_project(&mut self) {
        self.add_project = Some(AddProject::default());
    }
}

impl State {
    /// A folder chosen in Open a folder: the host opens it as a Project and the dialog closes.
    pub fn dialogs_open_folder(&mut self, folder: PathBuf) {
        let path = folder.to_string_lossy().into_owned();
        let mut read = Read::default();
        read.start(self.source.open_project(LOCAL.into(), path.into()));
        let Some(dialog) = self.dialogs.add_project.as_mut() else {
            if read.ok().is_some() {
                self.host.project_folders.push(folder);
            }
            return;
        };
        dialog.error = None;
        dialog.adding = Some((Some(folder), read));
        self.dialogs_land();
    }

    /// Clone: the host clones the address into the chosen folder and opens it; the dialog closes once it has.
    pub fn dialogs_clone(&mut self) {
        let Some(dialog) = self.dialogs.add_project.as_mut() else { return };
        let url = dialog.url.text.trim().to_owned();
        if url.is_empty() || dialog.adding.is_some() {
            return;
        }
        let parent = dialog.parent.as_ref().map(|parent| parent.to_string_lossy().into_owned());
        let mut read = Read::default();
        read.start(self.source.new_project(LOCAL.into(), NewProject::Clone { url, parent }));
        dialog.error = None;
        dialog.adding = Some((None, read));
        self.dialogs_land();
    }

    /// Lands the folder or clone when the host answered; whether it did.
    pub fn dialogs_land(&mut self) -> bool {
        let Some(dialog) = self.dialogs.add_project.as_mut() else { return false };
        let Some((_, read)) = dialog.adding.as_mut() else { return false };
        read.land();
        if read.loading() {
            return false;
        }
        let Some((folder, read)) = dialog.adding.take() else { return false };
        match (read.ok(), read.error()) {
            (Some(opened), _) => {
                self.host.project_folders.push(folder.unwrap_or_else(|| PathBuf::from(opened.project.path.as_ref())));
                self.dialogs.add_project = None;
            }
            (None, error) => {
                let error = error.unwrap_or("the host didn't answer.");
                dialog.error = Some(if folder.is_some() { error.to_owned() } else { format!("Couldn't clone: {error}") });
            }
        }
        true
    }
}

fn mode_tile(look: Look, mode: AddMode, on: bool) -> El {
    let t = look.t;
    let (key, name, line, icon) = match mode {
        AddMode::Open => ("open", "Open a folder", "A folder already there", &icons::FOLDER_OPEN),
        AddMode::Clone => ("clone", "Clone a repository", "From GitHub or Git", &icons::GIT_BRANCH),
    };
    col()
        .key(format!("add-project/mode/{key}"))
        .role("button")
        .label(name)
        .checked(on)
        .focusable(true)
        .w(0.0)
        .grow(1.0)
        .min_w(0.0)
        .padding(12.0)
        .gap(8.0)
        .radius(RADIUS_CARD)
        .border(1.0, if on { t.ink } else { t.line_strong })
        .fill(if on { t.hover2 } else { rune::Color::TRANSPARENT })
        .hover(if on { t.hover2 } else { t.hover })
        .on_press(move |s: &mut State| {
            if let Some(dialog) = s.dialogs.add_project.as_mut() {
                dialog.mode = mode;
                dialog.error = None;
            }
        })
        .child(icons::glyph(icon, IconSize::S18, if on { t.ink } else { t.ink3 }))
        .child(
            col()
                .w_full()
                .min_w(0.0)
                .child(text(name).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).nowrap().truncate())
                .child(text(line).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).nowrap().truncate()),
        )
}

fn field_label(look: Look, words: &str) -> El {
    text(words.to_string()).font(look.ui(weight(TEXT_12, MEDIUM))).color(look.t.ink2)
}

fn choose_here(s: &mut State, folder: Option<PathBuf>, _: &mut Tx) {
    if let Some(folder) = folder {
        s.dialogs_open_folder(folder);
    }
}

fn choose_parent(s: &mut State, folder: Option<PathBuf>, _: &mut Tx) {
    if let (Some(folder), Some(dialog)) = (folder, s.dialogs.add_project.as_mut()) {
        dialog.parent = Some(folder);
    }
}

fn clone_body(look: Look, dialog: &AddProject) -> El {
    let t = look.t;
    let parent = dialog.parent.as_ref().map_or(CODE_FOLDER.to_string(), |p| p.to_string_lossy().into_owned());
    let url = field(
        look,
        URL_FIELD,
        &dialog.url,
        FieldSize::Lg,
        FieldLook { label: "Repository address", placeholder: "https://github.com/owner/repository", invalid: false },
        |s: &mut State| &mut s.dialogs.add_project.get_or_insert_with(AddProject::default).url,
    )
    .on_key_preview(|s: &mut State, ev, _| {
        if ev.key == rune::Key::Enter {
            s.dialogs_clone();
            return true;
        }
        false
    });
    col()
        .w_full()
        .child(field_label(look, "Repository address").mt(16.0))
        .child(url.mt(4.0))
        .child(field_label(look, "Clone into").mt(16.0))
        .child(
            row()
                .mt(4.0)
                .gap(8.0)
                .center_y()
                .child(
                    row()
                        .key("add-project/clone-folder")
                        .h(36.0)
                        .grow(1.0)
                        .min_w(0.0)
                        .px(10.0)
                        .center_y()
                        .radius(8.0)
                        .fill(t.field)
                        .border(1.0, t.line_strong)
                        .child(text(parent).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2).nowrap().truncate()),
                )
                .child(
                    Button::new("add-project/choose-parent", "Choose folder…")
                        .variant(Variant::Secondary)
                        .on_press(|_: &mut State, tx: &mut Tx| crate::platform::dialogs::choose_folder(tx, None, choose_parent))
                        .build(look),
                ),
        )
}

fn open_body(look: Look) -> El {
    let noun = if cfg!(target_os = "macos") { "this Mac" } else { "this computer" };
    row()
        .w_full()
        .mt(16.0)
        .gap(12.0)
        .center_y()
        .child(text(format!("Choose a folder on {noun}.")).font(look.ui(weight(TEXT_13, REGULAR))).color(look.t.ink2).grow(1.0))
        .child(
            Button::new("add-project/choose", "Choose folder…")
                .variant(Variant::Secondary)
                .on_press(|_: &mut State, tx: &mut Tx| crate::platform::dialogs::choose_folder(tx, None, choose_here))
                .build(look),
        )
}

/// Add Project, when open, for the window's overlay layer.
pub fn overlay(s: &State, look: Look, layer: &mut Layer) {
    new_worktree::overlay(s, look, layer);
    issues::overlay(s, look, layer);
    let Some(dialog) = &s.dialogs.add_project else { return };
    let t = look.t;
    let modes = row().w_full().gap(6.0).child(mode_tile(look, AddMode::Open, dialog.mode == AddMode::Open)).child(mode_tile(
        look,
        AddMode::Clone,
        dialog.mode == AddMode::Clone,
    ));
    let body = col()
        .key("add-project/body")
        .w_full()
        .child(modes)
        .child(if dialog.mode == AddMode::Clone { clone_body(look, dialog) } else { open_body(look) })
        .children(dialog.error.clone().map(|error| {
            row()
                .key("add-project/error")
                .role("alert")
                .mt(12.0)
                .gap(6.0)
                .child(icons::glyph(&icons::ALERT_CIRCLE, IconSize::S14, t.red_ink))
                .child(text(error).font(look.ui(weight(TEXT_12, REGULAR))).color(t.red_ink).w_full().wrap())
        }));
    let mut buttons = vec![
        Button::new("add-project/cancel", "Cancel")
            .variant(Variant::Ghost)
            .on_press(|s: &mut State, _: &mut Tx| s.dialogs.add_project = None)
            .build(look),
    ];
    if dialog.mode == AddMode::Clone {
        buttons.push(
            Button::new("add-project/clone", if dialog.adding.is_some() { "Cloning…" } else { "Clone" })
                .disabled(dialog.url.text.trim().is_empty() || dialog.adding.is_some())
                .on_press(|s: &mut State, _: &mut Tx| s.dialogs_clone())
                .build(look),
        );
    }
    dialog_shell(look, body, buttons, layer);
}

fn dialog_shell(look: Look, body: El, buttons: Vec<El>, layer: &mut Layer) {
    let spec = DialogSpec { key: ADD_PROJECT, title: "Add Project", description: None, width: 520.0, bar: false };
    dialog(look, spec, el().w_full().child(body), buttons, |s: &mut State, _: &mut Tx| s.dialogs.add_project = None, layer);
}
