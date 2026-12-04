//! What Enter and the send button do (`PromptComposer.tsx` `send`, `canSend`, `canStop`, `queuesFollowUp`):
//!
//! - `canSend`: the prompt has text, or an image or a file is attached.
//! - A turn runs and nothing can be sent: the button is Stop. With something to send, a follow-up steers the running
//!   turn ("Send now"), unless Settings › Chat says Queue, the Chat is compacting, or the provider cannot steer: then
//!   it waits in the queue ("Queue message", placeholder "Queue a message for the next turn…").
//! - Idle: "Send". Enter sends (Shift+Enter is a newline); Enter with nothing to send does nothing, never stops.

pub use crate::data::Delivery;

/// What the send button and Enter do right now.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SendAction {
    Send,
    Steer,
    Queue,
    Stop,
    Nothing,
}

/// Everything the table reads.
#[derive(Clone, Copy, Debug, Default)]
pub struct SendState {
    pub can_send: bool,
    pub running: bool,
    pub can_steer: bool,
    pub follow_ups: Delivery,
    pub compacting: bool,
    pub blocked: bool,
    /// A dictation take is under way: the button waits for its words, Enter doesn't.
    pub dictating: bool,
}

impl SendState {
    /// `queuesFollowUp`.
    pub fn queues_follow_up(&self) -> bool {
        self.follow_ups == Delivery::Queue || self.compacting || !self.can_steer
    }

    /// What the button does: `canStop` first, then the disabled rules, then the delivery.
    pub fn button(&self) -> SendAction {
        if self.running && !self.can_send {
            return SendAction::Stop;
        }
        if self.dictating {
            return SendAction::Nothing;
        }
        self.enter()
    }

    /// What Enter does: the same, but it never stops.
    pub fn enter(&self) -> SendAction {
        if !self.can_send || self.blocked {
            SendAction::Nothing
        } else if !self.running {
            SendAction::Send
        } else if self.queues_follow_up() {
            SendAction::Queue
        } else {
            SendAction::Steer
        }
    }

    /// The button's accessible label.
    pub fn label(&self) -> &'static str {
        match self.button() {
            SendAction::Stop => "Stop agent",
            _ if self.running && self.queues_follow_up() => "Queue message",
            _ if self.running => "Send now",
            _ => "Send",
        }
    }

    /// The prompt's placeholder while a turn runs, `None` when idle.
    pub fn running_placeholder(&self) -> Option<&'static str> {
        self.running.then(|| if self.queues_follow_up() { "Queue a message for the next turn\u{2026}" } else { "Steer the agent\u{2026}" })
    }
}
