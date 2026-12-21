//! Milagre's desktop UI in Rune. `logic` holds the rules ported from the TypeScript (lists, marks, PRs, usage,
//! prompts, diffs, keybindings, designs) and `data` the domain types, the [`data::DataSource`] trait and its
//! fixture. Neither depends on a UI framework.
//!
//! The UI: `app` (the window's state and spec), `memory` (the caches it gives back at rest), `theme` (DESIGN.md's
//! tokens and the rune-kit bridge), `icons` (every SVG under `assets/`), `ui` (Milagre's primitives), `workspace`
//! (the shell and its regions) and `snapshot` (the headless scenes). CONVENTIONS.md says where new code goes.

pub mod angelo;
pub mod app;
pub mod canvas;
pub mod data;
pub mod dialogs;
pub mod genui;
pub mod icons;
pub mod link;
#[cfg(feature = "live")]
pub mod live;
pub mod logic;
pub mod markdown;
pub mod memory;
pub mod notices;
pub mod onboarding;
pub mod palette;
pub mod platform;
pub mod pull_requests;
pub mod routines;
pub mod settings;
pub mod snapshot;
#[cfg(test)]
pub mod test_support;
pub mod theme;
pub mod ui;
pub mod updates;
pub mod workspace;
