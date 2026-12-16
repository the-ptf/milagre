use serde_json::{Value, json};

use super::fake::Fake;
use crate::data::review::pr::{Label, MergeMethod, Outcome, PrWrite, PullState, ReviewDecision, ReviewEvent, ReviewerState, Side};
use crate::data::review::repo::{CommitKind, GitChanges, GitFileStatus};
use crate::data::review::{DiffQuery, PrFileRef};
use crate::data::{RepoReply, RepoWrite, now};
use crate::live::calls::WRITES;
use crate::live::review::{self, REVIEW};
use crate::live::writes::Calls;
use crate::logic::diff::codes::GitCode;
use crate::logic::diff::git::{CommitStats, DiffFilesResult, DiffMode, DiffStatus, GitHistory};
use crate::logic::prs::blockers::{Checks, PrState};

fn calls(fake: &std::sync::Arc<Fake>) -> Calls {
    fake.clone()
}

fn pr_json(number: u32) -> Value {
    let mut pr = json!({
        "number": number, "url": format!("https://github.com/acme/widgets/pull/{number}"), "title": "Make widgets faster",
        "body": "Speeds up the widget loop.", "state": "OPEN", "isDraft": false, "author": "someone",
        "createdAt": "2026-11-10T10:00:00Z", "updatedAt": "2026-11-12T10:00:00Z",
        "baseRefName": "main", "headRefName": "faster", "headRefOid": "bbb", "baseRefOid": "aaa",
        "additions": 12, "deletions": 3, "changedFiles": 3, "mergeStateStatus": "CLEAN", "reviewDecision": "APPROVED",
        "autoMerge": { "method": "squash" }, "viewerCanMergeAsAdmin": true, "viewerIsAuthor": true,
        "checks": [
            { "name": "test", "workflow": "CI", "outcome": "pass", "url": "https://example.com/1" },
            { "name": "lint", "outcome": "running" }
        ],
        "reviewers": [
            { "login": "reviewer", "state": "APPROVED", "stale": true },
            { "login": "acme/team", "state": "REQUESTED", "team": true }
        ],
        "labels": [{ "name": "perf", "color": "00ff00" }]
    });
    let rest = json!({
        "files": [
            { "path": "src/a.rs", "additions": 10, "deletions": 2, "status": "modified" },
            { "path": "src/b.rs", "oldPath": "src/old.rs", "additions": 2, "deletions": 1, "status": "renamed" }
        ],
        "threads": [
            { "id": "T1", "path": "src/a.rs", "line": 4, "side": "RIGHT", "resolved": false, "outdated": false,
              "comments": [{ "id": "C1", "author": "reviewer", "body": "Why?", "createdAt": "2026-11-11T10:00:00Z", "pending": true }] },
            { "id": "T2", "path": "src/a.rs", "line": null, "side": "LEFT", "resolved": true, "outdated": true,
              "comments": [{ "id": "C2", "author": "reviewer", "body": "Old", "createdAt": "2026-11-11T10:00:00Z" }] }
        ],
        "comments": [{ "id": "C3", "author": "someone", "body": "Ready", "createdAt": "2026-11-11T11:00:00Z" }],
        "pendingReview": { "id": "R1", "count": 2 },
        "localCommits": 1
    });
    if let (Some(pr), Value::Object(rest)) = (pr.as_object_mut(), rest) {
        pr.extend(rest);
    }
    pr
}

#[test]
fn a_detail_is_read_with_the_cwd_and_number_on_the_review_lane() {
    let fake = Fake::new();
    fake.answer("pr:detail", json!({ "ok": true, "pr": pr_json(21) }));
    now(review::pr_detail(&calls(&fake), "/work/app", 21)).unwrap();
    assert_eq!(fake.sent(), [(REVIEW.into(), "local".into(), "pr:detail".into(), json!([{ "cwd": "/work/app", "number": 21 }]))]);
}

#[test]
fn a_paired_computers_cwd_goes_to_that_computer_unchanged() {
    let fake = Fake::new();
    fake.answer("pr:labels", json!({ "ok": true, "labels": [] }));
    now(review::pr_labels(&calls(&fake), "box|/srv/api")).unwrap();
    let sent = fake.sent();
    assert_eq!((sent[0].0.as_str(), sent[0].1.as_str()), (REVIEW, "box"));
    assert_eq!(sent[0].3, json!([{ "cwd": "box|/srv/api" }]));
}

#[test]
fn a_detail_decodes_checks_reviewers_files_and_threads() {
    let fake = Fake::new();
    fake.answer("pr:detail", json!({ "ok": true, "pr": pr_json(21) }));
    let pr = now(review::pr_detail(&calls(&fake), "/w", 21)).unwrap();
    assert_eq!((pr.number, pr.state, pr.is_draft, pr.merge_state_status.as_str()), (21, PullState::Open, false, "CLEAN"));
    assert_eq!((pr.base_ref_oid.as_str(), pr.head_ref_oid.as_str()), ("aaa", "bbb"));
    assert_eq!(pr.review_decision, Some(ReviewDecision::Approved));
    assert_eq!(pr.auto_merge, Some(MergeMethod::Squash));
    assert_eq!((pr.checks.len(), pr.checks[0].workflow.as_deref(), pr.checks[1].outcome), (2, Some("CI"), Outcome::Running));
    assert_eq!((pr.reviewers[0].state, pr.reviewers[0].stale, pr.reviewers[1].team), (ReviewerState::Approved, true, true));
    assert_eq!((pr.files[1].old_path.as_deref(), pr.files[1].status), (Some("src/old.rs"), DiffStatus::Renamed));
    assert_eq!((pr.threads[0].line, pr.threads[0].side, pr.threads[0].comments[0].pending), (Some(4), Side::Right, true));
    assert_eq!((pr.threads[1].line, pr.threads[1].side, pr.threads[1].resolved), (None, Side::Left, true));
    assert_eq!((pr.pending_review, pr.local_commits, pr.comments.len()), (Some(2), 1, 1));
    assert_eq!(pr.created_at, 1_794_304_800_000);
}

#[test]
fn a_refused_detail_is_an_error_with_the_hosts_message() {
    let fake = Fake::new();
    fake.answer("pr:detail", json!({ "ok": false, "message": "gh is signed out" }));
    let error = now(review::pr_detail(&calls(&fake), "/w", 21)).unwrap_err();
    assert_eq!(error.to_string(), "gh is signed out");
}

#[test]
fn a_pr_file_patch_is_read_from_its_two_commits() {
    let fake = Fake::new();
    fake.answer("pr:diff-file", json!({ "patch": "@@ -1 +1 @@", "binary": false, "tooLarge": true }));
    let file = PrFileRef { base: "aaa".into(), head: "bbb".into(), path: "src/b.rs".into(), old_path: Some("src/old.rs".into()) };
    let patch = now(review::pr_diff_file(&calls(&fake), "/w", file)).unwrap();
    assert_eq!((patch.patch.as_str(), patch.binary, patch.too_large), ("@@ -1 +1 @@", false, true));
    let args = json!([{ "cwd": "/w", "base": "aaa", "head": "bbb", "path": "src/b.rs", "oldPath": "src/old.rs" }]);
    assert_eq!(fake.args("pr:diff-file"), args);
    let plain = PrFileRef { base: "aaa".into(), head: "bbb".into(), path: "src/a.rs".into(), old_path: None };
    now(review::pr_diff_file(&calls(&fake), "/w", plain)).unwrap();
    assert_eq!(fake.args("pr:diff-file")[0]["oldPath"], Value::Null);
}

#[test]
fn the_pickers_lists_decode_labels_and_logins() {
    let fake = Fake::new();
    fake.answer(
        "pr:labels",
        json!({ "ok": true, "labels": [{ "name": "bug", "color": "d73a4a", "description": "Broken" }, { "color": "x" }] }),
    );
    fake.answer("pr:reviewer-candidates", json!({ "ok": true, "logins": ["octo", "hubot"] }));
    let labels = now(review::pr_labels(&calls(&fake), "/w")).unwrap();
    assert_eq!(labels.len(), 1);
    assert_eq!((labels[0].name.as_str(), labels[0].color.as_str(), labels[0].description.as_str()), ("bug", "d73a4a", "Broken"));
    assert_eq!(now(review::pr_reviewer_candidates(&calls(&fake), "/w")).unwrap(), ["octo", "hubot"]);
    assert_eq!(fake.args("pr:reviewer-candidates"), json!([{ "cwd": "/w" }]));
    let refused = Fake::new();
    refused.answer("pr:labels", json!({ "ok": false, "message": "no access" }));
    assert_eq!(now(review::pr_labels(&calls(&refused), "/w")).unwrap_err().to_string(), "no access");
}

fn written(write: PrWrite) -> (String, Value) {
    let fake = Fake::new();
    fake.answer("pr:merge", json!({ "ok": true }));
    let methods = [
        "pr:ready",
        "pr:request-reviewers",
        "pr:set-labels",
        "pr:reply",
        "pr:comment",
        "pr:resolve-thread",
        "pr:delete-comment",
        "pr:submit-review",
    ];
    for method in methods {
        fake.answer(method, json!({ "ok": true }));
    }
    now(review::pr_write(&calls(&fake), "/w", 7, write)).unwrap();
    let sent = fake.sent();
    assert_eq!(sent.len(), 1);
    assert_eq!((sent[0].0.as_str(), sent[0].1.as_str()), (WRITES, "local"));
    (sent[0].2.clone(), sent[0].3[0].clone())
}

#[test]
fn merges_go_out_as_now_as_admin_or_as_auto_merge() {
    let squash = MergeMethod::Squash;
    assert_eq!(
        written(PrWrite::Merge { method: squash, admin: false, auto: None }),
        ("pr:merge".into(), json!({ "cwd": "/w", "number": 7, "method": "squash", "admin": false }))
    );
    assert_eq!(written(PrWrite::Merge { method: MergeMethod::Rebase, admin: true, auto: None }).1["admin"], true);
    assert_eq!(
        written(PrWrite::Merge { method: squash, admin: false, auto: Some(true) }).1,
        json!({ "cwd": "/w", "number": 7, "method": "squash", "auto": true })
    );
    assert_eq!(
        written(PrWrite::Merge { method: squash, admin: false, auto: Some(false) }).1,
        json!({ "cwd": "/w", "number": 7, "method": "squash", "disableAuto": true })
    );
}

#[test]
fn ready_reviewer_and_label_writes_use_mains_channels() {
    assert_eq!(written(PrWrite::Ready { draft: false }), ("pr:ready".into(), json!({ "cwd": "/w", "number": 7 })));
    assert_eq!(written(PrWrite::Ready { draft: true }).1, json!({ "cwd": "/w", "number": 7, "draft": true }));
    let reviewers = PrWrite::Reviewers { add: vec!["octo".into()], remove: vec!["hubot".into()] };
    assert_eq!(
        written(reviewers),
        ("pr:request-reviewers".into(), json!({ "cwd": "/w", "number": 7, "add": ["octo"], "remove": ["hubot"] }))
    );
    let labels = PrWrite::Labels { add: vec![Label { name: "perf".into(), color: "0".into() }], remove: vec!["old".into()] };
    assert_eq!(written(labels), ("pr:set-labels".into(), json!({ "cwd": "/w", "number": 7, "add": ["perf"], "remove": ["old"] })));
}

#[test]
fn thread_and_review_writes_use_mains_channels() {
    assert_eq!(
        written(PrWrite::Reply { thread: "T1".into(), body: "b".into() }),
        ("pr:reply".into(), json!({ "cwd": "/w", "number": 7, "threadId": "T1", "body": "b" }))
    );
    assert_eq!(
        written(PrWrite::Resolve { thread: "T1".into(), resolved: true }),
        ("pr:resolve-thread".into(), json!({ "cwd": "/w", "threadId": "T1", "resolved": true }))
    );
    assert_eq!(
        written(PrWrite::DeleteComment { id: "C1".into() }),
        ("pr:delete-comment".into(), json!({ "cwd": "/w", "commentId": "C1" }))
    );
    let submit = PrWrite::SubmitReview { event: ReviewEvent::RequestChanges, body: "no".into() };
    assert_eq!(written(submit), ("pr:submit-review".into(), json!({ "cwd": "/w", "number": 7, "event": "REQUEST_CHANGES", "body": "no" })));
}

#[test]
fn a_comment_sends_start_line_only_for_a_range() {
    let one = PrWrite::Comment { path: "a".into(), side: Side::Right, line: 5, start_line: Some(5), body: "x".into() };
    assert_eq!(
        written(one),
        ("pr:comment".into(), json!({ "cwd": "/w", "number": 7, "path": "a", "line": 5, "side": "RIGHT", "body": "x" }))
    );
    let range = PrWrite::Comment { path: "a".into(), side: Side::Left, line: 5, start_line: Some(3), body: "x".into() };
    assert_eq!(written(range).1, json!({ "cwd": "/w", "number": 7, "path": "a", "line": 5, "side": "LEFT", "body": "x", "startLine": 3 }));
}

#[test]
fn a_refused_write_is_an_error_with_githubs_message() {
    let fake = Fake::new();
    fake.answer("pr:merge", json!({ "ok": false, "message": "Merge blocked" }));
    let error =
        now(review::pr_write(&calls(&fake), "box|/srv/api", 7, PrWrite::Merge { method: MergeMethod::Merge, admin: false, auto: None }))
            .unwrap_err();
    assert_eq!(error.to_string(), "Merge blocked");
    assert_eq!(fake.sent()[0].1, "box");
    assert_eq!(fake.sent()[0].0, WRITES);
}

#[test]
fn the_files_of_a_diff_are_read_for_a_mode_a_base_or_a_commit() {
    let fake = Fake::new();
    fake.answer("git:diff-files", json!({ "isRepo": true, "files": [] }));
    now(review::diff_files(&calls(&fake), "/w", DiffQuery::uncommitted())).unwrap();
    assert_eq!(fake.args("git:diff-files"), json!([{ "cwd": "/w", "mode": "uncommitted" }]));
    now(review::diff_files(&calls(&fake), "/w", DiffQuery::committed(Some("refs/heads/main".into())))).unwrap();
    assert_eq!(fake.args("git:diff-files"), json!([{ "cwd": "/w", "mode": "committed", "base": "refs/heads/main" }]));
    now(review::diff_files(&calls(&fake), "box|/w", DiffQuery::commit("abc123"))).unwrap();
    assert_eq!(fake.args("git:diff-files"), json!([{ "cwd": "box|/w", "mode": "committed", "commit": "abc123" }]));
    assert_eq!(fake.sent()[2].1, "box");
}

#[test]
fn a_diff_file_list_decodes_renames_and_flags() {
    let fake = Fake::new();
    fake.answer(
        "git:diff-files",
        json!({
            "isRepo": true, "commit": "abc", "commitParent": null, "truncated": true, "base": "main", "message": "m",
            "files": [
                { "path": "a.rs", "status": "modified", "added": 3, "removed": 1 },
                { "path": "b.rs", "oldPath": "c.rs", "status": "renamed", "added": 0, "removed": 0 },
                { "path": "img.png", "status": "added", "added": 0, "removed": 0, "binary": true },
                { "path": "new.txt", "status": "added", "added": 2, "removed": 0, "untracked": true }
            ]
        }),
    );
    let DiffFilesResult::Repo(repo) = now(review::diff_files(&calls(&fake), "/w", DiffQuery::uncommitted())).unwrap() else {
        panic!("a repo")
    };
    assert_eq!(
        (repo.commit.as_deref(), repo.commit_parent, repo.truncated, repo.base.as_deref()),
        (Some("abc"), Some(None), true, Some("main"))
    );
    assert_eq!(
        (repo.files[0].added, repo.files[0].removed, repo.files[1].old_path.as_deref(), repo.files[1].status),
        (3, 1, Some("c.rs"), DiffStatus::Renamed)
    );
    assert!(repo.files[2].binary && repo.files[3].untracked);
}

#[test]
fn a_folder_that_is_not_a_repository_is_a_not_repo_answer() {
    let fake = Fake::new();
    fake.answer("git:diff-files", json!({ "isRepo": false, "message": "Not a Git repository" }));
    let answer = now(review::diff_files(&calls(&fake), "/w", DiffQuery::uncommitted())).unwrap();
    assert_eq!(answer, DiffFilesResult::NotRepo { message: "Not a Git repository".into() });
    fake.answer("git:history", json!({ "isRepo": false }));
    let history = now(review::history(&calls(&fake), "/w", None, None, 0)).unwrap();
    assert_eq!(history, GitHistory::NotRepo { message: "Not a Git repository".into() });
}

#[test]
fn one_files_patch_is_read_with_its_old_path_when_it_has_one() {
    let fake = Fake::new();
    fake.answer("git:diff-file", json!({ "patch": "+x", "binary": false }));
    let query = DiffQuery { mode: DiffMode::Committed, base: Some("refs/heads/main".into()), commit: None, untracked: false };
    let patch = now(review::diff_file(&calls(&fake), "/w", query, "b.rs".into(), Some("c.rs".into()))).unwrap();
    assert_eq!((patch.patch.as_str(), patch.binary, patch.too_large), ("+x", false, false));
    let args = json!([{ "cwd": "/w", "mode": "committed", "base": "refs/heads/main", "path": "b.rs", "oldPath": "c.rs" }]);
    assert_eq!(fake.args("git:diff-file"), args);
    now(review::diff_file(&calls(&fake), "/w", DiffQuery::uncommitted(), "a.rs".into(), None)).unwrap();
    assert_eq!(fake.args("git:diff-file"), json!([{ "cwd": "/w", "mode": "uncommitted", "path": "a.rs" }]));
}

#[test]
fn history_is_read_with_the_base_the_recorded_base_and_the_limit() {
    let fake = Fake::new();
    fake.answer(
        "git:history",
        json!({
            "isRepo": true, "branch": "faster", "base": "main", "comparisonRef": "refs/heads/main", "head": "bbb", "total": 3,
            "automatic": { "name": "main", "ref": "refs/heads/main", "reason": "tracks origin" },
            "projectDefault": { "name": "main" }, "suggested": "refs/heads/main",
            "branches": [{ "ref": "refs/heads/main", "name": "main" }, { "ref": "refs/remotes/origin/main", "name": "origin/main" }],
            "branchesVersion": "v1", "baseMissing": false, "hasMore": true,
            "commits": [
                { "sha": "bbb", "author": "Ana Silva", "email": "a@x.dev", "date": "2026-11-11T10:00:00Z", "message": "Faster", "files": 2, "added": 10, "removed": 3 },
                { "sha": "aaa", "author": "Bo", "email": "b@x.dev", "date": "2026-11-10T10:00:00Z", "message": "Slow", "statsUnavailable": "timeout" }
            ]
        }),
    );
    let GitHistory::Repo(repo) =
        now(review::history(&calls(&fake), "/w", Some("refs/heads/main".into()), Some("main".into()), 30)).unwrap()
    else {
        panic!("a repo")
    };
    assert_eq!(fake.args("git:history"), json!([{ "cwd": "/w", "limit": 30, "base": "refs/heads/main", "recordedBase": "main" }]));
    assert_eq!(
        (repo.branch.as_deref(), repo.base.as_deref(), repo.total, repo.has_more, repo.base_missing),
        (Some("faster"), Some("main"), Some(3), true, Some(false))
    );
    assert_eq!(repo.automatic.map(|automatic| automatic.reason), Some("tracks origin".into()));
    assert_eq!(repo.project_default.map(|default| (default.name, default.git_ref)), Some(("main".into(), None)));
    assert_eq!(repo.branches.map(|branches| branches.len()), Some(2));
    assert_eq!(repo.commits[0].stats, CommitStats::Counts { files: 2, added: 10, removed: 3 });
    assert!(matches!(repo.commits[1].stats, CommitStats::Unavailable(_)));
    now(review::history(&calls(&fake), "/w", None, None, 0)).unwrap();
    assert_eq!(fake.args("git:history"), json!([{ "cwd": "/w", "limit": 0 }]));
}

#[test]
fn a_repositorys_changes_decode_for_the_commit_dialog() {
    let fake = Fake::new();
    fake.answer(
        "git:changes",
        json!({
            "isRepo": true, "branch": "faster", "base": "main",
            "files": [{ "path": "a.rs", "status": "modified", "added": 1, "removed": 2 }, { "path": ".env", "status": "added", "added": 1, "removed": 0, "secret": true }],
            "hasChanges": true, "unpushed": 2, "ahead": 3, "hasOrigin": true, "remotes": 2, "prRepo": "acme/widgets", "onBase": false,
            "commitBlocked": null, "ghReady": true, "ghMessage": null, "pr": { "number": 21, "url": "https://github.com/acme/widgets/pull/21", "state": "OPEN" }
        }),
    );
    let GitChanges::Repo(changes) = now(review::repo_changes(&calls(&fake), "box|/srv/api")).unwrap() else { panic!("a repo") };
    assert_eq!(fake.args("git:changes"), json!([{ "cwd": "box|/srv/api" }]));
    assert_eq!(fake.sent()[0].1, "box");
    assert_eq!(
        (changes.branch.as_deref(), changes.base.as_str(), changes.unpushed, changes.ahead, changes.remotes),
        (Some("faster"), "main", 2, 3, 2)
    );
    assert_eq!(
        (changes.files[0].status, changes.files[1].status, changes.files[1].secret),
        (GitFileStatus::Modified, GitFileStatus::Added, true)
    );
    assert_eq!(
        (changes.pr_repo.as_deref(), changes.gh_ready, changes.on_base, changes.commit_blocked),
        (Some("acme/widgets"), true, false, None)
    );
    assert_eq!(changes.pr.map(|pr| (pr.number, pr.url)), Some((Some(21), "https://github.com/acme/widgets/pull/21".into())));
    let plain = Fake::new();
    plain.answer("git:changes", json!({ "isRepo": false, "message": "Not a repo" }));
    assert_eq!(now(review::repo_changes(&calls(&plain), "/w")).unwrap(), GitChanges::NotRepo { message: Some("Not a repo".into()) });
}

#[test]
fn generated_text_decodes_and_a_failure_is_an_error() {
    let fake = Fake::new();
    fake.answer(
        "git:generate",
        json!({ "ok": true, "provider": "claude", "commitMessage": "feat: x", "prTitle": "Add x", "prBody": "Body" }),
    );
    let text = now(review::repo_generate(&calls(&fake), "/w")).unwrap();
    assert_eq!((text.commit_message.as_str(), text.pr_title.as_str(), text.pr_body.as_str()), ("feat: x", "Add x", "Body"));
    let args = fake.args("git:generate");
    assert_eq!(args[0]["cwd"], "/w");
    assert_eq!(args[0]["chat"], json!({ "chatTitle": "", "firstMessage": "", "recentMessages": [], "testCommands": [] }));
    let other = Fake::new();
    other.answer("git:generate", json!({ "ok": false, "message": "Couldn't write it" }));
    assert_eq!(now(review::repo_generate(&calls(&other), "/w")).unwrap_err().to_string(), "Couldn't write it");
}

fn step(fake: &std::sync::Arc<Fake>, cwd: &str, write: RepoWrite) -> RepoReply {
    now(review::repo_write(&calls(fake), cwd, write)).unwrap().repo.expect("a repo reply")
}

#[test]
fn the_commit_dialogs_steps_send_their_arguments_on_the_writes_lane() {
    let fake = Fake::new();
    fake.answer("git:commit", json!({ "ok": true, "sha": "abcdef123456", "shortSha": "abcdef1" }));
    fake.answer("git:push", json!({ "ok": true, "branch": "faster", "remote": "origin" }));
    fake.answer("git:open-pr", json!({ "ok": true, "url": "https://github.com/acme/widgets/pull/22", "number": 22 }));
    assert_eq!(step(&fake, "box|/srv/api", RepoWrite::Commit { message: "feat: x".into() }).commit(), Some(Ok("abcdef1".into())));
    assert_eq!(step(&fake, "box|/srv/api", RepoWrite::Push).push(), Some(Ok(("faster".into(), "origin".into()))));
    let open = RepoWrite::OpenPr { title: "Add x".into(), body: "Body".into() };
    assert_eq!(step(&fake, "box|/srv/api", open).open_pr(), Some(Ok(("https://github.com/acme/widgets/pull/22".into(), Some(22)))));
    assert_eq!(fake.args("git:commit"), json!([{ "cwd": "box|/srv/api", "message": "feat: x" }]));
    assert_eq!(fake.args("git:push"), json!([{ "cwd": "box|/srv/api" }]));
    assert_eq!(fake.args("git:open-pr"), json!([{ "cwd": "box|/srv/api", "title": "Add x", "body": "Body" }]));
    assert!(fake.sent().iter().all(|(lane, computer, _, _)| lane == WRITES && computer == "box"));
}

#[test]
fn a_refused_step_is_the_steps_failure_not_an_error() {
    let fake = Fake::new();
    fake.answer("git:commit", json!({ "ok": false, "kind": "hook", "message": "Hook failed", "output": "lint error" }));
    fake.answer("git:push", json!({ "ok": false, "kind": "no-origin", "code": "NO_ORIGIN", "message": "No origin", "hint": "Add one" }));
    fake.answer("git:open-pr", json!({ "ok": false, "kind": "gh-missing", "code": "GH_MISSING", "message": "Install gh" }));
    let commit = step(&fake, "/w", RepoWrite::Commit { message: "m".into() }).commit().unwrap().unwrap_err();
    assert_eq!(
        (commit.kind, commit.message.as_str(), commit.output.as_deref(), commit.code),
        (CommitKind::Hook, "Hook failed", Some("lint error"), None)
    );
    let push = step(&fake, "/w", RepoWrite::Push).push().unwrap().unwrap_err();
    assert_eq!((push.code, push.message.as_str(), push.hint.as_deref()), (Some(GitCode::NoOrigin), "No origin", Some("Add one")));
    let open = step(&fake, "/w", RepoWrite::OpenPr { title: "t".into(), body: "b".into() }).open_pr().unwrap().unwrap_err();
    assert_eq!((open.code, open.message.as_str()), (Some(GitCode::GhMissing), "Install gh"));
}

#[test]
fn the_pr_snapshot_decodes_worktrees_chats_and_pending() {
    let snapshot = review::pull_request_snapshot(&json!({
        "worktrees": {
            "/w": { "number": 21, "title": "T", "url": "https://github.com/a/b/pull/21", "state": "OPEN", "readyToMerge": true, "checks": "failed", "isBehind": true, "conflictStatusKnown": false },
            "/x": null
        },
        "chats": { "/w": { "https://github.com/a/b/pull/22": null, "https://github.com/a/b/pull/23": { "number": 23, "state": "MERGED", "isDraft": true } } },
        "pending": true
    }));
    let branch = snapshot.worktrees["/w"].as_ref().unwrap();
    assert_eq!(
        (branch.number, branch.state, branch.checks, branch.ready_to_merge, branch.is_behind),
        (Some(21), PrState::Open, Some(Checks::Failed), true, true)
    );
    assert_eq!(branch.conflict_status_known, Some(false));
    assert!(snapshot.worktrees["/x"].is_none());
    let chats = &snapshot.chats["/w"];
    assert!(chats["https://github.com/a/b/pull/22"].is_none());
    let merged = chats["https://github.com/a/b/pull/23"].as_ref().unwrap();
    assert_eq!((merged.state, merged.is_draft), (PrState::Merged, true));
    assert!(snapshot.pending);
    assert_eq!(review::pull_request_snapshot(&json!({})), Default::default());
}

#[test]
fn the_review_pill_counts_open_threads_of_the_prs_detail_as_main_does() {
    let fake = Fake::new();
    let mut pr = pr_json(21);
    let open = json!({ "id": "T3", "path": "src/b.rs", "line": 9, "side": "RIGHT", "resolved": false, "outdated": false,
        "comments": [{ "id": "C3", "author": "reviewer", "body": "Rename it", "createdAt": "2026-11-11T11:00:00Z", "pending": false }] });
    pr["threads"].as_array_mut().unwrap().push(open);
    fake.answer("pr:detail", json!({ "ok": true, "pr": pr }));
    let url = "https://github.com/acme/widgets/pull/21";
    assert_eq!(now(review::review_threads(&calls(&fake), "box|/srv/api", url)).unwrap(), 1);
    assert_eq!(fake.sent()[0].1, "box");
    assert_eq!(fake.args("pr:detail"), json!([{ "cwd": "box|/srv/api", "number": 21 }]));
    assert_eq!(now(review::review_threads(&calls(&Fake::new()), "/w", "https://example.com/nothing")).unwrap(), 0);
}
