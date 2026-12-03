//! The native Open, Save and folder panels Milagre shows (`project:choose-folder`, the composer's attachments,
//! `image:save`), on Rune's file dialogs. Each wraps [`rune::Tx`]'s call with the desktop's titles and filters and
//! hands the answer to a callback on the state. Background mode answers as a cancel without showing anything, as
//! Electron's quiet `dialog` does.

use std::path::{Path, PathBuf};

use rune::{FileDialogOptions, Tx};

use crate::app::State;

/// The image types the composer attaches and `image:save` writes.
pub const IMAGE_TYPES: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "heic"];

/// "Add Project": a folder.
pub fn choose_folder_options(start: Option<&Path>) -> FileDialogOptions {
    FileDialogOptions { title: "Add Project".into(), directory: start.map(Path::to_path_buf), ..FileDialogOptions::default() }
}

/// The composer's paperclip: any files.
pub fn attach_options() -> FileDialogOptions {
    FileDialogOptions { title: "Attach files".into(), ..FileDialogOptions::default() }
}

/// "Save Image…": the image's own name in Downloads, keeping its type.
pub fn save_image_options(file: &Path, name: Option<&str>) -> FileDialogOptions {
    let file_name = name.map(str::to_string).or_else(|| file.file_name().map(|n| n.to_string_lossy().into_owned()));
    let extension = file.extension().map(|e| e.to_string_lossy().to_ascii_lowercase());
    let downloads = std::env::var_os("HOME").map(|home| PathBuf::from(home).join("Downloads"));
    let options = FileDialogOptions { title: "Save Image".into(), directory: downloads, file_name, ..FileDialogOptions::default() };
    match extension.as_deref() {
        Some(ext) if IMAGE_TYPES.contains(&ext) => options.filter("Image", &[ext]),
        _ => options,
    }
}

/// Shows the folder panel; `then` gets the folder, or `None` on cancel (and on any error, which it also logs).
pub fn choose_folder(tx: &mut Tx, start: Option<&Path>, then: fn(&mut State, Option<PathBuf>, &mut Tx)) {
    if super::background() {
        return;
    }
    tx.open_folder(choose_folder_options(start), move |s: &mut State, result, tx| then(s, answered(result), tx));
}

/// Shows the Open panel for attachments, several at once.
pub fn attach_files(tx: &mut Tx, then: fn(&mut State, Vec<PathBuf>, &mut Tx)) {
    if super::background() {
        return;
    }
    tx.open_files(attach_options(), move |s: &mut State, result, tx| {
        let files = result.unwrap_or_else(|error| {
            eprintln!("open panel: {error}");
            None
        });
        then(s, files.unwrap_or_default(), tx)
    });
}

/// `image:save`: asks where, then copies the file there.
pub fn save_image(tx: &mut Tx, file: &Path, name: Option<&str>) {
    if super::background() {
        return;
    }
    let source = file.to_path_buf();
    tx.save_file(save_image_options(file, name), move |_: &mut State, result, _| {
        if let Some(dest) = answered(result)
            && let Err(error) = std::fs::copy(&source, &dest)
        {
            eprintln!("save image: {error}");
        }
    });
}

fn answered(result: rune::FileDialogResult) -> Option<PathBuf> {
    result.unwrap_or_else(|error| {
        eprintln!("file panel: {error}");
        None
    })
}
