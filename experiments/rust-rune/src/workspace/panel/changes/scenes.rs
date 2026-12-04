//! Snapshot scenes for the Changes, PR and diff panels: the fixture's open Chat with the PR tab of the side panel
//! open, on the review fixture in a chosen state.

use std::sync::Arc;

use super::prefs::Prefs;
use super::{Mode, Review, history};
use crate::app::{PanelTab, State};
use crate::data::FixtureSource;
use crate::data::review::fixture::repo::{FixtureRepo, Scenario};
use crate::data::review::fixture::{ReviewFixture, changes, pr};
use crate::workspace::panel::diff::comments;

fn open(s: &mut State, review: ReviewFixture) {
    s.source = Arc::new(FixtureSource::new().with_review(review));
    s.panel_open = true;
    s.panel_tab = PanelTab::PullRequest;
    s.review = Review::new();
    s.review.prefs = Prefs::default();
    let (key, project) = (s.model.chat.key.clone(), s.model.chat.project.clone());
    let source = s.source.clone();
    s.review.retarget(source.as_ref(), &key, &project);
}

fn pr_tab(s: &mut State, variant: Option<pr::Variant>) {
    open(s, ReviewFixture { pr: variant, ..ReviewFixture::default() });
    let number = s.review.target.prs.first().and_then(|pr| pr.number);
    let source = s.source.clone();
    s.review.choose_tab(source.as_ref(), number);
}

pub fn changes(s: &mut State) {
    open(s, ReviewFixture::default());
}

pub fn changes_small(s: &mut State) {
    open(s, ReviewFixture { changes: changes::Variant::Small, ..ReviewFixture::default() });
}

pub fn changes_clean(s: &mut State) {
    open(s, ReviewFixture { changes: changes::Variant::Clean, ..ReviewFixture::default() });
}

pub fn commits(s: &mut State) {
    open(s, ReviewFixture::default());
    history::set_view(s, true);
    let first = match s.review.comparison.history.ok() {
        Some(crate::logic::diff::git::GitHistory::Repo(repo)) => repo.commits.first().map(|commit| commit.sha.clone()),
        _ => None,
    };
    if let Some(sha) = first {
        s.review.comparison.open.insert(sha.clone());
        history::toggle_files(s, &sha);
        let path = match s.review.comparison.files.get(&sha).and_then(|read| read.ok()) {
            Some(crate::logic::diff::git::DiffFilesResult::Repo(repo)) => {
                repo.files.iter().find(|file| !file.binary).map(|file| file.path.clone())
            }
            _ => None,
        };
        if let Some(path) = path {
            history::pick(s, &sha, &path);
        }
    }
}

pub fn comparison(s: &mut State) {
    open(s, ReviewFixture::default());
    s.review.surfaces.open(history::COMPARISON_KEY);
}

pub fn pr_ready(s: &mut State) {
    pr_tab(s, Some(pr::Variant::Ready));
}

pub fn pr_pending(s: &mut State) {
    pr_tab(s, Some(pr::Variant::Pending));
}

pub fn pr_draft(s: &mut State) {
    pr_tab(s, Some(pr::Variant::Draft));
}

pub fn pr_blocked(s: &mut State) {
    pr_tab(s, Some(pr::Variant::Blocked));
}

pub fn pr_merged(s: &mut State) {
    pr_tab(s, Some(pr::Variant::Merged));
}

pub fn pr_closed(s: &mut State) {
    pr_tab(s, Some(pr::Variant::Closed));
}

pub fn pr_files(s: &mut State) {
    pr_tab(s, Some(pr::Variant::Ready));
    s.review.pr.tab = crate::workspace::panel::pr::Tab::Files;
}

pub fn pr_menu(s: &mut State) {
    pr_tab(s, Some(pr::Variant::Ready));
    s.review.surfaces.open(crate::workspace::panel::pr::header::MORE_KEY);
}

fn first_file(s: &State, mode: Mode) -> Option<String> {
    s.review.files(mode).iter().find(|file| !file.binary).map(|file| file.path.clone())
}

fn with_comment(s: &mut State) {
    let Some(path) = s.review.diff.target.clone() else { return };
    let hunks = s.review.diff.hunks(&path);
    let Some(hunk) = hunks.first() else { return };
    let Some(line) = hunk.lines.iter().position(|line| line.kind == crate::logic::diff::parse::LineKind::Add) else { return };
    let Some(selection) = comments::selection_from_rows(hunk, line, line, None) else { return };
    let mode = s.review.shown_mode();
    let review = &mut s.review;
    review.diff.add(&mut review.prefs, mode, &path, selection, "Rename this so it says what it holds.".to_string());
}

pub fn diff(s: &mut State) {
    open(s, ReviewFixture::default());
    s.review.prefs.set_split(false);
    if let Some(path) = first_file(s, Mode::Uncommitted) {
        let source = s.source.clone();
        s.review.select_file(source.as_ref(), &path, Mode::Uncommitted);
    }
    with_comment(s);
}

pub fn diff_split(s: &mut State) {
    diff(s);
    s.review.prefs.set_split(true);
}

pub fn diff_pr(s: &mut State) {
    pr_tab(s, Some(pr::Variant::Ready));
    s.review.prefs.set_split(false);
    let path = s.review.diff_files().iter().find(|file| !file.binary).map(|file| file.path.clone());
    if let Some(path) = path {
        let source = s.source.clone();
        s.review.select_file(source.as_ref(), &path, Mode::Pr);
    }
}

fn git(s: &mut State, scenario: Scenario) {
    open(s, ReviewFixture { repo: FixtureRepo::new(scenario), ..ReviewFixture::default() });
    std::rc::Rc::make_mut(&mut s.model).chat.running = false;
    crate::workspace::panel::pr::commit::open(s);
}

pub fn git_dialog(s: &mut State) {
    git(s, Scenario::Ready);
}

pub fn git_dialog_base(s: &mut State) {
    git(s, Scenario::Base);
}

pub fn git_dialog_open_pr(s: &mut State) {
    git(s, Scenario::OpenPr);
}

pub fn git_dialog_hook(s: &mut State) {
    git(s, Scenario::Hook);
    let steps = s.review.dialog.as_ref().and_then(|dialog| dialog.mode(false)).and_then(|mode| mode.primary).map(|button| button.steps);
    crate::workspace::panel::pr::commit::run(s, &steps.unwrap_or_default());
}

pub fn git_dialog_done(s: &mut State) {
    git(s, Scenario::Ready);
    let steps = s.review.dialog.as_ref().and_then(|dialog| dialog.mode(false)).and_then(|mode| mode.primary).map(|button| button.steps);
    crate::workspace::panel::pr::commit::run(s, &steps.unwrap_or_default());
}
