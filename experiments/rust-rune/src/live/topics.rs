//! The daemon pushes the store does not fold, as main's renderer follows them: a few make the driver read again
//! ([`Follow`]), every other one moves its channel's version ([`Topics`]) so a page that reads that data (Routines,
//! Designs, Settings) reads it again.
//!
//! - `usage:changed`: `usage:cached` again.
//! - `computers:changed` (a `ComputersSnapshot`): the paired computers at once, and each online one read again.
//! - `computers:event` (`{ computerId, channel, payload }`): a paired computer's `project:state` reads that scope again,
//!   its `agent:event` its `chat:runs`, its `usage:changed` its `usage:cached`; any other channel moves as `<channel>`
//!   does here.
//! - `chat:btw-event` (`{ chatId, btw }`), here or from a paired computer: also kept as `chat:btw-event|<chatId>`, so
//!   the open Chat's side question never misses its push behind another Chat's.
//! - `pull-requests:changed` (`{ projectPath }`): that Project's `pull-requests:snapshot` again.

use std::collections::BTreeMap;

use serde_json::Value;

use crate::data::keyed_channel;
use crate::data::panel::PanelAsks;

/// A read the driver makes because of a push.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Follow {
    Usage,
    /// This computer's `agent:models`, after a CLI update.
    Models,
    /// The paired computers, from the snapshot the push carried.
    Computers,
    /// A paired computer's scope, by its key here (`<computer>|<path>`: the host names a paired computer's pushes
    /// as this window does).
    RemoteState {
        computer: String,
        scope: String,
    },
    /// A paired computer's turns.
    RemoteRuns(String),
    /// A Project's pull requests, by scope key.
    PullRequests(String),
    /// A read the window holds under `key` for views that read at once (the composer's files and skills, a Chat's
    /// undo points): `method` on `computer` with `args` (JSON text).
    Cached {
        key: String,
        computer: String,
        method: String,
        args: String,
    },
}

/// Each channel's version: +1 for every push on it.
#[derive(Clone, Debug, Default)]
pub struct Topics {
    versions: BTreeMap<String, u64>,
    last: BTreeMap<String, Value>,
    /// What the host asked of the Browser panel.
    pub asks: PanelAsks,
}

impl Topics {
    pub fn version(&self, channel: &str) -> u64 {
        self.versions.get(channel).copied().unwrap_or(0)
    }

    /// Moves `channel`: a push, or a change this window made that pages follow like one.
    pub fn bump(&mut self, channel: &str) {
        *self.versions.entry(channel.to_owned()).or_default() += 1;
    }

    /// What `channel` last carried.
    pub fn last(&self, channel: &str) -> Option<Value> {
        self.last.get(channel).cloned()
    }

    /// Takes a push the store does not fold: moves its channel and answers what to read again.
    pub fn saw(&mut self, channel: &str, payload: &Value) -> Vec<Follow> {
        self.keep(channel, payload);
        self.asks.saw(channel, payload);
        match channel {
            "usage:changed" => vec![Follow::Usage],
            "computers:changed" => vec![Follow::Computers],
            "pull-requests:changed" => {
                payload["projectPath"].as_str().map(|path| vec![Follow::PullRequests(path.to_owned())]).unwrap_or_default()
            }
            "computers:event" => self.remote(payload),
            _ => Vec::new(),
        }
    }

    fn remote(&mut self, event: &Value) -> Vec<Follow> {
        let (Some(computer), Some(channel)) = (event["computerId"].as_str(), event["channel"].as_str()) else { return Vec::new() };
        let payload = &event["payload"];
        match channel {
            "project:state" => payload["path"]
                .as_str()
                .map(|scope| vec![Follow::RemoteState { computer: computer.to_owned(), scope: scope.to_owned() }])
                .unwrap_or_default(),
            "agent:event" => vec![Follow::RemoteRuns(computer.to_owned())],
            "pull-requests:changed" => {
                payload["projectPath"].as_str().map(|scope| vec![Follow::PullRequests(scope.to_owned())]).unwrap_or_default()
            }
            "usage:changed" => vec![Follow::Cached {
                key: super::reads::remote_key("usage:cached", computer),
                computer: computer.to_owned(),
                method: "usage:cached".to_owned(),
                args: "[]".to_owned(),
            }],
            other => {
                self.keep_keyed(other, payload);
                self.bump(other);
                Vec::new()
            }
        }
    }

    /// Moves `channel` and keeps what it carried.
    fn keep(&mut self, channel: &str, payload: &Value) {
        self.keep_keyed(channel, payload);
        self.bump(channel);
        self.last.insert(channel.to_owned(), payload.clone());
    }

    /// Keeps a per-Chat push under the Chat it names too ([`keyed_channel`]).
    fn keep_keyed(&mut self, channel: &str, payload: &Value) {
        if let Some(keyed) = keyed_channel(channel, payload) {
            self.bump(&keyed);
            self.last.insert(keyed, payload.clone());
        }
    }
}
