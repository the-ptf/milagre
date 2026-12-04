//! The rules of the "Commit and open PR" dialog (main's `lib/git-dialog.ts`): which buttons it offers for a
//! folder's state and why one is disabled, the PR target line, the note a run leaves in the Chat and the message a
//! hook failure sends to the agent.

use crate::data::review::repo::RepoChanges;
use crate::logic::diff::codes::{GitCode, git_message};

/// A step the dialog runs.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GitStep {
    Commit,
    Push,
    Pr,
}

pub const TURN_RUNNING: &str = "The agent is still working. Wait for the turn to end or stop it.";

/// `DialogButton`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DialogButton {
    pub label: String,
    pub steps: Vec<GitStep>,
    pub disabled_reason: Option<String>,
}

/// `DialogMode`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DialogMode {
    pub show_commit: bool,
    pub show_pr_fields: bool,
    pub pr_open: bool,
    pub pr_blocked: Option<String>,
    pub primary: Option<DialogButton>,
    pub secondary: Option<DialogButton>,
    pub idle: Option<&'static str>,
}

/// `dialogMode` for a folder's changes while the agent's turn runs or not.
pub fn dialog_mode(repo: &RepoChanges, turn_running: bool) -> DialogMode {
    let detached = repo.branch.is_none();
    let pr_open = repo.pr.is_some();
    let base = if repo.base.is_empty() { "main" } else { repo.base.as_str() };
    let push_blocked = if !repo.has_origin {
        Some(git_message(GitCode::NoOrigin, None))
    } else if detached {
        Some(git_message(GitCode::Detached, None))
    } else {
        None
    };
    let commit_reason = repo
        .commit_blocked
        .clone()
        .filter(|reason| !reason.is_empty())
        .or_else(|| detached.then(|| git_message(GitCode::DetachedCommit, None)))
        .or_else(|| turn_running.then(|| TURN_RUNNING.to_string()));
    let pr_blocked = if pr_open {
        None
    } else {
        push_blocked.clone().or_else(|| {
            if repo.on_base {
                Some(format!("You're on {base}. Open a PR from a worktree branch."))
            } else if !repo.gh_ready {
                Some(repo.gh_message.clone().filter(|message| !message.is_empty()).unwrap_or_else(|| git_message(GitCode::GhMissing, None)))
            } else {
                None
            }
        })
    };
    let can_pr = !pr_open && pr_blocked.is_none();
    let button = |label: String, steps: Vec<GitStep>| {
        let disabled_reason = steps
            .contains(&GitStep::Commit)
            .then(|| commit_reason.clone())
            .flatten()
            .or_else(|| steps.contains(&GitStep::Push).then(|| push_blocked.clone()).flatten());
        DialogButton { label, steps, disabled_reason }
    };
    use GitStep::{Commit, Pr, Push};
    let (primary, secondary) = if repo.has_changes && repo.on_base {
        (Some(button("Commit only".into(), vec![Commit])), Some(button(format!("Commit and push to {base}"), vec![Commit, Push])))
    } else if repo.has_changes {
        let primary = if can_pr {
            button("Commit, push and open PR".into(), vec![Commit, Push, Pr])
        } else {
            button("Commit and push".into(), vec![Commit, Push])
        };
        (Some(primary), Some(button("Commit only".into(), vec![Commit])))
    } else if repo.unpushed > 0 {
        let primary = if repo.on_base {
            button(format!("Push to {base}"), vec![Push])
        } else if can_pr {
            button("Push and open PR".into(), vec![Push, Pr])
        } else {
            button("Push".into(), vec![Push])
        };
        (Some(primary), None)
    } else if can_pr && repo.ahead > 0 {
        (Some(button("Open PR".into(), vec![Pr])), None)
    } else {
        (None, None)
    };
    let show_pr_fields = primary.as_ref().is_some_and(|button| button.steps.contains(&Pr));
    let idle = match (&primary, pr_open) {
        (Some(_), _) => None,
        (None, true) => Some("Everything is committed and pushed."),
        (None, false) => Some("Nothing to commit or push."),
    };
    DialogMode { show_commit: repo.has_changes, show_pr_fields, pr_open, pr_blocked, primary, secondary, idle }
}

/// `prTargetLine`.
pub fn pr_target_line(remotes: u32, pr_repo: Option<&str>) -> Option<String> {
    if remotes <= 1 {
        return None;
    }
    Some(match pr_repo {
        Some(repo) => format!("PRs open against {repo}."),
        None => "This repo has several remotes. Run `gh repo set-default` in a terminal to choose where PRs open.".to_string(),
    })
}

/// `hookFailureMessage`.
pub fn hook_failure_message(output: &str) -> String {
    format!("The commit failed in a git hook. Fix what it reports, but don't commit or push. I'll do that from Milagre.\n\n{output}")
}

/// A PR a run opened or updated.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct RunPr {
    pub url: String,
    pub number: Option<u32>,
    pub created: bool,
}

/// `GitRunResult`.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct GitRunResult {
    pub short_sha: Option<String>,
    pub pushed_branch: Option<String>,
    pub pr: Option<RunPr>,
}

fn capitalize(text: &str) -> String {
    let mut chars = text.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => String::new(),
    }
}

/// `gitRunNote`: the line the Chat records for a run.
pub fn git_run_note(result: &GitRunResult) -> Option<String> {
    let pr_name = match result.pr.as_ref().and_then(|pr| pr.number) {
        Some(number) => format!("PR #{number}"),
        None => "the PR".to_string(),
    };
    let mut done = Vec::new();
    if let Some(sha) = &result.short_sha {
        done.push(format!("committed {sha}"));
    }
    if let Some(branch) = &result.pushed_branch {
        done.push(format!("pushed {branch}"));
    }
    if result.pr.as_ref().is_some_and(|pr| pr.created) {
        done.push(format!("opened {pr_name}"));
    }
    let (last, rest) = done.split_last()?;
    let list = if rest.is_empty() { last.clone() } else { format!("{} and {last}", rest.join(", ")) };
    match &result.pr {
        Some(pr) if pr.created => Some(format!("{}: {}", capitalize(&list), pr.url)),
        Some(pr) if result.pushed_branch.is_some() => {
            Some(format!("{}. {} is updated: {}", capitalize(&list), capitalize(&pr_name), pr.url))
        }
        _ => Some(format!("{}.", capitalize(&list))),
    }
}
