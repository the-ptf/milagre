//! Dragging a Chat row (S-14, WP-49): onto the Pinned rows to pin it or move it among them, out of them to unpin
//! it, onto another Chat's row to link their Worktrees (`ChatRow.tsx`'s drag, `dropIntent` in `lib/chat-list.ts`).
//! A pinned row also drags from the keyboard: Space picks it up, Up and Down move it, Space drops it, Escape calls
//! it off, each step announced for screen readers.
//!
//! The pointer drag is Rune's in-app payload drag: each row is a source carrying a [`ChatDrag`] and a target that
//! reads where over it the pointer is.

use rune::{PayloadHover, PayloadHoverPhase};

use super::links::{LinkProblem, link_between};
use crate::app::State;
use crate::logic::lists::chats::pin_order_at;
use crate::logic::lists::order::{DropChat, DropIntent, DropZone, InvalidDrop, drop_intent, free_drop};

/// What a row's drag carries: its Chat's key.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ChatDrag {
    pub key: String,
}

/// The target key of the "Drop here to pin" zone a drag shows while nothing is pinned.
pub const PIN_ZONE: &str = "sidebar/pin-zone";

/// Where a drag is over: a row and the zone on it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DropTarget {
    pub key: String,
    pub zone: DropZone,
}

#[derive(Clone, Debug, PartialEq)]
pub struct DragState {
    pub key: String,
    pub keyboard: bool,
    pub target: Option<DropTarget>,
    /// The window y the pointer was last at, for a popover a drop opens.
    pub top: f32,
}

/// Runs a drag's hover `step`, building nothing when the row and zone it is over stay the same: the pointer's y is
/// for a drop's popover, which no view reads while the drag moves.
pub fn unless_moved(s: &mut State, tx: &mut rune::Tx, step: impl FnOnce(&mut State)) {
    let over = |s: &State| s.sidebar.drag.as_ref().map(|drag| drag.target.clone());
    let before = over(s);
    step(s);
    if over(s) == before {
        tx.live_only();
    }
}

/// The zone at `fraction` (0 top, 1 bottom) of a row: thirds when the row can be linked, halves otherwise.
pub fn zone_at(fraction: f32, linkable: bool) -> DropZone {
    if linkable {
        if fraction < 1.0 / 3.0 {
            DropZone::Before
        } else if fraction > 2.0 / 3.0 {
            DropZone::After
        } else {
            DropZone::On
        }
    } else if fraction < 0.5 {
        DropZone::Before
    } else {
        DropZone::After
    }
}

fn problem(invalid: InvalidDrop) -> LinkProblem {
    match invalid {
        InvalidDrop::SameWorktree => LinkProblem::SameWorktree,
        InvalidDrop::Linked => LinkProblem::Linked,
    }
}

impl State {
    fn sidebar_drop_chat(&self, key: &str) -> bool {
        self.sidebar.pin_of(key).is_some()
    }

    /// What dropping now does.
    pub fn sidebar_drop_intent(&self) -> DropIntent {
        let Some(drag) = &self.sidebar.drag else { return DropIntent::None };
        let Some(target) = &drag.target else { return DropIntent::None };
        if target.key == PIN_ZONE {
            let source = DropChat { pinned: self.sidebar_drop_chat(&drag.key), worktree: None };
            return drop_intent(source, None, DropZone::Before, false, false);
        }
        if target.key == drag.key {
            return DropIntent::None;
        }
        let (source_end, target_end) = (self.sidebar_link_end(&drag.key), self.sidebar_link_end(&target.key));
        if target.zone == DropZone::On && (source_end.is_none() || target_end.is_none()) {
            return DropIntent::None;
        }
        let linked = match (&source_end, &target_end) {
            (Some(a), Some(b)) => link_between(&self.sidebar.data.links, a, b).is_some(),
            _ => false,
        };
        let path = |end: &Option<crate::data::LinkEnd>| end.as_ref().and_then(|end| end.worktree_path.clone());
        let (source_path, target_path) = (path(&source_end), path(&target_end));
        let source = DropChat { pinned: self.sidebar_drop_chat(&drag.key), worktree: source_path.as_deref() };
        let onto = DropChat { pinned: self.sidebar_drop_chat(&target.key), worktree: target_path.as_deref() };
        let free = self.sidebar_free() && self.sidebar_free_stretch(&target.key, &drag.key).is_some();
        drop_intent(source, Some(onto), target.zone, linked, free)
    }

    /// `pinSlot`: the pin orders of the dragged Chat's scope other than its own, and its index among them.
    fn sidebar_pin_slot(&self) -> (Vec<f64>, usize) {
        let Some(drag) = &self.sidebar.drag else { return (Vec::new(), 0) };
        let orders = self.sidebar.pin_orders(&drag.key);
        let index = match &drag.target {
            Some(target) => match self.sidebar.pin_of(&target.key) {
                Some(order) => orders.iter().filter(|other| **other < order).count() + usize::from(target.zone == DropZone::After),
                None => orders.len(),
            },
            None => orders.len(),
        };
        (orders, index)
    }

    /// `describe`: what the drag announces for the current target.
    pub fn sidebar_describe_drop(&self) -> String {
        match self.sidebar_drop_intent() {
            DropIntent::Invalid(invalid) => problem(invalid).drop_hint().to_owned(),
            DropIntent::Link => {
                let target = self.sidebar.drag.as_ref().and_then(|drag| drag.target.as_ref());
                let label = target.and_then(|target| self.sidebar.row(&target.key)).map(|row| row.title.clone()).unwrap_or_default();
                format!("On {label}: create Link")
            }
            DropIntent::Pin | DropIntent::Reorder => {
                let (orders, index) = self.sidebar_pin_slot();
                format!("Pinned, position {} of {}", index + 1, orders.len() + 1)
            }
            DropIntent::Move => match self.sidebar_free_slot() {
                Some((list, index)) => format!("Chats, position {} of {}", index + 1, list.len() + 1),
                None => "No change".into(),
            },
            DropIntent::Unpin => "Chats: unpin".into(),
            DropIntent::None => "No change".into(),
        }
    }

    pub fn sidebar_begin_drag(&mut self, key: &str, keyboard: bool) {
        self.sidebar.menu = None;
        self.sidebar.drag = Some(DragState { key: key.to_owned(), keyboard, target: None, top: 0.0 });
        self.sidebar.gap = (!keyboard && self.sidebar_free() && self.sidebar.pin_of(key).is_none())
            .then(|| super::free::GapAt { dragged: key.to_owned(), at: None });
        if keyboard {
            let title = self.sidebar.row(key).map(|row| row.title.clone()).unwrap_or_default();
            self.sidebar.announcement = format!("Picked up {title}. Arrow keys move it, Space drops it, Escape cancels.");
        }
    }

    /// The pointer moved over a row during a drag.
    pub fn sidebar_drag_over(&mut self, key: &str, hover: &PayloadHover) {
        let linkable = self.sidebar_link_end(key).is_some();
        let gapped = self.sidebar.gap.is_some();
        let Some(drag) = self.sidebar.drag.as_mut() else { return };
        if hover.phase() == PayloadHoverPhase::Leave {
            if !gapped && drag.target.as_ref().is_some_and(|target| target.key == key) {
                drag.target = None;
            }
            return;
        }
        let Some(point) = hover.point() else { return };
        let fraction = if point.h > 0.0 { point.y / point.h } else { 0.5 };
        drag.top = point.window_y - point.y;
        drag.target = Some(DropTarget { key: key.to_owned(), zone: zone_at(fraction, linkable) });
        self.sidebar_sync_gap();
    }

    /// The pointer moved over the pin zone during a drag.
    pub fn sidebar_drag_over_zone(&mut self, hover: &PayloadHover) {
        let Some(drag) = self.sidebar.drag.as_mut() else { return };
        if hover.phase() == PayloadHoverPhase::Leave {
            if drag.target.as_ref().is_some_and(|target| target.key == PIN_ZONE) {
                drag.target = None;
            }
            return;
        }
        drag.target = Some(DropTarget { key: PIN_ZONE.to_owned(), zone: DropZone::Before });
    }

    /// The drag was released on the pin zone: it pins the Chat.
    pub fn sidebar_drop_on_zone(&mut self) {
        let Some(drag) = self.sidebar.drag.as_mut() else { return };
        drag.target = Some(DropTarget { key: PIN_ZONE.to_owned(), zone: DropZone::Before });
        self.sidebar_end_drag();
    }

    /// The drag was released over a row: the target is where it landed, since the runtime ends the hover first.
    pub fn sidebar_drop_on(&mut self, key: &str, point: &rune::PointerEvent) {
        let linkable = self.sidebar_link_end(key).is_some();
        let Some(drag) = self.sidebar.drag.as_mut() else { return };
        let fraction = if point.h > 0.0 { point.y / point.h } else { 0.5 };
        drag.top = point.window_y - point.y;
        drag.target = Some(DropTarget { key: key.to_owned(), zone: zone_at(fraction, linkable) });
        self.sidebar_end_drag();
    }

    /// Calls the drag off: nothing changes.
    pub fn sidebar_cancel_drag(&mut self) {
        if self.sidebar.gap.take().is_some() {
            self.sidebar.refresh();
        }
        if let Some(drag) = self.sidebar.drag.take()
            && drag.keyboard
        {
            self.sidebar.announcement = "Cancelled".into();
        }
    }

    /// The drag ends here: a drop pins, reorders, unpins or opens the Create Link popover.
    pub fn sidebar_end_drag(&mut self) {
        let intent = self.sidebar_drop_intent();
        let (orders, index) = self.sidebar_pin_slot();
        let described = self.sidebar_describe_drop();
        let slot = self.sidebar_free_slot();
        if self.sidebar.gap.take().is_some() {
            self.sidebar.refresh();
        }
        let Some(drag) = self.sidebar.drag.take() else { return };
        if drag.keyboard {
            self.sidebar.announcement = match intent {
                DropIntent::Invalid(invalid) => problem(invalid).drop_hint().to_owned(),
                DropIntent::None => "Dropped, nothing changed".into(),
                DropIntent::Link => String::new(),
                _ => format!("Dropped. {described}"),
            };
        }
        match intent {
            DropIntent::Pin | DropIntent::Reorder => self.sidebar_pin_at(&drag.key, Some(pin_order_at(&orders, index))),
            DropIntent::Unpin => self.sidebar_pin_at(&drag.key, None),
            DropIntent::Move => {
                if let Some((list, index)) = slot {
                    if self.sidebar.pin_of(&drag.key).is_some() {
                        self.sidebar_pin_at(&drag.key, None);
                    }
                    self.sidebar_place_chats(free_drop(&list, index, &drag.key));
                }
            }
            DropIntent::Link => {
                if let Some(target) = &drag.target {
                    self.sidebar_ask_link(&drag.key, &target.key, drag.top);
                }
            }
            DropIntent::None | DropIntent::Invalid(_) => {}
        }
    }

    /// `slots`: every place the keyboard can move a pinned Chat to, top to bottom: before each other pinned row of
    /// its scope (and on it, when it can be linked), then after the last.
    fn sidebar_slots(&self, key: &str) -> Vec<DropTarget> {
        let Some((scope, _)) = self.sidebar.data.locate(key) else { return Vec::new() };
        let linkable = self.sidebar_scope_linkable(scope);
        let pins: Vec<String> = self
            .sidebar
            .lists
            .entries
            .iter()
            .filter_map(|entry| entry.row())
            .filter(|row| row.pinned && row.scope == scope && row.key != key)
            .map(|row| row.key.clone())
            .collect();
        let mut out = Vec::new();
        for pin in &pins {
            out.push(DropTarget { key: pin.clone(), zone: DropZone::Before });
            if linkable {
                out.push(DropTarget { key: pin.clone(), zone: DropZone::On });
            }
        }
        if let Some(last) = pins.last() {
            out.push(DropTarget { key: last.clone(), zone: DropZone::After });
        }
        if self.sidebar_free() {
            let rest: Vec<String> = self
                .sidebar
                .lists
                .entries
                .iter()
                .filter_map(|entry| match entry {
                    super::list::Entry::Chat { row, depth: 0, .. } if !row.pinned && row.scope == scope && row.key != key => {
                        Some(row.key.clone())
                    }
                    _ => None,
                })
                .collect();
            for chat in &rest {
                out.push(DropTarget { key: chat.clone(), zone: DropZone::Before });
                if linkable {
                    out.push(DropTarget { key: chat.clone(), zone: DropZone::On });
                }
            }
            if let Some(last) = rest.last() {
                out.push(DropTarget { key: last.clone(), zone: DropZone::After });
            }
        }
        out
    }

    /// The keyboard drag's keys on a row: Space picks a pinned row up and drops it, Up and Down move it, Escape
    /// cancels. Returns whether the key was the drag's.
    pub fn sidebar_drag_key(&mut self, key: &str, event: &rune::KeyEvent) -> bool {
        use rune::Key;
        let space = matches!(&event.key, Key::Text(t) if t == " ") && !event.mods.cmd;
        let Some(drag) = self.sidebar.drag.clone() else {
            if space && (self.sidebar.pin_of(key).is_some() || self.sidebar_free()) {
                self.sidebar_begin_drag(key, true);
                return true;
            }
            return false;
        };
        if !drag.keyboard {
            return false;
        }
        match event.key {
            Key::Up | Key::Down => {
                let all = self.sidebar_slots(&drag.key);
                if !all.is_empty() {
                    let step: isize = if event.key == Key::Down { 1 } else { -1 };
                    let next = match all.iter().position(|slot| Some(slot) == drag.target.as_ref()) {
                        None if step > 0 => 0,
                        None => all.len() - 1,
                        Some(at) => at.saturating_add_signed(step).min(all.len() - 1),
                    };
                    if let Some(state) = self.sidebar.drag.as_mut() {
                        state.target = Some(all[next].clone());
                    }
                    self.sidebar.announcement = self.sidebar_describe_drop();
                }
            }
            Key::Escape => self.sidebar_cancel_drag(),
            _ if space => self.sidebar_end_drag(),
            _ => return false,
        }
        true
    }
}
