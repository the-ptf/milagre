//! Angelo's snapshot scenes: the empty thread, then one with a sent message and its task.

use crate::app::State;

pub fn empty(s: &mut State) {
    s.show_angelo();
}

pub fn thread(s: &mut State) {
    s.show_angelo();
    s.angelo_send("Review today's PRs");
}
