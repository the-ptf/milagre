//! checkpoints.cjs `serial`: checkpoint work runs one job at a time, in the order it was asked for, on a thread of its
//! own, so a capture or a restore never holds the profile lock.
use crate::checkpoints::Store;
use std::{
    sync::{mpsc, Arc, Condvar, Mutex, MutexGuard},
    time::{Duration, Instant},
};

fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Opens once, for good: a task's start capture finished (or failed), so its turn may start.
#[derive(Default)]
pub struct Gate {
    open: Mutex<bool>,
    changed: Condvar,
}

impl Gate {
    pub fn open(&self) {
        *locked(&self.open) = true;
        self.changed.notify_all();
    }

    pub fn is_open(&self) -> bool {
        *locked(&self.open)
    }

    pub fn wait(&self) {
        let mut open = locked(&self.open);
        while !*open {
            open = self
                .changed
                .wait(open)
                .unwrap_or_else(|poisoned| poisoned.into_inner());
        }
    }
}

/// Opens its gate when dropped, so a job that panics still lets its turn start.
pub struct Opens(pub Arc<Gate>);

impl Drop for Opens {
    fn drop(&mut self) {
        self.0.open();
    }
}

type Job = Box<dyn FnOnce(&mut Store) + Send>;

#[derive(Default)]
struct Count {
    value: Mutex<(usize, bool)>,
    changed: Condvar,
}

/// The checkpoint store behind its serial queue.
pub struct Queue {
    sender: Mutex<mpsc::Sender<Job>>,
    /// Jobs asked for and not finished, and whether the queue is held.
    count: Arc<Count>,
}

impl Queue {
    pub fn new(mut store: Store) -> Arc<Self> {
        let (sender, jobs) = mpsc::channel::<Job>();
        let count = Arc::new(Count::default());
        let worker = count.clone();
        std::thread::Builder::new()
            .name("checkpoints".into())
            .spawn(move || {
                for job in jobs {
                    let mut value = locked(&worker.value);
                    while value.1 {
                        value = worker
                            .changed
                            .wait(value)
                            .unwrap_or_else(|poisoned| poisoned.into_inner());
                    }
                    drop(value);
                    let _ =
                        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| job(&mut store)));
                    locked(&worker.value).0 -= 1;
                    worker.changed.notify_all();
                }
            })
            .expect("the checkpoint thread starts");
        Arc::new(Self {
            sender: Mutex::new(sender),
            count,
        })
    }

    /// Queues `job` behind every job asked for before it.
    pub fn submit(&self, job: impl FnOnce(&mut Store) + Send + 'static) {
        locked(&self.count.value).0 += 1;
        if locked(&self.sender).send(Box::new(job)).is_err() {
            locked(&self.count.value).0 -= 1;
            self.count.changed.notify_all();
        }
    }

    /// Queues `job` and waits for what it returns; `None` when it panicked.
    pub fn run<T: Send + 'static>(
        &self,
        job: impl FnOnce(&mut Store) -> T + Send + 'static,
    ) -> Option<T> {
        let (sent, answer) = mpsc::channel();
        self.submit(move |store| {
            let _ = sent.send(job(store));
        });
        answer.recv().ok()
    }

    /// Waits until every job asked for so far finished, or `timeout` passed. Returns whether they did.
    pub fn drain(&self, timeout: Duration) -> bool {
        let deadline = Instant::now() + timeout;
        let mut value = locked(&self.count.value);
        while value.0 > 0 {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return false;
            }
            value = self
                .count
                .changed
                .wait_timeout(value, left)
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .0;
        }
        true
    }

    /// Holds every job until the returned value is dropped (tests use it to keep a capture running).
    pub fn hold(self: &Arc<Self>) -> Hold {
        locked(&self.count.value).1 = true;
        Hold(self.clone())
    }
}

pub struct Hold(Arc<Queue>);

impl Drop for Hold {
    fn drop(&mut self) {
        locked(&self.0.count.value).1 = false;
        self.0.count.changed.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn jobs_run_in_order_and_a_held_queue_waits() {
        let temp = tempfile::tempdir().unwrap();
        let queue = Queue::new(Store::new(temp.path().join("checkpoints")));
        let seen = Arc::new(Mutex::new(Vec::new()));
        let hold = queue.hold();
        for n in 0..5 {
            let seen = seen.clone();
            queue.submit(move |_| locked(&seen).push(n));
        }
        assert!(!queue.drain(Duration::from_millis(30)));
        assert!(locked(&seen).is_empty());
        drop(hold);
        assert_eq!(queue.run(|_| 7), Some(7));
        assert!(queue.drain(Duration::from_secs(5)));
        assert_eq!(*locked(&seen), [0, 1, 2, 3, 4]);
        assert_eq!(queue.run(|_| -> i32 { panic!("a failed job") }), None);
        let gate = Arc::new(Gate::default());
        queue.submit({
            let opens = Opens(gate.clone());
            move |_| {
                let _opens = opens;
                panic!("a failed capture");
            }
        });
        gate.wait();
        assert!(gate.is_open());
    }
}
