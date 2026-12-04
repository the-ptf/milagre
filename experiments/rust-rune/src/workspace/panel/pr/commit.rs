//! The "Commit and open PR" dialog (main's `GitActionsDialog.tsx`).

use rune::El;

use crate::app::State;
use crate::theme::Look;
use crate::ui::overlay::Layer;

/// The dialog's state while it is open.
#[derive(Debug, Default)]
pub struct CommitDialog {}

impl CommitDialog {
    pub fn land(&mut self) -> bool {
        false
    }

    pub fn loading(&self) -> bool {
        false
    }
}

/// The dialog, pushed onto the overlay layer while it is open.
pub fn dialog(s: &State, look: Look, layer: &mut Layer) -> Option<El> {
    let _ = (s, look, layer);
    None
}
