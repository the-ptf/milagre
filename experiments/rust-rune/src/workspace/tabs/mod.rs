//! Workspace tabs (Settings › Church): every Chat of a Worktree and the pages they open, as tabs along the top bar
//! where the Chat's title goes.
//!
//! - [`set`]: one Worktree's tabs and the rules for opening, closing and moving them (`workspace-tabs.ts`).

pub mod set;

#[cfg(test)]
mod set_tests;
