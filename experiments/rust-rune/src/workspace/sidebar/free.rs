//! Free Chat order (`freeRank`, `freeDrop`, `useChatListDrag`'s `move`): a drag in List, By Project or Tree puts a
//! Chat where it lands and leaves the pins if it was one. This device keeps a rank for every Chat it moved
//! (`milagre.chatFreeOrder`); the rest rank by when they began. While a pointer drag is over a place it can take, the
//! dragged row closes its own place and a gap opens there, so the rows it passes slide aside at once.

use super::drag::DropTarget;
use super::list::{Entry, GAP};
use crate::app::State;
use crate::logic::lists::order::{ChatOrder, DropZone, free_rank};

/// A drag that opens a gap: the Chat in the air and the place it would land.
#[derive(Clone, Debug, PartialEq)]
pub struct GapAt {
    pub dragged: String,
    pub at: Option<DropTarget>,
}

/// Opens the gap next to `at`'s row in `entries`, after that row's open Subchats when it lands below it.
pub fn open_gap(entries: &mut Vec<Entry>, gap: &GapAt) {
    let Some(at) = &gap.at else { return };
    let Some(row) = entries.iter().position(|entry| matches!(entry, Entry::Chat { row, depth: 0, .. } if row.key == at.key)) else {
        return;
    };
    let mut slot = row;
    if at.zone == DropZone::After {
        slot += 1;
        while matches!(entries.get(slot), Some(Entry::Chat { depth, .. }) if *depth > 0) {
            slot += 1;
        }
    }
    entries.insert(slot, Entry::Gap);
}

impl State {
    pub fn sidebar_free(&self) -> bool {
        self.sidebar.prefs.order == ChatOrder::Free
    }

    /// The unpinned Chats of the stretch of list `key` sits in, other than `key`, in the order shown, with their ranks.
    /// A heading or the Pinned rows end a stretch.
    pub fn sidebar_free_stretch(&self, key: &str, dragged: &str) -> Option<Vec<(String, f64)>> {
        let entries = &self.sidebar.lists.entries;
        let at = entries.iter().position(|entry| matches!(entry, Entry::Chat { row, depth: 0, .. } if row.key == key))?;
        let breaks = |entry: &Entry| matches!(entry, Entry::Group(_) | Entry::PinnedLabel | Entry::PinnedGap);
        let from = entries[..at].iter().rposition(breaks).map_or(0, |at| at + 1);
        let to = entries[at..].iter().position(breaks).map_or(entries.len(), |end| at + end);
        let now = self.sidebar_clock();
        Some(
            entries[from..to]
                .iter()
                .filter_map(|entry| match entry {
                    Entry::Chat { row, depth: 0, .. } if !row.pinned && row.key != dragged => {
                        Some((row.key.clone(), free_rank(&self.sidebar.prefs.free, &row.key, row.first_at, row.last_at, now)))
                    }
                    _ => None,
                })
                .collect(),
        )
    }

    /// `freeSlot`: the ranks beside the dragged Chat's drop and the index it takes among them.
    pub fn sidebar_free_slot(&self) -> Option<(Vec<(String, f64)>, usize)> {
        let drag = self.sidebar.drag.as_ref()?;
        let target = drag.target.as_ref()?;
        let list = self.sidebar_free_stretch(&target.key, &drag.key)?;
        let at = list.iter().position(|(key, _)| *key == target.key)?;
        Some((list, at + usize::from(target.zone == DropZone::After)))
    }

    /// Saves the ranks a drop gave and draws the list again.
    pub fn sidebar_place_chats(&mut self, ranks: Vec<(String, f64)>) {
        if ranks.is_empty() {
            return;
        }
        self.sidebar.prefs.free.extend(ranks);
        self.sidebar_keep();
        self.sidebar.refresh();
    }

    /// Opens or closes the gap to match what dropping now would do.
    pub fn sidebar_sync_gap(&mut self) {
        let Some(gap) = self.sidebar.gap.clone() else { return };
        let at = match (self.sidebar_drop_intent(), self.sidebar.drag.as_ref().and_then(|drag| drag.target.clone())) {
            (crate::logic::lists::order::DropIntent::Move, Some(target)) => Some(target),
            _ => None,
        };
        if at != gap.at {
            self.sidebar.gap = Some(GapAt { at, ..gap });
            self.sidebar.refresh();
        }
    }
}

/// The gap's element: the room a row takes, which takes the drag's hover and drop as it was before it opened.
pub fn gap_row(s: &State, look: crate::theme::Look) -> rune::El {
    let _ = look;
    rune::el()
        .key(GAP)
        .w_full()
        .h(super::row::row_pitch())
        .accepts_payload(|_: &State, payload: &rune::DragPayload| payload.downcast_ref::<super::drag::ChatDrag>().is_some())
        .on_payload_hover(|_: &mut State, _: &rune::PayloadHover, tx: &mut rune::Tx| tx.live_only())
        .on_payload_drop_as::<State, super::drag::ChatDrag>(|s: &mut State, _: &super::drag::ChatDrag, _, _| s.sidebar_end_drag())
        .a11y_hidden()
        .opacity(if s.sidebar.gap.is_some() { 1.0 } else { 0.0 })
}
