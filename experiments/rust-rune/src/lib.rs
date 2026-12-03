//! Milagre's desktop UI in Rune. `logic` holds the rules ported from the TypeScript (lists, marks, PRs, usage,
//! prompts, diffs, keybindings, designs) and `data` the domain types, the [`data::DataSource`] trait and its
//! fixture. Neither depends on a UI framework.

pub mod data;
pub mod icons;
pub mod logic;
pub mod theme;
