//! The Simulator panel's daemon calls, polled in place like Settings' (`settings::calls`) but with the receiver's
//! deadlines (`rpc`: 12 seconds, 25 for open, repair and text) and an answer that says whether the window has to
//! draw again, so a status that didn't change or an input the host took doesn't rebuild the view.

use std::task::{Context, Poll};

use serde_json::Value;

use crate::app::State;
use crate::data::{ComputerId, DataFuture};

/// What a call that ran out of time fails with (`rpc`'s timeout).
pub const TIMED_OUT: &str = "The Mac did not respond. Check the connection and retry.";
/// How long a call waits, in seconds.
pub const WAIT: f64 = 12.0;
/// How long a slow call waits: open, repair, and typed, pasted or copied text.
pub const SLOW_WAIT: f64 = 25.0;
/// How soon a source that can't wake the window has its waiting calls looked at again.
const LOOK_AGAIN: f64 = 0.05;

type Then = Box<dyn FnOnce(&mut State, anyhow::Result<Value>) -> bool>;

struct Waiting {
    future: DataFuture<Value>,
    deadline: f64,
    then: Then,
}

/// The calls waiting on the daemon.
#[derive(Default)]
pub struct Calls {
    waiting: Vec<Waiting>,
}

impl std::fmt::Debug for Calls {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Calls({})", self.waiting.len())
    }
}

impl Calls {
    pub fn len(&self) -> usize {
        self.waiting.len()
    }

    pub fn is_empty(&self) -> bool {
        self.waiting.is_empty()
    }
}

impl State {
    /// Calls `method` on `computer` on the connection `lane`, waiting `wait` seconds; `then` gets the answer, at once
    /// when the source has it, and says whether the window has to draw again.
    pub fn simulator_call(
        &mut self,
        lane: &str,
        computer: &str,
        method: &str,
        args: Value,
        wait: f64,
        then: impl FnOnce(&mut State, anyhow::Result<Value>) -> bool + 'static,
    ) {
        let mut future = self.source.simulator_call(lane, ComputerId::from(computer), method.into(), args);
        let waker = crate::settings::calls::waker(&self.source);
        match future.as_mut().poll(&mut Context::from_waker(&waker)) {
            Poll::Ready(answer) => {
                then(self, answer);
            }
            Poll::Pending => {
                let deadline = self.simulator.clock + wait;
                self.simulator.calls.waiting.push(Waiting { future, deadline, then: Box::new(then) });
            }
        }
    }
}

/// Hands each landed or timed-out call its answer; true when one asks the window to draw again.
pub fn poll(s: &mut State, clock: f64, tx: &mut rune::Tx) -> bool {
    if s.simulator.calls.is_empty() {
        return false;
    }
    let waker = crate::settings::calls::waker(&s.source);
    let mut cx = Context::from_waker(&waker);
    let mut changed = false;
    let mut keep = Vec::new();
    for mut call in std::mem::take(&mut s.simulator.calls.waiting) {
        let answer = match call.future.as_mut().poll(&mut cx) {
            Poll::Ready(answer) => answer,
            Poll::Pending if clock >= call.deadline => Err(anyhow::anyhow!(TIMED_OUT)),
            Poll::Pending => {
                keep.push(call);
                continue;
            }
        };
        changed |= (call.then)(s, answer);
    }
    keep.append(&mut s.simulator.calls.waiting);
    for call in &keep {
        tx.wake_at(call.deadline);
    }
    if !keep.is_empty() && !s.source.wakes_window() {
        tx.wake_at(clock + LOOK_AGAIN);
    }
    s.simulator.calls.waiting = keep;
    changed
}
