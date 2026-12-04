//! What the Changes, PR and diff panels read and write: a Worktree's changes (`changes.rs`), a pull request's
//! detail and the writes to it (`pr.rs`), the "Commit and open PR" dialog's folder state and steps (`repo.rs`), and
//! the fixture that plays them all without a daemon or a repository (`fixture/`).
//!
//! | File         | Types                                                                    | TypeScript source                                         |
//! | ------------ | ------------------------------------------------------------------------ | --------------------------------------------------------- |
//! | `changes.rs` | `WorktreeChanges`, `ChangesData`, `Section`                              | `git:diff-files`, `git:diff-file`, `git:history` replies  |
//! | `pr.rs`      | `PullRequestDetail` and its parts, `PrWrite`, `apply`                    | `packages/shared/src/pull-request-review.ts`              |
//! | `repo.rs`    | `GitChanges`, `RepoChanges`, `GeneratedText`, the step failures          | `GitChanges`, `GitTextResult`, `GitCommitResult` in `electron.d.ts` |

pub mod changes;
pub mod fixture;
pub mod pr;
pub mod repo;

use crate::logic::diff::git::DiffMode;

/// Which list `git:diff-files` and `git:diff-file` read: a mode, the comparison base for `committed`, or one commit.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DiffQuery {
    pub mode: DiffMode,
    pub base: Option<String>,
    pub commit: Option<String>,
    /// For one file's patch: the file is untracked, so the host diffs it against nothing.
    pub untracked: bool,
}

impl DiffQuery {
    pub fn uncommitted() -> DiffQuery {
        DiffQuery { mode: DiffMode::Uncommitted, base: None, commit: None, untracked: false }
    }

    pub fn committed(base: Option<String>) -> DiffQuery {
        DiffQuery { mode: DiffMode::Committed, base, commit: None, untracked: false }
    }

    pub fn commit(sha: &str) -> DiffQuery {
        DiffQuery { mode: DiffMode::Committed, base: None, commit: Some(sha.to_string()), untracked: false }
    }
}

/// A file of a pull request, as `pr:diff-file` takes it: the PR's two commits and the file's paths.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PrFileRef {
    pub base: String,
    pub head: String,
    pub path: String,
    pub old_path: Option<String>,
}
