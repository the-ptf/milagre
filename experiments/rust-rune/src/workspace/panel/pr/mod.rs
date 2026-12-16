//! The PR tab of the Changes panel (main's `PullRequestPanel.tsx` and `usePullRequest.ts`): the header with the
//! merge actions and the ⋯ menu ([`header`]), the Summary with reviewers, labels, description, checks and comments
//! ([`summary`]), the Files tree ([`files`]), and the "Commit and open PR" dialog ([`commit`]).
//!
//! [`PrPane`] holds the detail read, the writes in flight and what the view chose. A write shows its change at once
//! when it has one (reviewers, labels), puts it back when GitHub refuses, and always reads the PR again after.

pub mod commit;
pub mod files;
pub mod git;
pub mod header;
pub mod rules;
pub mod summary;

#[cfg(test)]
mod tests;

use std::collections::HashSet;
use std::sync::Arc;

use rune::{El, ScrollSpec, TextEdit, Tx, col, text};

use crate::app::State;
use crate::data::DataSource;
use crate::data::review::pr::{MergeMethod, PrWrite, PullRequestDetail, RepoLabel, apply, now_ms};
use crate::logic::diff::git::DiffFileEntry;
use crate::theme::Look;
use crate::theme::typography::{REGULAR, TEXT_12};
use crate::ui::overlay::Layer;
use crate::workspace::panel::changes::kit::{hairline, ui};
use crate::workspace::panel::changes::load::Read;

/// `POLL_MS`: how often an open PR is read again.
pub const POLL_SECONDS: f64 = 30.0;
/// How long "Confirm merge" waits for the second press.
pub const CONFIRM_SECONDS: f64 = 4.0;

/// The Summary or the Files tab.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Tab {
    #[default]
    Summary,
    Files,
}

/// Which merge waits for its second press.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Confirm {
    Merge,
    Admin,
}

/// A write to GitHub in flight: its label (`busy`), the change it shows meanwhile, and its answer.
#[derive(Debug)]
pub struct InFlight {
    pub label: &'static str,
    pub change: Option<PrWrite>,
    pub read: Read<()>,
}

/// The PR tab's state.
#[derive(Debug)]
pub struct PrPane {
    pub cwd: Option<Arc<str>>,
    pub number: Option<u32>,
    /// The detail as GitHub last answered it (with the writes that went through).
    pub detail: Read<PullRequestDetail>,
    pub writes: Vec<InFlight>,
    pub busy: Option<&'static str>,
    pub write_error: Option<String>,
    pub confirming: Option<Confirm>,
    pub confirm_until: f64,
    pub tab: Tab,
    pub description_open: bool,
    pub checks_open: bool,
    pub comments_open: bool,
    /// Comments newest first.
    pub newest: bool,
    /// Folders folded in the Files tab.
    pub folded: HashSet<String>,
    pub labels: Read<Vec<RepoLabel>>,
    pub candidates: Read<Vec<String>>,
    /// The open picker's search.
    pub query: TextEdit,
    /// The merge method chosen in the ⋯ menu, until the saved one applies again.
    pub method: Option<MergeMethod>,
    /// The window clock of the last read.
    pub read_at: f64,
    /// "Now" for ages, set by tests; the system clock otherwise.
    pub now: Option<i64>,
}

impl Default for PrPane {
    fn default() -> Self {
        PrPane {
            cwd: None,
            number: None,
            detail: Read::sticky(),
            writes: Vec::new(),
            busy: None,
            write_error: None,
            confirming: None,
            confirm_until: 0.0,
            tab: Tab::Summary,
            description_open: true,
            checks_open: false,
            comments_open: true,
            newest: true,
            folded: HashSet::new(),
            labels: Read::default(),
            candidates: Read::default(),
            query: TextEdit::default(),
            method: None,
            read_at: 0.0,
            now: None,
        }
    }
}

impl PrPane {
    /// Reads PR `number` in `cwd` again; another PR starts from a clean pane.
    pub fn refresh(&mut self, source: &dyn DataSource, cwd: Arc<str>, number: u32) {
        if self.number != Some(number) || self.cwd.as_deref() != Some(&*cwd) {
            let now = self.now;
            *self = PrPane { now, ..PrPane::default() };
        }
        self.cwd = Some(cwd.clone());
        self.number = Some(number);
        self.detail.start(source.pr_detail(cwd, number));
    }

    fn reread(&mut self, source: &dyn DataSource) {
        if let (Some(cwd), Some(number)) = (self.cwd.clone(), self.number) {
            self.detail.start(source.pr_detail(cwd, number));
        }
    }

    /// The detail the panel shows: GitHub's, with the changes of the writes still in flight.
    pub fn pr(&self) -> Option<PullRequestDetail> {
        let read = self.detail.ok()?;
        Some(self.writes.iter().filter_map(|write| write.change.as_ref()).fold(read.clone(), |pr, change| apply(&pr, change)))
    }

    pub fn loading(&self) -> bool {
        self.detail.loading() || self.writes.iter().any(|write| write.read.loading())
    }

    /// Now, in milliseconds, for the ages.
    pub fn now_ms(&self) -> i64 {
        self.now.unwrap_or_else(now_ms)
    }

    /// `write`: sends `write` to GitHub as `label`, showing `optimistic` changes at once.
    pub fn write(&mut self, source: &dyn DataSource, label: &'static str, write: PrWrite, optimistic: bool) {
        let (Some(cwd), Some(number)) = (self.cwd.clone(), self.number) else {
            self.write_error = Some("This Chat has no PR.".into());
            return;
        };
        self.write_error = None;
        self.busy = Some(label);
        let change = (optimistic && self.detail.ok().is_some()).then(|| write.clone());
        let mut read = Read::default();
        read.start(crate::data::then(source.write(crate::data::Write::Pr { cwd, number, write }), |_| Ok(())));
        self.writes.push(InFlight { label, change, read });
        self.settle(source);
    }

    /// Lands the writes that answered: a change that went through joins the detail, a refused one goes away with its
    /// error; either way the PR is read again.
    fn settle(&mut self, source: &dyn DataSource) -> bool {
        let mut landed = false;
        let mut index = 0;
        while index < self.writes.len() {
            self.writes[index].read.land();
            if self.writes[index].read.loading() || self.writes[index].read.unread() {
                index += 1;
                continue;
            }
            let done = self.writes.remove(index);
            match done.read.error() {
                Some(error) => self.write_error = Some(error.to_owned()),
                None => {
                    if let (Some(change), Some(detail)) = (&done.change, self.detail.ok()) {
                        let next = apply(detail, change);
                        self.detail.set(next);
                    }
                }
            }
            if self.busy == Some(done.label) {
                self.busy = None;
            }
            landed = true;
            self.reread(source);
        }
        landed
    }

    /// The window's poll: lands reads and writes, ends a confirmation that timed out, reads an open PR again every
    /// [`POLL_SECONDS`].
    pub fn poll(&mut self, source: &dyn DataSource, shown: bool, clock: f64, tx: &mut Tx) -> bool {
        let mut changed = self.detail.land();
        if changed {
            self.read_at = clock;
        }
        changed |= self.settle(source);
        changed |= self.labels.land();
        changed |= self.candidates.land();
        if self.confirming.is_some() {
            if clock >= self.confirm_until {
                self.confirming = None;
                changed = true;
            } else {
                tx.wake_at(self.confirm_until);
            }
        }
        if shown && self.number.is_some() && !self.detail.loading() {
            if self.read_at == 0.0 {
                self.read_at = clock;
            } else if clock - self.read_at >= POLL_SECONDS {
                self.read_at = clock;
                self.reread(source);
                changed = true;
            }
            tx.wake_at(self.read_at + POLL_SECONDS);
        }
        changed
    }

    /// The PR's base and head commits, for `pr:diff-file`.
    pub fn range(&self) -> Option<(String, String)> {
        self.detail.ok().map(|pr| (pr.base_ref_oid.clone(), pr.head_ref_oid.clone()))
    }

    /// The PR's files as the diff lists them.
    pub fn diff_entries(&self) -> Vec<DiffFileEntry> {
        self.detail
            .ok()
            .map(|pr| {
                pr.files
                    .iter()
                    .map(|file| DiffFileEntry {
                        path: file.path.clone(),
                        old_path: file.old_path.clone(),
                        status: file.status,
                        added: file.additions,
                        removed: file.deletions,
                        binary: false,
                        untracked: false,
                    })
                    .collect()
            })
            .unwrap_or_default()
    }

    /// The merge method: the one chosen, else the one saved for the repository.
    pub fn merge_method(&self, prefs: &crate::workspace::panel::changes::prefs::Prefs, url: &str) -> MergeMethod {
        self.method.unwrap_or_else(|| prefs.merge_method(url))
    }
}

/// Sends `write` from a handler.
pub fn send(s: &mut State, label: &'static str, write: PrWrite, optimistic: bool) {
    let source = s.source.clone();
    s.review.pr.write(source.as_ref(), label, write, optimistic);
}

/// `PullRequestPanelBody`: the notice until the PR reads, then the header, the tabs and the tab's body.
pub fn body(s: &State, look: Look, layer: &mut Layer) -> El {
    let pane = &s.review.pr;
    let Some(pr) = pane.pr() else {
        let message = pane.detail.error().unwrap_or("Loading the PR\u{2026}").to_string();
        return col()
            .key("pr")
            .grow(1.0)
            .w_full()
            .px(12.0)
            .pt(12.0)
            .child(text(message).key("pr/notice").font(ui(look, TEXT_12, REGULAR)).color(look.t.ink3).px(4.0).w_full());
    };
    let content = match pane.tab {
        Tab::Summary => summary::view(s, look, &pr, layer),
        Tab::Files => files::view(s, look, &pr),
    };
    col().key("pr").role("region").label("Pull request").grow(1.0).w_full().min_h(0.0).child(
        col()
            .key("pr/scroll")
            .grow(1.0)
            .w_full()
            .pb(12.0)
            .scroll(ScrollSpec::default())
            .child(header::view(s, look, &pr, layer))
            .child(hairline(look))
            .child(header::tabs(look, &pr, pane.tab))
            .child(content),
    )
}
