//! The Chat column's transcript (WP-21 to WP-23): every message kind, the activity fold and tool rows, approvals and
//! questions, cards, dividers and images, in a virtual list that sticks to the bottom and pages back on request.
//!
//! | File | Holds |
//! | --- | --- |
//! | `build.rs` | Saved messages to rows, the [`Thread`] the column draws from, Subchat states |
//! | `summary.rs` | The words of a reply's activity: summary line, step titles, durations |
//! | `view.rs` | The virtual list: Show earlier, rows, reply and bubble actions, the running turn, notice |
//! | `fold.rs` | The activity fold, tool rows and the shimmer |
//! | `output.rs` | A tool row's details: code blocks and the diff |
//! | `approval.rs` | Approvals: inline on their tool row, or as the standalone card |
//! | `question.rs` | The agent's question over the composer |
//! | `question_memory.rs` | Choices on a pending question, kept while another Chat is open |
//! | `dispatch.rs` | Where a turn's dispatched agents sit among its steps |
//! | `signoff.rs` | The answer a short sign-off follows, and the live thought line |
//! | `live.rs` | The running turn and the run indicator |
//! | `dividers.rs` | The words and pieces of each divider |
//! | `cards.rs` | Dividers and cards |
//! | `images.rs` | Thumbnails, generated images and the lightbox |
//! | `tick.rs` | The running turn's clocks, painted each second without a rebuild |
//! | `state.rs` | [`ColumnState`], actions through the source, loading earlier pages |
//! | `scenes.rs` | Snapshot scenes: an open fold, the pill panels, the find bar |

pub mod approval;
pub mod build;
mod cards;
pub mod dispatch;
mod dividers;
mod fold;
pub mod images;
pub mod live;
pub mod load;
mod output;
pub mod question;
pub mod question_memory;
pub mod scenes;
pub mod signoff;
pub mod state;
pub mod summary;
pub mod tick;
mod view;

#[cfg(test)]
pub(crate) mod tests;

pub use build::{Card, DividerKind, DividerPart, Fold, Load, SubchatEntry, SubchatTone, Thread};
pub use state::ColumnState;
pub use view::{consistent, transcript};
