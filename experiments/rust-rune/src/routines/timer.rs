//! Every timer the Routines pages wait on, behind [`due`] so a scheduler can take them over:
//!
//! - [`DISPLAY_NOW_SECS`]: the pages redraw "12 min ago" and "Next 10:45" every 30 seconds while open
//!   (`useDisplayNow(30_000)` and `RoutinePage`'s interval).
//! - [`AUTOSAVE_SECS`]: a flow's draft saves 600 ms after its last change (`FlowPage`'s autosave).
//! - [`COPIED_SECS`]: Copy reads Copied for 1.5 seconds (`HookUrl`).

use rune::Tx;

use crate::app::State;
use crate::data::Millis;

pub const DISPLAY_NOW_SECS: f64 = 30.0;
pub const AUTOSAVE_SECS: f64 = 0.6;
pub const COPIED_SECS: f64 = 1.5;

/// When each timer fires next, in the window's clock.
#[derive(Clone, Debug, Default)]
pub struct Timers {
    pub display_at: Option<f64>,
    pub autosave_at: Option<f64>,
    pub copied_until: Option<f64>,
    /// The clock of the last poll, which a handler schedules from.
    pub last_clock: f64,
}

impl Timers {
    /// A draft changed: it saves [`AUTOSAVE_SECS`] after this, unless it changes again first.
    pub fn draft_changed(&mut self) {
        self.autosave_at = Some(self.last_clock + AUTOSAVE_SECS);
    }

    pub fn copied(&mut self, clock: f64) {
        self.copied_until = Some(clock + COPIED_SECS);
    }

    pub fn is_copied(&self) -> bool {
        self.copied_until.is_some()
    }
}

/// Whether a timer set for `at` has fired by `clock`; one not set never does.
pub fn due(at: Option<f64>, clock: f64) -> bool {
    at.is_some_and(|at| clock >= at)
}

/// The system clock in milliseconds.
pub fn system_now() -> Millis {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as Millis)
}

pub fn poll(s: &mut State, clock: f64, tx: &mut Tx) -> bool {
    let mut changed = false;
    let timers = &mut s.routines.timers;
    timers.last_clock = clock;
    if s.routines.open && s.routines.clock.is_none() {
        if due(timers.display_at, clock) || timers.display_at.is_none() {
            changed |= timers.display_at.is_some();
            timers.display_at = Some(clock + DISPLAY_NOW_SECS);
        }
    } else {
        timers.display_at = None;
    }
    if due(timers.copied_until, clock) {
        timers.copied_until = None;
        changed = true;
    }
    let save = due(timers.autosave_at, clock);
    if save {
        timers.autosave_at = None;
    }
    for at in [timers.display_at, timers.copied_until, timers.autosave_at].into_iter().flatten() {
        tx.wake_at(at);
    }
    if save {
        s.flow_autosave();
        changed = true;
    }
    changed
}
