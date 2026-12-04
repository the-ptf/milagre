//! The canvas's rules (`packages/shared/src/canvas.ts`): which Worktrees and Chats it shows, what each Chat's status
//! line says, the card outline and the Show Chats filter. `layout` places them (`components/canvas/graph.ts`),
//! `path` draws and hits the Link lines (`getSmoothStepPath`), `chat_mode` is the Chat mode dialog's copy and rules
//! (`chat-links.mjs`).

pub mod chat_mode;
pub mod layout;
pub mod path;

#[cfg(test)]
mod tests;

use std::sync::Arc;

use crate::data::{ChatId, DiffStat, Millis, Provider, ScopeState, SharedChat, WorktreeId};
use crate::logic::lists::chat_row::activity_ago;
use crate::logic::marks::ChatMark;

/// A Chat on a card. `mark` is one of the sidebar's marks, never `Interrupted` or `Failed` (the status line says
/// failed in words).
#[derive(Clone, Debug, PartialEq)]
pub struct CanvasChat {
    pub id: ChatId,
    pub title: String,
    pub mark: ChatMark,
    pub provider: Option<Provider>,
    /// When the Chat last got a message or a reply ended.
    pub last_at: Option<Millis>,
    pub failed: bool,
    pub read_only: bool,
}

impl CanvasChat {
    pub fn new(id: ChatId, title: impl Into<String>, mark: ChatMark) -> CanvasChat {
        CanvasChat { id, title: title.into(), mark, provider: None, last_at: None, failed: false, read_only: false }
    }
}

/// A Worktree the canvas shows, with its Chats oldest first so a card's rows don't move as Chats run.
#[derive(Clone, Debug, PartialEq)]
pub struct CanvasWorktree {
    pub id: WorktreeId,
    pub path: Arc<str>,
    /// The checked-out branch, or the folder name when HEAD is detached.
    pub branch: Arc<str>,
    pub diff: Option<DiffStat>,
    pub chats: Vec<CanvasChat>,
    pub shared_chat: Option<SharedChat>,
}

/// `canvasWorktrees`: each Worktree, in the order they were made, with a Chat the sidebar lists (not archived, with
/// a message) or a part in a named Link's shared conversation. `mark_of` gives a Chat's live mark from the runs.
pub fn canvas_worktrees(state: &ScopeState, mark_of: impl Fn(ChatId, bool) -> ChatMark) -> Vec<CanvasWorktree> {
    let mut by_worktree: std::collections::BTreeMap<WorktreeId, Vec<CanvasChat>> = std::collections::BTreeMap::new();
    for session in state.sessions.values() {
        if session.archived {
            continue;
        }
        let mark = mark_of(session.id, session.unread);
        if !session.is_listed(matches!(mark, ChatMark::Waiting | ChatMark::Question)) {
            continue;
        }
        let summary = session.summary.as_ref();
        by_worktree.entry(session.worktree_id).or_default().push(CanvasChat {
            id: session.id,
            title: session.display_title(&[]),
            mark,
            provider: session.provider_id.as_ref().map(|_| session.provider()),
            last_at: summary.and_then(|summary| summary.last_at),
            failed: session.last_outcome() == Some(crate::data::Outcome::Failed),
            read_only: session.read_only_reason.is_some(),
        });
    }
    state
        .worktrees
        .values()
        .filter_map(|worktree| {
            let chats = by_worktree.remove(&worktree.id);
            if chats.is_none() && worktree.shared_chat.is_none() {
                return None;
            }
            Some(CanvasWorktree {
                id: worktree.id,
                path: worktree.path.clone(),
                branch: worktree.name.clone(),
                diff: worktree.diff,
                chats: chats.unwrap_or_default(),
                shared_chat: worktree.shared_chat.clone(),
            })
        })
        .collect()
}

/// The colour of a status line.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CanvasTone {
    Accent,
    Orange,
    Red,
    Ink3,
}

/// `canvasStatus`: what a Chat is doing, or how long it has been quiet.
pub fn canvas_status(chat: &CanvasChat, now: Millis) -> (String, CanvasTone) {
    if chat.read_only {
        return ("Read-only history".into(), CanvasTone::Ink3);
    }
    let since = match chat.last_at.map(|at| activity_ago(at as f64, now as f64)) {
        None => String::new(),
        Some(ago) if ago == "now" => " · just now".into(),
        Some(ago) => format!(" · {ago} ago"),
    };
    let quiet =
        |words: &str, tone| if chat.failed { (format!("Failed{since}"), CanvasTone::Red) } else { (format!("{words}{since}"), tone) };
    match chat.mark {
        ChatMark::Question => ("Asking you".into(), CanvasTone::Accent),
        ChatMark::Waiting => ("Waiting for you".into(), CanvasTone::Orange),
        ChatMark::Delegated => ("Working on a Delegation".into(), CanvasTone::Accent),
        ChatMark::Running => ("Running".into(), CanvasTone::Accent),
        ChatMark::Background => ("Working in the background".into(), CanvasTone::Accent),
        ChatMark::Unread => quiet("Finished", CanvasTone::Accent),
        ChatMark::Idle | ChatMark::Interrupted | ChatMark::Failed => quiet("Idle", CanvasTone::Ink3),
    }
}

/// What a card's outline says: a Chat waiting for an approval wins over one asking a question.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Attention {
    Waiting,
    Question,
}

pub fn canvas_attention<'a>(marks: impl IntoIterator<Item = &'a ChatMark> + Clone) -> Option<Attention> {
    if marks.clone().into_iter().any(|mark| *mark == ChatMark::Waiting) {
        Some(Attention::Waiting)
    } else if marks.into_iter().any(|mark| *mark == ChatMark::Question) {
        Some(Attention::Question)
    } else {
        None
    }
}

/// The Show Chats filter.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum CanvasFilter {
    #[default]
    All,
    NeedsYou,
    Running,
}

impl CanvasFilter {
    pub const ALL: [CanvasFilter; 3] = [CanvasFilter::All, CanvasFilter::NeedsYou, CanvasFilter::Running];

    pub fn id(self) -> &'static str {
        match self {
            CanvasFilter::All => "all",
            CanvasFilter::NeedsYou => "needs-you",
            CanvasFilter::Running => "running",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            CanvasFilter::All => "All",
            CanvasFilter::NeedsYou => "Needs you",
            CanvasFilter::Running => "Running",
        }
    }

    pub fn matches(self, mark: ChatMark) -> bool {
        match self {
            CanvasFilter::All => true,
            CanvasFilter::NeedsYou => matches!(mark, ChatMark::Question | ChatMark::Waiting),
            CanvasFilter::Running => matches!(mark, ChatMark::Running | ChatMark::Delegated | ChatMark::Background),
        }
    }
}

/// `canvasFilterCounts`: how many Chats each filter keeps.
pub fn canvas_filter_counts<'a>(worktrees: impl IntoIterator<Item = &'a CanvasWorktree>) -> [usize; 3] {
    let mut counts = [0; 3];
    for chat in worktrees.into_iter().flat_map(|worktree| &worktree.chats) {
        for (index, filter) in CanvasFilter::ALL.iter().enumerate() {
            if filter.matches(chat.mark) {
                counts[index] += 1;
            }
        }
    }
    counts
}
