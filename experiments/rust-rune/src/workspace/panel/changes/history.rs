//! The comparison controls and the Commits view (`ComparisonControls`, `CommitHistory`, `CommitRow` in
//! `ChangesPanel.tsx`, `CommitFiles.tsx`, `useComparison.ts`): the comparison branch picker, the current branch, the
//! Files and Commits switch, the notices; then every commit since the base, opening to its message, its SHA and its
//! files, each file's patch shown read-only.

use rune::{El, TextStyle, Tx, col, el, row, text};

use super::files;
use super::kit::{Segment, avatar, counts, ic, menu_label, mono, notice, picker_empty, picker_popover, picker_search, segmented, ui};
use crate::app::State;
use crate::data::review::DiffQuery;
use crate::icons;
use crate::logic::diff::git::{
    CommitStats, DiffFilesResult, GitCommit, GitHistory, GitHistoryRepo, branch_name, commit_comparison_label, commit_initials,
    commit_stats_notice, comparison_base_missing, comparison_options, diff_file_count_label, is_git_history_unavailable,
};
use crate::logic::usage::time::{MINUTE, SystemZone, Zone, local_time, parse_iso_ms};
use crate::theme::Look;
use crate::theme::metrics::{CONTROL_SM, CONTROL_XS, RADIUS_CONTROL, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_10, TEXT_11, TEXT_12};
use crate::ui::motion::Press;
use crate::ui::overlay::{Layer, Spot};
use crate::workspace::panel::diff::file::{self, FileView};
use crate::workspace::panel::diff::is_large;

/// The comparison picker's overlay key.
pub const COMPARISON_KEY: &str = "changes/comparison";
/// `c.more` adds this many commits, up to [`MAX_COMMITS`].
pub const MORE_COMMITS: u32 = 30;
pub const MAX_COMMITS: u32 = 300;

const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/// `toLocaleDateString(undefined, { month: "short", day: "numeric" })` in en-US: "Dec 3".
pub fn short_date(date: &str, zone: &dyn Zone) -> String {
    let Some(ms) = parse_iso_ms(date) else { return date.to_owned() };
    let local = local_time(ms, zone);
    format!("{} {}", MONTHS[(local.month - 1).clamp(0, 11) as usize], local.day)
}

/// `toLocaleString()` in en-US: "12/3/2026, 4:10:05 PM".
pub fn long_date(date: &str, zone: &dyn Zone) -> String {
    let Some(ms) = parse_iso_ms(date) else { return date.to_owned() };
    let local = local_time(ms, zone);
    let seconds = (ms + i64::from(zone.offset_minutes(ms)) * MINUTE).rem_euclid(MINUTE) / 1000;
    let hour = match local.hour % 12 {
        0 => 12,
        hour => hour,
    };
    let half = if local.hour < 12 { "AM" } else { "PM" };
    format!("{}/{}/{}, {hour}:{:02}:{seconds:02} {half}", local.month, local.day, local.year, local.minute)
}

fn repo(s: &State) -> Option<&GitHistoryRepo> {
    match s.review.comparison.history.ok() {
        Some(GitHistory::Repo(repo)) => Some(repo),
        _ => None,
    }
}

/// `unavailable`: the computer can't read history, so the controls hide and Files shows.
pub fn unavailable(s: &State) -> bool {
    s.review.comparison.history.error().is_some_and(is_git_history_unavailable)
}

/// `c.select`: compares with `value` (empty is Automatic) and reads again.
pub fn select(s: &mut State, value: &str) {
    let comparison = &mut s.review.comparison;
    comparison.missing = None;
    comparison.selected = value.to_owned();
    comparison.limit = if comparison.commits { MORE_COMMITS } else { 0 };
    reread(s);
}

fn reread(s: &mut State) {
    let source = s.source.clone();
    s.review.refresh_comparison(source.as_ref());
    if let Some(cwd) = s.review.target.cwd.clone() {
        let base = s.review.comparison_base();
        s.review.committed.start(source.diff_files(cwd, DiffQuery::committed(base)));
    }
}

/// `c.setView`.
pub fn set_view(s: &mut State, commits: bool) {
    let comparison = &mut s.review.comparison;
    comparison.commits = commits;
    if commits && comparison.limit < MORE_COMMITS {
        comparison.limit = MORE_COMMITS;
        let source = s.source.clone();
        s.review.refresh_comparison(source.as_ref());
    }
}

/// `c.more`.
pub fn more(s: &mut State) {
    let comparison = &mut s.review.comparison;
    comparison.limit = (comparison.limit + MORE_COMMITS).min(MAX_COMMITS);
    let source = s.source.clone();
    s.review.refresh_comparison(source.as_ref());
}

/// The chosen base disappeared: back to Automatic, with a notice naming it. Whether it did.
pub fn follow_missing(s: &mut State) -> bool {
    let selected = s.review.comparison.selected.clone();
    let gone = repo(s).is_some_and(|repo| comparison_base_missing(repo, &selected));
    if !gone {
        return false;
    }
    let name = selected.strip_prefix("refs/heads/").or_else(|| selected.strip_prefix("refs/remotes/")).unwrap_or(&selected).to_owned();
    select(s, "");
    s.review.comparison.missing = Some(name);
    true
}

fn read_commit_files(s: &mut State, sha: &str) {
    let Some(cwd) = s.review.target.cwd.clone() else { return };
    let source = s.source.clone();
    let read = s.review.comparison.files.entry(sha.to_owned()).or_default();
    read.start(source.diff_files(cwd, DiffQuery::commit(sha)));
}

/// "Show files in this commit" and "Hide files in this commit".
pub fn toggle_files(s: &mut State, sha: &str) {
    let showing = &mut s.review.comparison.showing;
    if showing.remove(sha) {
        return;
    }
    showing.insert(sha.to_owned());
    if !s.review.comparison.files.contains_key(sha) {
        read_commit_files(s, sha);
    }
}

fn commit_repo<'a>(s: &'a State, sha: &str) -> Option<&'a crate::logic::diff::git::DiffFilesRepo> {
    match s.review.comparison.files.get(sha).and_then(|read| read.ok()) {
        Some(DiffFilesResult::Repo(repo)) if repo.commit.as_deref() == Some(sha) => Some(repo),
        _ => None,
    }
}

/// A file of a commit chosen: reads its patch, unless it is binary or large and not shown anyway.
pub fn pick(s: &mut State, sha: &str, path: &str) {
    let Some(cwd) = s.review.target.cwd.clone() else { return };
    let Some(entry) = commit_repo(s, sha).and_then(|repo| repo.files.iter().find(|file| file.path == path)).cloned() else { return };
    let forced = s.review.comparison.forced.contains(&format!("{sha}:{path}"));
    let mut read = super::load::Read::default();
    if !entry.binary && (!is_large(&entry) || forced) {
        let source = s.source.clone();
        read.start(source.diff_file(cwd, DiffQuery::commit(sha), entry.path.clone(), entry.old_path.clone()));
    }
    s.review.comparison.picked.insert(sha.to_owned(), (path.to_owned(), read));
}

/// "Show diff" on a large file of a commit.
pub fn show_large(s: &mut State, sha: &str, path: &str) {
    s.review.comparison.forced.insert(format!("{sha}:{path}"));
    pick(s, sha, path);
}

/// `BranchLabel`: a branch in mono 11, cut in the middle when it doesn't fit.
fn branch_label(look: Look, name: &str, color: rune::Color) -> El {
    text(name.to_owned()).font(mono(look, 11.0)).color(color).truncate_middle().grow(1.0).w(0.0).min_w(0.0).help(name.to_owned())
}

fn comparison_picker(s: &State, look: Look, layer: &mut Layer, data: Option<&GitHistoryRepo>) -> El {
    let t = look.t;
    let comparison = &s.review.comparison;
    let selected = comparison.selected.clone();
    let base = data
        .and_then(|data| data.comparison_ref.clone())
        .filter(|base| !base.is_empty())
        .or_else(|| Some(selected.clone()).filter(|value| !value.is_empty()));
    let base = base.or_else(|| data.and_then(|data| data.base.clone())).unwrap_or_else(|| "Automatic".to_string());
    let shown = branch_name(&base).to_owned();
    let options = comparison_options(data);
    let remote_selected =
        data.and_then(|data| data.comparison_ref.as_deref()).is_some_and(|reference| reference.starts_with("refs/remotes/"));
    let glyph = |remote: bool| if remote { &icons::CLOUD } else { &icons::GIT_BRANCH };
    let current = options.iter().find(|option| option.value == selected);
    let trigger_icon = current.map(|option| if option.value == selected { remote_selected } else { option.remote }).unwrap_or(false);
    let spot = Spot::of(&s.surfaces, COMPARISON_KEY, "Comparison branch");
    let open = spot.open;
    let trigger = row()
        .key("changes/comparison-chip")
        .role("button")
        .label("Comparison branch")
        .description(shown.clone())
        .h(CONTROL_SM)
        .min_w(64.0)
        .max_w(148.0)
        .pl(10.0)
        .pr(8.0)
        .gap(6.0)
        .center_y()
        .radius(CONTROL_SM / 2.0)
        .fill(if open { t.hover2 } else { t.field })
        .no_window_drag()
        .child(ic(glyph(trigger_icon), 14.0, t.ink3))
        .child(text(shown.clone()).font(mono(look, 11.0)).color(if open { t.ink } else { t.ink2 }).truncate_middle().min_w(0.0).shrink())
        .child(ic(&icons::ARROW_DOWN_01, 12.0, t.ink3));
    let words = comparison.query.text.to_lowercase();
    let words = words.trim();
    let matches: Vec<_> = options.iter().filter(|option| words.is_empty() || option.label.to_lowercase().contains(words)).collect();
    let mut content =
        col().w_full().child(picker_search(look, "changes/comparison-search", &comparison.query, "Search", |s: &mut State| {
            &mut s.review.comparison.query
        }));
    if matches.is_empty() {
        content = content.child(picker_empty(look, "No matches"));
    }
    let mut last_group: Option<&str> = None;
    for option in matches {
        if !option.group.is_empty() && last_group != Some(option.group.as_str()) {
            content = content.child(menu_label(look, &option.group));
        }
        last_group = Some(option.group.as_str());
        let value = option.value.clone();
        let remote = if option.value == selected { remote_selected } else { option.remote };
        let row = super::kit::PickRow {
            lead: Some(ic(glyph(remote), 14.0, t.ink3)),
            description: option.description.as_deref(),
            selected: option.value == selected,
            disabled: option.disabled,
            wrap: true,
            ..super::kit::PickRow::new(format!("changes/comparison:{}", option.value), &option.label)
        };
        content = content.child(row.build(look, true, move |s: &mut State, _: &mut Tx| {
            s.surfaces.close();
            select(s, &value);
        }));
    }
    picker_popover(
        look,
        spot,
        trigger,
        content,
        240.0,
        false,
        super::surfaces,
        |s: &mut State, _: &mut Tx| s.review.comparison.query = rune::TextEdit::default(),
        layer,
    )
}

/// `ComparisonControls`, under the tabs; nothing when the computer can't read history.
pub fn controls(s: &State, look: Look, layer: &mut Layer) -> Vec<El> {
    if unavailable(s) {
        return Vec::new();
    }
    let t = look.t;
    let comparison = &s.review.comparison;
    let data = repo(s);
    let current = data
        .and_then(|data| data.branch.clone().or_else(|| data.head.as_deref().map(|head| head.chars().take(8).collect())))
        .unwrap_or_else(|| if comparison.history.ok().is_some() { "HEAD".to_string() } else { "\u{2026}".to_string() });
    let detached = data.is_some_and(|data| data.branch.is_none());
    let current_label = match data.and_then(|data| data.branch.as_deref()) {
        Some(branch) => format!("Current branch: {branch}"),
        None => format!("Current branch: detached HEAD {current}"),
    };
    let branches = row()
        .w_full()
        .px(12.0)
        .py(8.0)
        .gap(8.0)
        .center_y()
        .child(comparison_picker(s, look, layer, data))
        .child(ic(&icons::ARROW_LEFT_02, 14.0, t.ink3).a11y_hidden())
        .child(
            row()
                .key("changes/current-branch")
                .label(current_label)
                .grow(1.0)
                .w(0.0)
                .min_w(0.0)
                .gap(6.0)
                .center_y()
                .child(ic(if detached { &icons::GIT_COMMIT } else { &icons::GIT_BRANCH }, 14.0, t.ink3))
                .child(branch_label(look, &current, t.ink3))
                .children(detached.then(|| {
                    text("detached")
                        .font(TextStyle { line_height: 14.0, ..ui(look, TEXT_10, REGULAR) })
                        .color(t.ink2)
                        .fill(t.field)
                        .radius(RADIUS_INLINE)
                        .px(4.0)
                })),
        );
    let view = segmented(
        look,
        "comparison-view",
        "Changes view",
        &[
            Segment { label: "Files", count: Some(s.review.changed_file_count()) },
            Segment { label: "Commits", count: data.and_then(|data| data.total).map(|n| n as usize) },
        ],
        usize::from(comparison.commits),
        |s: &mut State, i, _: &mut Tx| set_view(s, i == 1),
    );
    let mut block = col().key("changes/comparison-controls").w_full().child(branches).child(col().w_full().px(12.0).pb(8.0).child(view));
    if let Some(missing) = &comparison.missing {
        let line = match data.and_then(|data| data.base.as_deref()) {
            Some(base) => format!("{missing} no longer exists. Showing changes since {base}."),
            None => format!("{missing} no longer exists. Restoring the automatic base\u{2026}"),
        };
        block = block.child(
            row()
                .key("changes/missing")
                .role("status")
                .w_full()
                .px(12.0)
                .py(8.0)
                .gap(8.0)
                .items_start()
                .child(text(line).font(ui(look, TEXT_11, REGULAR)).color(t.ink3).wrap().grow(1.0).w(0.0))
                .child(
                    row()
                        .key("changes/missing-dismiss")
                        .role("button")
                        .label("Dismiss missing branch notice")
                        .focusable(true)
                        .no_window_drag()
                        .on_press(|s: &mut State| s.review.comparison.missing = None)
                        .child(ic(&icons::CANCEL_01, 13.0, t.ink3)),
                ),
        );
    }
    if let Some(data) = data
        && let Some(message) = &data.message
    {
        let fallback =
            data.project_default.as_ref().filter(|fallback| fallback.git_ref.is_some() && fallback.git_ref != data.comparison_ref);
        block = block.child(
            col()
                .key("changes/history-message")
                .w_full()
                .px(12.0)
                .py(8.0)
                .child(text(message.clone()).font(ui(look, TEXT_11, REGULAR)).color(t.ink3).wrap().w_full())
                .children(fallback.map(|fallback| {
                    let value = fallback.git_ref.clone().unwrap_or_default();
                    let label = format!("Compare with {} instead", fallback.name);
                    text(label.clone())
                        .key("changes/compare-default")
                        .role("button")
                        .label(label)
                        .font(ui(look, TEXT_11, REGULAR))
                        .color(t.accent_ink)
                        .mt(4.0)
                        .focusable(true)
                        .no_window_drag()
                        .on_press(move |s: &mut State| select(s, &value))
                })),
        );
    }
    if let Some(error) = comparison.history.error() {
        let label = format!("{error}. Retry");
        block = block.child(
            text(label.clone())
                .key("changes/history-retry")
                .role("button")
                .label(label)
                .font(ui(look, TEXT_11, REGULAR))
                .color(t.ink3)
                .px(12.0)
                .py(8.0)
                .focusable(true)
                .no_window_drag()
                .on_press(|s: &mut State| {
                    let source = s.source.clone();
                    s.review.refresh_comparison(source.as_ref());
                }),
        );
    }
    vec![block, super::kit::hairline(look)]
}

fn commit_files(s: &State, look: Look, sha: &str) -> El {
    let t = look.t;
    let read = s.review.comparison.files.get(sha);
    let small = |line: String| text(line).font(ui(look, TEXT_12, REGULAR)).color(t.ink3).wrap().w_full();
    let content = match read {
        None => small("Reading changes\u{2026}".to_string()),
        Some(read) => match (read.ok(), read.error()) {
            (_, Some(error)) => retry(look, format!("changes/commit-retry:{sha}"), format!("{error}. Retry"), sha.to_owned()),
            (Some(DiffFilesResult::Repo(repo)), _) if repo.commit.as_deref() != Some(sha) => retry(
                look,
                format!("changes/commit-retry:{sha}"),
                "This computer needs an update to show files in a commit. Retry".to_string(),
                sha.to_owned(),
            ),
            (Some(DiffFilesResult::NotRepo { message }), _) => small(message.clone()),
            (Some(DiffFilesResult::Repo(repo)), _) => {
                let picked = s.review.comparison.picked.get(sha);
                let active = picked.map(|(path, _)| path.as_str());
                let owner = sha.to_owned();
                let tree = files::Tree {
                    list: &format!("commit:{sha}"),
                    active,
                    comments: None,
                    press: move |s: &mut State, path: &str| pick(s, &owner, path),
                }
                .tree(s, look, &repo.files);
                let file = active.and_then(|path| repo.files.iter().find(|file| file.path == path));
                let card = file.map(|file| {
                    let (_, patch) = picked.expect("a picked file");
                    let hunks = patch
                        .ok()
                        .filter(|patch| !patch.binary && !patch.too_large)
                        .map(|patch| crate::logic::diff::parse::parse_patch(&patch.patch))
                        .unwrap_or_default();
                    let fold = format!("{sha}:{}", file.path);
                    let view = FileView {
                        file,
                        hunks: &hunks,
                        split: false,
                        wrap: true,
                        collapsed: s.review.comparison.folded.contains(&fold),
                        comments: Vec::new(),
                        draft: None,
                        threads: None,
                        read_only: true,
                        commit: Some(sha.to_owned()),
                        key: format!("changes/commit-file:{sha}"),
                    };
                    let started = !patch.unread() || patch.loading();
                    let retry_patch = patch.error().map(|_| {
                        let owner = sha.to_owned();
                        let path = file.path.clone();
                        text("Retry patch")
                            .key(format!("changes/commit-patch-retry:{sha}"))
                            .role("button")
                            .label("Retry commit patch")
                            .font(ui(look, TEXT_12, REGULAR))
                            .color(t.red_ink)
                            .mb(8.0)
                            .focusable(true)
                            .no_window_drag()
                            .on_press(move |s: &mut State| pick(s, &owner, &path))
                    });
                    col()
                        .key(format!("changes/commit-diff:{sha}"))
                        .label(format!("Commit diff: {}", file.path))
                        .w_full()
                        .mt(8.0)
                        .children(retry_patch)
                        .child(file::card(s, look, view, started.then_some(patch)))
                });
                col()
                    .w_full()
                    .child(
                        text(format!(
                            "{} \u{b7} {}",
                            diff_file_count_label(repo),
                            commit_comparison_label(repo.commit_parent.as_ref().map(|parent| parent.as_deref()))
                        ))
                        .font(ui(look, TEXT_11, REGULAR))
                        .color(t.ink3)
                        .mb(8.0),
                    )
                    .children(repo.files.is_empty().then(|| small("No changes in this commit.".to_string())))
                    .child(tree)
                    .children(card)
            }
            (None, None) => small("Reading changes\u{2026}".to_string()),
        },
    };
    col().key(format!("changes/commit-files:{sha}")).w_full().mt(8.0).min_w(0.0).child(content)
}

fn retry(look: Look, key: String, label: String, sha: String) -> El {
    text(label.clone())
        .key(key)
        .role("button")
        .label(label)
        .font(ui(look, TEXT_12, REGULAR))
        .color(look.t.red_ink)
        .min_h(CONTROL_XS)
        .focusable(true)
        .no_window_drag()
        .on_press(move |s: &mut State| read_commit_files(s, &sha))
}

fn commit_row(s: &State, look: Look, commit: &GitCommit) -> El {
    let t = look.t;
    let comparison = &s.review.comparison;
    let open = comparison.open.contains(&commit.sha);
    let sha = commit.sha.clone();
    let first = commit.message.lines().next().unwrap_or("").to_owned();
    let zone = SystemZone;
    let mut meta = row()
        .w_full()
        .mt(6.0)
        .gap(6.0)
        .center_y()
        .child(avatar(look, &commit_initials(&commit.author), 16.0))
        .child(
            text(commit.author.clone())
                .font(ui(look, TEXT_11, REGULAR))
                .color(t.ink3)
                .truncate()
                .min_w(0.0)
                .help(format!("{} <{}>", commit.author, commit.email)),
        )
        .child(
            text(short_date(&commit.date, &zone))
                .font(ui(look, TEXT_11, REGULAR))
                .color(t.ink3)
                .nowrap()
                .help(long_date(&commit.date, &zone)),
        )
        .child(el().grow(1.0));
    meta = match commit.stats {
        CommitStats::Unavailable(reason) => {
            meta.child(text("Totals unavailable").font(ui(look, TEXT_11, REGULAR)).color(t.ink3).nowrap().help(commit_stats_notice(reason)))
        }
        CommitStats::Counts { files, added, removed } => meta
            .child(
                text(format!("{files} {}", if files == 1 { "file" } else { "files" }))
                    .font(ui(look, TEXT_11, REGULAR))
                    .color(t.ink3)
                    .nowrap(),
            )
            .child(counts(look, added, removed, false)),
    };
    let summary = col()
        .key(format!("changes/commit:{}", commit.sha))
        .role("button")
        .label(first.clone())
        .expanded(open)
        .w_full()
        .focusable(true)
        .no_window_drag()
        .on_press(move |s: &mut State| {
            let open = &mut s.review.comparison.open;
            if !open.remove(&sha) {
                open.insert(sha.clone());
            }
        })
        .child(text(first).font(ui(look, TEXT_12, MEDIUM)).color(t.ink).wrap().max_lines(2).w_full())
        .child(meta);
    let body = open.then(|| {
        let copy = comparison.copied.get(&commit.sha).copied().unwrap_or("Copy SHA");
        let showing = comparison.showing.contains(&commit.sha);
        let copy_sha = commit.sha.clone();
        let files_sha = commit.sha.clone();
        col()
            .w_full()
            .mt(8.0)
            .pl(12.0)
            .border_sides([0.0, 0.0, 0.0, 2.0], t.line)
            .children(match commit.stats {
                CommitStats::Unavailable(reason) => {
                    Some(text(commit_stats_notice(reason)).font(ui(look, TEXT_11, REGULAR)).color(t.ink3).wrap().w_full().mb(8.0))
                }
                CommitStats::Counts { .. } => None,
            })
            .child(text(commit.message.clone()).font(ui(look, TEXT_12, REGULAR)).color(t.ink2).wrap().w_full())
            .child(
                text(format!("{} <{}> \u{b7} {}", commit.author, commit.email, long_date(&commit.date, &zone)))
                    .font(ui(look, TEXT_11, REGULAR))
                    .color(t.ink3)
                    .wrap()
                    .w_full()
                    .mt(8.0),
            )
            .child(
                row()
                    .key(format!("changes/commit-sha:{}", commit.sha))
                    .self_start()
                    .role("button")
                    .label(copy)
                    .help(commit.sha.clone())
                    .h(CONTROL_XS)
                    .px(8.0)
                    .gap(6.0)
                    .center_y()
                    .radius(RADIUS_CONTROL)
                    .fill(t.field)
                    .focusable(true)
                    .no_window_drag()
                    .on_press_tx(move |s: &mut State, tx: &mut Tx| {
                        tx.copy(copy_sha.clone());
                        s.review.comparison.copied.insert(copy_sha.clone(), "SHA copied");
                    })
                    .child(text(commit.sha.chars().take(8).collect::<String>()).font(mono(look, 11.0)).color(t.ink2).nowrap())
                    .child(ic(&icons::COPY_01, 12.0, t.ink2)),
            )
            .child(
                row()
                    .key(format!("changes/commit-show:{}", commit.sha))
                    .self_start()
                    .role("button")
                    .label(if showing { "Hide files in this commit" } else { "Show files in this commit" })
                    .expanded(showing)
                    .mt(8.0)
                    .min_h(CONTROL_XS)
                    .px(8.0)
                    .center_y()
                    .radius(RADIUS_CONTROL)
                    .hover(t.hover)
                    .press_now(t.hover2)
                    .focusable(true)
                    .no_window_drag()
                    .on_press(move |s: &mut State| toggle_files(s, &files_sha))
                    .child(
                        text(if showing { "Hide files in this commit" } else { "Show files in this commit" })
                            .font(ui(look, TEXT_12, REGULAR))
                            .color(t.ink2)
                            .nowrap(),
                    ),
            )
            .children(showing.then(|| commit_files(s, look, &commit.sha)))
    });
    col().key(format!("changes/commit-row:{}", commit.sha)).w_full().py(12.0).child(summary).children(body)
}

/// `CommitHistory`.
pub fn commits(s: &State, look: Look) -> El {
    let t = look.t;
    let comparison = &s.review.comparison;
    let data = match comparison.history.ok() {
        None => return notice(look, "changes/commits-empty", comparison.history.error().unwrap_or("Reading commits\u{2026}")),
        Some(GitHistory::NotRepo { message }) => return notice(look, "changes/commits-empty", message),
        Some(GitHistory::Repo(data)) => data,
    };
    let mut list = col().key("changes/commits").role("list").label("Commits").w_full().px(12.0);
    if data.commits.is_empty() && data.message.is_none() {
        list = list.child(notice(
            look,
            "changes/commits-empty",
            if comparison.history.loading() { "Reading commits\u{2026}" } else { "No commits since the comparison branch." },
        ));
    }
    for (i, commit) in data.commits.iter().enumerate() {
        if i > 0 {
            list = list.child(el().h(1.0).w_full().fill(t.line).a11y_hidden());
        }
        list = list.child(commit_row(s, look, commit));
    }
    if data.has_more && comparison.limit < MAX_COMMITS {
        let loading = comparison.history.loading();
        let button = row()
            .key("changes/more-commits")
            .role("button")
            .label("Show more commits")
            .w_full()
            .padding(8.0)
            .center()
            .radius(RADIUS_CONTROL)
            .no_window_drag()
            .child(text("Show more commits").font(ui(look, TEXT_12, REGULAR)).color(t.ink2));
        list = list.child(if loading { button.disabled(true) } else { button.hover(t.hover).focusable(true).on_press(more) });
    }
    if data.has_more && comparison.limit >= MAX_COMMITS {
        list = list.child(notice(
            look,
            "changes/commits-cap",
            "Showing the latest 300 commits. Choose a closer comparison branch to narrow the history.",
        ));
    }
    list
}
