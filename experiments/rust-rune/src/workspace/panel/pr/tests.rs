use std::rc::Rc;

use rune::{Key, KeyEvent};

use super::commit::{self, DIALOG_KEY, StepStatus};
use super::git::{
    DialogButton, GitRunResult, GitStep, RunPr, TURN_RUNNING, dialog_mode, git_run_note, hook_failure_message, pr_target_line,
};
use super::{CONFIRM_SECONDS, Confirm, Tab};
use crate::app::State;
use crate::data::review::fixture::ReviewFixture;
use crate::data::review::fixture::repo::{FixtureRepo, Scenario};
use crate::data::review::repo::{GitPullRequest, RepoChanges};
use crate::data::{ChatContext, Delivery, FixtureSource, HostWrite, Role};
use crate::logic::diff::codes::{GitCode, git_message};
use crate::workspace::panel::changes::scenes;
use crate::workspace::panel::changes::tests::{click, key_with, recorded, runtime, sent, step, tree};

fn ready() -> RepoChanges {
    RepoChanges {
        branch: Some("milagre/cart".into()),
        base: "main".into(),
        files: Vec::new(),
        has_changes: true,
        unpushed: 0,
        ahead: 0,
        has_origin: true,
        remotes: 1,
        pr_repo: None,
        on_base: false,
        commit_blocked: None,
        gh_ready: true,
        gh_message: None,
        pr: None,
    }
}

fn button(label: &str, steps: &[GitStep], reason: Option<String>) -> Option<DialogButton> {
    Some(DialogButton { label: label.into(), steps: steps.to_vec(), disabled_reason: reason })
}

fn open_pr() -> Option<GitPullRequest> {
    Some(GitPullRequest { number: Some(12), url: "https://github.com/example/shop/pull/12".into() })
}

use GitStep::{Commit, Pr, Push};

#[test]
fn changes_on_a_worktree_branch_commit_push_and_open_a_pr() {
    let mode = dialog_mode(&ready(), false);
    assert!(mode.show_commit && mode.show_pr_fields && !mode.pr_open);
    assert_eq!(mode.pr_blocked, None);
    assert_eq!(mode.primary, button("Commit, push and open PR", &[Commit, Push, Pr], None));
    assert_eq!(mode.secondary, button("Commit only", &[Commit], None));
    assert_eq!(mode.idle, None);
}

#[test]
fn with_an_open_pr_the_dialog_commits_and_pushes_which_updates_it() {
    let mode = dialog_mode(&RepoChanges { pr: open_pr(), ..ready() }, false);
    assert!(!mode.show_pr_fields && mode.pr_open);
    assert_eq!(mode.primary, button("Commit and push", &[Commit, Push], None));
    let push_only = dialog_mode(&RepoChanges { pr: open_pr(), has_changes: false, unpushed: 2, ..ready() }, false);
    assert!(!push_only.show_commit);
    assert_eq!(push_only.primary, button("Push", &[Push], None));
    assert_eq!(push_only.secondary, None);
}

#[test]
fn unpushed_commits_push_and_open_a_pr_and_a_pushed_branch_can_still_open_one() {
    let mode = dialog_mode(&RepoChanges { has_changes: false, unpushed: 1, ahead: 1, ..ready() }, false);
    assert!(!mode.show_commit && mode.show_pr_fields);
    assert_eq!(mode.primary, button("Push and open PR", &[Push, Pr], None));
    assert_eq!(dialog_mode(&RepoChanges { has_changes: false, ahead: 3, ..ready() }, false).primary, button("Open PR", &[Pr], None));
    let idle = dialog_mode(&RepoChanges { has_changes: false, ..ready() }, false);
    assert_eq!((idle.primary, idle.idle), (None, Some("Nothing to commit or push.")));
    assert_eq!(
        dialog_mode(&RepoChanges { has_changes: false, pr: open_pr(), ..ready() }, false).idle,
        Some("Everything is committed and pushed.")
    );
}

#[test]
fn on_the_base_branch_committing_is_the_primary_button() {
    let mode = dialog_mode(&RepoChanges { on_base: true, ..ready() }, false);
    assert_eq!(mode.pr_blocked.as_deref(), Some("You're on main. Open a PR from a worktree branch."));
    assert!(!mode.show_pr_fields);
    assert_eq!(mode.primary, button("Commit only", &[Commit], None));
    assert_eq!(mode.secondary, button("Commit and push to main", &[Commit, Push], None));
    let trunk = dialog_mode(&RepoChanges { on_base: true, base: "trunk".into(), has_changes: false, unpushed: 1, ..ready() }, false);
    assert_eq!(trunk.primary, button("Push to trunk", &[Push], None));
    let no_origin = dialog_mode(&RepoChanges { on_base: true, has_origin: false, ..ready() }, false);
    assert_eq!(no_origin.primary.and_then(|b| b.disabled_reason), None);
    assert_eq!(no_origin.secondary.and_then(|b| b.disabled_reason), Some(git_message(GitCode::NoOrigin, None)));
}

#[test]
fn a_merge_a_detached_head_or_a_running_turn_disable_both_commit_buttons() {
    let reason = "A merge is in progress. Finish or abort it, then commit.";
    for (repo, running, expected) in [
        (RepoChanges { commit_blocked: Some(reason.into()), ..ready() }, false, reason.to_string()),
        (RepoChanges { branch: None, ..ready() }, false, git_message(GitCode::DetachedCommit, None)),
        (ready(), true, TURN_RUNNING.to_string()),
    ] {
        let mode = dialog_mode(&repo, running);
        assert_eq!(mode.primary.and_then(|b| b.disabled_reason).as_deref(), Some(expected.as_str()));
        assert_eq!(mode.secondary.and_then(|b| b.disabled_reason).as_deref(), Some(expected.as_str()));
    }
    let pushing = dialog_mode(&RepoChanges { has_changes: false, unpushed: 1, ..ready() }, true);
    assert_eq!(pushing.primary, button("Push and open PR", &[Push, Pr], None));
}

#[test]
fn without_origin_or_gh_the_pr_step_says_why() {
    let no_origin = dialog_mode(&RepoChanges { has_origin: false, gh_ready: false, ..ready() }, false);
    assert_eq!(no_origin.pr_blocked, Some(git_message(GitCode::NoOrigin, None)));
    assert_eq!(no_origin.primary, button("Commit and push", &[Commit, Push], Some(git_message(GitCode::NoOrigin, None))));
    assert_eq!(no_origin.secondary, button("Commit only", &[Commit], None));
    let auth =
        dialog_mode(&RepoChanges { gh_ready: false, gh_message: Some("Run `gh auth login` in a terminal.".into()), ..ready() }, false);
    assert_eq!(auth.pr_blocked.as_deref(), Some("Run `gh auth login` in a terminal."));
    assert_eq!(auth.primary, button("Commit and push", &[Commit, Push], None));
    assert_eq!(dialog_mode(&RepoChanges { gh_ready: false, ..ready() }, false).pr_blocked, Some(git_message(GitCode::GhMissing, None)));
}

#[test]
fn the_pr_target_hook_message_and_run_note_read_as_main_writes_them() {
    assert_eq!(pr_target_line(1, None), None);
    assert_eq!(pr_target_line(2, Some("acme/shop")).as_deref(), Some("PRs open against acme/shop."));
    assert!(pr_target_line(3, None).is_some_and(|line| line.contains("gh repo set-default")));
    assert_eq!(
        hook_failure_message("lint: missing semicolon"),
        "The commit failed in a git hook. Fix what it reports, but don't commit or push. I'll do that from Milagre.\n\nlint: missing semicolon"
    );
    let url = "https://github.com/example/shop/pull/12".to_string();
    let pr = |number, created| Some(RunPr { url: url.clone(), number, created });
    let sha = || Some("abc1234".to_string());
    let branch = || Some("milagre/cart".to_string());
    assert_eq!(
        git_run_note(&GitRunResult { short_sha: sha(), pushed_branch: branch(), pr: pr(Some(12), true) }).as_deref(),
        Some(format!("Committed abc1234, pushed milagre/cart and opened PR #12: {url}").as_str())
    );
    assert_eq!(
        git_run_note(&GitRunResult { short_sha: sha(), pushed_branch: branch(), pr: pr(Some(12), false) }).as_deref(),
        Some(format!("Committed abc1234 and pushed milagre/cart. PR #12 is updated: {url}").as_str())
    );
    assert_eq!(git_run_note(&GitRunResult { short_sha: sha(), ..GitRunResult::default() }).as_deref(), Some("Committed abc1234."));
    assert_eq!(
        git_run_note(&GitRunResult { pr: pr(None, true), ..GitRunResult::default() }).as_deref(),
        Some(format!("Opened the PR: {url}").as_str())
    );
    assert_eq!(git_run_note(&GitRunResult::default()), None);
}

fn repo(scenario: Scenario) -> ReviewFixture {
    ReviewFixture { repo: FixtureRepo::new(scenario), ..ReviewFixture::default() }
}

fn git_note(source: &FixtureSource) -> Option<String> {
    source.writes().into_iter().find_map(|write| if let HostWrite::GitNote { body, .. } = write { Some(body) } else { None })
}

fn transcript_note(rt: &rune::Runtime<State>) -> Option<String> {
    let last = rt.state.model.chat.thread.messages.last()?;
    (last.context == Some(ChatContext::GitAction) && last.role == Role::Assistant).then(|| last.body.to_string())
}

fn key(name: &str) -> String {
    format!("{DIALOG_KEY}/{name}")
}

#[test]
fn the_dialog_writes_the_text_and_runs_commit_push_and_pr() {
    let (mut rt, source) = recorded(scenes::git_dialog, repo(Scenario::Ready), true);
    let dialog = rt.state.review.dialog.as_ref().expect("open");
    assert!(!dialog.commit_message.text.is_empty() && !dialog.pr_title.text.is_empty());
    let tree = tree(&rt);
    for label in ["Commit and open PR", "Commit message", "PR title", "PR description", "Secret?"] {
        assert!(tree.contains(label), "{label} missing");
    }
    click(&mut rt, &key("primary"));
    let dialog = rt.state.review.dialog.as_ref().expect("open");
    assert!(dialog.finished && !dialog.running && dialog.failure.is_none());
    assert_eq!(
        dialog.steps.iter().map(|state| (state.step, state.status)).collect::<Vec<_>>(),
        [(Commit, StepStatus::Done), (Push, StepStatus::Done), (Pr, StepStatus::Done)]
    );
    let note = git_note(&source).expect("a note for the Chat");
    assert!(note.starts_with("Committed ") && note.contains("opened PR #"), "{note}");
    assert_ne!(transcript_note(&rt), Some(note.clone()), "the note waits for the running turn");
    rt.state.composer.running = false;
    let clock = rt.state.review.clock + 0.016;
    step(&mut rt, clock);
    assert_eq!(transcript_note(&rt), Some(note), "the note shows once the turn ends");
    assert!(key_with(&rt, &key("step-link")).is_some());
    click(&mut rt, &key("close"));
    assert!(rt.state.review.dialog.is_none());
}

#[test]
fn a_pushed_update_to_an_open_pr_says_it_is_updated() {
    let (mut rt, source) = recorded(scenes::git_dialog_open_pr, repo(Scenario::OpenPr), false);
    assert!(tree(&rt).contains("Pushing updates it."));
    click(&mut rt, &key("primary"));
    let dialog = rt.state.review.dialog.as_ref().expect("open");
    assert!(dialog.result.pr.as_ref().is_some_and(|pr| !pr.created));
    let note = git_note(&source).expect("a note for the Chat");
    assert!(note.contains("is updated"), "{note}");
    assert_eq!(transcript_note(&rt), Some(note), "an idle Chat shows the note at once");
}

#[test]
fn a_hook_failure_shows_the_output_and_goes_to_the_agent() {
    let (mut rt, source) = recorded(scenes::git_dialog_hook, repo(Scenario::Hook), false);
    let failure = rt.state.review.dialog.as_ref().and_then(|dialog| dialog.failure.clone()).expect("the hook failed");
    assert!(failure.hook && failure.output.is_some());
    assert!(rt.presented(&key("failure")).is_some());
    assert!(!rt.state.review.dialog.as_ref().is_some_and(|dialog| dialog.finished));
    click(&mut rt, &key("send-to-agent"));
    assert!(rt.state.review.dialog.is_none());
    let [(sent, Delivery::Now)] = &sent(&source)[..] else { panic!("sent to the agent: {:?}", sent(&source)) };
    assert!(sent.starts_with("The commit failed in a git hook.") && sent.ends_with(failure.output.as_deref().unwrap_or_default()));
}

#[test]
fn the_buttons_wait_for_the_turn_and_a_commit_message() {
    let mut rt = runtime(scenes::git_dialog);
    rt.update(|s, _| Rc::make_mut(&mut s.model).chat.running = true);
    step(&mut rt, 0.1);
    assert!(tree(&rt).contains(TURN_RUNNING));
    click(&mut rt, &key("primary"));
    assert!(rt.state.review.dialog.as_ref().is_some_and(|dialog| dialog.steps.is_empty()));
    rt.update(|s, _| {
        Rc::make_mut(&mut s.model).chat.running = false;
        s.review.dialog.as_mut().expect("open").commit_message = rune::TextEdit::new("");
    });
    step(&mut rt, 0.2);
    assert!(tree(&rt).contains("Write a commit message."));
    click(&mut rt, &key("primary"));
    assert!(rt.state.review.dialog.as_ref().is_some_and(|dialog| dialog.steps.is_empty()));
}

#[test]
fn the_dialog_closes_on_escape_except_while_it_runs() {
    let mut rt = runtime(scenes::git_dialog_base);
    rt.update(|s, _| s.review.dialog.as_mut().expect("open").running = true);
    rt.update(|s, _| commit::close(s));
    assert!(rt.state.review.dialog.is_some());
    rt.update(|s, _| s.review.dialog.as_mut().expect("open").running = false);
    step(&mut rt, 0.1);
    rt.key(KeyEvent::from(Key::Escape));
    step(&mut rt, 0.2);
    assert!(rt.state.review.dialog.is_none());
}

#[test]
fn a_folder_outside_git_says_so() {
    let mut rt = runtime(scenes::changes);
    rt.update(|s, _| {
        let review = crate::data::review::fixture::ReviewFixture {
            repo: crate::data::review::fixture::repo::FixtureRepo::new(crate::data::review::fixture::repo::Scenario::NotRepo),
            ..Default::default()
        };
        s.source = std::sync::Arc::new(crate::data::FixtureSource::new().with_review(review));
        commit::open(s);
    });
    step(&mut rt, 0.1);
    assert!(tree(&rt).contains("This Chat's folder isn't a Git repository."));
    assert!(rt.presented(&key("close")).is_some());
}

fn on_ready_pr(rt: &mut rune::Runtime<State>) {
    rt.update(|s, _| s.review.pr.now = Some(0));
    step(rt, 0.05);
}

#[test]
fn merge_waits_for_a_second_press_that_expires() {
    let mut rt = runtime(scenes::pr_ready);
    on_ready_pr(&mut rt);
    assert!(rt.presented("pr/merge").is_some());
    click(&mut rt, "pr/merge");
    assert_eq!(rt.state.review.pr.confirming, Some(Confirm::Merge));
    assert!(tree(&rt).contains("Confirm merge"));
    let later = rt.state.review.clock + CONFIRM_SECONDS + 0.5;
    step(&mut rt, later);
    assert_eq!(rt.state.review.pr.confirming, None);
    click(&mut rt, "pr/merge");
    click(&mut rt, "pr/merge");
    assert_eq!(rt.state.review.pr.confirming, None);
    assert_eq!((rt.state.review.pr.busy, rt.state.review.pr.write_error.as_deref()), (None, None));
    assert!(rt.state.review.pr.writes.is_empty());
}

#[test]
fn the_more_menu_offers_the_merge_method_draft_and_links() {
    let rt = runtime(scenes::pr_menu);
    let tree = tree(&rt);
    let first = crate::data::review::pr::MergeMethod::ALL[0].label();
    for label in [first, "Convert to draft", "Open on GitHub", "Copy link"] {
        assert!(tree.contains(label), "{label} missing");
    }
}

#[test]
fn the_summary_and_files_tabs_switch() {
    let mut rt = runtime(scenes::pr_ready);
    click(&mut rt, "pr/tab/1");
    assert_eq!(rt.state.review.pr.tab, Tab::Files);
    assert!(rt.presented("pr/files").is_some());
    click(&mut rt, "pr/tab/0");
    assert_eq!(rt.state.review.pr.tab, Tab::Summary);
}

#[test]
fn every_pr_state_draws_its_header() {
    for scene in [scenes::pr_ready, scenes::pr_pending, scenes::pr_draft, scenes::pr_blocked, scenes::pr_merged, scenes::pr_closed] {
        let rt = runtime(scene);
        for key in ["pr/title", "pr/tabs"] {
            assert!(rt.presented(key).is_some(), "{key}");
        }
    }
    let draft = runtime(scenes::pr_draft);
    assert!(draft.presented("pr/ready").is_some());
    assert!(tree(&draft).contains("Draft"));
    assert!(tree(&runtime(scenes::pr_merged)).contains("Merged"));
    assert!(tree(&runtime(scenes::pr_closed)).contains("Closed"));
    assert!(runtime(scenes::pr_ready).presented("pr/state-pill").is_none());
}
