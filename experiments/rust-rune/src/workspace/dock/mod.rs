//! The dock (WP-29): the side panels beside the Chat, as `panel-width.ts` and `dock-area.ts` place them.
//!
//! - Each panel kind has its own width rule and one saved width, kept under `milagre.panelWidth.<panel>` in a
//!   JSON file; a drag on its edge sets it, a double press resets it to the default.
//! - The Chat keeps [`MIN_CHAT_WIDTH`]: panels give up width, never below their minimum, when the window is
//!   too narrow for them.
//! - Opening a third panel closes the oldest while the Chat would get less than its minimum
//!   (`panelsToClose`); two panels always fit what they can.
//! - From the right: Changes, Simulator, Browser, then Artifacts.
//!
//! [`cards`] draws it as the desktop does, floating cards right of the Chat; [`view`] draws it on rune-kit's
//! `SplitPane`, one split per open panel, for the gallery.

pub mod cards;
mod view;

#[cfg(test)]
mod tests;

use std::collections::BTreeMap;
use std::path::PathBuf;

pub use cards::{CARD_GAP, cards};
pub use view::{DIVIDER, DockAccess, toggles, view};

/// The narrowest the Chat column gets while panels are open.
pub const MIN_CHAT_WIDTH: f32 = 420.0;

/// A panel kind's widths.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct WidthRule {
    pub min: f32,
    pub default: f32,
    pub max: f32,
}

impl WidthRule {
    pub fn clamp(self, width: f32) -> f32 {
        width.clamp(self.min, self.max).round()
    }
}

/// A panel that docks beside the Chat.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum PanelKind {
    Artifacts,
    Browser,
    Simulator,
    Changes,
}

impl PanelKind {
    /// Left to right, as they dock.
    pub const ALL: [PanelKind; 4] = [PanelKind::Artifacts, PanelKind::Browser, PanelKind::Simulator, PanelKind::Changes];

    pub fn rule(self) -> WidthRule {
        match self {
            PanelKind::Changes => WidthRule { min: 280.0, default: 320.0, max: 640.0 },
            PanelKind::Simulator => WidthRule { min: 320.0, default: 400.0, max: 800.0 },
            PanelKind::Browser => WidthRule { min: 360.0, default: 440.0, max: 1400.0 },
            PanelKind::Artifacts => WidthRule { min: 440.0, default: 560.0, max: 1400.0 },
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            PanelKind::Changes => "changes",
            PanelKind::Simulator => "simulator",
            PanelKind::Browser => "browser",
            PanelKind::Artifacts => "artifacts",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            PanelKind::Changes => "Changes",
            PanelKind::Simulator => "Simulator",
            PanelKind::Browser => "Browser",
            PanelKind::Artifacts => "Artifact",
        }
    }

    /// Where its saved width lives: the desktop's `localStorage` key.
    pub fn storage_key(self) -> String {
        format!("milagre.panelWidth.{}", self.name())
    }
}

/// The tabs of the Changes slot's header.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum DockTab {
    #[default]
    Details,
    Changes,
    PullRequest,
    Designs,
}

impl DockTab {
    pub const ALL: [DockTab; 4] = [DockTab::Details, DockTab::Changes, DockTab::PullRequest, DockTab::Designs];

    pub fn label(self) -> &'static str {
        match self {
            DockTab::Details => "Details",
            DockTab::Changes => "Changes",
            DockTab::PullRequest => "PR",
            DockTab::Designs => "Designs",
        }
    }
}

/// Which panels are open, when each opened, and their widths.
#[derive(Clone, Debug, Default)]
pub struct Dock {
    open: Vec<(PanelKind, u64)>,
    opening: u64,
    saved: BTreeMap<PanelKind, f32>,
    pub tab: DockTab,
    store: Option<PathBuf>,
}

/// The panels `panelsToClose` closes to make room: the oldest first, while more than two are open and the Chat
/// would get less than [`MIN_CHAT_WIDTH`] of `room`.
pub fn panels_to_close(open: &[(PanelKind, f32, u64)], room: f32) -> Vec<PanelKind> {
    let mut left: Vec<_> = open.to_vec();
    left.sort_by_key(|(_, _, at)| *at);
    let mut closing = Vec::new();
    while left.len() > 2 && room - left.iter().map(|(_, w, _)| w).sum::<f32>() < MIN_CHAT_WIDTH {
        closing.push(left.remove(0).0);
    }
    closing
}

impl Dock {
    /// A dock whose widths persist in `store` (a JSON object of `localStorage` keys), or only in memory.
    pub fn new(store: Option<PathBuf>) -> Dock {
        let mut dock = Dock { store, ..Dock::default() };
        let saved: BTreeMap<String, f32> = dock
            .store
            .as_ref()
            .and_then(|path| std::fs::read(path).ok())
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        for kind in PanelKind::ALL {
            if let Some(width) = saved.get(&kind.storage_key()).filter(|w| w.is_finite() && **w > 0.0) {
                dock.saved.insert(kind, kind.rule().clamp(*width));
            }
        }
        dock
    }

    pub fn is_open(&self, kind: PanelKind) -> bool {
        self.open.iter().any(|(open, _)| *open == kind)
    }

    /// The open panels, left to right.
    pub fn open_panels(&self) -> Vec<PanelKind> {
        PanelKind::ALL.into_iter().filter(|kind| self.is_open(*kind)).collect()
    }

    /// The width `kind` keeps when there is room for it.
    pub fn saved_width(&self, kind: PanelKind) -> f32 {
        self.saved.get(&kind).copied().unwrap_or(kind.rule().default)
    }

    /// Opens `kind` in a dock area `room` wide, closing what `panelsToClose` says; returns those.
    pub fn open(&mut self, kind: PanelKind, room: f32) -> Vec<PanelKind> {
        if !self.is_open(kind) {
            self.opening += 1;
            self.open.push((kind, self.opening));
        }
        self.make_room(room)
    }

    pub fn close(&mut self, kind: PanelKind) {
        self.open.retain(|(open, _)| *open != kind);
    }

    /// A panel toggle's press.
    pub fn toggle(&mut self, kind: PanelKind, room: f32) {
        if self.is_open(kind) {
            self.close(kind);
        } else {
            self.open(kind, room);
        }
    }

    /// Closes the panels a `room`-wide dock area can't hold with the Chat; call it as the window resizes.
    pub fn make_room(&mut self, room: f32) -> Vec<PanelKind> {
        let open: Vec<_> = self.open.iter().map(|(kind, at)| (*kind, self.saved_width(*kind), *at)).collect();
        let closing = panels_to_close(&open, room);
        self.open.retain(|(kind, _)| !closing.contains(kind));
        closing
    }

    /// Each open panel's width in a `room`-wide dock area, left to right: its saved width, given up from the left
    /// down to each minimum while the Chat would get less than [`MIN_CHAT_WIDTH`].
    pub fn widths(&self, room: f32) -> Vec<(PanelKind, f32)> {
        let mut widths: Vec<_> = self.open_panels().into_iter().map(|kind| (kind, self.saved_width(kind))).collect();
        let mut over = widths.iter().map(|(_, w)| w).sum::<f32>() - (room - MIN_CHAT_WIDTH);
        for (kind, width) in &mut widths {
            if over <= 0.0 {
                break;
            }
            let give = (*width - kind.rule().min).min(over).max(0.0);
            *width -= give;
            over -= give;
        }
        widths
    }

    /// The Chat column's width in a `room`-wide dock area.
    pub fn chat_width(&self, room: f32) -> f32 {
        room - self.widths(room).iter().map(|(_, w)| w).sum::<f32>()
    }

    /// Sets and saves `kind`'s width, clamped to its rule.
    pub fn set_width(&mut self, kind: PanelKind, width: f32) {
        let width = kind.rule().clamp(width);
        if self.saved.insert(kind, width) != Some(width) {
            self.persist();
        }
    }

    /// The edge's double press: back to the default width.
    pub fn reset_width(&mut self, kind: PanelKind) {
        self.set_width(kind, kind.rule().default);
    }

    fn persist(&self) {
        let Some(path) = &self.store else { return };
        let map: BTreeMap<String, f32> = self.saved.iter().map(|(kind, width)| (kind.storage_key(), *width)).collect();
        if let Ok(json) = serde_json::to_vec_pretty(&map) {
            if let Some(dir) = path.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            let _ = std::fs::write(path, json);
        }
    }
}
