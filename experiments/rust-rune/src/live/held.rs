//! Held states, numbered patches and resync: `apps/desktop/app/src/lib/state-events.ts` without its listeners.
//!
//! A connection that asked for patches (`daemon:state-patches`) gets each scope's state as a numbered event:
//! `{ patch, base, version, epoch, messages }`, or `{ resync: true, version, epoch }`. The patch applies only to the
//! state held at `base` in the same `epoch`; anything else (no state held yet, another epoch, a gap, a resync) reads
//! the scope again (`state:read` → `{ state, version, epoch }`). While that read runs, the scope's later patches and
//! its agent events wait; when it lands, the queued patches above its version apply in order and the events are
//! released with the result. A queued patch that does not follow on reads again, up to [`READ_TRIES`] reads; a read
//! that fails (or [`READ_TIMEOUT`] passes) leaves the scope behind and releases its events without a state.
//!
//! The snapshot carries no version, so the first numbered event of each scope reads it once.

use std::collections::{BTreeMap, BTreeSet};
use std::time::Duration;

use serde_json::Value;

use super::patch::apply_state_patch;

/// `READ_TIMEOUT_MS`: how long one re-read may take.
pub const READ_TIMEOUT: Duration = Duration::from_secs(3);

/// How many reads a scope gets before it is left behind.
pub const READ_TRIES: u32 = 3;

/// The numbered part of a state event.
#[derive(Clone, Debug, PartialEq)]
pub struct Numbered {
    pub patch: Option<Value>,
    pub base: Option<u64>,
    pub version: u64,
    pub epoch: String,
    pub resync: bool,
    /// `MessageChanges` as sent, for the message windows.
    pub messages: Option<Value>,
}

impl Numbered {
    /// The numbered fields of `payload`, when it has a `version` and an `epoch`.
    pub fn of(payload: &Value) -> Option<Numbered> {
        Some(Numbered {
            version: payload["version"].as_u64()?,
            epoch: payload["epoch"].as_str()?.to_owned(),
            patch: payload.get("patch").filter(|p| !p.is_null()).cloned(),
            base: payload["base"].as_u64(),
            resync: payload["resync"] == true,
            messages: payload.get("messages").filter(|m| m.is_object()).cloned(),
        })
    }
}

/// An agent event that waits for its scope's read.
#[derive(Clone, Debug, PartialEq)]
pub struct HeldEvent {
    pub chat: String,
    pub event: Value,
    pub seq: Option<u64>,
    /// It carried a state: it is released with the read's.
    pub with_state: bool,
}

#[derive(Clone, Debug, PartialEq)]
struct Held {
    epoch: String,
    version: u64,
    state: Value,
}

#[derive(Debug, Default)]
struct Reading {
    patches: Vec<Numbered>,
    events: Vec<HeldEvent>,
    tries: u32,
}

/// What a numbered state event did.
#[derive(Clone, Debug, PartialEq)]
pub enum Step {
    /// The patch applied: the scope's new state, and the message changes it carried.
    Applied { state: Value, messages: Option<Value> },
    /// It waits for a read; `read` when a new read must start now.
    Waiting { read: bool },
}

/// What a finished read did.
#[derive(Debug, PartialEq)]
pub enum Finish {
    /// The read and the patches queued after it: the state, and the events to release.
    Done { state: Value, version: u64, epoch: String, lean: bool, events: Vec<HeldEvent> },
    /// A queued patch did not follow on: read again.
    Again,
    /// The reads failed: the scope is behind; its events go out without a state.
    Behind { events: Vec<HeldEvent> },
    /// No read was waiting for this scope (a snapshot replaced it).
    Stale,
}

/// The held states and the scopes being read again.
#[derive(Debug, Default)]
pub struct HeldStates {
    held: BTreeMap<String, Held>,
    reading: BTreeMap<String, Reading>,
    behind: BTreeSet<String>,
}

impl HeldStates {
    pub fn is_reading(&self, scope: &str) -> bool {
        self.reading.contains_key(scope)
    }

    pub fn is_behind(&self, scope: &str) -> bool {
        self.behind.contains(scope)
    }

    /// The version held for `scope`, if any.
    pub fn version(&self, scope: &str) -> Option<u64> {
        self.held.get(scope).map(|held| held.version)
    }

    /// A whole, unnumbered state came: the held one no longer describes the scope.
    pub fn forget(&mut self, scope: &str) {
        self.held.remove(scope);
    }

    /// Starts the first read of a scope the daemon had not loaded; `false` when one is already running.
    pub fn first_read(&mut self, scope: &str) -> bool {
        if self.is_reading(scope) {
            return false;
        }
        self.reading.insert(scope.to_owned(), Reading::default());
        true
    }

    /// `stateFor`: a `project:state` (or `link:state`) event's numbered part.
    pub fn state_for(&mut self, scope: &str, payload: Numbered) -> Step {
        if let Some(reading) = self.reading.get_mut(scope) {
            reading.patches.push(payload);
            return Step::Waiting { read: false };
        }
        let follows =
            self.held.get(scope).is_some_and(|last| !payload.resync && last.epoch == payload.epoch && Some(last.version) == payload.base);
        if !follows {
            self.reading.insert(scope.to_owned(), Reading { patches: vec![payload], events: Vec::new(), tries: 0 });
            return Step::Waiting { read: true };
        }
        let Some(last) = self.held.get_mut(scope) else { return Step::Waiting { read: false } };
        last.state = apply_state_patch(&last.state, payload.patch.as_ref());
        last.version = payload.version;
        Step::Applied { state: last.state.clone(), messages: payload.messages.filter(has_changes) }
    }

    /// An `agent:event`: held while its scope is read; otherwise its numbered state (if any) goes through
    /// [`HeldStates::state_for`]. `Some` is the event's state to show with it (`None` inside: no state).
    pub fn agent(&mut self, scope: &str, numbered: Option<Numbered>, event: HeldEvent) -> AgentStep {
        if let Some(reading) = self.reading.get_mut(scope) {
            if let Some(numbered) = numbered {
                reading.patches.push(numbered);
            }
            reading.events.push(event);
            return AgentStep::Held { read: false };
        }
        let Some(numbered) = numbered else { return AgentStep::Release { event: Box::new(event), state: None } };
        match self.state_for(scope, numbered) {
            Step::Applied { state, messages } => AgentStep::Release { event: Box::new(event), state: Some((state, messages)) },
            Step::Waiting { read } => {
                if let Some(reading) = self.reading.get_mut(scope) {
                    reading.events.push(HeldEvent { with_state: true, ..event });
                }
                AgentStep::Held { read }
            }
        }
    }

    /// A read of `scope` finished (`state`, `version`, `epoch`, or why it failed).
    pub fn finish(&mut self, scope: &str, read: Result<(Value, u64, String), String>) -> Finish {
        let Some(reading) = self.reading.get_mut(scope) else { return Finish::Stale };
        reading.tries += 1;
        let Ok((state, version, epoch)) = read else { return self.leave_behind(scope) };
        let mut current = Held { epoch, version, state };
        let mut gap = false;
        for payload in reading.patches.drain(..) {
            if payload.epoch != current.epoch || payload.version <= current.version {
                continue;
            }
            if payload.resync || payload.base != Some(current.version) {
                gap = true;
                break;
            }
            current.state = apply_state_patch(&current.state, payload.patch.as_ref());
            current.version = payload.version;
        }
        if gap {
            if reading.tries < READ_TRIES {
                return Finish::Again;
            }
            return self.leave_behind(scope);
        }
        let reading = self.reading.remove(scope).unwrap_or_default();
        self.behind.remove(scope);
        let lean = current.state["messagesInChats"] == true;
        let (state, version, epoch) = (current.state.clone(), current.version, current.epoch.clone());
        self.held.insert(scope.to_owned(), current);
        Finish::Done { state, version, epoch, lean, events: reading.events }
    }

    fn leave_behind(&mut self, scope: &str) -> Finish {
        let reading = self.reading.remove(scope).unwrap_or_default();
        self.held.remove(scope);
        self.behind.insert(scope.to_owned());
        Finish::Behind { events: reading.events.into_iter().map(|event| HeldEvent { with_state: false, ..event }).collect() }
    }

    /// `restoreSnapshot`: a new snapshot holds `scopes`; a read in flight for one of them is dropped and its events are
    /// released without a state.
    pub fn restore(&mut self, scopes: &[String]) -> Vec<HeldEvent> {
        let mut released = Vec::new();
        for scope in scopes {
            if let Some(reading) = self.reading.remove(scope) {
                released.extend(reading.events.into_iter().map(|event| HeldEvent { with_state: false, ..event }));
            }
        }
        released
    }
}

/// What an agent event does.
#[derive(Debug, PartialEq)]
pub enum AgentStep {
    /// Fold it now, with the scope's patched state and its message changes when it carried one.
    Release { event: Box<HeldEvent>, state: Option<(Value, Option<Value>)> },
    /// It waits for its scope's read; `read` when a new read must start now.
    Held { read: bool },
}

fn has_changes(messages: &Value) -> bool {
    let len = |key: &str| messages[key].as_array().map_or(0, Vec::len);
    len("changed") + len("removed") > 0
}
