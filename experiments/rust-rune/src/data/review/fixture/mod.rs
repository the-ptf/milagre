//! The review panels' fixture: a PR in six states (`pr.rs`), a Worktree's changes in four (`changes.rs`) and a
//! folder for the Git actions dialog in nine (`repo.rs`). [`ReviewFixture`] holds which state each plays and what
//! the dialog's steps did; [`crate::data::FixtureSource`] answers the review methods through it.

pub mod changes;
pub mod pr;
pub mod repo;

use super::changes::ChangesData;
use super::pr::{PrWrite, PullRequestDetail, RepoLabel};
use super::repo::{CommitResult, GeneratedText, GitChanges, OpenPrResult, PushResult};
use super::{DiffQuery, PrFileRef};
use crate::logic::diff::git::{DiffFileResult, DiffFilesResult, GitHistory};

/// Which state each review fixture plays, and the Git actions dialog's progress.
#[derive(Clone, Debug, PartialEq)]
pub struct ReviewFixture {
    /// The PR every number answers; by default the number picks it ([`pr::Variant::for_number`]).
    pub pr: Option<pr::Variant>,
    pub changes: changes::Variant,
    pub repo: repo::FixtureRepo,
}

impl Default for ReviewFixture {
    fn default() -> Self {
        Self { pr: None, changes: changes::Variant::Full, repo: repo::FixtureRepo::default() }
    }
}

impl ReviewFixture {
    fn variant(&self, number: u32) -> pr::Variant {
        self.pr.unwrap_or_else(|| pr::Variant::for_number(number))
    }

    pub fn pr_detail(&self, number: u32) -> PullRequestDetail {
        pr::detail(number, self.variant(number))
    }

    pub fn pr_write(&self, number: u32, write: &PrWrite) -> Result<(), String> {
        pr::write(number, self.variant(number), write)
    }

    pub fn pr_diff_file(&self, file: &PrFileRef) -> Option<DiffFileResult> {
        pr::file_patch(&file.path)
    }

    pub fn pr_labels(&self) -> Vec<RepoLabel> {
        pr::repo_labels()
    }

    pub fn pr_reviewer_candidates(&self) -> Vec<String> {
        pr::reviewer_candidates()
    }

    pub fn diff_files(&self, query: &DiffQuery) -> DiffFilesResult {
        match changes::data(self.changes) {
            ChangesData::NotRepo(message) => DiffFilesResult::NotRepo { message },
            ChangesData::Loading => DiffFilesResult::Repo(Default::default()),
            ChangesData::Ready(changes) => DiffFilesResult::Repo(match &query.commit {
                Some(sha) => changes.commit_files.get(sha).cloned().unwrap_or_default(),
                None => changes.list(query.mode.into()).clone(),
            }),
        }
    }

    pub fn diff_file(&self, path: &str) -> Option<DiffFileResult> {
        match changes::data(self.changes) {
            ChangesData::Ready(changes) => changes.patches.get(path).cloned(),
            _ => None,
        }
    }

    /// `git:history` with up to `limit` commits, and `has_more` when it holds back some.
    pub fn history(&self, limit: u32) -> GitHistory {
        match changes::data(self.changes) {
            ChangesData::NotRepo(message) => GitHistory::NotRepo { message },
            ChangesData::Loading => GitHistory::Repo(Box::default()),
            ChangesData::Ready(changes) => {
                let mut history = changes.history.clone();
                let limit = limit as usize;
                history.has_more = history.has_more || history.commits.len() > limit;
                history.commits.truncate(limit);
                GitHistory::Repo(Box::new(history))
            }
        }
    }

    pub fn changes(&self) -> GitChanges {
        self.repo.changes().unwrap_or(GitChanges::NotRepo { message: None })
    }

    pub fn generate(&self) -> Option<GeneratedText> {
        self.repo.generate().ok()
    }

    pub fn commit(&mut self, message: &str) -> CommitResult {
        self.repo.commit(message)
    }

    pub fn push(&mut self) -> PushResult {
        self.repo.push()
    }

    pub fn open_pr(&mut self, title: &str, body: &str) -> OpenPrResult {
        self.repo.open_pr(title, body)
    }
}
