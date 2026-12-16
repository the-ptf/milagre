//! The Changes panel's and the commit dialog's calls (`git:*`).

use anyhow::{Context as _, anyhow};
use serde_json::{Value, json};

use super::{count, list, read, refused, some_text, text, write};
use crate::data::review::DiffQuery;
use crate::data::review::repo::{
    CommitFailure, CommitKind, GeneratedText, GitChanges, GitFileChange, GitFileStatus, GitPullRequest, PrFailure, PushFailure, RepoChanges,
};
use crate::data::{ActionReply, DataFuture, RepoReply, RepoWrite, then};
use crate::live::writes::Calls;
use crate::logic::diff::codes::GitCode;
use crate::logic::diff::git::{
    AutomaticBase, CommitStats, DiffFileEntry, DiffFileResult, DiffFilesRepo, DiffFilesResult, DiffMode, DiffStatus, GitBranch, GitCommit,
    GitHistory, GitHistoryRepo, ProjectDefault, StatsUnavailable,
};

fn mode(mode: DiffMode) -> &'static str {
    match mode {
        DiffMode::Uncommitted => "uncommitted",
        DiffMode::Committed => "committed",
    }
}

fn query_request(cwd: &str, query: &DiffQuery) -> Value {
    let mut request = json!({ "cwd": cwd, "mode": mode(query.mode) });
    if let Some(base) = &query.base {
        request["base"] = json!(base);
    }
    if let Some(commit) = &query.commit {
        request["commit"] = json!(commit);
    }
    request
}

fn files_result(value: &Value) -> anyhow::Result<DiffFilesResult> {
    if value["isRepo"] == false {
        return Ok(DiffFilesResult::NotRepo { message: some_text(value, "message").unwrap_or_else(|| "Not a Git repository".into()) });
    }
    if value["isRepo"] != true {
        return Err(anyhow!("git:diff-files answered without isRepo: {value}"));
    }
    let files = value["files"]
        .as_array()
        .context("git:diff-files: files")?
        .iter()
        .map(|file| {
            let status = match file["status"].as_str() {
                Some("added") => DiffStatus::Added,
                Some("deleted") => DiffStatus::Deleted,
                Some("renamed") => DiffStatus::Renamed,
                Some("modified") => DiffStatus::Modified,
                other => return Err(anyhow!("git:diff-files: status {other:?}")),
            };
            Ok(DiffFileEntry {
                path: some_text(file, "path").context("git:diff-files: path")?,
                old_path: some_text(file, "oldPath"),
                status,
                added: count(file, "added"),
                removed: count(file, "removed"),
                binary: file["binary"] == true,
                untracked: file["untracked"] == true,
            })
        })
        .collect::<anyhow::Result<Vec<_>>>()?;
    Ok(DiffFilesResult::Repo(DiffFilesRepo {
        commit: some_text(value, "commit"),
        commit_parent: value.get("commitParent").map(|parent| parent.as_str().map(str::to_owned)),
        truncated: value["truncated"] == true,
        base: some_text(value, "base"),
        files,
        message: some_text(value, "message"),
    }))
}

pub(super) fn file_result(value: &Value) -> DiffFileResult {
    DiffFileResult { patch: text(value, "patch"), binary: value["binary"] == true, too_large: value["tooLarge"] == true }
}

fn history_result(value: &Value) -> GitHistory {
    if value["isRepo"] == false {
        return GitHistory::NotRepo { message: some_text(value, "message").unwrap_or_else(|| "Not a Git repository".into()) };
    }
    let commits = list(value, "commits", |commit| {
        Some(GitCommit {
            sha: text(commit, "sha"),
            author: text(commit, "author"),
            email: text(commit, "email"),
            date: text(commit, "date"),
            message: text(commit, "message"),
            stats: match commit["statsUnavailable"].as_str() {
                Some("timeout") => CommitStats::Unavailable(StatsUnavailable::Timeout),
                Some(_) => CommitStats::Unavailable(StatsUnavailable::TooLarge),
                None => {
                    CommitStats::Counts { files: count(commit, "files"), added: count(commit, "added"), removed: count(commit, "removed") }
                }
            },
        })
    });
    GitHistory::Repo(Box::new(GitHistoryRepo {
        branch: some_text(value, "branch"),
        base: some_text(value, "base"),
        comparison_ref: some_text(value, "comparisonRef"),
        head: some_text(value, "head"),
        total: value["total"].as_u64().and_then(|total| u32::try_from(total).ok()),
        automatic: value.get("automatic").filter(|automatic| automatic.is_object()).map(|automatic| AutomaticBase {
            name: text(automatic, "name"),
            git_ref: some_text(automatic, "ref"),
            reason: text(automatic, "reason"),
        }),
        project_default: value
            .get("projectDefault")
            .filter(|default| default.is_object())
            .map(|default| ProjectDefault { name: text(default, "name"), git_ref: some_text(default, "ref") }),
        suggested: some_text(value, "suggested"),
        branches: value["branches"]
            .is_array()
            .then(|| list(value, "branches", |branch| Some(GitBranch { git_ref: text(branch, "ref"), name: text(branch, "name") }))),
        branches_version: some_text(value, "branchesVersion"),
        base_missing: value["baseMissing"].as_bool(),
        commits,
        has_more: value["hasMore"] == true,
        message: some_text(value, "message"),
    }))
}

/// `git:diff-files [{ cwd, mode, base, commit }]`.
pub fn diff_files(calls: &Calls, cwd: &str, query: DiffQuery) -> DataFuture<DiffFilesResult> {
    then(read(calls, cwd, "git:diff-files", query_request(cwd, &query)), |answer| files_result(&answer))
}

/// `git:diff-file [{ cwd, mode, base, commit, path, oldPath, untracked }]`.
pub fn diff_file(calls: &Calls, cwd: &str, query: DiffQuery, path: String, old_path: Option<String>) -> DataFuture<DiffFileResult> {
    let mut request = query_request(cwd, &query);
    request["path"] = json!(path);
    if query.untracked {
        request["untracked"] = json!(true);
    }
    if let Some(old_path) = old_path {
        request["oldPath"] = json!(old_path);
    }
    then(read(calls, cwd, "git:diff-file", request), |answer| Ok(file_result(&answer)))
}

/// `git:history [{ cwd, base, recordedBase, limit }]`.
pub fn history(calls: &Calls, cwd: &str, base: Option<String>, recorded: Option<String>, limit: u32) -> DataFuture<GitHistory> {
    let mut request = json!({ "cwd": cwd, "limit": limit });
    if let Some(base) = base {
        request["base"] = json!(base);
    }
    if let Some(recorded) = recorded {
        request["recordedBase"] = json!(recorded);
    }
    then(read(calls, cwd, "git:history", request), |answer| Ok(history_result(&answer)))
}

fn changes_result(value: &Value) -> anyhow::Result<GitChanges> {
    if value["isRepo"] == false {
        return Ok(GitChanges::NotRepo { message: some_text(value, "message") });
    }
    if value["isRepo"] != true {
        return Err(anyhow!("git:changes answered without isRepo: {value}"));
    }
    Ok(GitChanges::Repo(RepoChanges {
        branch: some_text(value, "branch"),
        base: text(value, "base"),
        files: list(value, "files", |file| {
            Some(GitFileChange {
                path: some_text(file, "path")?,
                status: match file["status"].as_str() {
                    Some("added") => GitFileStatus::Added,
                    Some("deleted") => GitFileStatus::Deleted,
                    _ => GitFileStatus::Modified,
                },
                added: count(file, "added"),
                removed: count(file, "removed"),
                secret: file["secret"] == true,
            })
        }),
        has_changes: value["hasChanges"] == true,
        unpushed: count(value, "unpushed"),
        ahead: count(value, "ahead"),
        has_origin: value["hasOrigin"] == true,
        remotes: count(value, "remotes"),
        pr_repo: some_text(value, "prRepo"),
        on_base: value["onBase"] == true,
        commit_blocked: some_text(value, "commitBlocked"),
        gh_ready: value["ghReady"] == true,
        gh_message: some_text(value, "ghMessage"),
        pr: value["pr"].is_object().then(|| GitPullRequest {
            number: value["pr"]["number"].as_u64().and_then(|n| u32::try_from(n).ok()),
            url: text(&value["pr"], "url"),
        }),
    }))
}

/// `git:changes [{ cwd }]`.
pub fn repo_changes(calls: &Calls, cwd: &str) -> DataFuture<GitChanges> {
    then(read(calls, cwd, "git:changes", json!({ "cwd": cwd })), |answer| changes_result(&answer))
}

/// `git:generate [{ cwd, chat }]`: the text is written from the diff alone, so the Chat's context is empty.
pub fn repo_generate(calls: &Calls, cwd: &str) -> DataFuture<GeneratedText> {
    let chat = json!({ "chatTitle": "", "firstMessage": "", "recentMessages": [], "testCommands": [] });
    then(read(calls, cwd, "git:generate", json!({ "cwd": cwd, "chat": chat })), |answer| {
        let answer = refused(answer, "Couldn't write the text.")?;
        Ok(GeneratedText {
            commit_message: text(&answer, "commitMessage"),
            pr_title: text(&answer, "prTitle"),
            pr_body: text(&answer, "prBody"),
        })
    })
}

fn code(value: &Value) -> Option<GitCode> {
    value["code"].as_str().and_then(GitCode::from_wire)
}

fn message(value: &Value) -> String {
    some_text(value, "message").unwrap_or_else(|| "Milagre didn't say why.".into())
}

fn commit_reply(answer: &Value) -> RepoReply {
    if answer["ok"] == true {
        return RepoReply::Commit(Ok(some_text(answer, "shortSha").unwrap_or_else(|| text(answer, "sha"))));
    }
    let kind = match answer["kind"].as_str() {
        Some("hook") => CommitKind::Hook,
        Some("signing") => CommitKind::Signing,
        Some("secrets") => CommitKind::Secrets,
        Some("blocked") => CommitKind::Blocked,
        Some("nothing") => CommitKind::Nothing,
        _ => CommitKind::Error,
    };
    RepoReply::Commit(Err(CommitFailure { code: code(answer), kind, message: message(answer), output: some_text(answer, "output") }))
}

fn push_reply(answer: &Value) -> RepoReply {
    if answer["ok"] == true {
        return RepoReply::Push(Ok((text(answer, "branch"), text(answer, "remote"))));
    }
    RepoReply::Push(Err(PushFailure { code: code(answer), message: message(answer), hint: some_text(answer, "hint") }))
}

fn open_pr_reply(answer: &Value) -> RepoReply {
    if answer["ok"] == true {
        return RepoReply::OpenPr(Ok((text(answer, "url"), answer["number"].as_u64().and_then(|number| u32::try_from(number).ok()))));
    }
    RepoReply::OpenPr(Err(PrFailure { code: code(answer), message: message(answer) }))
}

/// A step of the commit dialog in `cwd`: `git:commit [{ cwd, message }]`, `git:push [{ cwd }]` or `git:open-pr [{ cwd,
/// title, body }]`. A refusal is the step's own failure in the reply, not an error.
pub fn repo_write(calls: &Calls, cwd: &str, step: RepoWrite) -> DataFuture<ActionReply> {
    let request = match &step {
        RepoWrite::Commit { message } => json!({ "cwd": cwd, "message": message }),
        RepoWrite::Push => json!({ "cwd": cwd }),
        RepoWrite::OpenPr { title, body } => json!({ "cwd": cwd, "title": title, "body": body }),
    };
    then(write(calls, cwd, step.method(), request), move |answer| {
        let reply = match step {
            RepoWrite::Commit { .. } => commit_reply(&answer),
            RepoWrite::Push => push_reply(&answer),
            RepoWrite::OpenPr { .. } => open_pr_reply(&answer),
        };
        Ok(ActionReply { repo: Some(reply), ..ActionReply::default() })
    })
}
