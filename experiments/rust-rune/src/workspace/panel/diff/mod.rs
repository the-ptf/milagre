//! The diff over the Chat (main's `DiffView.tsx`, `DiffFile.tsx`, `DiffComments.tsx`, `PullRequestReview.tsx`,
//! `useDiffFiles.ts` and `useDiffComments.ts`): every file of the shown list as a card, scrolled to the one chosen,
//! with the bar above it (Back, "Send N comments", the layout toolbar), draft line comments that persist per Chat,
//! and in PR mode the PR's review threads and the review bar.
//!
//! [`DiffPane`] holds whether the diff shows, the patches read, the saved comments and the comment being written;
//! [`view`] draws it ([`file`] draws one card, [`review`] the threads and the review bar).

pub mod comments;
pub mod file;
pub mod review;
pub mod view;

#[cfg(test)]
mod tests;

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use rune::{TextEdit, Tx};

use self::comments::{DiffComment, DiffSide};
use crate::app::State;
use crate::data::DataSource;
use crate::data::review::pr::{ReviewEvent, now_ms};
use crate::data::review::{DiffQuery, PrFileRef};
use crate::logic::diff::git::{DiffFileEntry, DiffFileResult};
use crate::logic::diff::parse::{DiffHunk, parse_patch};
use crate::workspace::panel::changes::Mode;
use crate::workspace::panel::changes::load::Read;
use crate::workspace::panel::changes::prefs::{COMMENTS_PREFIX, Prefs};

pub use view::card;

/// `LARGE_DIFF_LINES`: a file with more changed lines waits for "Show diff".
pub const LARGE_DIFF_LINES: u32 = 3000;

/// `isLarge`.
pub fn is_large(file: &DiffFileEntry) -> bool {
    file.added + file.removed > LARGE_DIFF_LINES
}

/// The comment being written (`Draft`): its rows in a hunk of a file, the side in the split view, the comment it
/// edits, and its text.
#[derive(Clone, Debug, Default)]
pub struct Draft {
    pub path: String,
    pub hunk: usize,
    pub side: Option<DiffSide>,
    pub anchor: usize,
    pub head: usize,
    pub editing: Option<String>,
    pub text: TextEdit,
}

impl Draft {
    pub fn range(&self) -> (usize, usize) {
        (self.anchor.min(self.head), self.anchor.max(self.head))
    }
}

/// The diff's state.
#[derive(Debug, Default)]
pub struct DiffPane {
    /// Showing over the Chat.
    pub open: bool,
    /// The file to scroll to on the next frame.
    pub scroll_to: Option<String>,
    /// The file chosen last (`activePath`).
    pub target: Option<String>,
    /// The list the patches were read from.
    pub mode: Option<Mode>,
    pub patches: HashMap<String, Read<DiffFileResult>>,
    /// Files folded to their header.
    pub collapsed: HashSet<String>,
    /// Large files the reader asked to see.
    pub shown_large: HashSet<String>,
    /// The Chat the comments belong to.
    pub chat: Option<String>,
    pub comments: Vec<DiffComment>,
    pub draft: Option<Draft>,
    /// Review threads folded or unfolded by hand, by id.
    pub threads_open: HashMap<String, bool>,
    /// The thread being replied to, and the reply.
    pub replying: Option<String>,
    pub reply: TextEdit,
    /// The review bar's form.
    pub review_open: bool,
    pub review_event: Option<ReviewEvent>,
    pub review_body: TextEdit,
}

impl DiffPane {
    /// Shows the diff, scrolled to `path`.
    pub fn open_at(&mut self, path: &str) {
        self.open = true;
        self.target = Some(path.to_owned());
        self.scroll_to = Some(path.to_owned());
    }

    pub fn close(&mut self) {
        self.open = false;
        self.draft = None;
        self.review_open = false;
    }

    pub fn active_path(&self) -> Option<&str> {
        if self.open { self.target.as_deref() } else { None }
    }

    /// Forgets the patches, as a refresh does.
    pub fn drop_patches(&mut self) {
        self.patches.clear();
    }

    /// Reads the patches of `files` it has not read yet, from `mode`'s list (`range` for a PR).
    pub fn load(
        &mut self,
        source: &dyn DataSource,
        cwd: Arc<str>,
        mode: Mode,
        query: &DiffQuery,
        range: Option<(String, String)>,
        files: &[DiffFileEntry],
    ) {
        if self.mode != Some(mode) {
            self.patches.clear();
            self.mode = Some(mode);
        }
        for file in files {
            if file.binary || self.patches.contains_key(&file.path) || (is_large(file) && !self.shown_large.contains(&file.path)) {
                continue;
            }
            let mut read = Read::default();
            let future = match (&range, mode) {
                (Some((base, head)), Mode::Pr) => source.pr_diff_file(
                    cwd.clone(),
                    PrFileRef { base: base.clone(), head: head.clone(), path: file.path.clone(), old_path: file.old_path.clone() },
                ),
                _ => source.diff_file(
                    cwd.clone(),
                    DiffQuery { untracked: file.untracked, ..query.clone() },
                    file.path.clone(),
                    file.old_path.clone(),
                ),
            };
            read.start(future);
            self.patches.insert(file.path.clone(), read);
        }
    }

    pub fn land(&mut self) -> bool {
        self.patches.values_mut().fold(false, |changed, read| read.land() | changed)
    }

    pub fn loading(&self) -> bool {
        self.patches.values().any(Read::loading)
    }

    /// The parsed hunks of `path`, once its patch read.
    pub fn hunks(&self, path: &str) -> Vec<DiffHunk> {
        self.patches
            .get(path)
            .and_then(Read::ok)
            .filter(|patch| !patch.binary && !patch.too_large)
            .map(|patch| parse_patch(&patch.patch))
            .unwrap_or_default()
    }

    /// The Chat's saved comments, from `prefs`.
    pub fn load_comments(&mut self, prefs: &Prefs, chat: &str) {
        self.chat = Some(chat.to_owned());
        self.comments = comments::read(prefs.get(&format!("{COMMENTS_PREFIX}{chat}")));
    }

    fn save_comments(&self, prefs: &mut Prefs) {
        let Some(chat) = &self.chat else { return };
        let key = format!("{COMMENTS_PREFIX}{chat}");
        if self.comments.is_empty() { prefs.remove(&key) } else { prefs.set(&key, comments::write(&self.comments)) }
    }

    /// Whether a comment still finds its rows: a file not in the list, or a patch without them, makes it outdated.
    pub fn outdated(&self, comment: &DiffComment, files: &[DiffFileEntry]) -> bool {
        if !files.iter().any(|file| file.path == comment.path) {
            return true;
        }
        match self.patches.get(&comment.path).and_then(Read::ok) {
            Some(_) => comments::locate(comment, &self.hunks(&comment.path)).is_none(),
            None => false,
        }
    }

    /// The comments of `mode`'s list.
    pub fn shown(&self, mode: Mode) -> Vec<&DiffComment> {
        self.comments.iter().filter(|comment| comment.mode() == mode).collect()
    }

    /// `sendable`: the shown comments that still find their rows.
    pub fn sendable(&self, mode: Mode, files: &[DiffFileEntry]) -> Vec<DiffComment> {
        self.shown(mode).into_iter().filter(|comment| !self.outdated(comment, files)).cloned().collect()
    }

    /// Comments per path in `mode`, for the Changes panel's counts.
    pub fn counts(&self, mode: Mode) -> HashMap<&str, usize> {
        let mut counts = HashMap::new();
        for comment in self.shown(mode) {
            *counts.entry(comment.path.as_str()).or_default() += 1;
        }
        counts
    }

    /// `add`.
    pub fn add(&mut self, prefs: &mut Prefs, mode: Mode, path: &str, selection: comments::Selection, body: String) {
        let created_at = now_ms();
        let id = format!("c{created_at}-{}", self.comments.len() + 1);
        self.comments.push(DiffComment {
            id,
            path: path.to_owned(),
            side: selection.side,
            start: selection.start,
            end: selection.end,
            snippet: selection.snippet,
            body,
            created_at,
            mode: Some(mode.key().to_owned()),
        });
        self.save_comments(prefs);
    }

    pub fn update(&mut self, prefs: &mut Prefs, id: &str, body: String) {
        if let Some(comment) = self.comments.iter_mut().find(|comment| comment.id == id) {
            comment.body = body;
        }
        self.save_comments(prefs);
    }

    pub fn remove(&mut self, prefs: &mut Prefs, ids: &[String]) {
        self.comments.retain(|comment| !ids.contains(&comment.id));
        self.save_comments(prefs);
    }

    /// `start`: a line's comment button pressed; with `extend`, the draft on the same hunk grows to it.
    pub fn start(&mut self, path: &str, hunk: usize, line: usize, side: Option<DiffSide>, extend: bool) {
        if extend
            && let Some(draft) = self.draft.as_mut()
            && draft.editing.is_none()
            && draft.path == path
            && draft.hunk == hunk
            && draft.side == side
        {
            draft.head = line;
            return;
        }
        self.draft = Some(Draft { path: path.to_owned(), hunk, side, anchor: line, head: line, editing: None, text: TextEdit::default() });
    }

    /// `edit`: opens the editor on a saved comment.
    pub fn edit(&mut self, comment: &DiffComment, hunk: usize, lines: &[usize], side: Option<DiffSide>) {
        let (Some(anchor), Some(head)) = (lines.first(), lines.last()) else { return };
        self.draft = Some(Draft {
            path: comment.path.clone(),
            hunk,
            side,
            anchor: *anchor,
            head: *head,
            editing: Some(comment.id.clone()),
            text: TextEdit::new(&comment.body),
        });
    }
}

/// Scrolls to the chosen file once its card is drawn.
pub fn poll(s: &mut State, tx: &mut Tx) -> bool {
    let Some(path) = s.review.diff.scroll_to.take() else { return false };
    tx.scroll_into_view(format!("diff/file:{path}"));
    true
}

/// "Send N comments" (`sendDiffComments`): the comments that still apply go to the Chat as one message, and leave the
/// diff once it is sent.
pub fn send_comments(s: &mut State) {
    let mode = s.review.shown_mode();
    let files = s.review.diff_files();
    let sent = s.review.diff.sendable(mode, &files);
    if sent.is_empty() {
        return;
    }
    let base = match mode {
        Mode::Pr => s.review.pull_request().map(|number| format!("PR #{number}")),
        Mode::Committed => s.review.committed.ok().and_then(|list| match list {
            crate::logic::diff::git::DiffFilesResult::Repo(repo) => repo.base.clone(),
            _ => None,
        }),
        Mode::Uncommitted => s.review.uncommitted.ok().and_then(|list| match list {
            crate::logic::diff::git::DiffFilesResult::Repo(repo) => repo.base.clone(),
            _ => None,
        }),
    };
    let message = comments::format_message(&sent, mode != Mode::Uncommitted, base.as_deref());
    s.review.close_diff();
    if !s.composer_send_text(&message) {
        return;
    }
    let ids: Vec<String> = sent.into_iter().map(|comment| comment.id).collect();
    let review = &mut *s.review;
    review.diff.remove(&mut review.prefs, &ids);
}
