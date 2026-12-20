//! The sidebar's undo book: Done, Reopen, Pin, Unpin, Delete and the Links it makes, each recorded with how to take
//! it back, the toast that names the latest step, and ⌘Z / ⇧⌘Z over the last 50 (`lib/undo-history.ts`,
//! `UndoToasts.tsx`, `Toast.tsx`; the history itself is `logic::lists::undo_history`).
//!
//! The history's closures take no context, so each one only queues an [`Op`]; the sidebar applies the queue right
//! after the history call returns, without recording it again. Its clock is the window's, in milliseconds, set by
//! every handler that touches the book.

use std::cell::{Cell, RefCell};
use std::rc::Rc;

use rune::{El, row, text};

use crate::data::CanvasLink;
use crate::icons::{self, IconSize};
use crate::logic::lists::undo_history::{ToastButton, ToastKind, UndoAction, UndoHistory, UndoToast};
use crate::theme::metrics::{CONTROL_SM, RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, TEXT_13, weight};
use crate::theme::{Look, elevation};

/// How long the toast stays (`TOAST_MS`).
pub const TOAST_SECS: f64 = 6.0;
/// How long a deletion can be taken back (`DELETE_UNDO_MS`).
pub const DELETE_UNDO_MS: i64 = 6000;
/// How long a plain notice stays.
pub const NOTICE_SECS: f64 = 3.0;
/// The toast's least height (`min-h-11`), widest (`min(440px, …)`) and its clearance from the window's foot
/// (`bottom-4`).
pub const TOAST_HEIGHT: f32 = 44.0;
pub const TOAST_WIDTH: f32 = 440.0;
pub const TOAST_BOTTOM: f32 = 16.0;

/// A change the book queues for the sidebar to apply. Chats are named by key.
#[derive(Clone, Debug, PartialEq)]
pub enum Op {
    Done(String),
    Reopen(String),
    Snooze(String, i64),
    Wake(String),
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
        self.queue_ops(vec![op])
    }

    fn queue_ops(&self, ops: Vec<Op>) -> impl Fn() -> bool + 'static {
        let queue = Rc::clone(&self.queue);
        move || {
            queue.borrow_mut().extend(ops.iter().cloned());
            true
        }
    }

    fn queue_redo(&self, op: Op) -> Box<dyn Fn()> {
        let queue = Rc::clone(&self.queue);
        Box::new(move || queue.borrow_mut().push(op.clone()))
    }

    /// Done as a step: ⌘Z reopens the Chat, ⇧⌘Z moves it to Done again.
    pub fn done(&mut self, keys: &[String], undone_text: &str) {
        let redo = self.queue_ops(keys.iter().cloned().map(Op::Done).collect());
        self.history.record(UndoAction {
            kind: Some(ToastKind::Done),
            undone_text: Some(undone_text.into()),
            redo: Some(Box::new(move || {
                redo();
            })),
            ..UndoAction::new("Moved to Done", self.queue_ops(keys.iter().cloned().map(Op::Reopen).collect()))
        });
    }

    /// Snooze as a step: ⌘Z wakes the Chats, ⇧⌘Z snoozes them again.
    pub fn snooze(&mut self, keys: &[String], until: i64) {
        let redo = self.queue_ops(keys.iter().cloned().map(|key| Op::Snooze(key, until)).collect());
        self.history.record(UndoAction {
            undone_text: Some("Back in Chats".into()),
            redo: Some(Box::new(move || {
                redo();
            })),
            ..UndoAction::new("Snoozed", self.queue_ops(keys.iter().cloned().map(Op::Wake).collect()))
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
    pub fn delete(&mut self, keys: &[String]) {
        let (text, undone) = if keys.len() == 1 {
            ("Chat deleted".to_owned(), "Chat restored")
        } else {
            (format!("{} Chats deleted", keys.len()), "Chats restored")
        };
        self.history.record(UndoAction {
            kind: Some(ToastKind::Deleted),
            undone_text: Some(undone.into()),
            undo_window_ms: Some(DELETE_UNDO_MS),
            ..UndoAction::new(text, self.queue_ops(keys.iter().cloned().map(Op::Unarchive).collect()))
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

/// How long a toast stays (`toastMs`): six seconds with its button, three for a plain notice.
pub fn toast_secs(toast: &UndoToast) -> f64 {
    if toast.button.is_some() { TOAST_SECS } else { NOTICE_SECS }
}

/// The toast (`ToastCard`): an ink card centred over the bottom of the Chat, its mark, its text and its button with
/// the shortcut. `left`/`right` are the Chat column's edges.
pub fn toast(look: Look, book: &UndoBook, left: f32, right: f32) -> Option<El> {
    let toast = book.history.toast()?;
    let t = look.t;
    let mut card = row()
        .key("sidebar/toast")
        .role("status")
        .label(toast.text.clone())
        .live_region(rune::LiveRegion::Polite)
        .min_h(TOAST_HEIGHT)
        .max_w(TOAST_WIDTH)
        .py(8.0)
        .pl(12.0)
        .pr(if toast.button.is_some() { 6.0 } else { 14.0 })
        .gap(10.0)
        .items_center()
        .radius(RADIUS_CARD)
        .fill(t.ink);
    card = elevation::with_shadows(card, elevation::shadow_overlay(t));
    if let Some(kind) = toast.kind {
        card = card.child(row().size(20.0, 20.0).center().opacity(0.75).child(icons::glyph(glyph(kind), IconSize::S16, t.on_ink)));
    }
    card = card.child(text(toast.text.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.on_ink).truncate().shrink().grow(1.0));
    if let Some(button) = toast.button {
        let (key, label, shortcut) = match button {
            ToastButton::Undo => ("sidebar/toast-undo", "Undo", "⌘Z"),
            ToastButton::Redo => ("sidebar/toast-redo", "Redo", "⇧⌘Z"),
        };
        card = card.child(
            row()
                .key(key)
                .role("button")
                .label(label)
                .h(CONTROL_SM)
                .px(10.0)
                .gap(6.0)
                .items_center()
                .radius(RADIUS_CONTROL)
                .fill(t.on_ink.alpha(0.14))
                .hover(t.on_ink.alpha(0.22))
                .on_press(move |s: &mut crate::app::State| s.sidebar_toast_button(button))
                .child(text(label).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.on_ink))
                .child(text(shortcut).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.on_ink).opacity(0.55)),
        );
    }
    Some(row().key("sidebar/toast-layer").pin(Some(left), None, Some(right), Some(TOAST_BOTTOM)).justify_center().child(card))
}
