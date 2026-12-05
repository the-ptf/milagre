//! The PR panel's calls (`pr:*`) and the PR poll's snapshot (`pull-requests:snapshot`).

use std::collections::BTreeMap;
use std::sync::Arc;

use anyhow::anyhow;
use serde_json::{Value, json};

use super::{count, list, read, refused, some_text, text, write};
use crate::data::review::PrFileRef;
use crate::data::review::pr::{
    Check, Comment, Label, MergeMethod, Outcome, PrFile, PrWrite, PullRequestDetail, PullState, RepoLabel, ReviewDecision, Reviewer,
    ReviewerState, Side, Thread,
};
use crate::data::{ActionReply, DataFuture, PullRequestSnapshot, then};
use crate::live::writes::Calls;
use crate::logic::diff::git::{DiffFileResult, DiffStatus};
use crate::logic::prs::blockers::{Checks, PrState, PullRequestStatus};
use crate::logic::usage::time::parse_iso_ms;

fn at(value: &Value, key: &str) -> i64 {
    value[key].as_str().and_then(parse_iso_ms).unwrap_or(0)
}

fn comment(value: &Value) -> Comment {
    Comment {
        id: text(value, "id"),
        author: text(value, "author"),
        body: text(value, "body"),
        created_at: at(value, "createdAt"),
        pending: value["pending"] == true,
    }
}

fn detail(pr: &Value) -> Option<PullRequestDetail> {
    let state = match pr["state"].as_str()? {
        "OPEN" => PullState::Open,
        "MERGED" => PullState::Merged,
        "CLOSED" => PullState::Closed,
        _ => return None,
    };
    Some(PullRequestDetail {
        number: u32::try_from(pr["number"].as_u64()?).ok()?,
        url: text(pr, "url"),
        title: text(pr, "title"),
        body: text(pr, "body"),
        state,
        is_draft: pr["isDraft"] == true,
        author: text(pr, "author"),
        created_at: at(pr, "createdAt"),
        updated_at: at(pr, "updatedAt"),
        base_ref_name: text(pr, "baseRefName"),
        base_ref_oid: text(pr, "baseRefOid"),
        head_ref_name: text(pr, "headRefName"),
        head_ref_oid: text(pr, "headRefOid"),
        additions: count(pr, "additions"),
        deletions: count(pr, "deletions"),
        changed_files: count(pr, "changedFiles"),
        merge_state_status: text(pr, "mergeStateStatus"),
        review_decision: match pr["reviewDecision"].as_str() {
            Some("APPROVED") => Some(ReviewDecision::Approved),
            Some("CHANGES_REQUESTED") => Some(ReviewDecision::ChangesRequested),
            Some("REVIEW_REQUIRED") => Some(ReviewDecision::ReviewRequired),
            _ => None,
        },
        auto_merge: pr["autoMerge"]["method"].as_str().and_then(MergeMethod::from_key),
        viewer_can_merge_as_admin: pr["viewerCanMergeAsAdmin"] == true,
        viewer_is_author: pr["viewerIsAuthor"] == true,
        checks: list(pr, "checks", |check| {
            Some(Check {
                name: text(check, "name"),
                workflow: some_text(check, "workflow"),
                outcome: match check["outcome"].as_str()? {
                    "pass" => Outcome::Pass,
                    "fail" => Outcome::Fail,
                    "running" => Outcome::Running,
                    "skipped" => Outcome::Skipped,
                    _ => Outcome::Neutral,
                },
                url: some_text(check, "url"),
            })
        }),
        reviewers: list(pr, "reviewers", |reviewer| {
            Some(Reviewer {
                login: some_text(reviewer, "login")?,
                state: match reviewer["state"].as_str()? {
                    "APPROVED" => ReviewerState::Approved,
                    "CHANGES_REQUESTED" => ReviewerState::ChangesRequested,
                    "COMMENTED" => ReviewerState::Commented,
                    "DISMISSED" => ReviewerState::Dismissed,
                    _ => ReviewerState::Requested,
                },
                stale: reviewer["stale"] == true,
                team: reviewer["team"] == true,
            })
        }),
        labels: list(pr, "labels", |label| Some(Label { name: some_text(label, "name")?, color: text(label, "color") })),
        files: list(pr, "files", |file| {
            Some(PrFile {
                path: some_text(file, "path")?,
                old_path: some_text(file, "oldPath"),
                additions: count(file, "additions"),
                deletions: count(file, "deletions"),
                status: match file["status"].as_str() {
                    Some("added") => DiffStatus::Added,
                    Some("deleted") => DiffStatus::Deleted,
                    Some("renamed") => DiffStatus::Renamed,
                    _ => DiffStatus::Modified,
                },
            })
        }),
        threads: list(pr, "threads", |thread| {
            Some(Thread {
                id: some_text(thread, "id")?,
                path: text(thread, "path"),
                line: thread["line"].as_u64().and_then(|line| u32::try_from(line).ok()),
                side: if thread["side"] == "LEFT" { Side::Left } else { Side::Right },
                resolved: thread["resolved"] == true,
                outdated: thread["outdated"] == true,
                comments: list(thread, "comments", |entry| Some(comment(entry))),
            })
        }),
        comments: list(pr, "comments", |entry| Some(comment(entry))),
        pending_review: pr["pendingReview"]["count"].as_u64().and_then(|count| u32::try_from(count).ok()),
        local_commits: count(pr, "localCommits"),
    })
}

/// `pr:detail [{ cwd, number }]`.
pub fn pr_detail(calls: &Calls, cwd: &str, number: u32) -> DataFuture<PullRequestDetail> {
    let future = read(calls, cwd, "pr:detail", json!({ "cwd": cwd, "number": number }));
    then(future, |answer| {
        let answer = refused(answer, "Couldn't read this PR.")?;
        detail(&answer["pr"]).ok_or_else(|| anyhow!("Milagre answered with a PR this window can't read."))
    })
}

/// `pr:diff-file [{ cwd, base, head, path, oldPath }]`.
pub fn pr_diff_file(calls: &Calls, cwd: &str, file: PrFileRef) -> DataFuture<DiffFileResult> {
    let request = json!({ "cwd": cwd, "base": file.base, "head": file.head, "path": file.path, "oldPath": file.old_path });
    then(read(calls, cwd, "pr:diff-file", request), |answer| Ok(super::git::file_result(&refused(answer, "Couldn't read this file.")?)))
}

/// `pr:labels [{ cwd }]`.
pub fn pr_labels(calls: &Calls, cwd: &str) -> DataFuture<Vec<RepoLabel>> {
    then(read(calls, cwd, "pr:labels", json!({ "cwd": cwd })), |answer| {
        let answer = refused(answer, "Couldn't read the labels.")?;
        Ok(list(&answer, "labels", |label| {
            Some(RepoLabel { name: some_text(label, "name")?, color: text(label, "color"), description: text(label, "description") })
        }))
    })
}

/// `pr:reviewer-candidates [{ cwd }]`.
pub fn pr_reviewer_candidates(calls: &Calls, cwd: &str) -> DataFuture<Vec<String>> {
    then(read(calls, cwd, "pr:reviewer-candidates", json!({ "cwd": cwd })), |answer| {
        let answer = refused(answer, "Couldn't read the reviewers.")?;
        Ok(list(&answer, "logins", |login| login.as_str().map(str::to_owned)))
    })
}

fn request(cwd: &str, number: u32, write: &PrWrite) -> (&'static str, Value) {
    match write {
        PrWrite::Merge { method, auto: Some(true), .. } => {
            ("pr:merge", json!({ "cwd": cwd, "number": number, "method": method.key(), "auto": true }))
        }
        PrWrite::Merge { method, auto: Some(false), .. } => {
            ("pr:merge", json!({ "cwd": cwd, "number": number, "method": method.key(), "disableAuto": true }))
        }
        PrWrite::Merge { method, admin, auto: None } => {
            ("pr:merge", json!({ "cwd": cwd, "number": number, "method": method.key(), "admin": admin }))
        }
        PrWrite::Ready { draft: false } => ("pr:ready", json!({ "cwd": cwd, "number": number })),
        PrWrite::Ready { draft: true } => ("pr:ready", json!({ "cwd": cwd, "number": number, "draft": true })),
        PrWrite::Reviewers { add, remove } => {
            ("pr:request-reviewers", json!({ "cwd": cwd, "number": number, "add": add, "remove": remove }))
        }
        PrWrite::Labels { add, remove } => {
            let add: Vec<&str> = add.iter().map(|label| label.name.as_str()).collect();
            ("pr:set-labels", json!({ "cwd": cwd, "number": number, "add": add, "remove": remove }))
        }
        PrWrite::Reply { thread, body } => ("pr:reply", json!({ "cwd": cwd, "number": number, "threadId": thread, "body": body })),
        PrWrite::Comment { path, side, line, start_line, body } => {
            let mut request = json!({
                "cwd": cwd, "number": number, "path": path, "line": line,
                "side": if *side == Side::Left { "LEFT" } else { "RIGHT" }, "body": body,
            });
            if let Some(start) = start_line.filter(|start| start < line) {
                request["startLine"] = json!(start);
            }
            ("pr:comment", request)
        }
        PrWrite::Resolve { thread, resolved } => ("pr:resolve-thread", json!({ "cwd": cwd, "threadId": thread, "resolved": resolved })),
        PrWrite::DeleteComment { id } => ("pr:delete-comment", json!({ "cwd": cwd, "commentId": id })),
        PrWrite::SubmitReview { event, body } => {
            ("pr:submit-review", json!({ "cwd": cwd, "number": number, "event": event.key(), "body": body }))
        }
    }
}

/// One write to the PR `number` of the repository at `cwd`; GitHub's refusal is an error with its message.
pub fn pr_write(calls: &Calls, cwd: &str, number: u32, write_: PrWrite) -> DataFuture<ActionReply> {
    let (method, body) = request(cwd, number, &write_);
    then(write(calls, cwd, method, body), |answer| {
        if answer["ok"] == true {
            return Ok(ActionReply::default());
        }
        Err(anyhow!("{}", answer["message"].as_str().unwrap_or("GitHub didn't take that change.")))
    })
}

fn pull_request(value: &Value) -> Option<PullRequestStatus> {
    Some(PullRequestStatus {
        number: Some(u32::try_from(value["number"].as_u64()?).ok()?),
        title: text(value, "title"),
        url: text(value, "url"),
        state: match value["state"].as_str() {
            Some("OPEN") => PrState::Open,
            Some("MERGED") => PrState::Merged,
            Some("CLOSED") => PrState::Closed,
            _ => PrState::Other,
        },
        has_conflicts: value["hasConflicts"] == true,
        conflict_status_known: value["conflictStatusKnown"].as_bool(),
        is_behind: value["isBehind"] == true,
        changes_requested: value["changesRequested"] == true,
        checks: match value["checks"].as_str() {
            Some("passed") => Some(Checks::Passed),

            Some("running") => Some(Checks::Running),
            Some("failed") => Some(Checks::Failed),
            _ => None,
        },
        ready_to_merge: value["readyToMerge"] == true,
        is_draft: value["isDraft"] == true,
    })
}

/// `pull-requests:snapshot`'s answer: each Worktree's branch PR by folder and each Chat-named PR by folder and ref
/// (`null`: looked, found none).
pub fn pull_request_snapshot(value: &Value) -> PullRequestSnapshot {
    let worktrees = value["worktrees"]
        .as_object()
        .map(|folders| folders.iter().map(|(folder, pr)| (Arc::from(folder.as_str()), pull_request(pr))).collect())
        .unwrap_or_default();
    let chats = value["chats"]
        .as_object()
        .map(|folders| {
            folders
                .iter()
                .map(|(folder, refs)| {
                    let refs: BTreeMap<Arc<str>, Option<PullRequestStatus>> = refs
                        .as_object()
                        .map(|refs| refs.iter().map(|(reference, pr)| (Arc::from(reference.as_str()), pull_request(pr))).collect())
                        .unwrap_or_default();
                    (Arc::from(folder.as_str()), refs)
                })
                .collect()
        })
        .unwrap_or_default();
    PullRequestSnapshot { worktrees, chats, pending: value["pending"] == true }
}
