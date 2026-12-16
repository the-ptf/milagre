//! Every timer the Routines pages wait on, on the window's shared scheduler ([`crate::ui::timers`]):
//!
//! - [`DISPLAY_NOW_SECS`]: the list and a Routine's page redraw "12 min ago" and "Next 10:45" every 30 seconds while
//!   open (`useDisplayNow(30_000)` and `RoutinePage`'s interval); a flow's page every [`FLOW_NOW_SECS`] (`FlowPage`'s).
//! - [`AUTOSAVE_SECS`]: a flow's draft saves 600 ms after its last change (`FlowPage`'s autosave).
//! - [`COPIED_SECS`]: Copy reads Copied for 1.5 seconds (`HookUrl`).

use crate::app::State;
use crate::data::Millis;

pub const DISPLAY_NOW_SECS: f64 = 30.0;
pub const FLOW_NOW_SECS: f64 = 15.0;
pub const AUTOSAVE_SECS: f64 = 0.6;
pub const COPIED_SECS: f64 = 1.5;

pub const DISPLAY: &str = "routines/display-now";
pub const AUTOSAVE: &str = "routines/autosave";
pub const COPIED: &str = "routines/copied";

impl State {
    /// A draft changed: it saves [`AUTOSAVE_SECS`] after this, unless it changes again first.
    pub fn routines_draft_changed(&mut self) {
        self.timers.after(AUTOSAVE, AUTOSAVE_SECS, State::flow_autosave);
    }

    /// The pending autosave, dropped because the draft saves now or is thrown away.
    pub fn routines_drop_autosave(&mut self) {
        self.timers.cancel(AUTOSAVE);
    }

    /// Copy was pressed: it reads Copied for [`COPIED_SECS`].
    pub fn routines_copied(&mut self) {
        self.timers.after(COPIED, COPIED_SECS, |_| {});
    }

    pub fn routines_is_copied(&self) -> bool {
        self.timers.pending(COPIED)
    }
}

/// The system clock in milliseconds.
pub fn system_now() -> Millis {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as Millis)
}

/// Keeps the display clock ticking while the pages show on the system clock, at the flow page's pace there.
pub fn arm(s: &mut State) {
    if !s.routines.open || s.routines.clock.is_some() {
        s.timers.cancel(DISPLAY);
        return;
    }
    let flow = s.routines.current().is_some_and(|routine| routine.flow.is_some());
    s.timers.every(DISPLAY, if flow { FLOW_NOW_SECS } else { DISPLAY_NOW_SECS }, |s| s.routines.open);
}
