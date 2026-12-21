//! The reads a push asks for ([`Follow`]), and how each answer lands in the store.

use serde_json::{Value, json};

use super::daemon::Daemon;
use super::driver::block_on;
use super::map;
use super::store::Reducer;
use super::topics::Follow;
use crate::data::{ChatRuns, LOCAL, PullRequestSnapshot, StateRead, UsageSnapshot};
use crate::logic::identity::scopes::{computer_of_key, qualify_key, unqualify_key};

/// What a [`Follow`] read.
pub enum Landed {
    Usage(UsageSnapshot),
    Models(crate::data::AgentModels),
    RemoteState { computer: String, scope: String, read: StateRead },
    RemoteRuns(String, ChatRuns),
    PullRequests(String, PullRequestSnapshot),
    Cached(String, Value),
}

fn call(daemon: &Daemon, computer: &str, method: &str, args: Value) -> anyhow::Result<Value> {
    if computer == LOCAL { block_on(daemon.call(method, args)) } else { block_on(daemon.invoke(computer, method, args)) }
}

/// Runs the read `follow` asks for, on this thread. [`Follow::Computers`] is the driver's whole refresh. A Project
/// whose pull requests can't be read holds none, and a cached read that fails holds `null`, so the window does not
/// ask again at once.
pub fn read(daemon: &Daemon, follow: &Follow) -> anyhow::Result<Option<Landed>> {
    Ok(Some(match follow {
        Follow::Computers => return Ok(None),
        Follow::Usage => Landed::Usage(crate::data::UsageSnapshot::read(&call(daemon, LOCAL, "usage:cached", json!([]))?)),
        Follow::Models => Landed::Models(map::agent_models(&call(daemon, LOCAL, "agent:models", json!([]))?)),
        Follow::RemoteState { computer, scope } => {
            let body = call(daemon, computer, "state:read", json!([unqualify_key(scope)]))?;
            Landed::RemoteState { computer: computer.clone(), scope: scope.clone(), read: map::state_read(&body)? }
        }
        Follow::RemoteRuns(computer) => {
            let mut runs = map::chat_runs(&call(daemon, computer, "chat:runs", json!([]))?)?;
            runs.runs = runs.runs.into_iter().map(|(key, run)| (qualify_key(Some(computer), &key).unwrap_or(key), run)).collect();
            Landed::RemoteRuns(computer.clone(), runs)
        }
        Follow::PullRequests(scope) => {
            let computer = computer_of_key(scope);
            let body = call(daemon, computer, "pull-requests:snapshot", json!([unqualify_key(scope)]));
            let snapshot = body.map(|body| super::review::pull_request_snapshot(&body)).unwrap_or_default();
            Landed::PullRequests(scope.clone(), snapshot)
        }
        Follow::Cached { key, computer, method, args } => {
            let args = serde_json::from_str(args).unwrap_or(Value::Null);
            Landed::Cached(key.clone(), call(daemon, computer, method, args).unwrap_or(Value::Null))
        }
    }))
}

/// Puts what a read found in the store.
pub fn land(reducer: &mut Reducer, landed: Landed) {
    match landed {
        Landed::Usage(usage) => reducer.usage = usage,
        Landed::Models(models) => reducer.set_models(models),
        Landed::RemoteState { computer, scope, read } => {
            if let Some(remote) = reducer.remote.get_mut(&computer) {
                remote.states.insert(scope, read);
            }
        }
        Landed::RemoteRuns(computer, runs) => {
            if let Some(remote) = reducer.remote.get_mut(&computer) {
                remote.runs = runs;
            }
        }
        Landed::PullRequests(scope, snapshot) => {
            if reducer.pull_requests.insert(scope, snapshot.clone()).as_ref() != Some(&snapshot) {
                reducer.lists += 1;
            }
        }
        Landed::Cached(key, value) => {
            reducer.cached.insert(key, (std::time::Instant::now(), value));
        }
    }
    reducer.touch();
}
