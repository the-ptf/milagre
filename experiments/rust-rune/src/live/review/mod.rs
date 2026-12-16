//! The Changes and PR panels on the daemon, each call the one main's desktop sends through `window.milagre.git` and
//! `window.milagre.pr`, with the same request object:
//!
//! - Reads ([`pr`]): `pr:detail`, `pr:diff-file`, `pr:labels`, `pr:reviewer-candidates`, on the [`REVIEW`] lane of the
//!   cwd's computer. Every answer is `{ ok: true, .. }` or `{ ok: false, message }`, the latter an error with the
//!   message.
//! - Reads ([`git`]): `git:diff-files`, `git:diff-file`, `git:history` and the commit dialog's `git:changes` and
//!   `git:generate`.
//! - Writes: `pr:merge`, `pr:ready`, `pr:request-reviewers`, `pr:set-labels`, `pr:reply`, `pr:comment`,
//!   `pr:resolve-thread`, `pr:delete-comment` and `pr:submit-review` ([`pr_write`]), and the dialog's `git:commit`,
//!   `git:push` and `git:open-pr` ([`repo_write`]), started at once on the writes lane.
//! - [`review_threads`] counts a PR's open threads from its `pr:detail`, and [`pull_request_snapshot`] decodes
//!   `pull-requests:snapshot`.
//!
//! A cwd is passed through unchanged: on a paired computer it is `<computer>|<folder>` and the host strips the prefix.

mod git;
mod pr;

use anyhow::anyhow;
use serde_json::{Value, json};

use super::calls::WRITES;
use super::writes::Calls;
use crate::data::{DataFuture, then};
use crate::logic::identity::scopes::computer_of_key;

pub use git::{diff_file, diff_files, history, repo_changes, repo_generate, repo_write};
pub use pr::{pr_detail, pr_diff_file, pr_labels, pr_reviewer_candidates, pr_write, pull_request_snapshot};

/// The lane the panels' reads share.
pub const REVIEW: &str = "review";

fn read(calls: &Calls, cwd: &str, method: &str, request: Value) -> DataFuture<Value> {
    calls.request(REVIEW, computer_of_key(cwd), method, json!([request]))
}

fn write(calls: &Calls, cwd: &str, method: &str, request: Value) -> DataFuture<Value> {
    calls.send(WRITES, computer_of_key(cwd), method, json!([request]))
}

fn text(value: &Value, key: &str) -> String {
    value[key].as_str().unwrap_or_default().to_owned()
}

fn some_text(value: &Value, key: &str) -> Option<String> {
    value[key].as_str().map(str::to_owned)
}

fn count(value: &Value, key: &str) -> u32 {
    u32::try_from(value[key].as_u64().unwrap_or(0)).unwrap_or(u32::MAX)
}

fn list<T>(value: &Value, key: &str, each: impl Fn(&Value) -> Option<T>) -> Vec<T> {
    value[key].as_array().map(|items| items.iter().filter_map(each).collect()).unwrap_or_default()
}

/// `answer` unless it is `{ ok: false, message }`, which is an error with the message.
fn refused(answer: Value, fallback: &str) -> anyhow::Result<Value> {
    if answer["ok"] == false {
        return Err(anyhow!("{}", answer["message"].as_str().unwrap_or(fallback)));
    }
    Ok(answer)
}

/// The review comments pill as main counts it (`openThreads` of the PR's `pr:detail`): threads not resolved with a
/// comment that isn't pending. The PR is read in the Project's own folder, by the number its URL ends with.
pub fn review_threads(calls: &Calls, scope: &str, url: &str) -> DataFuture<u32> {
    let Some(number) = url.trim_end_matches('/').rsplit('/').next().and_then(|number| number.parse().ok()) else {
        return crate::data::ready(Ok(0));
    };
    then(pr_detail(calls, scope, number), |pr| {
        let open = pr.threads.iter().filter(|thread| !thread.resolved && thread.comments.iter().any(|comment| !comment.pending));
        Ok(u32::try_from(open.count()).unwrap_or(u32::MAX))
    })
}
