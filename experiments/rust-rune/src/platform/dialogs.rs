//! The native Open and folder panels Milagre shows (`project:choose-folder` and the composer's attachments), on
//! Rune's file dialogs. Each wraps [`rune::Tx`]'s call with the desktop's titles and filters and
//! hands the answer to a callback on the state. Background mode answers as a cancel without showing anything, as
//! Electron's quiet `dialog` does.

use std::path::{Path, PathBuf};

use rune::{FileDialogOptions, Tx};

use crate::app::State;

/// The image types the composer attaches.
pub const IMAGE_TYPES: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "heic"];

/// "Add Project": a folder.
pub fn choose_folder_options(start: Option<&Path>) -> FileDialogOptions {
    FileDialogOptions { title: "Add Project".into(), directory: start.map(Path::to_path_buf), ..FileDialogOptions::default() }
}

/// The composer's paperclip: any files.
pub fn attach_options() -> FileDialogOptions {
    FileDialogOptions { title: "Attach files".into(), ..FileDialogOptions::default() }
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

fn answered(result: rune::FileDialogResult) -> Option<PathBuf> {
    result.unwrap_or_else(|error| {
        eprintln!("file panel: {error}");
        None
    })
}
