//! Settings' daemon calls off the UI thread. A page asks with [`State::settings_request`]: the call's answer goes to
//! the page's `then`, at once when the source has it (the fixture), else from the app's [`poll`] when it lands. The
//! source's future is polled in place with a waker that wakes the window ([`crate::data::DataSource::terminal_wake`]),
//! so nothing blocks and no thread waits.
//!
//! Every call holds a slot (`"usage/plan"`): a newer call in the same slot replaces an older one still waiting, whose
//! answer is dropped, so a page that reads again never shows the older answer last. The older call still runs to its
//! end, so a write the daemon already took is never cut off halfway. [`State::settings_loading`] says
//! whether a slot waits, for the spinners and "Checking…" lines main shows while its promise is pending.

use std::collections::HashMap;
use std::sync::Arc;
use std::task::{Context, Poll, Wake, Waker};

use rune::Tx;
use serde_json::Value;

use crate::app::State;
use crate::data::{DataFuture, DataSource};

/// How soon, in seconds, a source that can't wake the window has its pending calls looked at again.
const LOOK_AGAIN: f64 = 0.05;

type Landed = Box<dyn FnOnce(&mut State)>;
type Polls = Box<dyn FnMut(&mut Context<'_>) -> Poll<Landed>>;
type Effect = Box<dyn FnOnce(&mut State, &mut Tx)>;

struct Waiting {
    id: u64,
    slot: String,
    poll: Polls,
}

/// The calls Settings is waiting on.
#[derive(Default)]
pub struct Calls {
    next: u64,
    waiting: Vec<Waiting>,
    latest: HashMap<String, u64>,
    effects: Vec<Effect>,
}

impl std::fmt::Debug for Calls {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_list().entries(self.waiting.iter().map(|w| &w.slot)).finish()
    }
}

impl Calls {
    /// Whether a call in `slot` is waiting.
    pub fn waiting(&self, slot: &str) -> bool {
        self.latest.contains_key(slot)
    }

    /// How many calls are waiting.
    pub fn len(&self) -> usize {
        self.waiting.len()
    }

    pub fn is_empty(&self) -> bool {
        self.waiting.is_empty()
    }

    fn start(&mut self, slot: &str) -> u64 {
        self.next += 1;
        self.latest.insert(slot.to_owned(), self.next);
        self.next
    }

    fn current(&self, slot: &str, id: u64) -> bool {
        self.latest.get(slot) == Some(&id)
    }

    fn finish(&mut self, slot: &str, id: u64) -> bool {
        if !self.current(slot, id) {
            return false;
        }
        self.latest.remove(slot);
        true
    }
}

struct Wakes(Arc<dyn DataSource>);

impl Wake for Wakes {
    fn wake(self: Arc<Self>) {
        self.0.terminal_wake();
    }

    fn wake_by_ref(self: &Arc<Self>) {
        self.0.terminal_wake();
    }
}

/// A waker that wakes the window through `source`, for a future polled in place.
pub fn waker(source: &Arc<dyn DataSource>) -> Waker {
    Arc::new(Wakes(source.clone())).into()
}

impl State {
    /// Calls `method` on `computer` in `slot` and hands its answer to `then`: at once when the source answers at
    /// once, else when it lands.
    pub fn settings_request(
        &mut self,
        slot: impl Into<String>,
        computer: &str,
        method: &str,
        args: Value,
        then: impl FnOnce(&mut State, anyhow::Result<Value>) + 'static,
    ) {
        let future = self.source.settings_call(computer.into(), method.into(), args);
        self.settings_await(slot, future, then);
    }

    /// Waits on `future` in `slot`, as [`State::settings_request`] does with a call.
    pub fn settings_await<T: 'static>(
        &mut self,
        slot: impl Into<String>,
        mut future: DataFuture<T>,
        then: impl FnOnce(&mut State, anyhow::Result<T>) + 'static,
    ) {
        let slot = slot.into();
        let id = self.settings_calls.start(&slot);
        let waker = waker(&self.source);
        match future.as_mut().poll(&mut Context::from_waker(&waker)) {
            Poll::Ready(answer) => {
                self.settings_calls.finish(&slot, id);
                then(self, answer);
            }
            Poll::Pending => {
                let mut then = Some(then);
                let poll = Box::new(move |cx: &mut Context<'_>| match (future.as_mut().poll(cx), then.take()) {
                    (Poll::Ready(answer), Some(then)) => Poll::Ready(Box::new(move |s: &mut State| then(s, answer)) as Landed),
                    (Poll::Ready(_), None) => Poll::Ready(Box::new(|_: &mut State| {}) as Landed),
                    (Poll::Pending, kept) => {
                        then = kept;
                        Poll::Pending
                    }
                });
                self.settings_calls.waiting.push(Waiting { id, slot, poll });
            }
        }
    }

    /// A waker for a [`crate::workspace::panel::changes::load::Read`] started with `start_waking`: the window wakes
    /// once a late answer is there to land.
    pub fn read_waker(&self) -> Waker {
        waker(&self.source)
    }

    /// Whether a Settings call in `slot` is waiting for its answer.
    pub fn settings_loading(&self, slot: &str) -> bool {
        self.settings_calls.waiting(slot)
    }

    /// Runs `effect` with the window's `Tx` on the next poll: what an answer does to the window (Show in Finder).
    pub fn settings_effect(&mut self, effect: impl FnOnce(&mut State, &mut Tx) + 'static) {
        self.settings_calls.effects.push(Box::new(effect));
        self.source.terminal_wake();
    }
}

/// Both calls at once, answering when the slower one does (`Promise.all` over two calls that each may fail).
pub fn both<A: Send + 'static, B: Send + 'static>(
    mut a: DataFuture<A>,
    mut b: DataFuture<B>,
) -> DataFuture<(anyhow::Result<A>, anyhow::Result<B>)> {
    let (mut left, mut right) = (None, None);
    Box::pin(std::future::poll_fn(move |cx| {
        if left.is_none()
            && let Poll::Ready(answer) = a.as_mut().poll(cx)
        {
            left = Some(answer);
        }
        if right.is_none()
            && let Poll::Ready(answer) = b.as_mut().poll(cx)
        {
            right = Some(answer);
        }
        match (left.take(), right.take()) {
            (Some(l), Some(r)) => Poll::Ready(Ok((l, r))),
            (l, r) => {
                left = l;
                right = r;
                Poll::Pending
            }
        }
    }))
}

/// `AppSpec::poll`: hands every answer that landed to its page and runs the window effects they asked for. True when
/// one did.
pub fn poll(s: &mut State, clock: f64, tx: &mut Tx) -> bool {
    let followed = s.follow_host_settings()
        | s.fleet_follow()
        | s.fleet_pending_follow()
        | super::accounts::follow(s)
        | s.follow_keybindings()
        | super::follow::follow(s);
    let landed = land(s) | followed;
    let effects = std::mem::take(&mut s.settings_calls.effects);
    let ran = !effects.is_empty();
    for effect in effects {
        effect(s, tx);
    }
    if !s.settings_calls.is_empty() && !s.source.wakes_window() {
        tx.wake_at(clock + LOOK_AGAIN);
    }
    landed || ran
}

pub(crate) fn land(s: &mut State) -> bool {
    if s.settings_calls.waiting.is_empty() {
        return false;
    }
    let waker = waker(&s.source);
    let mut cx = Context::from_waker(&waker);
    let mut landed = Vec::new();
    let mut kept = Vec::new();
    for mut call in std::mem::take(&mut s.settings_calls.waiting) {
        match (call.poll)(&mut cx) {
            Poll::Ready(then) => landed.push((call.slot, call.id, then)),
            Poll::Pending => kept.push(call),
        }
    }
    s.settings_calls.waiting.splice(0..0, kept);
    let changed = !landed.is_empty();
    for (slot, id, then) in landed {
        if s.settings_calls.finish(&slot, id) {
            then(s);
        }
    }
    changed
}

#[cfg(test)]
mod tests;
