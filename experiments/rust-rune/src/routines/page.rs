//! One Routine's page (`RoutinePage.tsx`): Back, its name and On or Paused, the toolbar with its switch, Run now
//! and Edit, the chips, its times and problem, a new webhook's URL, and its Runs.

use rune::{El, Icon, col, el, row, text};

use super::RoutineKey;
use super::list::{empty_state, inline_error, page_column, page_scroll};
use super::row::routine_icon;
use super::runs;
use crate::app::State;
use crate::data::routines::{Routine, Target, Workspace};
use crate::icons::{self, IconSize};
use crate::logic::copy::model_copy::PermissionMode;
use crate::logic::routines::model_name;
use crate::logic::routines::words::{
    RunFilter, can_edit, can_run_now, clock, fallback_text, filter_runs, routine_problem, routine_retries, routine_times,
    routine_where_text, run_filter_counts, trigger_chip_text,
};
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CARD, RADIUS_INLINE};
use crate::theme::typography::{CODE_TEXT, REGULAR, SEMIBOLD, TEXT_11, TEXT_12, TEXT_15, TEXT_22, weight};
use crate::ui::button::{Button, IconButton, IconSide, Size, Variant};
use crate::ui::chip::{Chip, ChipKind};
use crate::ui::choice::{SegmentSize, segmented};
use crate::ui::overlay::Layer;

pub const SCROLL: &str = "routine/scroll";

/// `RoutineStatusPill`: On in green, Paused in ink-3.
fn status_pill(look: Look, on: bool) -> El {
    let t = look.t;
    let (fill, ink, dot) = if on { (t.green_tint, t.green_ink, t.green) } else { (t.field, t.ink3, t.ink4) };
    row()
        .key("routine/status-pill")
        .h(20.0)
        .px(8.0)
        .gap(6.0)
        .center_y()
        .radius(10.0)
        .fill(fill)
        .child(el().size(6.0, 6.0).radius(3.0).fill(dot))
        .child(text(if on { "On" } else { "Paused" }).font(look.ui(weight(TEXT_11, SEMIBOLD))).color(ink).nowrap())
}

/// The bare `SettingCheckbox` in a 24 box.
pub fn switch(look: Look, key: &str, label: String, on: bool, toggle: impl Fn(&mut State) + 'static) -> El {
    let t = look.t;
    let mut b = el().size(16.0, 16.0).radius(RADIUS_INLINE).center().a11y_hidden();
    b = if on {
        b.fill(t.ink).child(icons::glyph(&icons::TICK_02, IconSize::S14, t.on_ink))
    } else {
        b.fill(t.surface).border(1.0, t.ink3)
    };
    row()
        .key(key)
        .role("checkbox")
        .label(label)
        .checked(on)
        .focusable(true)
        .size(24.0, 24.0)
        .justify_end()
        .center_y()
        .no_window_drag()
        .on_press(move |s: &mut State| toggle(s))
        .child(b)
}

fn where_icon(target: &Target) -> &'static Icon {
    match target {
        Target::Chat { .. } => &icons::BUBBLE_CHAT,
        Target::Orchestrator => &icons::SPARKLES,
        Target::NewChat { workspace: Workspace::Worktree, .. } => &icons::GIT_BRANCH,
        Target::NewChat { .. } => &icons::FOLDER_01,
    }
}

fn chip(look: Look, key: &str, icon: &'static Icon, words: String) -> El {
    Chip::new(format!("routine/chip/{key}"), words).kind(ChipKind::Trigger).icon(icon).build(look)
}

fn chips(s: &State, look: Look, routine: &Routine) -> El {
    let chat_title = |id: &str| super::chat_title(s, id);
    let mut list = row().key("routine/chips").mt(12.0).gap(8.0).flex_wrap().center_y();
    list = list.child(chip(look, "trigger", routine_icon(routine), trigger_chip_text(&routine.trigger, None)));
    list = list.child(chip(look, "where", where_icon(&routine.target), routine_where_text(&routine.target, &chat_title)));
    if routine.target != Target::Orchestrator {
        let model = routine.model.as_deref().map_or("Default model".to_string(), |id| model_name(routine.provider, id));
        list = list.child(chip(look, "model", &icons::SPARKLES, model));
    }
    if routine_retries(routine) {
        list = list.child(chip(look, "fallback", &icons::REFRESH, fallback_text(routine)));
    }
    let mode = routine
        .permission_mode
        .as_deref()
        .map_or("Default mode".to_string(), |id| PermissionMode::from_id(id).map_or(id.to_string(), |m| m.label().to_string()));
    list.child(chip(look, "mode", &icons::SECURITY_CHECK, mode))
}

fn toolbar(look: Look, routine: &Routine) -> El {
    let t = look.t;
    let key = RoutineKey::of(routine);
    let enabled = routine.enabled;
    let toggled = key.clone();
    let mut bar = row()
        .key("routine/toolbar")
        .h(32.0)
        .pl(8.0)
        .pr(2.0)
        .gap(4.0)
        .center_y()
        .radius(RADIUS_CARD)
        .border(1.0, t.line)
        .fill(t.surface)
        .child(switch(look, "routine/switch", format!("{} on", routine.name), enabled, move |s: &mut State| {
            s.set_routine_enabled(&toggled, !enabled)
        }))
        .child(el().mx(4.0).size(1.0, 16.0).fill(t.line));
    if can_run_now(routine) {
        let k = key.clone();
        bar = bar.child(
            IconButton::new("routine/run-now", &icons::PLAY, "Run now")
                .tooltip("Run now")
                .disabled(!enabled)
                .on_press(move |s: &mut State, _| s.run_routine_now(&k))
                .build(look),
        );
    }
    if can_edit(routine) {
        bar = bar.child(
            IconButton::new("routine/edit", &icons::PENCIL_EDIT_02, "Edit")
                .tooltip("Edit")
                .on_press(move |s: &mut State, _| s.routine_edit(&key))
                .build(look),
        );
    }
    bar
}

/// `HookUrl`: the URL in mono with Copy, then `trailing` (the editor's Rotate) and `below` it (Rotate's question).
pub fn hook_url(look: Look, url: Option<&str>, placeholder: &str, copied: bool, trailing: Option<El>, below: Option<El>) -> El {
    let t = look.t;
    let value = url.unwrap_or(placeholder).to_string();
    let mut line = row().gap(8.0).center_y().child(text(value.clone()).font(CODE_TEXT).color(t.ink).grow(1.0).min_w(0.0).truncate());
    if let Some(url) = url {
        let url = url.to_string();
        line = line.child(
            Button::new("routine/hook-copy", if copied { "Copied" } else { "Copy" })
                .variant(Variant::Secondary)
                .size(Size::Sm)
                .icon(if copied { &icons::TICK_02 } else { &icons::COPY_01 })
                .on_press(move |s: &mut State, tx| {
                    crate::platform::clipboard::copy_rich_text(tx, &url, None);
                    s.routines.timers.copied(s.routines.timers.last_clock);
                })
                .build(look),
        );
    }
    line = line.children(trailing);
    col()
        .key("routine/hook")
        .w_full()
        .gap(8.0)
        .px(12.0)
        .py(8.0)
        .radius(RADIUS_CARD)
        .border(1.0, t.line)
        .fill(t.field)
        .child(line)
        .children(below)
}

fn created(s: &State, look: Look, url: &str) -> El {
    let t = look.t;
    let here = s.sidebar.data.computers.name_of(crate::data::LOCAL);
    let words = format!("Routine created. Send POST requests to this URL. While {here} is away, the relay holds them for up to 24 hours.");
    col()
        .key("routine/created")
        .mt(16.0)
        .w_full()
        .gap(8.0)
        .px(16.0)
        .py(12.0)
        .radius(RADIUS_CARD)
        .border(1.0, t.line)
        .child(
            row().gap(8.0).child(text(words).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).grow(1.0).min_w(0.0).wrap()).child(
                IconButton::new("routine/created-dismiss", &icons::CANCEL_01, "Dismiss")
                    .size(IconSide::S24)
                    .on_press(|s: &mut State, _| s.routines.created_hook = None)
                    .build(look),
            ),
        )
        .child(hook_url(look, Some(url), "", s.routines.timers.is_copied(), None, None))
}

pub fn view(s: &State, routine: &Routine, look: Look, layer: &mut Layer, narrow: bool) -> El {
    let t = look.t;
    let now = s.routines.now();
    let zone = s.routines.zone();
    let unread_chats = super::unread_chats(s);
    let unread = |run: &crate::data::routines::Run| run.chat_id.as_ref().is_some_and(|chat| unread_chats.contains(chat));
    let counts = run_filter_counts(&routine.runs, &unread);
    let count = |filter: RunFilter| counts.iter().find(|(f, _)| *f == filter).map_or(0, |(_, n)| *n);
    let shown_filter =
        if s.routines.run_filter != RunFilter::All && count(s.routines.run_filter) == 0 { RunFilter::All } else { s.routines.run_filter };
    let shown_runs = filter_runs(&routine.runs, shown_filter, &unread);
    let back = Button::new("routine/back", "Routines")
        .variant(Variant::Quiet)
        .size(Size::Sm)
        .icon(&icons::ARROW_LEFT_02)
        .on_press(|s: &mut State, _| s.routine_back())
        .build(look);
    let name_ink = if routine.enabled { t.ink } else { t.ink2 };
    let mut column = page_column("routine/page", 680.0, narrow).child(row().ml(-8.0).child(back)).child(
        row()
            .key("routine/title")
            .mt(12.0)
            .gap(12.0)
            .center_y()
            .child(
                row()
                    .gap(8.0)
                    .center_y()
                    .grow(1.0)
                    .min_w(0.0)
                    .child(text(routine.name.clone()).font(look.ui(TEXT_22)).color(name_ink).truncate().min_w(0.0).role("heading").level(1))
                    .child(status_pill(look, routine.enabled)),
            )
            .child(toolbar(look, routine)),
    );
    column = column.child(chips(s, look, routine));
    let times = routine_times(routine, now, zone);
    if !times.is_empty() {
        column = column.child(text(times).key("routine/times").mt(8.0).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).wrap());
    }
    if let Some(problem) = routine_problem(routine) {
        column = column.child(
            text(problem.to_string())
                .key("routine/problem")
                .mt(8.0)
                .font(look.ui(weight(TEXT_12, REGULAR)))
                .color(t.red_ink)
                .w_full()
                .wrap(),
        );
    }
    if let Some(error) = &s.routines.error {
        column = column.child(inline_error(look, "routine/error", error).mt(8.0));
    }
    if let Some((key, url)) = &s.routines.created_hook
        && *key == RoutineKey::of(routine)
    {
        column = column.child(created(s, look, url));
    }
    if s.routines.confirm_delete.as_ref() == Some(&RoutineKey::of(routine)) {
        column = column.child(super::row::delete_question_row(look, routine, "routine").mt(8.0));
    }
    let mut heading = row()
        .key("routine/runs-heading")
        .mb(8.0)
        .gap(12.0)
        .center_y()
        .child(text("Runs").font(look.ui(weight(TEXT_15, SEMIBOLD))).color(t.ink).grow(1.0).role("heading").level(2));
    if !routine.runs.is_empty() {
        let filters: Vec<RunFilter> = [RunFilter::All, RunFilter::Acted, RunFilter::Failed, RunFilter::Unread]
            .into_iter()
            .filter(|f| *f == RunFilter::All || count(*f) > 0)
            .collect();
        let labels: Vec<String> = filters.iter().map(|f| format!("{} {}", f.label(), count(*f))).collect();
        let items: Vec<&str> = labels.iter().map(String::as_str).collect();
        let picked = filters.iter().position(|f| *f == shown_filter).unwrap_or(0);
        heading =
            heading.child(segmented(look, "routine/run-filter", "Show", &items, picked, SegmentSize::Small, move |s: &mut State, i, _| {
                if filters[i] != s.routines.run_filter {
                    s.routines.expanded.clear();
                    s.routines.shown_days = runs::FIRST_DAYS;
                }
                s.routines.run_filter = filters[i];
            }));
    }
    let runs_section = if routine.runs.is_empty() {
        let next = routine.next_run_at.filter(|_| routine.enabled).map(|at| format!("Next Run {}.", clock(at, zone)));
        col().py(40.0).child(empty_state(look, "routine/runs-empty", None, "No Runs yet", next.as_deref()))
    } else {
        runs::view(s, look, routine, &shown_runs, &unread_chats)
    };
    column = column.child(col().key("routine/runs").mt(28.0).w_full().child(heading).child(runs_section));
    let _ = layer;
    page_scroll(look, SCROLL, column)
}
