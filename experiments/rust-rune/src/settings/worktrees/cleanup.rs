//! Clean up worktrees (`settings/WorktreeCleanup.tsx`, `@milagre/shared/storage`): the worktrees Milagre made that no
//! Chat has used for 30, 60 or 90 days, in two groups by whether removing them loses work, removed one at a time.

use std::collections::BTreeSet;

use rune::{El, ScrollSpec, Tx, col, el, row, text};
use serde_json::{Value, json};

use super::parts::{local, plural, tri_box};
use crate::app::State;
use crate::data::LOCAL;
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CONTROL;
use crate::theme::typography::{MEDIUM, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Variant};
use crate::ui::choice::{Check, SegmentSize, segmented};
use crate::ui::overlay::Layer;
use crate::ui::overlay::dialog::{DialogSpec, dialog};

pub const CLEANUP_TITLE: &str = "Clean up worktrees";
pub const CLEANUP_INTRO: &str = "Worktrees Milagre made that no Chat has used for a while. Their Chats are deleted with them.";
pub const SAVED_GROUP: &str = "No unsaved work";
pub const UNSAVED_GROUP: &str = "Unsaved work";
/// How long a worktree must have sat unused, in days: the dialog's choice.
pub const IDLE_DAYS: [i64; 3] = [30, 60, 90];
const DAY: i64 = 24 * 60 * 60_000;

/// One worktree `storage:worktrees` lists.
#[derive(Clone, Debug, PartialEq)]
pub struct Idle {
    pub project_path: String,
    pub project_name: String,
    pub path: String,
    pub title: String,
    pub chats: u64,
    pub last_at: i64,
    pub idle_before: i64,
    pub bytes: Option<u64>,
    pub status: Value,
    pub activity: Value,
}

impl Idle {
    pub fn of(v: &Value) -> Idle {
        let s = |key: &str| v[key].as_str().unwrap_or_default().to_string();
        Idle {
            project_path: s("projectPath"),
            project_name: s("projectName"),
            path: s("path"),
            title: s("title"),
            chats: v["chats"].as_u64().unwrap_or(0),
            last_at: v["lastAt"].as_i64().unwrap_or(0),
            idle_before: v["idleBefore"].as_i64().unwrap_or(0),
            bytes: v["bytes"].as_u64(),
            status: v["status"].clone(),
            activity: v["activity"].clone(),
        }
    }

    /// `savedWork`: nothing is lost by removing it.
    pub fn saved(&self) -> bool {
        self.status["removable"].as_bool().unwrap_or(false)
    }
}

/// The dialog while open.
#[derive(Clone, Debug, Default)]
pub struct Cleanup {
    pub list: Option<Vec<Idle>>,
    pub error: Option<String>,
    pub days: i64,
    pub selected: BTreeSet<String>,
    pub now: i64,
    /// How many of the chosen worktrees are done, while they're being removed.
    pub progress: Option<usize>,
    pub stopping: bool,
    removing: Vec<Idle>,
    total: usize,
    removed: u64,
    failed: Vec<String>,
}

impl Cleanup {
    pub fn visible(&self) -> Vec<Idle> {
        idle_for(self.list.as_deref().unwrap_or_default(), self.days, self.now)
    }

    pub fn chosen(&self) -> Vec<Idle> {
        self.visible().into_iter().filter(|item| self.selected.contains(&item.path)).collect()
    }

    fn preselect(&mut self) {
        self.selected = self.visible().into_iter().filter(Idle::saved).map(|item| item.path).collect();
    }
}

/// `idleFor`: the worktrees unused for at least `days`, oldest first.
pub fn idle_for(list: &[Idle], days: i64, now: i64) -> Vec<Idle> {
    let cutoff = now - days * DAY;
    let mut kept: Vec<Idle> = list
        .iter()
        .filter(|item| item.last_at <= cutoff)
        .map(|item| Idle { idle_before: item.idle_before.min(cutoff), ..item.clone() })
        .collect();
    kept.sort_by_key(|item| item.last_at);
    kept
}

/// `formatDisk`: decimal units as Finder shows them.
pub fn format_disk(bytes: u64) -> String {
    const UNITS: [&str; 4] = ["KB", "MB", "GB", "TB"];
    let mut value = bytes as f64 / 1000.0;
    let mut index = 0;
    while value >= 1000.0 && index < UNITS.len() - 1 {
        value /= 1000.0;
        index += 1;
    }
    let mut rounded = if value >= 100.0 { value.round() } else { (value * 10.0).round() / 10.0 };
    if rounded >= 1000.0 && index < UNITS.len() - 1 {
        index += 1;
        rounded = (value / 1000.0 * 10.0).round() / 10.0;
    }
    format!("{rounded} {}", UNITS[index])
}

fn measured(list: &[Idle]) -> bool {
    !list.is_empty() && list.iter().all(|item| item.bytes.is_some())
}

fn size_of(list: &[Idle]) -> u64 {
    list.iter().filter_map(|item| item.bytes).sum()
}

pub fn group_line(list: &[Idle]) -> String {
    match list.len() {
        0 => "None".into(),
        n if measured(list) => format!("{} · {}", plural(n as u64, "worktree"), format_disk(size_of(list))),
        n => plural(n as u64, "worktree"),
    }
}

pub fn selection_line(selected: &[Idle]) -> String {
    if selected.is_empty() {
        return "Choose the worktrees to remove.".into();
    }
    let size = if measured(selected) { format!(" · {}", format_disk(size_of(selected))) } else { String::new() };
    let chats: u64 = selected.iter().map(|item| item.chats).sum();
    let unsaved = selected.iter().filter(|item| !item.saved()).count() as u64;
    let loses = if unsaved > 0 { format!(" Unsaved work in {} is lost.", plural(unsaved, "worktree")) } else { String::new() };
    let them = if selected.len() == 1 { "it" } else { "them" };
    let goes = if chats > 0 {
        format!("{} on {them} {} deleted too.", plural(chats, "Chat"), if chats == 1 { "is" } else { "are" })
    } else {
        format!("No Chat is on {them}.")
    };
    format!("{} selected{size}. {goes}{loses}", plural(selected.len() as u64, "worktree"))
}

pub fn remove_label(count: usize) -> String {
    if count == 0 { "Remove".into() } else { format!("Remove {}", plural(count as u64, "worktree")) }
}

pub fn row_size(item: &Idle) -> String {
    item.bytes.map_or_else(|| "—".into(), format_disk)
}

const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/// "Sep 18", with the year when it isn't this one.
pub fn row_date(s: &State, at: i64, now: i64) -> String {
    let (date, today) = (local(s, at), local(s, now));
    let day = format!("{} {}", MONTHS[(date.month - 1).clamp(0, 11) as usize], date.day);
    if date.year == today.year { day } else { format!("{day}, {}", date.year) }
}

/// `lossReason`.
pub fn loss_reason(status: &Value) -> String {
    let count = |key: &str| status[key].as_u64().unwrap_or(0);
    let mut parts = Vec::new();
    if count("uncommitted") > 0 {
        parts.push(plural(count("uncommitted"), "uncommitted file"));
    }
    if count("unpushed") > 0 {
        parts.push(plural(count("unpushed"), "unpushed commit"));
    }
    if parts.is_empty() {
        "Its HEAD is detached, so what it holds isn't on a branch".into()
    } else {
        format!("{} will be lost", parts.join(" and "))
    }
}

pub fn row_detail(item: &Idle) -> String {
    if item.saved() { item.project_name.clone() } else { format!("{} · {}", item.project_name, loss_reason(&item.status)) }
}

/// `cleanupToast`: what the removal did.
pub fn cleanup_result(removed: u64, failed: &[String], stopped: bool) -> String {
    let head = if removed > 0 { format!("Removed {}.", plural(removed, "worktree")) } else { "No worktree was removed.".into() };
    let stop = if stopped { " Stopped before the rest." } else { "" };
    match failed {
        [] => format!("{head}{stop}"),
        [one] => format!("{head}{stop} One was kept: {one}"),
        [first, ..] => format!("{head}{stop} {} were kept. {first}", failed.len()),
    }
}

/// An older daemon that has no `storage:worktrees`.
fn older(message: &str) -> bool {
    let m = message.to_lowercase();
    ["unknown", "not available", "not allowed", "not supported", "no handler", "doesn't know"].iter().any(|w| m.contains(w))
}

fn cleanup(s: &mut State) -> Option<&mut Cleanup> {
    s.settings.pages.worktrees.cleanup.as_mut()
}

impl State {
    /// Opens the dialog and lists the worktrees, the ones without unsaved work picked.
    pub fn worktrees_open_cleanup(&mut self) {
        let now = super::now(self);
        self.settings.pages.worktrees.cleanup = Some(Cleanup { days: 30, now, ..Cleanup::default() });
        self.settings_request("cleanup/list", LOCAL, "storage:worktrees", json!([]), |s, answer| {
            let Some(dialog) = cleanup(s) else { return };
            match answer {
                Ok(answer) => {
                    dialog.list = Some(answer["worktrees"].as_array().into_iter().flatten().map(Idle::of).collect());
                    dialog.preselect();
                }
                Err(error) => dialog.error = Some(error.to_string()),
            }
        });
    }

    pub fn worktrees_cleanup_days(&mut self, days: i64) {
        if let Some(dialog) = cleanup(self) {
            dialog.days = days;
            dialog.preselect();
        }
    }

    pub fn worktrees_cleanup_toggle(&mut self, paths: &[String], on: bool) {
        if let Some(dialog) = cleanup(self) {
            for path in paths {
                if on {
                    dialog.selected.insert(path.clone());
                } else {
                    dialog.selected.remove(path);
                }
            }
        }
    }

    /// Removes the chosen worktrees one at a time, a worktree with unsaved work only forced against the status the
    /// user saw, then closes the dialog and says what happened.
    pub fn worktrees_remove_idle(&mut self) {
        let Some(dialog) = cleanup(self) else { return };
        let chosen = dialog.chosen();
        if dialog.progress.is_some() || chosen.is_empty() {
            return;
        }
        dialog.total = chosen.len();
        dialog.removing = chosen;
        dialog.progress = Some(0);
        dialog.stopping = false;
        self.worktrees_remove_next();
    }

    /// Stop: the worktree being removed finishes, the rest stay.
    pub fn worktrees_stop_cleanup(&mut self) {
        if let Some(dialog) = cleanup(self) {
            dialog.stopping = true;
        }
    }

    fn worktrees_remove_next(&mut self) {
        let Some(dialog) = cleanup(self) else { return };
        if dialog.removing.is_empty() || dialog.stopping {
            let stopped = !dialog.removing.is_empty();
            let notice = cleanup_result(dialog.removed, &dialog.failed, stopped);
            let page = &mut self.settings.pages.worktrees;
            page.notice = Some(notice);
            page.cleanup = None;
            return;
        }
        let item = dialog.removing.remove(0);
        let request = json!({
            "projectPath": item.project_path,
            "path": item.path,
            "seen": item.status,
            "force": !item.saved(),
            "activity": item.activity,
            "idleBefore": item.idle_before,
            "lastAt": item.last_at,
        });
        self.settings_request("cleanup/remove", LOCAL, "storage:remove-worktree", json!([request]), move |s, answer| {
            let Some(dialog) = cleanup(s) else { return };
            match answer {
                Ok(_) => dialog.removed += 1,
                Err(error) => dialog.failed.push(format!("{}: {error}", item.title)),
            }
            dialog.progress = dialog.progress.map(|done| done + 1);
            s.worktrees_remove_next();
        });
    }
}

/// `progressLine`.
pub fn progress_line(done: usize, total: usize) -> String {
    format!("{done} of {total} removed…")
}

fn close(s: &mut State, _: &mut Tx) {
    if s.settings.pages.worktrees.cleanup.as_ref().is_some_and(|dialog| dialog.progress.is_some()) {
        return;
    }
    s.settings.pages.worktrees.cleanup = None;
}

fn group_card(look: Look, key: &str, title: &str, list: &[Idle], selected: &BTreeSet<String>, dot: bool) -> El {
    let t = look.t;
    let picked = list.iter().filter(|item| selected.contains(&item.path)).count();
    let state = match picked {
        0 => Check::Off,
        n if n == list.len() => Check::On,
        _ => Check::Mixed,
    };
    let paths: Vec<String> = list.iter().map(|item| item.path.clone()).collect();
    let mut name = row().gap(6.0).center_y().child(text(title).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink));
    if dot {
        name = name.child(el().size(6.0, 6.0).radius(3.0).fill(t.orange).a11y_hidden());
    }
    let mut card = row()
        .key(key)
        .role("checkbox")
        .label(title)
        .grow(1.0)
        .w(0.0)
        .min_w(0.0)
        .px(12.0)
        .py(10.0)
        .gap(12.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .border(1.0, if state == Check::Off { t.line } else { t.line_strong })
        .no_window_drag()
        .child(tri_box(look, state))
        .child(col().min_w(0.0).child(name).child(text(group_line(list)).font(look.ui(TEXT_12)).color(t.ink3).truncate()));
    card = match state {
        Check::Mixed => card.checked_mixed(),
        state => card.checked(state == Check::On),
    };
    if state != Check::Off {
        card = card.fill(t.hover.alpha(t.hover.a * 0.5));
    }
    if list.is_empty() {
        return card.opacity(0.6).disabled(true);
    }
    let on = state != Check::On;
    card.focusable(true).on_press(move |s: &mut State| s.worktrees_cleanup_toggle(&paths, on))
}

fn item_row(look: Look, s: &State, item: &Idle, on: bool, now: i64) -> El {
    let t = look.t;
    let path = item.path.clone();
    let detail = row_detail(item);
    let label = format!("{}, {detail}, last used {}, {}", item.title, row_date(s, item.last_at, now), row_size(item));
    row()
        .key(format!("settings/cleanup/row/{}", item.title))
        .role("checkbox")
        .label(label)
        .checked(on)
        .focusable(true)
        .w_full()
        .px(12.0)
        .py(8.0)
        .gap(12.0)
        .center_y()
        .hover(t.hover.alpha(t.hover.a * 0.5))
        .no_window_drag()
        .child(tri_box(look, if on { Check::On } else { Check::Off }))
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .child(text(item.title.clone()).font(look.ui(TEXT_13)).color(t.ink).truncate())
                .child(text(detail).font(look.ui(TEXT_12)).color(if item.saved() { t.ink3 } else { t.orange_ink }).truncate()),
        )
        .child(text(row_date(s, item.last_at, now)).font(look.ui(TEXT_12)).color(t.ink3).nowrap())
        .child(row().w(64.0).justify_end().child(text(row_size(item)).font(look.ui(TEXT_12)).color(t.ink2).nowrap()))
        .on_press(move |s: &mut State| s.worktrees_cleanup_toggle(std::slice::from_ref(&path), !on))
}

fn centered(look: Look, key: &str, words: String) -> El {
    row().key(key).w_full().py(24.0).justify_center().child(text(words).font(look.ui(TEXT_13)).color(look.t.ink3).role("status"))
}

fn body(look: Look, s: &State, dialog: &Cleanup) -> El {
    let t = look.t;
    let labels: Vec<String> = IDLE_DAYS.iter().map(|d| format!("{d} days")).collect();
    let labels: Vec<&str> = labels.iter().map(String::as_str).collect();
    let selected = IDLE_DAYS.iter().position(|d| *d == dialog.days).unwrap_or(0);
    let days =
        segmented(look, "settings/cleanup/days", "Unused for at least", &labels, selected, SegmentSize::Large, |s: &mut State, i, _| {
            s.worktrees_cleanup_days(IDLE_DAYS[i]);
        });
    let mut c = col().w_full().gap(12.0).child(row().child(days));
    let visible = dialog.visible();
    if let Some(error) = &dialog.error {
        let words = if older(error) {
            "Milagre on this Mac can't clean up worktrees yet. Update it first.".to_string()
        } else {
            format!("Couldn't list the worktrees: {error}")
        };
        return c.child(text(words).font(look.ui(TEXT_12)).color(t.red_ink).role("alert").w_full().wrap());
    }
    if dialog.list.is_none() {
        return c.child(centered(look, "settings/cleanup/loading", "Checking worktrees…".into()));
    }
    if visible.is_empty() {
        return c.child(centered(look, "settings/cleanup/empty", format!("No worktree has gone unused for {} days.", dialog.days)));
    }
    let (saved, unsaved): (Vec<Idle>, Vec<Idle>) = visible.into_iter().partition(Idle::saved);
    c = c.child(
        row()
            .w_full()
            .gap(12.0)
            .child(group_card(look, "settings/cleanup/saved", SAVED_GROUP, &saved, &dialog.selected, false))
            .child(group_card(look, "settings/cleanup/unsaved", UNSAVED_GROUP, &unsaved, &dialog.selected, true)),
    );
    let list = saved.iter().chain(&unsaved).fold(col().w_full().role("list"), |list, item| {
        list.child(item_row(look, s, item, dialog.selected.contains(&item.path), dialog.now))
    });
    c.child(
        col()
            .w_full()
            .max_h(300.0)
            .radius(RADIUS_CONTROL)
            .border(1.0, t.line)
            .clip_rounded(RADIUS_CONTROL)
            .child(col().key("settings/cleanup/list").w_full().max_h(300.0).scroll(ScrollSpec::default()).child(list)),
    )
    .child(text(selection_line(&dialog.chosen())).key("settings/cleanup/selection").font(look.ui(TEXT_12)).color(t.ink2).w_full().wrap())
}

/// The dialog, while open.
pub fn modal(look: Look, s: &State, layer: &mut Layer) {
    let Some(open) = &s.settings.pages.worktrees.cleanup else { return };
    let chosen = open.chosen().len();
    let spec = DialogSpec { key: "settings/cleanup", title: CLEANUP_TITLE, description: Some(CLEANUP_INTRO), width: 600.0, bar: true };
    let buttons = match open.progress {
        Some(done) => vec![
            text(progress_line(done, open.total)).key("settings/cleanup/status").font(look.ui(TEXT_12)).color(look.t.ink3),
            Button::new("settings/cleanup/stop", if open.stopping { "Stopping…" } else { "Stop" })
                .variant(Variant::Ghost)
                .disabled(open.stopping)
                .on_press(|s: &mut State, _: &mut Tx| s.worktrees_stop_cleanup())
                .build(look),
            Button::new("settings/cleanup/remove", "Removing…").variant(Variant::Danger).disabled(true).build(look),
        ],
        None => vec![
            Button::new("settings/cleanup/cancel", "Cancel").variant(Variant::Ghost).on_press(close).build(look),
            Button::new("settings/cleanup/remove", remove_label(chosen))
                .variant(Variant::Danger)
                .disabled(chosen == 0)
                .on_press(|s: &mut State, _: &mut Tx| s.worktrees_remove_idle())
                .build(look),
        ],
    };
    dialog(look, spec, body(look, s, open), buttons, close, layer);
}
