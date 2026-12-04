//! [`Read`]: one daemon read the review panels show, keeping its last answer while the next one is in flight, as
//! main's hooks keep a ready list on screen during a refresh. A source that answers at once (the fixture) lands in
//! the same frame; a pending future runs on its own thread and lands through [`Read::land`], which the window's poll
//! calls each frame.

use std::future::Future;
use std::sync::Arc;
use std::sync::mpsc::{Receiver, TryRecvError, channel};
use std::task::{Context, Poll, Wake, Waker};

use crate::data::{DataFuture, Polled, poll_once};

/// A read's last answer and the one in flight.
#[derive(Debug)]
pub struct Read<T> {
    value: Option<Result<T, String>>,
    pending: Option<Receiver<anyhow::Result<T>>>,
    /// A failed read keeps the last good answer instead (`usePullRequest` keeps a detail it read).
    pub sticky: bool,
}

impl<T> Default for Read<T> {
    fn default() -> Self {
        Read { value: None, pending: None, sticky: false }
    }
}

impl<T: Send + 'static> Read<T> {
    /// Runs `future`: its answer lands at once when it is ready, else from a thread.
    pub fn start(&mut self, future: DataFuture<T>) {
        self.run(future, None);
    }

    /// As [`Read::start`], waking the window with `wake` once a late answer is there to land.
    pub fn start_waking(&mut self, future: DataFuture<T>, wake: Waker) {
        self.run(future, Some(wake));
    }

    fn run(&mut self, future: DataFuture<T>, wake: Option<Waker>) {
        match poll_once(future) {
            Polled::Ready(result) => {
                self.pending = None;
                self.put(result);
            }
            Polled::Pending(future) => {
                let (send, receive) = channel();
                std::thread::spawn(move || {
                    let _ = send.send(block_on(future));
                    if let Some(wake) = wake {
                        wake.wake();
                    }
                });
                self.pending = Some(receive);
            }
        }
    }
}

impl<T> Read<T> {
    pub fn sticky() -> Read<T> {
        Read { sticky: true, ..Read::default() }
    }

    fn put(&mut self, result: anyhow::Result<T>) {
        match result {
            Err(_) if self.sticky && matches!(self.value, Some(Ok(_))) => {}
            result => self.value = Some(result.map_err(|error| error.to_string())),
        }
    }

    /// Lands an answer that came in; whether one did.
    pub fn land(&mut self) -> bool {
        let Some(receive) = &self.pending else { return false };
        let result = match receive.try_recv() {
            Ok(result) => result,
            Err(TryRecvError::Empty) => return false,
            Err(TryRecvError::Disconnected) => Err(anyhow::anyhow!("The read stopped before it answered.")),
        };
        self.pending = None;
        self.put(result);
        true
    }

    /// A read is in flight.
    pub fn loading(&self) -> bool {
        self.pending.is_some()
    }

    /// Nothing answered yet.
    pub fn unread(&self) -> bool {
        self.value.is_none()
    }

    pub fn ok(&self) -> Option<&T> {
        self.value.as_ref().and_then(|value| value.as_ref().ok())
    }

    pub fn ok_mut(&mut self) -> Option<&mut T> {
        self.value.as_mut().and_then(|value| value.as_mut().ok())
    }

    pub fn error(&self) -> Option<&str> {
        self.value.as_ref().and_then(|value| value.as_ref().err()).map(String::as_str)
    }

    /// Sets the answer by hand (an optimistic write).
    pub fn set(&mut self, value: T) {
        self.value = Some(Ok(value));
    }

    /// Forgets the answer and the read in flight.
    pub fn clear(&mut self) {
        self.value = None;
        self.pending = None;
    }
}

fn block_on<F: Future>(future: F) -> F::Output {
    struct Unpark(std::thread::Thread);
    impl Wake for Unpark {
        fn wake(self: Arc<Self>) {
            self.0.unpark();
        }
    }
    let waker = Arc::new(Unpark(std::thread::current())).into();
    let mut cx = Context::from_waker(&waker);
    let mut future = std::pin::pin!(future);
    loop {
        if let Poll::Ready(value) = future.as_mut().poll(&mut cx) {
            return value;
        }
        std::thread::park();
    }
}
