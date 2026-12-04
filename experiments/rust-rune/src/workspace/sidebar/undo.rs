//! The sidebar's undo book: Done, Reopen, Pin, Unpin, Delete and the Links it makes, each recorded with how to take
//! it back, the toast that names the latest step, and ⌘Z / ⇧⌘Z over the last 50 (`lib/undo-history.ts`,
//! `SidebarToast.tsx`; the history itself is `logic::lists::undo_history`).
//!
//! The history's closures take no context, so each one only queues an [`Op`]; the sidebar applies the queue right
//! after the history call returns, without recording it again. Its clock is the window's, in milliseconds, set by
//! every handler that touches the book.

use std::cell::{Cell, RefCell};
use std::rc::Rc;

use rune::{El, col, el, row, text};

use crate::data::CanvasLink;
use crate::icons::{self, IconSize};
use crate::logic::lists::undo_history::{ToastButton, ToastKind, UndoAction, UndoHistory};
use crate::theme::metrics::{CONTROL_XS, RADIUS_CARD, RADIUS_CHIP};
use crate::theme::typography::{REGULAR, TEXT_12, TEXT_13, weight};
use crate::theme::{Look, elevation};

/// How long the toast stays (`TOAST_MS`).
pub const TOAST_SECS: f64 = 6.0;
/// How long a deletion can be taken back (`DELETE_UNDO_MS`).
pub const DELETE_UNDO_MS: i64 = 6000;
/// The toast's clearance from the sidebar's edges (`inset-x-3`).
pub const TOAST_INSET: f32 = 12.0;
/// The toast's height.
pub const TOAST_HEIGHT: f32 = 40.0;

/// A change the book queues for the sidebar to apply. Chats are named by key.
#[derive(Clone, Debug, PartialEq)]
pub enum Op {
    Done(String),
    Reopen(String),
    Pin(String, Option<f64>),
    Archive(String),
    Unarchive(String),
    RemoveLink(String),
    RestoreLink(CanvasLink),
}

pub struct UndoBook {
    pub history: UndoHistory,
    queue: Rc<RefCell<Vec<Op>>>,
    clock: Rc<Cell<i64>>,
}

impl Default for UndoBook {
    fn default() -> Self {
        let clock = Rc::new(Cell::new(0));
        let now = Rc::clone(&clock);
        Self { history: UndoHistory::new(move || now.get()), queue: Rc::default(), clock }
    }
}

impl UndoBook {
    /// The window's clock, in seconds.
    pub fn tick(&self, seconds: f64) {
        self.clock.set((seconds * 1000.0) as i64);
    }

    pub fn drain(&self) -> Vec<Op> {
        std::mem::take(&mut *self.queue.borrow_mut())
    }

    fn queue_op(&self, op: Op) -> impl Fn() -> bool + 'static {
        let queue = Rc::clone(&self.queue);
        move || {
            queue.borrow_mut().push(op.clone());
            true
        }
    }

    fn queue_redo(&self, op: Op) -> Box<dyn Fn()> {
        let queue = Rc::clone(&self.queue);
        Box::new(move || queue.borrow_mut().push(op.clone()))
    }

    /// Done as a step: ⌘Z reopens the Chat, ⇧⌘Z moves it to Done again.
    pub fn done(&mut self, key: &str) {
        self.history.record(UndoAction {
            kind: Some(ToastKind::Done),
            undone_text: Some("Back in Chats".into()),
            redo: Some(self.queue_redo(Op::Done(key.into()))),
            ..UndoAction::new("Moved to Done", self.queue_op(Op::Reopen(key.into())))
        });
    }

    /// Reopen, the same step the other way round.
    pub fn reopen(&mut self, key: &str) {
        self.history.record(UndoAction {
            kind: Some(ToastKind::Undone),
            undone_text: Some("Moved to Done".into()),
            undone_kind: Some(ToastKind::Done),
            redo: Some(self.queue_redo(Op::Reopen(key.into()))),
            ..UndoAction::new("Back in Chats", self.queue_op(Op::Done(key.into())))
        });
    }

    /// A pin changed from `before` to `after`; recorded only when pinned-ness changed (a reorder is not a step).
    pub fn pin(&mut self, key: &str, before: Option<f64>, after: Option<f64>) {
        if before.is_some() == after.is_some() {
            return;
        }
        let (done, undone) = if after.is_none() { ("Unpinned", "Pinned") } else { ("Pinned", "Unpinned") };
        self.history.record(UndoAction {
            undone_text: Some(undone.into()),
            redo: Some(self.queue_redo(Op::Pin(key.into(), after))),
            ..UndoAction::new(done, self.queue_op(Op::Pin(key.into(), before)))
        });
    }

    /// A Link made from the sidebar: the toast says what happened, its Undo removes the Link.
    pub fn link_created(&mut self, message: &str, id: &str) {
        self.history.record(UndoAction {
            undone_text: Some("Link removed".into()),
            ..UndoAction::new(message, self.queue_op(Op::RemoveLink(id.into())))
        });
    }

    /// A Link removed from "Remove Link with…": Undo brings the same Link back, id and all.
    pub fn link_removed(&mut self, link: &CanvasLink) {
        self.history.record(UndoAction {
            undone_text: Some("Linked again".into()),
            ..UndoAction::new("Link removed", self.queue_op(Op::RestoreLink(link.clone())))
        });
    }

    /// A deletion, undoable only inside its window; no redo.
    pub fn delete(&mut self, key: &str) {
        self.history.record(UndoAction {
            kind: Some(ToastKind::Deleted),
            undone_text: Some("Chat restored".into()),
            undo_window_ms: Some(DELETE_UNDO_MS),
            ..UndoAction::new("Chat deleted", self.queue_op(Op::Unarchive(key.into())))
        });
    }
}

fn glyph(kind: ToastKind) -> &'static rune::Icon {
    match kind {
        ToastKind::Done => &icons::TICK_02,
        ToastKind::Deleted => &icons::DELETE_02,
        ToastKind::Undone => &icons::UNDO_02,
    }
}

/// The toast pill, hung from a zero-height slot above the Done row so the list does not move when it shows.
pub fn toast(look: Look, book: &UndoBook) -> El {
    let slot = el().key("sidebar/toast-slot").w_full().h(0.0);
    let Some(toast) = book.history.toast() else { return slot };
    let t = look.t;
    let pill = row()
        .key("sidebar/toast")
        .role("status")
        .label(toast.text.clone())
        .h(TOAST_HEIGHT)
        .px(12.0)
        .gap(8.0)
        .items_center()
        .radius(RADIUS_CARD)
        .fill(t.surface);
    let mut pill = elevation::with_shadows(pill, elevation::shadow_raised(t));
    if let Some(kind) = toast.kind {
        pill = pill.child(icons::glyph(glyph(kind), IconSize::S16, t.ink3));
    }
    pill = pill.child(text(toast.text.clone()).font(look.ui(TEXT_13)).color(t.ink).truncate().shrink().grow(1.0));
    if let Some(button) = toast.button {
        let (key, label, shortcut) = match button {
            ToastButton::Undo => ("sidebar/toast-undo", "Undo", "⌘Z"),
            ToastButton::Redo => ("sidebar/toast-redo", "Redo", "⇧⌘Z"),
        };
        pill = pill.child(
            row()
                .key(key)
                .role("button")
                .label(label)
                .h(CONTROL_XS)
                .px(8.0)
                .gap(6.0)
                .items_center()
                .radius(RADIUS_CHIP)
                .hover(t.hover)
                .press(t.hover2)
                .on_press(move |s: &mut crate::app::State| s.sidebar_toast_button(button))
                .child(text(label).font(look.ui(TEXT_12)).color(t.ink))
                .child(text(shortcut).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink4)),
        );
    }
    slot.child(col().pin(Some(TOAST_INSET), None, Some(TOAST_INSET), Some(6.0)).child(pill))
}
