//! `packages/shared/src/routine-flows.mjs` in Rust: the step types and limits, the tree edits (insert, remove, replace,
//! move), what each step can read, the checks a flow must pass to publish, the words steps and Runs are described in,
//! what a draft changes, and a Run's rows. The running side (fill a template, test an If, check an agent's output) is
//! the daemon's, ported here so the vectors in `routine-flows.test.mjs` run against the same rules.

mod check;
mod tree;
mod words;

pub use check::*;
pub use tree::*;
pub use words::*;

#[cfg(test)]
mod tests;
