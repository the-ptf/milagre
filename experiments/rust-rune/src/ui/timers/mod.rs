//! Timers on Rune's clock: "in N seconds do X", "every N seconds do X" and debounce, for what main's React code does
//! with `setTimeout` and `setInterval`.
//!
//! A timer is a key, a deadline on [`rune::Tx::clock`] and a plain `fn` that changes the state when it comes due.
//! Handlers and state methods arm timers without a `Tx`: the app's `poll` runs again after every handler, and
//! [`poll`] fires what is due and asks Rune to wake the window at the next deadline with [`rune::Tx::wake_at`]. With
//! nothing armed the window asks for no wake, so an idle window sleeps instead of drawing frames. Headless runs step
//! the clock with `Runtime::frame`, so a test advances time and sees the effect.

use rune::Tx;

enum Run<S> {
    Once(fn(&mut S)),
    Every(f64, fn(&mut S) -> bool),
}

struct Entry<S> {
    key: String,
    due: f64,
    run: Run<S>,
}

/// Every armed timer, and the clock the last poll saw.
pub struct Timers<S> {
    now: f64,
    entries: Vec<Entry<S>>,
}

impl<S> Default for Timers<S> {
    fn default() -> Self {
        Timers { now: 0.0, entries: Vec::new() }
    }
}

impl<S> std::fmt::Debug for Timers<S> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_map().entries(self.entries.iter().map(|e| (&e.key, e.due))).finish()
    }
}

impl<S> Timers<S> {
    /// The clock the last poll ran at: a handler runs in the same frame, so it is the handler's time too.
    pub fn now(&self) -> f64 {
        self.now
    }

    /// Runs `run` at `due` on the clock, replacing a timer armed under `key`.
    pub fn at(&mut self, key: impl Into<String>, due: f64, run: fn(&mut S)) {
        self.arm(key.into(), due, Run::Once(run));
    }

    /// Runs `run` `secs` from now, replacing a timer armed under `key`: arming it again on every keystroke is a
    /// debounce.
    pub fn after(&mut self, key: impl Into<String>, secs: f64, run: fn(&mut S)) {
        self.arm(key.into(), self.now + secs, Run::Once(run));
    }

    /// Runs `run` every `secs`, first `secs` from now, until it returns false or is cancelled. Arming a key that
    /// already ticks at the same period keeps its schedule, so a page that arms it each time it reads doesn't push
    /// the next tick back.
    pub fn every(&mut self, key: impl Into<String>, secs: f64, run: fn(&mut S) -> bool) {
        let key = key.into();
        if self.entries.iter().any(|e| e.key == key && matches!(e.run, Run::Every(period, _) if period == secs)) {
            return;
        }
        self.arm(key, self.now + secs, Run::Every(secs, run));
    }

    pub fn cancel(&mut self, key: &str) {
        self.entries.retain(|e| e.key != key);
    }

    /// Cancels every timer whose key starts with `prefix`.
    pub fn cancel_prefix(&mut self, prefix: &str) {
        self.entries.retain(|e| !e.key.starts_with(prefix));
    }

    /// When the timer `key` comes due next.
    pub fn due(&self, key: &str) -> Option<f64> {
        self.entries.iter().find(|e| e.key == key).map(|e| e.due)
    }

    pub fn pending(&self, key: &str) -> bool {
        self.due(key).is_some()
    }

    /// The earliest deadline.
    pub fn next(&self) -> Option<f64> {
        self.entries.iter().map(|e| e.due).min_by(f64::total_cmp)
    }

    fn arm(&mut self, key: String, due: f64, run: Run<S>) {
        self.cancel(&key);
        self.entries.push(Entry { key, due, run });
    }

    /// Takes what is due at `clock`, earliest first, and moves ticking timers to their next deadline.
    fn take_due(&mut self, clock: f64) -> Vec<(String, Run<S>)> {
        self.now = clock;
        let mut due: Vec<(f64, String, Run<S>)> = Vec::new();
        let mut kept = Vec::with_capacity(self.entries.len());
        for entry in self.entries.drain(..) {
            if entry.due > clock {
                kept.push(entry);
                continue;
            }
            if let Run::Every(period, run) = entry.run {
                let mut next = entry.due + period;
                if next <= clock {
                    next = clock + period;
                }
                kept.push(Entry { key: entry.key.clone(), due: next, run: Run::Every(period, run) });
            }
            due.push((entry.due, entry.key, entry.run));
        }
        self.entries = kept;
        due.sort_by(|a, b| a.0.total_cmp(&b.0));
        due.into_iter().map(|(_, key, run)| (key, run)).collect()
    }
}

/// The app's poll for timers: fires what is due at `clock` on `timers(s)` and asks Rune to wake at the next
/// deadline. True when a timer fired.
pub fn poll<S>(s: &mut S, timers: fn(&mut S) -> &mut Timers<S>, clock: f64, tx: &mut Tx) -> bool {
    let fired = timers(s).take_due(clock);
    let changed = !fired.is_empty();
    for (key, run) in fired {
        match run {
            Run::Once(run) => run(s),
            Run::Every(_, run) => {
                if !run(s) {
                    timers(s).cancel(&key);
                }
            }
        }
    }
    if let Some(due) = timers(s).next() {
        tx.wake_at(due);
    }
    changed
}

#[cfg(test)]
mod tests;
