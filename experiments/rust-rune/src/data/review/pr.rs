//! A pull request as the PR panel reads it: `PullRequestDetail` and its parts from
//! `packages/shared/src/pull-request-review.ts` (`pr:detail`), the writes the panel sends (`pr:merge`, `pr:ready`,
//! `pr:labels`, `pr:request-reviewers`, `pr:reply`, `pr:comment`, `pr:resolve-thread`, `pr:submit-review`) and
//! [`apply`], the change a write makes to a detail, which the panel shows at once and keeps while the write runs.

use crate::logic::diff::git::DiffStatus;
use crate::logic::diff::tree::Counted;

/// `PullRequestState`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PullState {
    Open,
    Merged,
    Closed,
}

/// `MergeMethod`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MergeMethod {
    Squash,
    Merge,
    Rebase,
}

impl MergeMethod {
    /// `MERGE_METHODS`, in the menu's order.
    pub const ALL: [MergeMethod; 3] = [MergeMethod::Squash, MergeMethod::Merge, MergeMethod::Rebase];

    pub fn key(self) -> &'static str {
        match self {
            MergeMethod::Squash => "squash",
            MergeMethod::Merge => "merge",
            MergeMethod::Rebase => "rebase",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            MergeMethod::Squash => "Squash",
            MergeMethod::Merge => "Merge commit",
            MergeMethod::Rebase => "Rebase",
        }
    }

    /// `MERGE_METHODS[].action`: GitHub's button words.
    pub fn action(self) -> &'static str {
        match self {
            MergeMethod::Squash => "Squash and merge",
            MergeMethod::Merge => "Merge",
            MergeMethod::Rebase => "Rebase and merge",
        }
    }

    pub fn from_key(key: &str) -> Option<MergeMethod> {
        MergeMethod::ALL.into_iter().find(|method| method.key() == key)
    }
}

/// `ReviewEvent`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ReviewEvent {
    Comment,
    Approve,
    RequestChanges,
}

impl ReviewEvent {
    pub const ALL: [ReviewEvent; 3] = [ReviewEvent::Comment, ReviewEvent::Approve, ReviewEvent::RequestChanges];

    pub fn key(self) -> &'static str {
        match self {
            ReviewEvent::Comment => "COMMENT",
            ReviewEvent::Approve => "APPROVE",
            ReviewEvent::RequestChanges => "REQUEST_CHANGES",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            ReviewEvent::Comment => "Comment",
            ReviewEvent::Approve => "Approve",
            ReviewEvent::RequestChanges => "Request changes",
        }
    }
}

/// `PullRequestCheck.outcome`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome {
    Pass,
    Fail,
    Running,
    Skipped,
    Neutral,
}

impl Outcome {
    /// `CHECK_ORDER`: failing checks first, then the ones still running.
    pub fn order(self) -> u8 {
        match self {
            Outcome::Fail => 0,
            Outcome::Running => 1,
            Outcome::Pass => 2,
            Outcome::Neutral => 3,
            Outcome::Skipped => 4,
        }
    }

    pub fn key(self) -> &'static str {
        match self {
            Outcome::Pass => "pass",
            Outcome::Fail => "fail",
            Outcome::Running => "running",
            Outcome::Skipped => "skipped",
            Outcome::Neutral => "neutral",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Check {
    pub name: String,
    /// The GitHub Actions workflow the job belongs to, when it is one.
    pub workflow: Option<String>,
    pub outcome: Outcome,
    pub url: Option<String>,
}

/// `PullRequestReviewer.state`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ReviewerState {
    Approved,
    ChangesRequested,
    Commented,
    /// Asked to review, nothing yet.
    Requested,
    Dismissed,
}

impl ReviewerState {
    /// `REVIEW_STATE[].label`.
    pub fn label(self) -> &'static str {
        match self {
            ReviewerState::Approved => "Approved",
            ReviewerState::ChangesRequested => "Changes requested",
            ReviewerState::Commented => "Commented",
            ReviewerState::Requested => "Review pending",
            ReviewerState::Dismissed => "Dismissed",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Reviewer {
    pub login: String,
    pub state: ReviewerState,
    /// The verdict came before the latest push.
    pub stale: bool,
    /// A requested team: no avatar.
    pub team: bool,
}

impl Reviewer {
    pub fn new(login: &str, state: ReviewerState) -> Self {
        Self { login: login.to_string(), state, stale: false, team: false }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct PrFile {
    pub path: String,
    /// The path before a rename.
    pub old_path: Option<String>,
    pub additions: u32,
    pub deletions: u32,
    pub status: DiffStatus,
}

impl Counted for PrFile {
    fn path(&self) -> &str {
        &self.path
    }
    fn added(&self) -> u32 {
        self.additions
    }
    fn removed(&self) -> u32 {
        self.deletions
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Comment {
    pub id: String,
    pub author: String,
    pub body: String,
    /// Milliseconds since the epoch.
    pub created_at: i64,
    /// Part of the viewer's pending review: only they see it until the review is submitted.
    pub pending: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Side {
    Left,
    Right,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Thread {
    pub id: String,
    pub path: String,
    /// The line in the new file (right) or the old one (left); `None` when the thread is outdated past any line.
    pub line: Option<u32>,
    pub side: Side,
    pub resolved: bool,
    pub outdated: bool,
    pub comments: Vec<Comment>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ReviewDecision {
    Approved,
    ChangesRequested,
    ReviewRequired,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Label {
    pub name: String,
    /// GitHub's hex without the `#`.
    pub color: String,
}

/// `RepoLabel`: a label of the PR's repository, for the picker.
#[derive(Clone, Debug, PartialEq)]
pub struct RepoLabel {
    pub name: String,
    pub color: String,
    pub description: String,
}

/// `PullRequestDetail`.
#[derive(Clone, Debug, PartialEq)]
pub struct PullRequestDetail {
    pub number: u32,
    pub url: String,
    pub title: String,
    pub body: String,
    pub state: PullState,
    pub is_draft: bool,
    pub author: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub base_ref_name: String,
    /// `baseRefOid`: the commit the PR's diff starts from, for `pr:diff-file`.
    pub base_ref_oid: String,
    pub head_ref_name: String,
    /// `headRefOid`: the commit the PR's diff ends at.
    pub head_ref_oid: String,
    pub additions: u32,
    pub deletions: u32,
    pub changed_files: u32,
    /// GitHub's merge box state: CLEAN, BLOCKED, BEHIND, DIRTY (conflicts), UNSTABLE, DRAFT, UNKNOWN.
    pub merge_state_status: String,
    pub review_decision: Option<ReviewDecision>,
    pub auto_merge: Option<MergeMethod>,
    pub viewer_can_merge_as_admin: bool,
    pub viewer_is_author: bool,
    pub checks: Vec<Check>,
    pub reviewers: Vec<Reviewer>,
    pub labels: Vec<Label>,
    pub files: Vec<PrFile>,
    pub threads: Vec<Thread>,
    /// Comments on the PR itself, not on a line.
    pub comments: Vec<Comment>,
    /// The viewer's draft review: how many comments it holds.
    pub pending_review: Option<u32>,
    /// Commits on the Chat's folder that an open PR doesn't have yet.
    pub local_commits: u32,
}

/// One write to GitHub.
#[derive(Clone, Debug, PartialEq)]
pub enum PrWrite {
    /// `pr:merge`: now, as an admin past the rules, or turning auto-merge on or off.
    Merge {
        method: MergeMethod,
        admin: bool,
        auto: Option<bool>,
    },
    /// `pr:ready`: out of draft, or back into it.
    Ready {
        draft: bool,
    },
    Reviewers {
        add: Vec<String>,
        remove: Vec<String>,
    },
    Labels {
        add: Vec<Label>,
        remove: Vec<String>,
    },
    Reply {
        thread: String,
        body: String,
    },
    /// `pr:comment`: a new thread on lines of a file (`start_line` for a range), in the viewer's pending review.
    Comment {
        path: String,
        side: Side,
        line: u32,
        start_line: Option<u32>,
        body: String,
    },
    Resolve {
        thread: String,
        resolved: bool,
    },
    DeleteComment {
        id: String,
    },
    SubmitReview {
        event: ReviewEvent,
        body: String,
    },
}

impl PrWrite {
    /// The daemon method the write goes out as.
    pub fn method(&self) -> &'static str {
        match self {
            PrWrite::Merge { .. } => "pr:merge",
            PrWrite::Ready { .. } => "pr:ready",
            PrWrite::Reviewers { .. } => "pr:request-reviewers",
            PrWrite::Labels { .. } => "pr:labels:set",
            PrWrite::Reply { .. } => "pr:reply",
            PrWrite::Comment { .. } => "pr:comment",
            PrWrite::Resolve { .. } => "pr:resolve-thread",
            PrWrite::DeleteComment { .. } => "pr:delete-comment",
            PrWrite::SubmitReview { .. } => "pr:submit-review",
        }
    }
}

/// What `write` does to a detail, the way GitHub would show it afterwards.
pub fn apply(pr: &PullRequestDetail, write: &PrWrite) -> PullRequestDetail {
    let mut next = pr.clone();
    match write {
        PrWrite::Merge { auto: Some(true), method, .. } => next.auto_merge = Some(*method),
        PrWrite::Merge { auto: Some(false), .. } => next.auto_merge = None,
        PrWrite::Merge { auto: None, .. } => {
            next.state = PullState::Merged;
            next.auto_merge = None;
            next.updated_at = now_ms();
        }
        PrWrite::Ready { draft } => {
            next.is_draft = *draft;
            if !draft && next.merge_state_status == "DRAFT" {
                next.merge_state_status = "CLEAN".to_string();
            }
        }
        PrWrite::Reviewers { add, remove } => {
            next.reviewers.retain(|reviewer| !remove.contains(&reviewer.login));
            for login in add {
                if !next.reviewers.iter().any(|reviewer| &reviewer.login == login) {
                    next.reviewers.push(Reviewer::new(login, ReviewerState::Requested));
                }
            }
        }
        PrWrite::Labels { add, remove } => {
            next.labels.retain(|label| !remove.contains(&label.name));
            for label in add {
                if !next.labels.iter().any(|entry| entry.name == label.name) {
                    next.labels.push(label.clone());
                }
            }
        }
        PrWrite::Reply { thread, body } => {
            if let Some(thread) = next.threads.iter_mut().find(|entry| &entry.id == thread) {
                let id = format!("{}-reply-{}", thread.id, thread.comments.len() + 1);
                thread.comments.push(Comment { id, author: next.author.clone(), body: body.clone(), created_at: now_ms(), pending: true });
                next.pending_review = Some(next.pending_review.unwrap_or(0) + 1);
            }
        }
        PrWrite::Comment { path, side, line, body, .. } => {
            let id = format!("pending-{}", next.threads.len() + 1);
            next.threads.push(Thread {
                id: id.clone(),
                path: path.clone(),
                line: Some(*line),
                side: *side,
                resolved: false,
                outdated: false,
                comments: vec![Comment {
                    id: format!("{id}-1"),
                    author: next.author.clone(),
                    body: body.clone(),
                    created_at: now_ms(),
                    pending: true,
                }],
            });
            next.pending_review = Some(next.pending_review.unwrap_or(0) + 1);
        }
        PrWrite::Resolve { thread, resolved } => {
            if let Some(thread) = next.threads.iter_mut().find(|entry| &entry.id == thread) {
                thread.resolved = *resolved;
            }
        }
        PrWrite::DeleteComment { id } => {
            let before: usize = next.threads.iter().map(|t| t.comments.len()).sum();
            for thread in &mut next.threads {
                thread.comments.retain(|comment| &comment.id != id);
            }
            next.threads.retain(|thread| !thread.comments.is_empty());
            let removed = before - next.threads.iter().map(|t| t.comments.len()).sum::<usize>();
            next.pending_review = next.pending_review.map(|n| n.saturating_sub(removed as u32)).filter(|n| *n > 0);
        }
        PrWrite::SubmitReview { event, .. } => {
            for thread in &mut next.threads {
                for comment in &mut thread.comments {
                    comment.pending = false;
                }
            }
            next.pending_review = None;
            next.review_decision = match event {
                ReviewEvent::Approve => Some(ReviewDecision::Approved),
                ReviewEvent::RequestChanges => Some(ReviewDecision::ChangesRequested),
                ReviewEvent::Comment => next.review_decision,
            };
        }
    }
    next
}

/// Now, in milliseconds since the epoch.
pub fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}
