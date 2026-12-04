//! One Terminal followed through the host (`followTerminal` in `packages/shared/src/terminal-client.mjs`): reads in
//! a serial loop from the last offset (a reset clears the screen first, a failed read retries after a second, an
//! ended shell stops it), typed input sent one call at a time with what was typed meanwhile appended, and sizes sent
//! one at a time with the latest winning. A size the screen took is sent once it has held for 100 ms
//! (`claimSize`).
//!
//! A call the source answers at once (the fixture) lands in the same poll; a pending one runs on its own thread and
//! wakes the window through [`DataSource::terminal_wake`] when it lands.

use std::cell::RefCell;
use std::future::Future;
use std::rc::Rc;
use std::sync::Arc;
use std::sync::mpsc::{Receiver, TryRecvError, channel};
use std::task::{Context, Poll, Wake};

use rune::GridRow;

use super::emulator::{Emulator, Size};
use crate::data::terminal::{TerminalInfo, TerminalRead};
use crate::data::{DataFuture, DataSource, Polled, poll_once};

/// `PTY_RESIZE_MS` in `terminal-registry.ts`.
pub const RESIZE_DELAY: f64 = 0.1;
/// `retryMs` in `followTerminal`.
const RETRY: f64 = 1.0;
/// Reads one poll takes from a source that answers at once, so a flood can't hold the window.
const READS_PER_POLL: usize = 64;

type Answer<T> = anyhow::Result<T>;

/// Runs `future`: its answer when the source had it at once, else the channel a thread answers on.
pub fn call<T: Send + 'static>(source: &Arc<dyn DataSource>, future: DataFuture<T>) -> Result<Answer<T>, Receiver<Answer<T>>> {
    match poll_once(future) {
        Polled::Ready(answer) => Ok(answer),
        Polled::Pending(future) => {
            let (send, receive) = channel();
            let source = source.clone();
            std::thread::spawn(move || {
                let _ = send.send(block_on(future));
                source.terminal_wake();
            });
            Err(receive)
        }
    }
}

/// The answer a pending call got, if it came.
pub fn landed<T>(pending: &mut Option<Receiver<Answer<T>>>) -> Option<Answer<T>> {
    let answer = match pending.as_ref()?.try_recv() {
        Ok(answer) => answer,
        Err(TryRecvError::Empty) => return None,
        Err(TryRecvError::Disconnected) => Err(anyhow::anyhow!("The call stopped before it answered.")),
    };
    *pending = None;
    Some(answer)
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

/// A Terminal the window follows.
pub struct Session {
    pub info: TerminalInfo,
    pub emulator: Emulator,
    /// The rows the screen showed last, reused while unchanged.
    pub rows: RefCell<Vec<(u64, Rc<GridRow>)>>,
    pub ended: bool,
    offset: u64,
    reading: Option<Receiver<Answer<TerminalRead>>>,
    /// A source that answered at once had nothing more: read again after the next input or resize.
    idle: bool,
    retry_at: Option<f64>,
    pending: String,
    sending: Option<Receiver<Answer<bool>>>,
    size: Option<Size>,
    sizing: Option<Receiver<Answer<()>>>,
    /// When the size the screen took is due at the PTY.
    claim: Option<f64>,
}

/// What a poll of one Terminal did.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Pumped {
    pub changed: bool,
    /// The clock time the Terminal wants a poll at (a size or a retry coming due).
    pub due: Option<f64>,
}

impl Session {
    pub fn new(info: TerminalInfo) -> Session {
        let emulator = Emulator::new(Size { cols: info.cols.max(2), rows: info.rows.max(1) });
        Session {
            info,
            emulator,
            rows: RefCell::default(),
            ended: false,
            offset: 0,
            reading: None,
            idle: false,
            retry_at: None,
            pending: String::new(),
            sending: None,
            size: None,
            sizing: None,
            claim: None,
        }
    }

    /// Queues `data` for the program in front.
    pub fn send(&mut self, data: &str) {
        if !self.ended && !data.is_empty() {
            self.pending.push_str(data);
        }
    }

    /// Fits the screen to `size`; the PTY hears it once it holds still.
    pub fn fit(&mut self, size: Size, clock: f64) {
        if self.emulator.resize(size) {
            self.claim = Some(clock + RESIZE_DELAY);
        }
    }

    /// Sends the PTY the screen's size now (focusing a Terminal does).
    pub fn claim_now(&mut self) {
        self.claim = None;
        self.size = Some(self.emulator.size());
    }

    pub fn busy(&self) -> bool {
        self.reading.is_some() || self.sending.is_some() || self.sizing.is_some()
    }

    /// Lands what came in, sends what waits and reads on.
    pub fn pump(&mut self, source: &Arc<dyn DataSource>, clock: f64) -> Pumped {
        let mut changed = false;
        if landed(&mut self.sending).is_some() {
            self.idle = false;
        }
        if landed(&mut self.sizing).is_some() {
            self.idle = false;
        }
        if let Some(answer) = landed(&mut self.reading) {
            changed |= self.apply(answer, clock).0;
        }
        if self.claim.is_some_and(|due| clock >= due) {
            self.claim = None;
            self.size = Some(self.emulator.size());
        }
        for reply in self.emulator.take_replies() {
            self.send(&reply);
        }
        if !self.ended {
            self.flush(source);
            changed |= self.read(source, clock);
        }
        let due = [self.claim, self.retry_at.filter(|_| !self.ended)].into_iter().flatten().reduce(f64::min);
        Pumped { changed, due }
    }

    fn flush(&mut self, source: &Arc<dyn DataSource>) {
        let (chat, id) = (self.info.chat.clone(), self.info.id.clone());
        if self.sending.is_none() && !self.pending.is_empty() {
            let data = std::mem::take(&mut self.pending);
            match call(source, source.terminal_input(chat.clone(), id.clone(), data)) {
                Ok(_) => self.idle = false,
                Err(pending) => self.sending = Some(pending),
            }
        }
        if self.sizing.is_none()
            && let Some(size) = self.size.take()
        {
            match call(source, source.terminal_resize(chat, id, size.cols, size.rows)) {
                Ok(_) => self.idle = false,
                Err(pending) => self.sizing = Some(pending),
            }
        }
    }

    fn read(&mut self, source: &Arc<dyn DataSource>, clock: f64) -> bool {
        let mut changed = false;
        for _ in 0..READS_PER_POLL {
            if self.reading.is_some() || self.idle || self.ended || self.retry_at.is_some_and(|at| clock < at) {
                break;
            }
            self.retry_at = None;
            let future = source.terminal_read(self.info.chat.clone(), self.info.id.clone(), self.offset, None);
            match call(source, future) {
                Ok(answer) => {
                    let (shown, empty) = self.apply(answer, clock);
                    changed |= shown;
                    self.idle |= empty;
                }
                Err(pending) => self.reading = Some(pending),
            }
            for reply in self.emulator.take_replies() {
                self.send(&reply);
            }
            self.flush(source);
        }
        changed
    }

    /// Applies a read: whether the screen or the tab changed, and whether it brought nothing.
    fn apply(&mut self, answer: Answer<TerminalRead>, clock: f64) -> (bool, bool) {
        let read = match answer {
            Ok(read) => read,
            Err(_) => {
                self.retry_at = Some(clock + RETRY);
                return (false, false);
            }
        };
        let mut changed = !read.data.is_empty() || read.reset;
        if read.reset {
            self.emulator.reset(&read.data);
        } else {
            self.emulator.feed(&read.data);
        }
        self.offset = read.offset;
        if let Some(info) = read.terminal
            && (info.title != self.info.title || info.busy != self.info.busy)
        {
            self.info.title = info.title;
            self.info.busy = info.busy;
            changed = true;
        }
        if read.ended {
            self.ended = true;
            changed = true;
        }
        (changed, read.data.is_empty() && !read.reset)
    }
}
