//! The input queue (`createSimulatorInputQueue`): one call in flight, consecutive moves with as many contacts
//! collapse into the newest, a gesture's begin and end are never dropped, and a backlog past the limit ends the
//! session.

use std::collections::VecDeque;

use super::types::{Input, TouchPhase};

/// How many events may wait before the session ends.
pub const LIMIT: usize = 32;

pub const TOO_SLOW: &str = "Connection is too slow for input. Retry the simulator.";

/// The backlog passed the limit: the queue emptied and stopped taking events.
#[derive(Debug, PartialEq, Eq)]
pub struct Overflow;

#[derive(Debug)]
pub struct InputQueue {
    waiting: VecDeque<Input>,
    sending: bool,
    disposed: bool,
    limit: usize,
}

impl Default for InputQueue {
    fn default() -> Self {
        InputQueue::with_limit(LIMIT)
    }
}

impl InputQueue {
    pub fn with_limit(limit: usize) -> InputQueue {
        InputQueue { waiting: VecDeque::new(), sending: false, disposed: false, limit }
    }

    /// Queues `event`, or replaces the last one waiting when both are moves of as many contacts.
    pub fn push(&mut self, event: Input) -> Result<(), Overflow> {
        if self.disposed {
            return Ok(());
        }
        if let (Input::Touch { phase: TouchPhase::Move, points }, Some(Input::Touch { phase: TouchPhase::Move, points: last })) =
            (&event, self.waiting.back())
            && points.len() == last.len()
        {
            if let Some(back) = self.waiting.back_mut() {
                *back = event;
            }
            return Ok(());
        }
        if self.waiting.len() >= self.limit {
            self.dispose();
            return Err(Overflow);
        }
        self.waiting.push_back(event);
        Ok(())
    }

    /// The next event to send while none is in flight; [`InputQueue::sent`] once it answers.
    pub fn take(&mut self) -> Option<Input> {
        if self.sending || self.disposed {
            return None;
        }
        let event = self.waiting.pop_front()?;
        self.sending = true;
        Some(event)
    }

    pub fn sent(&mut self) {
        self.sending = false;
    }

    pub fn sending(&self) -> bool {
        self.sending
    }

    /// Drops what waits and takes nothing more; a call in flight answers into an ignored epoch.
    pub fn dispose(&mut self) {
        self.disposed = true;
        self.waiting.clear();
    }

    pub fn disposed(&self) -> bool {
        self.disposed
    }

    pub fn len(&self) -> usize {
        self.waiting.len()
    }

    pub fn is_empty(&self) -> bool {
        self.waiting.is_empty()
    }
}
