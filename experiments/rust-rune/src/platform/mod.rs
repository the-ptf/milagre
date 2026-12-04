//! What the Electron main process does for the window, on Rune: the menu bar ([`menu`]), the keymap ([`keys`])
//! and the commands both run ([`commands`]), notifications and the Dock badge ([`notify`]), the clipboard
//! ([`clipboard`]), the file panels ([`dialogs`]), the editor, Finder and Terminal openers ([`openers`]),
//! `milagre://` links ([`deep_link`]), the window's frame across launches ([`window_state`]) and app updates
//! ([`updates`]).
//!
//! `MILAGRE_BACKGROUND=1` runs the app as Electron's background mode does: no Dock icon, no window in front, and no
//! notification, badge, panel or spawned app ([`background`]).

pub mod actions;
pub mod audio;
pub mod clipboard;
pub mod commands;
pub mod deep_link;
pub mod dialogs;
pub mod keys;
pub mod launch;
pub mod menu;
pub mod notify;
pub mod openers;
pub mod speech;
pub mod updates;
pub mod video;
pub mod webview;
pub mod window_state;

use std::path::{Path, PathBuf};

use commands::Command;
use keys::Keymap;
use notify::Notifier;
use updates::UpdateMachine;
use window_state::WindowStateFile;

/// The host's part of the window's state.
#[derive(Debug, Default)]
pub struct Host {
    pub keymap: Keymap,
    pub notifier: Notifier,
    pub updates: UpdateMachine,
    /// Commands run before the surface that answers them is drawn, oldest first.
    pub pending: Vec<Command>,
    /// Why the last link that came in opened nothing.
    pub link_error: Option<String>,
    /// Where the window's frame is saved; `None` in headless runs and tests.
    pub window_file: Option<WindowStateFile>,
    /// The window's frame as last placed.
    pub placement: Option<rune::WindowPlacement>,
    /// Folders chosen with Add Project, for the data source to add.
    pub project_folders: Vec<PathBuf>,
}

impl Host {
    /// Takes the commands waiting for a surface.
    pub fn take_pending(&mut self) -> Vec<Command> {
        std::mem::take(&mut self.pending)
    }
}

/// `MILAGRE_BACKGROUND` is `1`, `true` or `yes`.
pub fn background() -> bool {
    std::env::var("MILAGRE_BACKGROUND").is_ok_and(|value| background_value(&value))
}

/// Whether a `MILAGRE_BACKGROUND` value turns background mode on, as `/^(1|true|yes)$/i`.
pub fn background_value(value: &str) -> bool {
    ["1", "true", "yes"].iter().any(|on| value.trim().eq_ignore_ascii_case(on))
}

/// Where this app keeps its own files: `MILAGRE_RUNE_STATE_DIR`, else `~/Library/Application Support/Milagre Rune`.
/// Never Milagre's own profile.
pub fn state_dir() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("MILAGRE_RUNE_STATE_DIR") {
        return Some(PathBuf::from(dir));
    }
    let home = std::env::var_os("HOME")?;
    Some(PathBuf::from(home).join("Library/Application Support/Milagre Rune"))
}

/// Writes `value` to `path` whole: a sibling file first, then a rename over it.
pub fn write_json(path: &Path, value: &serde_json::Value) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut temp = path.as_os_str().to_owned();
    temp.push(".tmp");
    let temp = PathBuf::from(temp);
    std::fs::write(&temp, format!("{value:#}\n"))?;
    std::fs::rename(&temp, path)
}

/// The main window's handle, for what only a window can do (the Dock badge).
pub mod window {
    use std::cell::RefCell;

    thread_local! {
        static MAIN: RefCell<Option<rune::WindowHandle>> = const { RefCell::new(None) };
    }

    /// Keeps `window` as the main window, on the UI thread.
    pub fn set(window: &rune::WindowHandle) {
        MAIN.with(|main| *main.borrow_mut() = Some(window.clone()));
    }

    /// Runs `f` with the main window, when one is open on this thread.
    pub fn with(f: impl FnOnce(&rune::WindowHandle)) {
        MAIN.with(|main| {
            if let Some(window) = main.borrow().as_ref() {
                f(window);
            }
        });
    }
}

#[cfg(test)]
mod tests;
