//! Workspace tabs (Settings › Church): every Chat of a Worktree and the pages they open, as tabs along the top bar
//! where the Chat's title goes (`WorkspaceTabStrip`).
//!
//! - [`set`]: one Worktree's tabs and the rules for opening, closing and moving them (`workspace-tabs.ts`).
//! - [`workspace`]: which tab set a Chat belongs to.
//! - [`sync`]: the sets following the Chats and pages, and the panels following the tab in front.
//! - [`actions`]: what pressing, closing and moving a tab does; [`keys`] ⌘1 to ⌘9.
//! - [`view`]: the strip; [`card`] its hover card, menus and the close dialog; [`new_tab`] the New tab page.
//!
//! The sets persist as main's `milagre.workspaceTabs`: the 40 most recently used, a set per Worktree.

pub mod actions;
pub mod card;
pub mod keys;
pub mod new_tab;
pub mod set;
pub mod stage;
pub mod sync;
pub mod view;
pub mod workspace;

pub mod scenes;
#[cfg(test)]
mod set_tests;
#[cfg(test)]
mod tests;

use std::cell::{Cell, RefCell};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::rc::Rc;

use serde_json::{Value, json};

use set::{Tab, TabSet};
use workspace::Workspace;

/// The file the sets persist in, under the state folder.
pub const FILE_NAME: &str = "workspace-tabs.json";
/// The `localStorage` key main saves the sets under.
pub const STORAGE_KEY: &str = "milagre.workspaceTabs";
/// How many Worktrees' sets a device keeps.
pub const KEPT_SETS: usize = 40;
/// How long a change waits before the sets are written (`SAVE_DELAY`).
pub const SAVE_DELAY: f64 = 0.3;
/// The strip's tablist label.
pub const WORKSPACE_TABS_LABEL: &str = "Workspace tabs";
pub const NEW_TAB_LABEL: &str = "New tab";
pub const MAIN_CHAT_CLOSE_TITLE: &str = "Close the main Chat?";
pub const RUNNING_CHAT_CLOSE_TITLE: &str = "Close a running Chat?";

/// What closing a main or running Chat's tab asks first.
pub fn main_chat_close_message(title: &str) -> String {
    format!("“{title}” started this Worktree. Closing its tab keeps the Chat in the sidebar, where you can open it again.")
}

pub fn running_chat_close_message(title: &str) -> String {
    format!("“{title}” is still working. Closing its tab stops it and moves it to Done, where Reopen brings it back.")
}

/// A Chat tab whose close waits on the dialog.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Confirm {
    pub tab: String,
    pub chat: String,
    pub title: String,
    pub running: bool,
}

/// A tab being dragged along the strip.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Drag {
    pub tab: String,
    pub moved: bool,
}

/// Every Worktree's tab set, the one the window shows, and the strip's own state.
#[derive(Default)]
pub struct Tabs {
    sets: HashMap<String, (TabSet, f64)>,
    store: Option<PathBuf>,
    dirty: Option<f64>,
    /// The sets whose pages have been read once: pages there before that open quietly.
    settled: HashSet<String>,
    /// The tab set of the open Chat, as the last sync read it.
    pub current: Option<Workspace>,
    /// The open Chat the last sync followed.
    pub(crate) followed: Option<String>,
    /// The tab in front the panels last followed, and what they opened for it.
    pub(crate) staged: Option<String>,
    pub confirm: Option<Confirm>,
    pub drag: Option<Drag>,
    /// The tab whose hover card waits to open.
    pub hovered: Option<String>,
    /// The strip's tabs run past its width: All tabs shows.
    pub overflow: bool,
    /// The New tab page's highlighted launch.
    pub launch: usize,
    next_new: u64,
    pub(crate) offset: Rc<Cell<f32>>,
    /// The tabs' rects from their last layout, for drags: written by layout, read by handlers only.
    pub(crate) rects: RefCell<HashMap<String, [f32; 4]>>,
}

impl Tabs {
    /// Reads the sets saved in `store`.
    pub fn load(store: Option<PathBuf>) -> Tabs {
        let saved = store
            .as_ref()
            .and_then(|path| std::fs::read(path).ok())
            .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
            .and_then(|value| value.get(STORAGE_KEY).and_then(Value::as_str).map(str::to_owned))
            .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
            .unwrap_or_default();
        let sets = set::parse(&saved).into_iter().map(|(key, set, at)| (key, (set, at))).collect();
        Tabs { sets, store, ..Tabs::default() }
    }

    /// The set kept under `key`, empty when there is none.
    pub fn set(&self, key: &str) -> TabSet {
        self.sets.get(key).map(|(set, _)| set.clone()).unwrap_or_default()
    }

    /// The open Chat's set.
    pub fn shown(&self) -> Option<&TabSet> {
        self.current.as_ref().and_then(|ws| self.sets.get(&ws.key)).map(|(set, _)| set)
    }

    /// Keeps `set` under `key` when it changed, used `at` (ms) and saved after [`SAVE_DELAY`] from `clock`.
    pub fn put(&mut self, key: &str, set: TabSet, at: f64, clock: f64) {
        if self.sets.get(key).is_some_and(|(kept, _)| *kept == set) {
            return;
        }
        self.sets.insert(key.to_owned(), (set, at));
        self.dirty.get_or_insert(clock);
    }

    pub fn settle(&mut self, key: &str) -> bool {
        self.settled.insert(key.to_owned())
    }

    pub fn is_settled(&self, key: &str) -> bool {
        self.settled.contains(key)
    }

    /// A fresh New tab.
    pub fn new_tab(&mut self) -> Tab {
        self.next_new += 1;
        Tab::New { id: format!("t{}", self.next_new) }
    }

    /// Writes the sets once their change is [`SAVE_DELAY`] old; true when it wrote.
    pub fn save_due(&mut self, clock: f64) -> bool {
        if self.dirty.is_none_or(|since| clock - since < SAVE_DELAY) {
            return false;
        }
        self.dirty = None;
        let Some(path) = &self.store else { return false };
        let stored = set::prune(self.sets.iter().map(|(key, (set, at))| (key.clone(), set.clone(), *at)).collect(), KEPT_SETS);
        let mut map = std::fs::read(path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
            .filter(Value::is_object)
            .unwrap_or_else(|| json!({}));
        map[STORAGE_KEY] = Value::String(set::to_json(&stored).to_string());
        if let Err(error) = crate::platform::write_json(path, &map) {
            eprintln!("workspace tabs: {error}");
        }
        true
    }

    /// A change is [`SAVE_DELAY`] old at `clock`.
    pub fn due(&self, clock: f64) -> bool {
        self.dirty.is_some_and(|since| clock - since >= SAVE_DELAY)
    }

    pub fn pending_save(&self) -> bool {
        self.dirty.is_some()
    }
}
