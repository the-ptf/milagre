//! The "Commit and open PR" dialog (main's `GitActionsDialog.tsx`): it reads what the Chat's folder can do, writes
//! a commit message and PR text from the diff, and runs the chosen steps one after another, stopping at the first
//! that fails. [`CommitDialog`] holds its reads and the run; [`dialog`] draws it on the overlay layer.

use std::sync::Arc;

use rune::{El, ScrollSpec, TextEdit, Tx, col, el, row, text};

use super::git::{DialogButton, DialogMode, GitRunResult, GitStep, RunPr, dialog_mode, git_run_note, hook_failure_message, pr_target_line};
use crate::app::State;
use crate::data::review::repo::{
    CommitKind, CommitResult, GeneratedText, GitChanges, GitFileChange, GitFileStatus, OpenPrResult, PushResult, RepoChanges,
};
use crate::data::{DataSource, HostWrite, RepoReply, RepoWrite, poll_once, repo_step};
use crate::icons;
use crate::logic::diff::codes::git_message;
use crate::logic::lists::order::format_line_count;
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CHIP, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::field::{FieldLook, FieldSize, field, text_area};
use crate::ui::overlay::Layer;
use crate::ui::overlay::dialog::{DialogSpec, dialog as modal};
use crate::workspace::panel::changes::kit::{ic, mono, spinner_ring, ui};
use crate::workspace::panel::changes::load::Read;

pub const GENERATION_FAILED: &str = "Couldn't write a message. Type one to continue.";
pub const DIALOG_KEY: &str = "git-dialog";

/// `STEP_COPY`: a step's line while it runs and when it fails.
pub fn step_copy(step: GitStep) -> (&'static str, &'static str) {
    match step {
        GitStep::Commit => ("Committing…", "Commit failed"),
        GitStep::Push => ("Pushing…", "Push failed"),
        GitStep::Pr => ("Opening PR…", "Couldn't open the PR"),
    }
}

/// Where a step stands.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StepStatus {
    Running,
    Done,
    Failed,
}

/// `StepState`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StepState {
    pub step: GitStep,
    pub status: StepStatus,
    pub detail: Option<String>,
}

/// `Failure`: why a run stopped.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Failure {
    pub message: String,
    pub output: Option<String>,
    pub hint: Option<String>,
    pub hook: bool,
}

#[derive(Debug)]
enum Write {
    Commit(Read<CommitResult>),
    Push(Read<PushResult>),
    Pr(Read<OpenPrResult>),
}

impl Write {
    fn land(&mut self) -> bool {
        match self {
            Write::Commit(read) => read.land(),
            Write::Push(read) => read.land(),
            Write::Pr(read) => read.land(),
        }
    }

    fn loading(&self) -> bool {
        match self {
            Write::Commit(read) => read.loading(),
            Write::Push(read) => read.loading(),
            Write::Pr(read) => read.loading(),
        }
    }
}

/// The dialog's state while it is open.
#[derive(Debug)]
pub struct CommitDialog {
    pub cwd: Arc<str>,
    pub project: String,
    pub changes: Read<GitChanges>,
    generation: Read<GeneratedText>,
    asked: bool,
    pub commit_message: TextEdit,
    pub pr_title: TextEdit,
    pub pr_body: TextEdit,
    /// The commit message and the PR text couldn't be written.
    pub generation_failed: (bool, bool),
    queue: Vec<GitStep>,
    write: Option<Write>,
    outcome: GitRunResult,
    reloading: bool,
    pub steps: Vec<StepState>,
    pub failure: Option<Failure>,
    pub result: GitRunResult,
    pub running: bool,
    pub finished: bool,
    /// The note a finished run leaves in the Chat, until the panels take it.
    pub ran: Option<String>,
    /// A failure came in and should scroll into view.
    reveal: bool,
}

impl CommitDialog {
    /// Opens on the folder `cwd` and reads what it can do; a source that answers at once fills it in the same frame.
    pub fn open(source: &dyn DataSource, cwd: Arc<str>, project: String) -> CommitDialog {
        let mut dialog = CommitDialog {
            cwd,
            project,
            changes: Read::default(),
            generation: Read::default(),
            asked: false,
            commit_message: TextEdit::new(""),
            pr_title: TextEdit::new(""),
            pr_body: TextEdit::new(""),
            generation_failed: (false, false),
            queue: Vec::new(),
            write: None,
            outcome: GitRunResult::default(),
            reloading: false,
            steps: Vec::new(),
            failure: None,
            result: GitRunResult::default(),
            running: false,
            finished: false,
            ran: None,
            reveal: false,
        };
        dialog.changes.start(source.repo_changes(dialog.cwd.clone()));
        dialog.settle(source);
        dialog
    }

    pub fn repo(&self) -> Option<&RepoChanges> {
        match self.changes.ok() {
            Some(GitChanges::Repo(repo)) => Some(repo),
            _ => None,
        }
    }

    /// What the dialog offers now, while the agent's turn runs or not.
    pub fn mode(&self, turn_running: bool) -> Option<DialogMode> {
        self.repo().map(|repo| dialog_mode(repo, turn_running))
    }

    /// The commit message and PR text are being written.
    pub fn generating(&self) -> bool {
        self.generation.loading()
    }

    /// Lands the reads and writes that came in; whether anything changed.
    pub fn land(&mut self, source: &dyn DataSource) -> bool {
        let mut changed = self.changes.land();
        changed |= self.generation.land();
        changed |= self.write.as_mut().is_some_and(Write::land);
        changed |= self.settle(source);
        changed
    }

    pub fn loading(&self) -> bool {
        self.changes.loading() || self.generation.loading() || self.write.as_ref().is_some_and(Write::loading)
    }

    fn settle(&mut self, source: &dyn DataSource) -> bool {
        let mut changed = false;
        if !self.asked && !self.changes.loading() {
            if let Some(repo) = self.repo() {
                let initial = dialog_mode(repo, false);
                let write = repo.commit_blocked.is_none() && (initial.show_commit || initial.show_pr_fields);
                self.asked = true;
                if write {
                    self.generation.start(source.repo_generate(self.cwd.clone()));
                }
                changed = true;
            } else if !self.changes.unread() {
                self.asked = true;
            }
        }
        if self.asked && !self.generation.loading() && !self.generation.unread() {
            changed |= self.take_generation();
        }
        while self.write.as_ref().is_some_and(|write| !write.loading()) {
            changed = true;
            if let Some(write) = self.write.take() {
                self.finish_step(write);
            }
            match (self.failure.is_some(), self.queue.first().copied()) {
                (false, Some(step)) => {
                    self.queue.remove(0);
                    self.start_step(source, step);
                }
                _ => self.end_run(source),
            }
        }
        if self.reloading && !self.changes.loading() {
            self.reloading = false;
            self.running = false;
            changed = true;
        }
        changed
    }

    fn take_generation(&mut self) -> bool {
        let landed = std::mem::take(&mut self.generation);
        match landed.ok() {
            Some(text) => {
                for (edit, value) in [
                    (&mut self.commit_message, &text.commit_message),
                    (&mut self.pr_title, &text.pr_title),
                    (&mut self.pr_body, &text.pr_body),
                ] {
                    if edit.text.is_empty() {
                        *edit = TextEdit::new(value.clone());
                    }
                }
                self.generation_failed = (text.commit_message.is_empty(), text.pr_title.is_empty());
            }
            None if landed.error().is_some() => self.generation_failed = (true, true),
            None => return false,
        }
        true
    }

    fn update(&mut self, step: GitStep, status: StepStatus, detail: Option<String>) {
        self.steps.retain(|state| state.step != step);
        self.steps.push(StepState { step, status, detail });
    }

    /// `run`: the steps one after another, stopping at the first that fails.
    pub fn run(&mut self, source: &dyn DataSource, steps: &[GitStep]) {
        if self.repo().is_none() || self.running {
            return;
        }
        self.running = true;
        self.finished = false;
        self.failure = None;
        self.steps.clear();
        self.outcome = GitRunResult::default();
        self.queue = steps.to_vec();
        if self.queue.is_empty() {
            self.end_run(source);
        } else {
            let first = self.queue.remove(0);
            self.start_step(source, first);
        }
        self.settle(source);
    }

    fn start_step(&mut self, source: &dyn DataSource, step: GitStep) {
        self.update(step, StepStatus::Running, None);
        let cwd = self.cwd.clone();
        self.write = Some(match step {
            GitStep::Commit => {
                let mut read = Read::default();
                let message = self.commit_message.text.clone();
                read.start(repo_step(source, cwd, RepoWrite::Commit { message }, RepoReply::commit));
                Write::Commit(read)
            }
            GitStep::Push => {
                let mut read = Read::default();
                read.start(repo_step(source, cwd, RepoWrite::Push, RepoReply::push));
                Write::Push(read)
            }
            GitStep::Pr => {
                let mut read = Read::default();
                let (title, body) = (self.pr_title.text.clone(), self.pr_body.text.clone());
                read.start(repo_step(source, cwd, RepoWrite::OpenPr { title, body }, RepoReply::open_pr));
                Write::Pr(read)
            }
        });
    }

    fn finish_step(&mut self, write: Write) {
        let (step, failure) = match write {
            Write::Commit(read) => (GitStep::Commit, self.committed(read)),
            Write::Push(read) => (GitStep::Push, self.pushed(read)),
            Write::Pr(read) => (GitStep::Pr, self.opened(read)),
        };
        if let Some(failure) = failure {
            self.failure = Some(failure);
            self.reveal = true;
            self.update(step, StepStatus::Failed, None);
        }
    }

    fn thrown(error: Option<&str>) -> Failure {
        Failure { message: error.unwrap_or("The request stopped before it answered.").to_string(), ..Failure::default() }
    }

    fn committed(&mut self, read: Read<CommitResult>) -> Option<Failure> {
        match read.ok() {
            Some(Ok(short_sha)) => {
                self.outcome.short_sha = Some(short_sha.clone());
                self.update(GitStep::Commit, StepStatus::Done, Some(format!("Committed {short_sha}")));
                None
            }
            Some(Err(failure)) => Some(Failure {
                message: failure.code.map_or_else(|| failure.message.clone(), |code| git_message(code, None)),
                output: failure.output.clone(),
                hint: None,
                hook: failure.kind == CommitKind::Hook,
            }),
            None => Some(Self::thrown(read.error())),
        }
    }

    fn pushed(&mut self, read: Read<PushResult>) -> Option<Failure> {
        match read.ok() {
            Some(Ok((branch, remote))) => {
                self.outcome.pushed_branch = Some(branch.clone());
                self.update(GitStep::Push, StepStatus::Done, Some(format!("Pushed to {remote}/{branch}")));
                None
            }
            Some(Err(failure)) => Some(Failure {
                message: failure.code.map_or_else(|| failure.message.clone(), |code| git_message(code, None)),
                hint: failure.hint.clone(),
                ..Failure::default()
            }),
            None => Some(Self::thrown(read.error())),
        }
    }

    fn opened(&mut self, read: Read<OpenPrResult>) -> Option<Failure> {
        match read.ok() {
            Some(Ok((url, number))) => {
                self.outcome.pr = Some(RunPr { url: url.clone(), number: *number, created: true });
                let detail = number.map_or_else(|| "Opened the PR".to_string(), |number| format!("Opened PR #{number}"));
                self.update(GitStep::Pr, StepStatus::Done, Some(detail));
                None
            }
            Some(Err(failure)) => {
                let message = if failure.message.is_empty() {
                    failure.code.map(|code| git_message(code, None)).unwrap_or_default()
                } else {
                    failure.message.clone()
                };
                Some(Failure { message, ..Failure::default() })
            }
            None => Some(Self::thrown(read.error())),
        }
    }

    fn end_run(&mut self, source: &dyn DataSource) {
        self.queue.clear();
        let mut outcome = std::mem::take(&mut self.outcome);
        if let Some(pr) = self.repo().and_then(|repo| repo.pr.clone())
            && outcome.pushed_branch.is_some()
            && outcome.pr.is_none()
        {
            outcome.pr = Some(RunPr { url: pr.url, number: pr.number, created: false });
        }
        self.ran = git_run_note(&outcome);
        self.result = outcome;
        if self.failure.is_none() {
            self.finished = true;
        }
        self.reloading = true;
        self.changes.start(source.repo_changes(self.cwd.clone()));
    }

    /// `missingField`: the field a button still needs.
    pub fn missing_field(&self, button: Option<&DialogButton>) -> Option<&'static str> {
        let button = button?;
        if button.steps.contains(&GitStep::Commit) && self.commit_message.text.trim().is_empty() {
            Some("Write a commit message.")
        } else if button.steps.contains(&GitStep::Pr) && self.pr_title.text.trim().is_empty() {
            Some("Add a PR title.")
        } else {
            None
        }
    }

    /// Whether `button` can't run now.
    pub fn disabled(&self, button: Option<&DialogButton>) -> bool {
        self.running || button.is_none_or(|button| button.disabled_reason.is_some()) || self.missing_field(button).is_some()
    }

    /// The footer's reason a button is disabled, unless the PR section already says it.
    pub fn footer_reason(&self, mode: &DialogMode) -> Option<String> {
        if self.finished || self.running {
            return None;
        }
        let reason = mode
            .primary
            .as_ref()
            .and_then(|button| button.disabled_reason.clone())
            .or_else(|| mode.secondary.as_ref().and_then(|button| button.disabled_reason.clone()))
            .or_else(|| if self.generating() { None } else { self.missing_field(mode.primary.as_ref()).map(str::to_string) });
        reason.filter(|reason| mode.pr_blocked.as_deref() != Some(reason.as_str()))
    }
}

/// `actions.openGitDialog`: opens the dialog on the open Chat's folder.
pub fn open(s: &mut State) {
    let Some(cwd) = s.review.target.cwd.clone() else { return };
    let source = s.source.clone();
    let project = s.review.target.project.clone();
    s.review.dialog = Some(CommitDialog::open(source.as_ref(), cwd, project));
    take_note(s, None);
}

/// Closes the dialog unless a run is going.
pub fn close(s: &mut State) {
    if s.review.dialog.as_ref().is_some_and(|dialog| dialog.running) {
        return;
    }
    s.review.dialog = None;
}

fn take_note(s: &mut State, tx: Option<&mut Tx>) {
    let Some(dialog) = s.review.dialog.as_mut() else { return };
    if let Some(tx) = tx
        && std::mem::take(&mut dialog.reveal)
    {
        tx.scroll_into_view(format!("{DIALOG_KEY}/failure"));
    }
    if let Some(note) = dialog.ran.take() {
        let write = HostWrite::GitNote { chat: s.review.target.chat.clone(), body: note.clone() };
        let _ = poll_once(s.source.write(write.into()));
        s.review.notes.push(note);
    }
}

/// `chats.addNote`'s timing: the notes show at the end of the transcript now, or once the running turn ends.
fn show_notes(s: &mut State) -> bool {
    if s.review.notes.is_empty() || s.composer.running {
        return false;
    }
    let notes = std::mem::take(&mut s.review.notes);
    crate::workspace::chat::transcript::state::append_notes(s, notes);
    true
}

/// Runs `steps` in the open dialog. A failure scrolls into view at the next poll.
pub fn run(s: &mut State, steps: &[GitStep]) {
    let source = s.source.clone();
    if let Some(dialog) = s.review.dialog.as_mut() {
        dialog.run(source.as_ref(), steps);
    }
    take_note(s, None);
    show_notes(s);
}

/// Lands the dialog's reads and writes and scrolls a new failure into view; whether anything changed.
pub fn poll(s: &mut State, tx: &mut Tx) -> bool {
    let source = s.source.clone();
    let changed = s.review.dialog.as_mut().is_some_and(|dialog| dialog.land(source.as_ref()) || dialog.reveal);
    take_note(s, Some(tx));
    show_notes(s) || changed
}

fn send_to_agent(s: &mut State) {
    let Some(failure) = s.review.dialog.as_ref().and_then(|dialog| dialog.failure.clone()) else { return };
    s.composer_send_text(&hook_failure_message(failure.output.as_deref().unwrap_or(&failure.message)));
    s.review.dialog = None;
}

fn label(look: Look, value: &str) -> El {
    text(value.to_owned()).role("heading").font(ui(look, TEXT_12, MEDIUM)).color(look.t.ink2)
}

fn section(look: Look, key: &str, title: &str, children: Vec<El>) -> El {
    col()
        .key(format!("{DIALOG_KEY}/{key}"))
        .role("group")
        .label(title.to_owned())
        .w_full()
        .gap(4.0)
        .child(label(look, title))
        .children(children)
}

fn inset_note(look: Look, key: &str, body: El) -> El {
    let t = look.t;
    row().key(format!("{DIALOG_KEY}/{key}")).w_full().radius(RADIUS_CONTROL).border(1.0, t.line).fill(t.inset).px(12.0).py(8.0).child(body)
}

fn writing(look: Look) -> El {
    let t = look.t;
    row()
        .absolute(10.0, 8.0)
        .h(20.0)
        .gap(6.0)
        .center_y()
        .a11y_hidden()
        .child(spinner_ring(look, 12.0, t.ink3))
        .child(text("Writing…").font(ui(look, TEXT_12, MEDIUM)).color(t.ink3))
}

/// `GeneratedField`: a field the dialog writes, with "Writing…" over it while it is empty and being written. It
/// can't be edited while a run is going.
struct Generated<'a> {
    key: &'a str,
    label: &'a str,
    placeholder: &'a str,
    rows: Option<f32>,
}

fn generated(look: Look, dialog: &CommitDialog, spec: Generated, edit: fn(&mut State) -> &mut TextEdit, value: &TextEdit) -> El {
    let t = look.t;
    let spinner = dialog.generating() && value.text.is_empty();
    let key = format!("{DIALOG_KEY}/{}", spec.key);
    let field_look = FieldLook { label: spec.label, placeholder: if spinner { "" } else { spec.placeholder }, invalid: false };
    let min_height = spec.rows.map(|rows| rows * 18.0 + 18.0);
    let input = if dialog.running {
        let shown = text(value.text.clone()).font(ui(look, TEXT_13, REGULAR)).color(t.ink).w_full();
        let shown = if min_height.is_some() { shown.wrap() } else { shown.truncate() };
        row()
            .key(key)
            .role("textbox")
            .label(spec.label)
            .w_full()
            .min_h(min_height.unwrap_or(FieldSize::Lg.height()))
            .radius(RADIUS_CONTROL)
            .fill(t.field)
            .border(1.0, t.line_strong)
            .px(10.0)
            .py(if min_height.is_some() { 8.0 } else { 0.0 })
            .center_y()
            .child(shown)
    } else {
        match min_height {
            Some(min_height) => text_area(look, &key, value, min_height, field_look, edit),
            None => field(look, &key, value, FieldSize::Lg, field_look, edit),
        }
    };
    let e = col().w_full().busy(spinner).child(input);
    if spinner { e.child(writing(look)) } else { e }
}

fn status_letter(status: GitFileStatus) -> (&'static str, fn(&crate::theme::Theme) -> rune::Color) {
    match status {
        GitFileStatus::Added => ("A", |t| t.green_ink),
        GitFileStatus::Deleted => ("D", |t| t.red_ink),
        GitFileStatus::Modified => ("M", |t| t.orange_ink),
    }
}

fn file_counts(look: Look, added: u32, removed: u32, color: rune::Color) -> El {
    let t = look.t;
    let font = ui(look, TEXT_12, REGULAR);
    row()
        .gap(4.0)
        .center_y()
        .children((added > 0).then(|| text(format!("+{}", format_line_count(added.into()))).font(font).color(t.green_ink).nowrap()))
        .children(
            (removed > 0).then(|| text(format!("\u{2212}{}", format_line_count(removed.into()))).font(font).color(t.red_ink).nowrap()),
        )
        .children((added == 0 && removed == 0).then(|| text("").font(font).color(color)))
}

fn file_row(look: Look, file: &GitFileChange) -> El {
    let t = look.t;
    let (letter, tone) = status_letter(file.status);
    row()
        .key(format!("{DIALOG_KEY}/file:{}", file.path))
        .w_full()
        .gap(8.0)
        .px(12.0)
        .py(2.0)
        .center_y()
        .help(file.path.clone())
        .child(text(letter).font(weight(mono(look, 12.0), SEMIBOLD)).color(tone(t)).w(12.0))
        .child(text(file.path.clone()).font(mono(look, 12.0)).color(t.ink).truncate().grow(1.0).w(0.0).min_w(0.0))
        .children(file.secret.then(|| {
            row()
                .key(format!("{DIALOG_KEY}/secret:{}", file.path))
                .gap(4.0)
                .center_y()
                .help("This looks like a secret. Milagre won't commit it.")
                .child(ic(&icons::ALERT_02, 12.0, t.orange_ink))
                .child(text("Secret?").font(ui(look, TEXT_11, MEDIUM)).color(t.orange_ink).nowrap())
        }))
        .child(file_counts(look, file.added, file.removed, t.ink3))
}

/// `FileList`.
fn file_list(look: Look, repo: &RepoChanges) -> El {
    let t = look.t;
    if repo.files.is_empty() {
        let unpushed = match repo.unpushed {
            0 => String::new(),
            1 => " 1 commit to push.".to_string(),
            n => format!(" {n} commits to push."),
        };
        let note = text(format!("No uncommitted changes.{unpushed}")).font(ui(look, TEXT_12, REGULAR)).color(t.ink2).w_full().wrap();
        return inset_note(look, "files", note);
    }
    let added: u32 = repo.files.iter().map(|file| file.added).sum();
    let removed: u32 = repo.files.iter().map(|file| file.removed).sum();
    let count = repo.files.len();
    let header = row()
        .w_full()
        .justify_between()
        .center_y()
        .px(12.0)
        .py(6.0)
        .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
        .child(
            text(format!("{count} {} changed", if count == 1 { "file" } else { "files" })).font(ui(look, TEXT_12, REGULAR)).color(t.ink2),
        )
        .child(file_counts(look, added, removed, t.ink2));
    col()
        .key(format!("{DIALOG_KEY}/files"))
        .w_full()
        .radius(RADIUS_CONTROL)
        .clip_rounded(RADIUS_CONTROL)
        .border(1.0, t.line)
        .fill(t.inset)
        .child(header)
        .child(
            col()
                .key(format!("{DIALOG_KEY}/file-list"))
                .role("list")
                .w_full()
                .max_h(144.0)
                .py(4.0)
                .scroll(ScrollSpec::default())
                .children(repo.files.iter().map(|file| file_row(look, file))),
        )
}

fn link(look: Look, key: String, label: String, url: String, weight: f32) -> El {
    let t = look.t;
    row()
        .key(key)
        .role("link")
        .label(label.clone())
        .min_w(0.0)
        .gap(4.0)
        .center_y()
        .focusable(true)
        .no_window_drag()
        .on_press_tx(move |_: &mut State, tx: &mut Tx| {
            let _ = tx.open_url(&url);
        })
        .child(
            text(label)
                .font(ui(look, TEXT_12, weight))
                .color(t.ink)
                .truncate()
                .min_w(0.0)
                .border_sides([0.0, 0.0, 1.0, 0.0], t.line_strong),
        )
        .child(ic(&icons::LINK_SQUARE_02, 12.0, t.ink))
}

/// `StepLine`.
fn step_line(look: Look, state: &StepState, result: &GitRunResult) -> El {
    let t = look.t;
    let (running, failed) = step_copy(state.step);
    let label = match state.status {
        StepStatus::Running => running.to_string(),
        StepStatus::Failed => failed.to_string(),
        StepStatus::Done => state.detail.clone().unwrap_or_default(),
    };
    let glyph = match state.status {
        StepStatus::Running => spinner_ring(look, 12.0, t.ink3),
        StepStatus::Done => ic(&icons::TICK_02, 14.0, t.green_ink),
        StepStatus::Failed => ic(&icons::ALERT_02, 14.0, t.red_ink),
    };
    let step = match state.step {
        GitStep::Commit => "commit",
        GitStep::Push => "push",
        GitStep::Pr => "pr",
    };
    let pr_link = (state.step == GitStep::Pr && state.status == StepStatus::Done).then_some(result.pr.as_ref()).flatten().map(|pr| {
        let shown = pr.url.trim_start_matches("https://").trim_start_matches("http://").to_string();
        link(look, format!("{DIALOG_KEY}/step-link"), shown, pr.url.clone(), REGULAR)
    });
    row()
        .key(format!("{DIALOG_KEY}/step:{step}"))
        .role("listitem")
        .label(label.clone())
        .w_full()
        .min_h(24.0)
        .gap(8.0)
        .center_y()
        .busy(state.status == StepStatus::Running)
        .child(el().size(16.0, 16.0).center().child(glyph))
        .child(
            text(label).font(ui(look, TEXT_13, REGULAR)).color(if state.status == StepStatus::Running { t.ink2 } else { t.ink }).nowrap(),
        )
        .children(pr_link)
}

fn failure_block(look: Look, failure: &Failure) -> El {
    let t = look.t;
    let body = ui(look, TEXT_13, REGULAR);
    let mut block = col()
        .key(format!("{DIALOG_KEY}/failure"))
        .role("alert")
        .label(failure.message.clone())
        .w_full()
        .gap(8.0)
        .radius(RADIUS_CARD)
        .fill(t.red_tint)
        .padding(12.0);
    if failure.output.is_some() || failure.message.contains('\n') {
        if failure.output.is_some() {
            block = block.child(text(failure.message.clone()).font(ui(look, TEXT_13, MEDIUM)).color(t.red_ink).w_full().wrap());
        }
        let shown = failure.output.clone().unwrap_or_else(|| failure.message.clone());
        block = block.child(
            col()
                .key(format!("{DIALOG_KEY}/failure-output"))
                .w_full()
                .max_h(192.0)
                .radius(RADIUS_CHIP)
                .fill(t.surface)
                .px(10.0)
                .py(8.0)
                .scroll(ScrollSpec::default())
                .child(text(shown).font(mono(look, 11.0)).color(t.ink2).w_full().wrap()),
        );
    } else {
        block = block.child(text(failure.message.clone()).font(body).color(t.red_ink).w_full().wrap());
    }
    if let Some(hint) = &failure.hint {
        block = block.child(text(hint.clone()).font(body).color(t.red_ink).w_full().wrap());
    }
    if failure.hook {
        block = block.child(
            row().child(
                Button::new(format!("{DIALOG_KEY}/send-to-agent"), "Send to agent")
                    .variant(Variant::Secondary)
                    .size(Size::Sm)
                    .on_press(|s: &mut State, _: &mut Tx| send_to_agent(s))
                    .build(look),
            ),
        );
    }
    block
}

fn pr_section(look: Look, dialog: &CommitDialog, repo: &RepoChanges, mode: &DialogMode) -> Option<El> {
    let t = look.t;
    if !(mode.pr_open || mode.show_pr_fields || mode.pr_blocked.is_some()) {
        return None;
    }
    let content = match (&repo.pr, mode.pr_open, mode.show_pr_fields) {
        (Some(pr), true, _) => {
            let number = pr.number.map(|number| number.to_string()).unwrap_or_default();
            inset_note(
                look,
                "pr-open",
                row()
                    .w_full()
                    .flex_wrap()
                    .gap(8.0)
                    .center_y()
                    .child(text(format!("PR #{number} is open. Pushing updates it.")).font(ui(look, TEXT_12, REGULAR)).color(t.ink2))
                    .child(link(look, format!("{DIALOG_KEY}/pr-link"), format!("Open PR #{number}"), pr.url.clone(), MEDIUM)),
            )
        }
        (_, _, true) => {
            let failed_line =
                (dialog.generation_failed.1 && dialog.pr_title.text.is_empty() && !(mode.show_commit && dialog.generation_failed.0))
                    .then(|| text(GENERATION_FAILED).font(ui(look, TEXT_12, REGULAR)).color(t.ink3));
            let target = pr_target_line(repo.remotes, repo.pr_repo.as_deref()).map(|line| {
                text(line).key(format!("{DIALOG_KEY}/pr-target")).font(ui(look, TEXT_12, REGULAR)).color(t.ink2).w_full().wrap()
            });
            col()
                .w_full()
                .gap(8.0)
                .child(generated(
                    look,
                    dialog,
                    Generated { key: "pr-title", label: "PR title", placeholder: "Title", rows: None },
                    |s| &mut s.review.dialog.as_mut().expect("the dialog is open").pr_title,
                    &dialog.pr_title,
                ))
                .child(generated(
                    look,
                    dialog,
                    Generated { key: "pr-body", label: "PR description", placeholder: "What changed and why", rows: Some(5.0) },
                    |s| &mut s.review.dialog.as_mut().expect("the dialog is open").pr_body,
                    &dialog.pr_body,
                ))
                .children(failed_line)
                .children(target)
        }
        _ => inset_note(
            look,
            "pr-blocked",
            text(mode.pr_blocked.clone().unwrap_or_default()).font(ui(look, TEXT_12, REGULAR)).color(t.ink2).w_full().wrap(),
        ),
    };
    Some(section(look, "pr", "Pull request", vec![content]))
}

fn repo_body(look: Look, dialog: &CommitDialog, repo: &RepoChanges, mode: &DialogMode) -> Vec<El> {
    let t = look.t;
    let show_form = !dialog.finished;
    let branch = row()
        .w_full()
        .min_w(0.0)
        .gap(6.0)
        .center_y()
        .child(ic(&icons::GIT_BRANCH, 14.0, t.ink3))
        .child(
            text(repo.branch.clone().unwrap_or_else(|| "Detached HEAD".to_string()))
                .key(format!("{DIALOG_KEY}/branch"))
                .font(ui(look, TEXT_12, MEDIUM))
                .color(t.ink)
                .truncate()
                .min_w(0.0)
                .shrink(),
        )
        .child(ic(&icons::ARROW_RIGHT_01, 12.0, t.ink3))
        .child(text(repo.base.clone()).font(ui(look, TEXT_12, REGULAR)).color(t.ink2).truncate().min_w(0.0).shrink());
    let mut body = vec![section(look, "changes", "Changes", vec![branch, file_list(look, repo)])];
    if show_form && mode.show_commit {
        let failed = (dialog.generation_failed.0 && dialog.commit_message.text.is_empty())
            .then(|| text(GENERATION_FAILED).font(ui(look, TEXT_12, REGULAR)).color(t.ink3));
        let message = generated(
            look,
            dialog,
            Generated { key: "commit-message", label: "Commit message", placeholder: "Describe the change", rows: Some(3.0) },
            |s| &mut s.review.dialog.as_mut().expect("the dialog is open").commit_message,
            &dialog.commit_message,
        );
        body.push(section(look, "commit", "Commit message", std::iter::once(message).chain(failed).collect()));
    }
    if show_form {
        body.extend(pr_section(look, dialog, repo, mode));
    }
    if !dialog.steps.is_empty() {
        let mut lines: Vec<El> = dialog.steps.iter().map(|state| step_line(look, state, &dialog.result)).collect();
        if let Some(pr) = dialog.result.pr.as_ref().filter(|pr| !pr.created) {
            let detail = pr.number.map_or_else(|| "Updated the PR".to_string(), |number| format!("Updated PR #{number}"));
            lines.push(step_line(look, &StepState { step: GitStep::Pr, status: StepStatus::Done, detail: Some(detail) }, &dialog.result));
        }
        let title = if dialog.finished { "Result" } else { "Progress" };
        body.push(section(
            look,
            "steps",
            title,
            vec![col().role("list").live_region(rune::LiveRegion::Polite).w_full().gap(2.0).children(lines)],
        ));
    }
    if let Some(failure) = &dialog.failure {
        body.push(failure_block(look, failure));
    }
    if let (false, Some(idle), None) = (dialog.finished, mode.idle, &dialog.failure) {
        body.push(text(idle).key(format!("{DIALOG_KEY}/idle")).font(ui(look, TEXT_12, REGULAR)).color(t.ink3));
    }
    body
}

fn primary_button(look: Look, dialog: &CommitDialog, button: &DialogButton) -> El {
    let t = look.t;
    let steps = button.steps.clone();
    let built = Button::new(format!("{DIALOG_KEY}/primary"), button.label.clone())
        .disabled(dialog.disabled(Some(button)))
        .on_press(move |s: &mut State, _: &mut Tx| run(s, &steps))
        .build(look);
    if !dialog.running {
        return built;
    }
    row()
        .key(format!("{DIALOG_KEY}/primary"))
        .role("button")
        .label(button.label.clone())
        .busy(true)
        .h(FieldSize::Md.height())
        .px(12.0)
        .gap(6.0)
        .center()
        .radius(RADIUS_CONTROL)
        .fill(t.ink)
        .opacity(0.4)
        .child(spinner_ring(look, 12.0, t.on_ink))
        .child(text(button.label.clone()).font(ui(look, TEXT_13, MEDIUM)).color(t.on_ink).nowrap())
}

fn buttons(look: Look, dialog: &CommitDialog, mode: Option<&DialogMode>) -> Vec<El> {
    let t = look.t;
    let reason = mode.and_then(|mode| dialog.footer_reason(mode));
    let footer = text(reason.clone().unwrap_or_default())
        .key(format!("{DIALOG_KEY}/footer-reason"))
        .label(reason.unwrap_or_default())
        .font(ui(look, TEXT_12, REGULAR))
        .color(t.ink3)
        .grow(1.0)
        .w(0.0)
        .min_w(0.0)
        .wrap();
    let primary = mode.and_then(|mode| mode.primary.as_ref());
    let mut out = vec![footer];
    match primary {
        Some(primary) if !dialog.finished => {
            if let Some(secondary) = mode.and_then(|mode| mode.secondary.as_ref()) {
                let steps = secondary.steps.clone();
                out.push(
                    Button::new(format!("{DIALOG_KEY}/secondary"), secondary.label.clone())
                        .variant(Variant::Secondary)
                        .disabled(dialog.disabled(Some(secondary)))
                        .on_press(move |s: &mut State, _: &mut Tx| run(s, &steps))
                        .build(look),
                );
            }
            out.push(primary_button(look, dialog, primary));
        }
        _ => out.push(
            Button::new(format!("{DIALOG_KEY}/close"), if dialog.finished { "Done" } else { "Close" })
                .disabled(dialog.running)
                .on_press(|s: &mut State, _: &mut Tx| close(s))
                .build(look),
        ),
    }
    out
}

/// The dialog, pushed onto the overlay layer while it is open.
pub fn dialog(s: &State, look: Look, layer: &mut Layer) {
    let Some(dialog) = s.review.dialog.as_ref() else { return };
    let t = look.t;
    let mode = dialog.mode(s.model.chat.running);
    let mut body = col().key(format!("{DIALOG_KEY}/body")).w_full().gap(16.0).pb(16.0);
    if dialog.changes.unread() && dialog.changes.error().is_none() {
        body = body.child(
            row()
                .key(format!("{DIALOG_KEY}/reading"))
                .busy(true)
                .gap(8.0)
                .py(24.0)
                .center_y()
                .child(spinner_ring(look, 12.0, t.ink3))
                .child(text("Reading changes…").font(ui(look, TEXT_13, REGULAR)).color(t.ink3)),
        );
    }
    if let Some(error) = dialog.changes.error() {
        body = body.child(
            text(error.to_owned())
                .key(format!("{DIALOG_KEY}/error"))
                .role("alert")
                .font(ui(look, TEXT_13, REGULAR))
                .color(t.red_ink)
                .w_full()
                .wrap(),
        );
    }
    if let Some(GitChanges::NotRepo { message }) = dialog.changes.ok() {
        let message = message.clone().unwrap_or_else(|| "This Chat's folder isn't a Git repository.".to_string());
        body = body.child(
            text(message).key(format!("{DIALOG_KEY}/not-repo")).font(ui(look, TEXT_13, REGULAR)).color(t.ink2).py(8.0).w_full().wrap(),
        );
    }
    if let (Some(repo), Some(mode)) = (dialog.repo(), mode.as_ref()) {
        body = body.children(repo_body(look, dialog, repo, mode));
    }
    let description = (!dialog.project.is_empty()).then_some(dialog.project.as_str());
    let spec = DialogSpec { key: DIALOG_KEY, title: "Commit and open PR", description, width: 560.0, bar: true };
    let scroll = col().w_full().max_h(560.0).scroll(ScrollSpec::default()).child(body);
    modal(look, spec, scroll, buttons(look, dialog, mode.as_ref()), |s: &mut State, _: &mut Tx| close(s), layer);
}
