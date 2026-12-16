//! What the live source asks of the daemon, behind [`Commands`] so every encoder is tested against a fake transport.
//!
//! - [`Commands::request`] runs when polled: a read whose future the caller keeps (a panel's `Read`, a Settings
//!   call). [`Live`]'s wakes the window when it lands.
//! - [`Commands::send`] starts at once on a task of its own, so a write goes out even when the caller drops the future
//!   unanswered (the composer's `ready_now`). Its answer still comes back to anyone who keeps it.
//!
//! A call on another computer (`computers:invoke`) takes its arguments as this window names them: the host strips the
//! computer from every `<computer>|` key it finds (`daemon/computer-routing.cjs`).

use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll, Waker};

use serde_json::Value;

use super::driver::{Live, block_on};
use crate::data::{DataFuture, LOCAL};

/// The daemon as the live source's encoders see it: one renderer command on a named connection.
pub trait Commands: Send + Sync + 'static {
    /// A call that runs when polled.
    fn request(&self, lane: &str, computer: &str, method: &str, args: Value) -> DataFuture<Value>;

    /// A call that starts now, whether or not its future is polled.
    fn send(&self, lane: &str, computer: &str, method: &str, args: Value) -> DataFuture<Value> {
        self.request(lane, computer, method, args)
    }

    /// Closes `lane`'s connection.
    fn close_lane(&self, lane: &str);
}

impl Commands for Live {
    fn request(&self, lane: &str, computer: &str, method: &str, args: Value) -> DataFuture<Value> {
        Live::request(self, lane, computer, method, args)
    }

    fn send(&self, lane: &str, computer: &str, method: &str, args: Value) -> DataFuture<Value> {
        let future = Live::request(self, lane, computer, method, args);
        started(future)
    }

    fn close_lane(&self, lane: &str) {
        Live::close_lane(self, lane);
    }
}

/// The lane writes share: a write never waits behind a slow read.
pub const WRITES: &str = "writes";

/// `future` run to its end on a task of its own, its answer kept for whoever polls the returned future.
pub fn started<T: Send + 'static>(future: DataFuture<T>) -> DataFuture<T> {
    let slot: Arc<Mutex<Slot<T>>> = Arc::new(Mutex::new(Slot { value: None, waker: None }));
    let filled = slot.clone();
    let spawned = rune::task::spawn("milagre-live-write", move || {
        let value = block_on(future);
        let waker = {
            let mut slot = filled.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            slot.value = Some(value);
            slot.waker.take()
        };
        if let Some(waker) = waker {
            waker.wake();
        }
    });
    if spawned.is_err() {
        return Box::pin(async { Err(anyhow::anyhow!("This window couldn't start the call.")) });
    }
    Box::pin(Started(slot))
}

struct Slot<T> {
    value: Option<anyhow::Result<T>>,
    waker: Option<Waker>,
}

struct Started<T>(Arc<Mutex<Slot<T>>>);

impl<T> Future for Started<T> {
    type Output = anyhow::Result<T>;

    fn poll(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output> {
        let mut slot = self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        match slot.value.take() {
            Some(value) => Poll::Ready(value),
            None => {
                slot.waker = Some(cx.waker().clone());
                Poll::Pending
            }
        }
    }
}

/// Whether `computer` is this one.
pub fn local(computer: &str) -> bool {
    computer.is_empty() || computer == LOCAL
}

/// A new `clientMessageId`, as `crypto.randomUUID()` makes them.
pub fn client_message_id() -> String {
    let hex = crate::platform::webview::cdp::random_hex(16);
    let variant = ['8', '9', 'a', 'b'][usize::from(hex.as_bytes()[16] % 4)];
    format!("{}-{}-4{}-{variant}{}-{}", &hex[0..8], &hex[8..12], &hex[13..16], &hex[17..20], &hex[20..32])
}
