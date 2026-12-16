//! What the "Commit and open PR" dialog reads and runs (`electron/git-actions.cjs`): `git:changes` answers a
//! [`GitChanges`], `git:generate` a [`GeneratedText`], `git:commit`, `git:push` and `git:open-pr` their results or
//! a failure the dialog shows.

use crate::logic::diff::codes::GitCode;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GitFileStatus {
    Added,
    Modified,
    Deleted,
}

#[derive(Clone, Debug, PartialEq)]
pub struct GitFileChange {
    pub path: String,
    pub status: GitFileStatus,
    pub added: u32,
    pub removed: u32,
    /// Looks like a secret (.env, a key, credentials): never committed from the dialog.
    pub secret: bool,
}

/// The branch's open PR.
#[derive(Clone, Debug, PartialEq)]
pub struct GitPullRequest {
    pub number: Option<u32>,
    pub url: String,
}

/// `GitChanges` when the folder is a repository.
#[derive(Clone, Debug, PartialEq)]
pub struct RepoChanges {
    /// `None` when HEAD is detached.
    pub branch: Option<String>,
    /// The branch a PR goes into.
    pub base: String,
    /// Staged, unstaged and untracked files.
    pub files: Vec<GitFileChange>,
    pub has_changes: bool,
    /// Commits the remote does not have.
    pub unpushed: u32,
    /// Commits on the branch that its base does not have.
    pub ahead: u32,
    pub has_origin: bool,
    /// How many remotes the repo has; with more than one, the dialog says where PRs open.
    pub remotes: u32,
    /// gh's default repo, where PRs open, when there are several remotes and one is set.
    pub pr_repo: Option<String>,
    pub on_base: bool,
    /// Why nothing may be committed now: a merge, rebase, cherry-pick or revert, or conflicts.
    pub commit_blocked: Option<String>,
    pub gh_ready: bool,
    pub gh_message: Option<String>,
    pub pr: Option<GitPullRequest>,
}

/// `GitChanges`.
#[derive(Clone, Debug, PartialEq)]
pub enum GitChanges {
    NotRepo { message: Option<String> },
    Repo(RepoChanges),
}

/// `GitTextResult`'s text.
#[derive(Clone, Debug, PartialEq)]
pub struct GeneratedText {
    pub commit_message: String,
    pub pr_title: String,
    pub pr_body: String,
}

#[derive(Clone, Debug, PartialEq)]
pub enum CommitKind {
    Hook,
    Signing,
    Secrets,
    Blocked,
    Nothing,
    Error,
}

#[derive(Clone, Debug, PartialEq)]
pub struct CommitFailure {
    pub code: Option<GitCode>,
    pub kind: CommitKind,
    pub message: String,
    pub output: Option<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct PushFailure {
    pub code: Option<GitCode>,
    pub message: String,
    pub hint: Option<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct PrFailure {
    pub code: Option<GitCode>,
    pub message: String,
}

/// `git:commit`'s answer: the short SHA, or why it failed.
pub type CommitResult = Result<String, CommitFailure>;
/// `git:push`'s answer: the branch and the remote it went to.
pub type PushResult = Result<(String, String), PushFailure>;
/// `git:open-pr`'s answer: the PR's URL and number.
pub type OpenPrResult = Result<(String, Option<u32>), PrFailure>;
