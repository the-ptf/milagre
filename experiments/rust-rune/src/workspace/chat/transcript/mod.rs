//! The Chat column's transcript (WP-21 to WP-23): every message kind, the activity fold and tool rows, approvals and
//! questions, cards, dividers and images, in a virtual list that sticks to the bottom and pages back on request.
//!
//! | File | Holds |
//! | --- | --- |
//! | `build.rs` | Saved messages to rows, the [`Thread`] the column draws from, Subchat states |
//! | `summary.rs` | The words of a reply's activity: summary line, step titles, durations |
//! | `view.rs` | The virtual list: Show earlier, rows, live turn, notice |
//! | `fold.rs` | The activity fold, tool rows, details, diffs and the shimmer |
//! | `live.rs` | The running turn: approvals, questions, the Working line |
//! | `cards.rs` | Dividers and cards |
//! | `images.rs` | Thumbnails, generated images and the lightbox |
//! | `state.rs` | [`ColumnState`], actions through the source, loading earlier pages |

pub mod build;
mod cards;
mod fold;
pub mod images;
pub mod live;
pub mod state;
pub mod summary;
mod view;

#[cfg(test)]
pub(crate) mod tests;

pub use build::{Card, DividerKind, Fold, SubchatEntry, SubchatTone, Thread};
pub use state::ColumnState;
pub use view::{consistent, transcript};
