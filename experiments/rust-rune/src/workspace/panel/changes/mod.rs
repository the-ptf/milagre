//! The Changes panel (main's `ChangesPanel.tsx`): the Changes dock card, a row of tabs (Changes and each of the open
//! Chat's PRs) as its header ([`header`]) over either the Worktree's changes (Files and Commits) or a PR
//! ([`super::pr`]) as its content ([`panel`]). Choosing a file opens its diff in the Chat's place ([`super::diff`]).
//!
//! [`Review`] holds the panels' shared state: the Chat they read ([`Target`]), the mode (`ChangesMode`), every read
//! in flight, the open overlay, the diff, the Git actions dialog and the saved choices. Reads go through the
//! window's [`DataSource`]; [`poll`] lands them.

pub mod files;
pub mod history;
pub mod kit;
pub mod load;
pub mod prefs;
pub mod scenes;

#[cfg(test)]
pub(crate) mod tests;

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use rune::{El, ScrollSpec, Tx, col, row, text};

use self::kit::{chip_button, hairline, ic, ui};
use self::load::Read;
use self::prefs::Prefs;
use crate::app::State;
use crate::data::review::DiffQuery;
use crate::data::{DataFuture, DataSource, LOCAL, Polled, PullRequest, ScopeKey, poll_once};
use crate::icons;
use crate::logic::diff::git::{DiffFileEntry, DiffFileResult, DiffFilesResult, DiffMode, GitHistory};
use crate::logic::prs::blockers::{PrIcon, PrTone, pull_request_presentation};
use crate::theme::Look;
use crate::theme::metrics::{CONTROL_SM, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_11, TEXT_12};
use crate::ui::overlay::{Layer, Surfaces};
use crate::workspace::dock::PanelKind;
use crate::workspace::panel::diff::DiffPane;
use crate::workspace::panel::pr::PrPane;
use crate::workspace::panel::pr::commit::CommitDialog;

/// `ChangesMode`: which list the panel and the diff show.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum Mode {
    #[default]
    Uncommitted,
    Committed,
    Pr,
}

impl Mode {
    pub fn diff_mode(self) -> Option<DiffMode> {
        match self {
            Mode::Uncommitted => Some(DiffMode::Uncommitted),
            Mode::Committed => Some(DiffMode::Committed),
            Mode::Pr => None,
        }
    }

    pub fn key(self) -> &'static str {
        match self {
            Mode::Uncommitted => "uncommitted",
            Mode::Committed => "committed",
            Mode::Pr => "pr",
        }
    }
}

impl From<DiffMode> for Mode {
    fn from(mode: DiffMode) -> Mode {
        match mode {
            DiffMode::Uncommitted => Mode::Uncommitted,
            DiffMode::Committed => Mode::Committed,
        }
    }
}

/// The Chat the panels read: its key, its Worktree folder and recorded base, its Project's name and its PRs.
#[derive(Clone, Debug, Default)]
pub struct Target {
    pub chat: String,
    pub cwd: Option<Arc<str>>,
    pub base: Option<String>,
    pub project: String,
    pub prs: Vec<PullRequest>,
}

fn quick<T>(future: DataFuture<T>) -> Option<T> {
    match poll_once(future) {
        Polled::Ready(Ok(value)) => Some(value),
        _ => None,
    }
}

impl Target {
    /// Reads where the Chat `key` runs and the PRs it names, from what the source holds now.
    pub fn resolve(source: &dyn DataSource, key: &str, project: &str) -> Target {
        let mut target = Target { chat: key.to_owned(), project: project.to_owned(), ..Target::default() };
        let Some((scope, id)) = key.rsplit_once('#') else { return target };
        let Ok(id) = id.parse() else { return target };
        let scope = ScopeKey(scope.into());
        if scope.computer() != LOCAL {
            return target;
        }
        let Some(read) = quick(source.read_state(scope.clone())) else { return target };
        let Some(chat) = read.state.chat(id) else { return target };
        let Some(worktree) = read.state.worktree_of(chat) else { return target };
        let refs = chat.summary.as_ref().map(|summary| summary.pull_requests.clone()).unwrap_or_default();
        let snapshot = quick(source.pull_requests(scope)).unwrap_or_default();
        target.prs = snapshot.chat_pull_requests(&worktree.path, &refs).into_iter().filter(|pr| pr.number.is_some()).collect();
        target.base = worktree.base.as_deref().map(str::to_owned);
        target.cwd = Some(worktree.path.clone());
        target
    }
}

/// `useComparison`: the history read, the chosen base, the Files or Commits view and the commits shown.
#[derive(Debug, Default)]
pub struct Comparison {
    pub history: Read<GitHistory>,
    /// The chosen base ref; empty is Automatic.
    pub selected: String,
    pub commits: bool,
    pub limit: u32,
    /// A chosen base that disappeared, by name, until dismissed.
    pub missing: Option<String>,
    /// Commits opened, by SHA.
    pub open: HashSet<String>,
    /// Commits whose files show, with their read.
    pub files: HashMap<String, Read<DiffFilesResult>>,
    /// The file picked in each commit's files, and its patch.
    pub picked: HashMap<String, (String, Read<DiffFileResult>)>,
    /// The SHA chip's label after a copy ("SHA copied").
    pub copied: HashMap<String, &'static str>,
    /// Commits whose files list shows ("Show files in this commit").
    pub showing: HashSet<String>,
    /// Commit files folded, and large ones shown anyway, by `<sha>:<path>`.
    pub folded: HashSet<String>,
    pub forced: HashSet<String>,
    /// The comparison picker's search.
    pub query: rune::TextEdit,
}

/// The panels' state.
pub struct Review {
    pub target: Target,
    pub mode: Mode,
    /// The PR the PR tab shows, among the Chat's.
    pub pr_number: Option<u32>,
    pub uncommitted: Read<DiffFilesResult>,
    pub committed: Read<DiffFilesResult>,
    pub comparison: Comparison,
    /// Folders folded in the trees, by `<list>:<path>`.
    pub collapsed: HashSet<String>,
    pub pr: PrPane,
    pub diff: DiffPane,
    pub dialog: Option<CommitDialog>,
    /// The lines Git runs leave in the Chat (`onRan`), until the transcript shows them when no turn runs.
    pub notes: Vec<String>,
    pub prefs: Prefs,
    /// The window's clock at the last poll.
    pub clock: f64,
    /// The Chat key the panels last read for.
    synced: Option<String>,
    /// Whether the panel showed at the last poll.
    shown: bool,
}

impl Review {
    pub fn new() -> Review {
        Review {
            target: Target::default(),
            mode: Mode::Uncommitted,
            pr_number: None,
            uncommitted: Read::default(),
            committed: Read::default(),
            comparison: Comparison::default(),
            collapsed: HashSet::new(),
            pr: PrPane::default(),
            diff: DiffPane::default(),
            dialog: None,
            notes: Vec::new(),
            prefs: Prefs::load(),
            clock: 0.0,
            synced: None,
            shown: false,
        }
    }

    /// The panels for the Chat `key`, read at once from a source that answers at once.
    pub fn load(source: &dyn DataSource, key: &str, project: &str) -> Review {
        let mut review = Review::new();
        review.retarget(source, key, project);
        review
    }

    /// Points the panels at the Chat `key`: forgets the last Chat's reads, keeps the saved choices.
    pub fn retarget(&mut self, source: &dyn DataSource, key: &str, project: &str) {
        let prefs = std::mem::take(&mut self.prefs);
        *self = Review { prefs, clock: self.clock, ..Review::new() };
        self.target = Target::resolve(source, key, project);
        self.pr_number = self.target.prs.first().and_then(|pr| pr.number);
        self.synced = Some(key.to_owned());
        self.diff.load_comments(&self.prefs, key);
        self.refresh(source);
    }

    /// Points the panels at a Worktree of the Chat `key` that the Chat's own state doesn't name: a Link member's.
    pub fn retarget_worktree(&mut self, source: &dyn DataSource, key: &str, project: &str, cwd: Arc<str>, base: Option<String>) {
        let prefs = std::mem::take(&mut self.prefs);
        *self = Review { prefs, clock: self.clock, ..Review::new() };
        self.target = Target { chat: key.to_owned(), cwd: Some(cwd), base, project: project.to_owned(), prs: Vec::new() };
        self.synced = Some(key.to_owned());
        self.diff.load_comments(&self.prefs, key);
        self.refresh(source);
    }

    /// The PR the panel can show: the chosen one, while the Chat has one.
    pub fn pull_request(&self) -> Option<u32> {
        self.pr_number.filter(|number| self.target.prs.iter().any(|pr| pr.number == Some(*number)))
    }

    /// The mode as the panel draws it: `pr` falls back to `uncommitted` without a PR.
    pub fn shown_mode(&self) -> Mode {
        if self.mode == Mode::Pr && self.pull_request().is_none() { Mode::Uncommitted } else { self.mode }
    }

    /// The comparison base the committed list reads against: the chosen one, else the recorded base.
    pub fn comparison_base(&self) -> Option<String> {
        Some(self.comparison.selected.clone()).filter(|base| !base.is_empty()).or_else(|| self.target.base.clone())
    }

    /// Reads everything the shown mode needs again (`refresh`).
    pub fn refresh(&mut self, source: &dyn DataSource) {
        let Some(cwd) = self.target.cwd.clone() else { return };
        if self.shown_mode() == Mode::Pr
            && let Some(number) = self.pull_request()
        {
            self.pr.refresh(source, cwd.clone(), number);
        }
        self.refresh_comparison(source);
        self.uncommitted.start(source.diff_files(cwd.clone(), DiffQuery { base: self.target.base.clone(), ..DiffQuery::uncommitted() }));
        self.committed.start(source.diff_files(cwd, DiffQuery::committed(self.comparison_base())));
        self.diff.drop_patches();
        if self.diff.open {
            self.load_diff(source);
        }
    }

    pub fn refresh_comparison(&mut self, source: &dyn DataSource) {
        let Some(cwd) = self.target.cwd.clone() else { return };
        let base = self.comparison_base();
        self.comparison.history.start(source.history(cwd, base, self.target.base.clone(), self.comparison.limit));
    }

    /// The list of `mode`'s files when it read.
    pub fn files(&self, mode: Mode) -> &[DiffFileEntry] {
        let read = match mode {
            Mode::Uncommitted => &self.uncommitted,
            Mode::Committed => &self.committed,
            Mode::Pr => return &[],
        };
        match read.ok() {
            Some(DiffFilesResult::Repo(repo)) => &repo.files,
            _ => &[],
        }
    }

    /// `changedFileCount`: files across both lists, a file in both counted once.
    pub fn changed_file_count(&self) -> usize {
        let mut seen = HashSet::new();
        self.files(Mode::Uncommitted).iter().chain(self.files(Mode::Committed)).filter(|file| seen.insert(file.path.as_str())).count()
    }

    /// `firstSection`: uncommitted unless only the branch has changes.
    pub fn first_section(&self) -> Mode {
        if !self.files(Mode::Uncommitted).is_empty() || self.files(Mode::Committed).is_empty() {
            Mode::Uncommitted
        } else {
            Mode::Committed
        }
    }

    /// `sectionOf`: the list a path is in, uncommitted first.
    pub fn section_of(&self, path: &str) -> Mode {
        let has = |mode| self.files(mode).iter().any(|file: &DiffFileEntry| file.path == path);
        if !has(Mode::Uncommitted) && has(Mode::Committed) { Mode::Committed } else { Mode::Uncommitted }
    }

    /// A tab chosen: a PR (`Some`) or Changes.
    pub fn choose_tab(&mut self, source: &dyn DataSource, number: Option<u32>) {
        match number {
            Some(number) => {
                self.pr_number = Some(number);
                self.mode = Mode::Pr;
            }
            None => self.mode = self.first_section(),
        }
        self.refresh(source);
    }

    /// `selectFile`: shows `path` of `mode` in the diff over the Chat.
    pub fn select_file(&mut self, source: &dyn DataSource, path: &str, mode: Mode) {
        self.mode = mode;
        self.diff.open_at(path);
        self.load_diff(source);
    }

    /// `openFile`: shows `path` in whichever list has it.
    pub fn open_file(&mut self, source: &dyn DataSource, path: &str) {
        let mode = self.section_of(path);
        self.select_file(source, path, mode);
    }

    /// Reads the patches of the diff's files the diff doesn't have yet.
    pub fn load_diff(&mut self, source: &dyn DataSource) {
        let Some(cwd) = self.target.cwd.clone() else { return };
        let mode = self.shown_mode();
        let files = self.diff_files();
        let query = match mode {
            Mode::Uncommitted => DiffQuery { base: self.target.base.clone(), ..DiffQuery::uncommitted() },
            Mode::Committed => DiffQuery::committed(self.comparison_base()),
            Mode::Pr => DiffQuery::uncommitted(),
        };
        let range = self.pr.range();
        self.diff.load(source, cwd, mode, &query, range, &files);
    }

    /// The files the diff shows: the shown mode's list, or the PR's files.
    pub fn diff_files(&self) -> Vec<DiffFileEntry> {
        match self.shown_mode() {
            Mode::Pr => self.pr.diff_entries(),
            mode => self.files(mode).to_vec(),
        }
    }

    /// Closes the diff (`closeDiff`).
    pub fn close_diff(&mut self) {
        self.diff.close();
    }
}

impl Default for Review {
    fn default() -> Self {
        Review::new()
    }
}

/// How the window reaches the panels' overlays.
pub fn surfaces(s: &mut State) -> &mut Surfaces {
    &mut s.surfaces
}

/// Whether the window shows the Changes and PR content: the one place the panels ask the shell.
pub fn shown(s: &State) -> bool {
    s.dock.is_open(PanelKind::Changes)
}

/// Shows the Changes and PR content: the one place the panels tell the shell.
pub fn show(s: &mut State) {
    s.open_dock(PanelKind::Changes);
}

/// Chooses a tab of the Changes card (`number` for a PR, `None` for Changes), closing any open overlay.
pub fn choose_tab(s: &mut State, number: Option<u32>) {
    let source = s.source.clone();
    s.surfaces.close();
    s.review.choose_tab(source.as_ref(), number);
}

/// Whether the Changes card shows the Chat's PR (`prShown`).
pub fn pr_shown(s: &State) -> bool {
    shown(s) && s.review.shown_mode() == Mode::Pr
}

/// `showPullRequest`: opens the Changes card on the Chat's PR, as the merge and review pills do.
pub fn show_pr(s: &mut State) {
    show(s);
    let number = s.review.pull_request().or_else(|| s.review.target.prs.iter().find_map(|pr| pr.number));
    match number {
        Some(number) => choose_tab(s, Some(number)),
        None => s.review.mode = Mode::Pr,
    }
}

/// Lands the reads that came in, follows the open Chat and expires the merge confirmation; whether anything changed.
pub fn poll(s: &mut State, clock: f64, tx: &mut Tx) -> bool {
    let mut changed = false;
    s.review.clock = clock;
    if let Some(open) = (*s.open).clone()
        && s.review.synced.as_deref() != Some(open.as_str())
    {
        if s.link_shown() {
            s.link_retarget();
        } else {
            let source = s.source.clone();
            let project = s.model.chat.project.clone();
            s.review.retarget(source.as_ref(), &open, &project);
        }
        changed = true;
    }
    let shown = shown(s);
    if shown && !s.review.shown {
        let source = s.source.clone();
        s.review.refresh(source.as_ref());
        changed = true;
    }
    s.review.shown = shown;
    let review = &mut *s.review;
    changed |= review.uncommitted.land();
    changed |= review.committed.land();
    changed |= review.comparison.history.land();
    for read in review.comparison.files.values_mut() {
        changed |= read.land();
    }
    for (_, read) in review.comparison.picked.values_mut() {
        changed |= read.land();
    }
    let pr_shown = shown && review.shown_mode() == Mode::Pr;
    let source = s.source.clone();
    let review = &mut *s.review;
    changed |= review.pr.poll(source.as_ref(), pr_shown, clock, tx);
    changed |= review.diff.land();
    changed |= crate::workspace::panel::pr::commit::poll(s, tx);
    let history_changed = history::follow_missing(s);
    changed |= history_changed;
    let waiting = s.review.uncommitted.loading()
        || s.review.committed.loading()
        || s.review.comparison.history.loading()
        || s.review.pr.loading()
        || s.review.diff.loading()
        || s.review.dialog.as_ref().is_some_and(CommitDialog::loading);
    if waiting {
        tx.wake_at(clock + 0.1);
    }
    changed
}

/// The Changes card's header: the tabs row (Changes and each of the Chat's PRs) with Refresh.
pub fn header(s: &State, look: Look) -> El {
    let review = &s.review;
    let prs = review.target.prs.iter().filter_map(|pr| pr.number.map(|number| (number, pr))).collect::<Vec<_>>();
    tabs(s, look, &prs, review.shown_mode() == Mode::Pr)
}

/// The Changes card's content under [`header`]: the Worktree's changes or the chosen PR.
pub fn panel(s: &State, look: Look, layer: &mut Layer) -> El {
    let review = &s.review;
    let pr_shown = review.shown_mode() == Mode::Pr;
    let body = if pr_shown {
        crate::workspace::panel::pr::body(s, look, layer)
    } else {
        col().grow(1.0).w_full().min_h(0.0).children(history::controls(s, look, layer)).child(
            col().key("changes/scroll").grow(1.0).w_full().py(6.0).scroll(ScrollSpec::default()).child(if review.comparison.commits {
                history::commits(s, look)
            } else {
                files::sections(s, look)
            }),
        )
    };
    col().key("changes").role("region").label(if pr_shown { "Pull request" } else { "Changes" }).w_full().h_full().child(body)
}

fn tab_glyph(look: Look, pr: Option<&PullRequest>) -> El {
    let t = look.t;
    let Some(pr) = pr.filter(|pr| !pr.url.is_empty() && pr.state != crate::data::PrState::default() || pr.ready_to_merge) else {
        return ic(&icons::GIT_PULL_REQUEST, 13.0, t.ink3);
    };
    let look_of = pull_request_presentation(pr);
    let glyph = match look_of.icon {
        PrIcon::Merged => &icons::GIT_MERGE,
        PrIcon::Closed => &icons::GIT_PULL_REQUEST_CLOSED,
        PrIcon::Draft => &icons::GIT_PULL_REQUEST_DRAFT,
        PrIcon::Ready => &icons::TICK_02,
        PrIcon::Checking => &icons::CIRCLE_DOT,
        PrIcon::Open => &icons::GIT_PULL_REQUEST,
    };
    let color = match look_of.tone {
        PrTone::Purple => t.purple,
        PrTone::Red => t.red,
        PrTone::Orange => t.orange,
        PrTone::Green => t.green,
        PrTone::Ink3 => t.ink3,
    };
    ic(glyph, 13.0, color)
}

fn panel_tab(look: Look, key: String, selected: bool, label: String, title: Option<String>) -> El {
    let t = look.t;
    let e = row()
        .key(key)
        .role("tab")
        .label(label)
        .checked(selected)
        .focusable(true)
        .focus_selected(selected)
        .h(CONTROL_SM)
        .px(10.0)
        .gap(6.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .no_window_drag();
    let e = if let Some(title) = title { e.help(title) } else { e };
    if selected { e.fill(t.hover) } else { e.hover(t.hover) }
}

/// How far the tab strip fades at an edge with tabs scrolled under it.
const TABS_FADE: f32 = 20.0;

/// `ChangesTabs`: Changes with its file count, a tab per PR, and Refresh.
fn tabs(s: &State, look: Look, prs: &[(u32, &PullRequest)], pr_shown: bool) -> El {
    let t = look.t;
    let review = &s.review;
    let selected = if pr_shown { review.pull_request() } else { None };
    let count = crate::link::changes::file_count(s).unwrap_or_else(|| review.changed_file_count());
    let changes_on = selected.is_none();
    let changes = panel_tab(look, "changes/tab/changes".into(), changes_on, "Changes".into(), None)
        .on_press(move |s: &mut State| {
            if s.review.shown_mode() == Mode::Pr {
                choose_tab(s, None);
            }
        })
        .child(ic(&icons::FILE_DIFF, 13.0, if changes_on { t.ink } else { t.ink2 }))
        .child(
            text("Changes")
                .font(ui(look, TEXT_12, if changes_on { SEMIBOLD } else { MEDIUM }))
                .color(if changes_on { t.ink } else { t.ink2 })
                .nowrap(),
        )
        .children((count > 0).then(|| text(count.to_string()).font(ui(look, TEXT_11, REGULAR)).color(t.ink3).nowrap()));
    let mut strip = row()
        .key("changes/tabs")
        .role("tablist")
        .label("Changes and pull requests")
        .focus_group()
        .grow(1.0)
        .shrink()
        .gap(2.0)
        .center_y()
        .scroll_x()
        .scroll_edge_fade(TABS_FADE)
        .child(changes);
    for (number, pr) in prs {
        let number = *number;
        let on = selected == Some(number);
        let state = if pr.url.is_empty() { String::new() } else { pull_request_presentation(pr).label.to_string() };
        let state = if state.is_empty() && !pr.url.is_empty() { "Open".to_string() } else { state };
        let title = [pr.title.to_string(), state].into_iter().filter(|part| !part.is_empty()).collect::<Vec<_>>().join(" \u{b7} ");
        let tab =
            panel_tab(look, format!("changes/tab/pr:{number}"), on, format!("#{number}"), Some(title).filter(|title| !title.is_empty()))
                .on_press(move |s: &mut State| {
                    if s.review.shown_mode() != Mode::Pr || s.review.pull_request() != Some(number) {
                        choose_tab(s, Some(number));
                    }
                })
                .child(tab_glyph(look, Some(pr)))
                .child(
                    text(format!("#{number}"))
                        .font(ui(look, TEXT_12, if on { SEMIBOLD } else { MEDIUM }))
                        .color(if on { t.ink } else { t.ink2 })
                        .nowrap(),
                );
        strip = strip.child(tab);
    }
    let loading = if pr_shown { review.pr.loading() } else { review.uncommitted.loading() || review.committed.loading() };
    let label = if pr_shown { "Refresh the PR" } else { "Refresh changes" };
    let refresh = chip_button(look, "changes/refresh", &icons::REFRESH, 14.0, label).busy(loading).on_press(|s: &mut State| {
        let source = s.source.clone();
        s.review.refresh(source.as_ref());
    });
    col()
        .w_full()
        .child(row().key("changes/tabs-row").w_full().h(44.0).px(12.0).gap(4.0).center_y().child(strip).child(refresh))
        .child(hairline(look))
}
