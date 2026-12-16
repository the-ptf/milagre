//! One Routine on the list (`RoutineRow.tsx`): its tile, name, what starts it and where it runs, its status, and
//! the ⋯ menu with Pause or Resume, Edit, Run now, Open Chat, Mark as read and Delete.

use rune::{El, Icon, col, el, row, text};

use super::RoutineKey;
use crate::app::State;
use crate::data::routines::{LinearEvent, Routine, Target, Trigger};
use crate::icons::{self, IconSize};
use crate::logic::routines::ops::needs_answer;
use crate::logic::routines::words::{can_edit, can_run_now, delete_question, is_heartbeat, routine_problem};
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CHIP;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_10, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, IconButton, Variant};
use crate::ui::overlay::menu::{icon_action, menu};
use crate::ui::overlay::{Layer, Spot};

pub const TABULAR: &str = "'tnum' 1";

/// The glyph for what starts a Routine (`routineIcon`).
pub fn routine_icon(routine: &Routine) -> &'static Icon {
    if is_heartbeat(routine) {
        return &icons::PULSE_01;
    }
    match &routine.trigger {
        Trigger::Webhook { .. } => &icons::WEBHOOK,
        Trigger::Schedule { .. } | Trigger::PullRequest { .. } => &icons::CLOCK_01,
        Trigger::Linear { event, .. } => match event {
            LinearEvent::Assigned => &icons::USER_CHECK_01,
            LinearEvent::State => &icons::FLAG_02,
            LinearEvent::Comment => &icons::COMMENT_01,
            LinearEvent::LabelAdded => &icons::TAG_01,
        },
    }
}

/// The Chat Open Chat opens: a Heartbeat's own, else the newest Run's.
fn routine_chat(routine: &Routine) -> Option<String> {
    match &routine.target {
        Target::Chat { chat_id } => Some(chat_id.clone()),
        _ => routine.runs.iter().find_map(|run| run.chat_id.clone()),
    }
}

/// How many of a flow's Runs wait for an answer.
pub fn waiting(routine: &Routine) -> usize {
    if routine.flow.is_none() {
        return 0;
    }
    routine.runs.iter().filter(|run| run.flow.as_ref().is_some_and(needs_answer)).count()
}

/// The row's `size-8` tile.
fn tile(look: Look, routine: &Routine) -> El {
    let ink = if routine.enabled { look.t.ink2 } else { look.t.ink3 };
    el().size(32.0, 32.0).center().child(icons::glyph(routine_icon(routine), IconSize::S16, ink))
}

/// `DeleteQuestion`: the sentence, Cancel and Delete.
pub fn delete_question_row(look: Look, routine: &Routine, prefix: &str) -> El {
    let cancel = Button::new(format!("{prefix}/delete-cancel"), "Cancel")
        .variant(Variant::Secondary)
        .on_press(|s: &mut State, _| s.routines.confirm_delete = None)
        .build(look);
    let key = RoutineKey::of(routine);
    let delete = Button::new(format!("{prefix}/delete-confirm"), "Delete")
        .variant(Variant::Danger)
        .on_press(move |s: &mut State, _| s.delete_routine(&key))
        .build(look);
    row()
        .key(format!("{prefix}/delete-question"))
        .min_h(44.0)
        .gap(8.0)
        .center_y()
        .child(text(delete_question(routine)).font(look.ui(weight(TEXT_12, REGULAR))).color(look.t.ink).grow(1.0).min_w(0.0).wrap())
        .child(cancel)
        .child(delete)
}

/// One row; `computer` is its computer's name when the list shows every computer and it isn't this Mac.
pub struct RowLook<'a> {
    pub meta: String,
    pub status: String,
    pub computer: Option<(&'a str, bool)>,
    pub unread: bool,
}

pub fn view(s: &State, look: Look, routine: &Routine, shown: RowLook, layer: &mut Layer) -> El {
    let t = look.t;
    let key = RoutineKey::of(routine);
    let prefix = format!("routines/row/{}", routine.id);
    let name_ink = if routine.enabled { t.ink } else { t.ink2 };
    let mut first = row()
        .gap(6.0)
        .center_y()
        .min_w(0.0)
        .child(text(routine.name.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(name_ink).truncate().min_w(0.0));
    if routine.flow.is_some() {
        first = first.child(
            el().key(format!("{prefix}/flow-chip"))
                .px(6.0)
                .py(2.0)
                .radius(RADIUS_CHIP)
                .fill(t.field)
                .child(text("Flow").font(look.ui(weight(TEXT_10, MEDIUM))).color(t.ink2).nowrap()),
        );
    }
    if shown.unread {
        first =
            first.child(el().key(format!("{prefix}/unread")).size(8.0, 8.0).radius(4.0).fill(t.accent).role("img").label("Unread Runs"));
    }
    let meta_font = look.ui(weight(TEXT_12, REGULAR));
    let mut meta = row().key(format!("{prefix}/meta")).gap(4.0).center_y().min_w(0.0);
    if let Some((name, offline)) = shown.computer {
        let label = if offline { format!("{name}, offline") } else { name.to_string() };
        meta = meta.child(
            row()
                .key(format!("{prefix}/computer"))
                .gap(4.0)
                .center_y()
                .child(icons::glyph(&icons::LAPTOP, IconSize::S12, t.ink3))
                .child(text(label).font(meta_font).color(t.ink3).truncate())
                .child(text("\u{b7}").font(meta_font).color(t.ink3)),
        );
    }
    meta = meta.child(text(shown.meta).font(meta_font).color(t.ink3).truncate().min_w(0.0));
    let mut lines = col().gap(2.0).grow(1.0).min_w(0.0).child(first).child(meta);
    if let Some(problem) = routine_problem(routine) {
        lines = lines.child(text(problem.to_string()).key(format!("{prefix}/problem")).font(meta_font).color(t.red_ink).truncate());
    }
    let waiting = waiting(routine);
    let status = if waiting > 0 {
        let words = if waiting == 1 { "Waiting for you".to_string() } else { format!("{waiting} waiting for you") };
        row()
            .key(format!("{prefix}/status"))
            .min_w(72.0)
            .gap(4.0)
            .center_y()
            .justify_end()
            .child(icons::glyph(&icons::PAUSE_CIRCLE, IconSize::S14, t.orange_ink))
            .child(text(words).font(look.ui(weight(TEXT_12, MEDIUM)).features(TABULAR)).color(t.orange_ink).nowrap())
    } else {
        let words = if routine.flow.as_ref().is_some_and(|flow| flow.revision == 0) { "Not published".to_string() } else { shown.status };
        let ink = if routine.enabled { t.ink2 } else { t.ink3 };
        row()
            .key(format!("{prefix}/status"))
            .min_w(72.0)
            .justify_end()
            .child(text(words).font(look.ui(weight(TEXT_12, REGULAR)).features(TABULAR)).color(ink).nowrap())
    };
    let opened = key.clone();
    let open = row()
        .key(format!("{prefix}/open"))
        .role("button")
        .label(routine.name.clone())
        .focusable(true)
        .grow(1.0)
        .min_w(0.0)
        .gap(12.0)
        .center_y()
        .py(8.0)
        .pl(16.0)
        .no_window_drag()
        .on_press(move |s: &mut State| s.open_routine(opened.clone()))
        .child(tile(look, routine))
        .child(lines)
        .child(status);
    let actions = actions(s, look, routine, shown.unread, layer);
    let mut body = col().key(prefix.clone()).w_full().child(
        row()
            .key(format!("{prefix}/line"))
            .min_h(56.0)
            .pr(16.0)
            .gap(12.0)
            .hover(t.hover)
            .child(open)
            .child(row().center_y().child(actions)),
    );
    if s.routines.confirm_delete.as_ref() == Some(&key) {
        body = body.child(delete_question_row(look, routine, &prefix).px(16.0).pb(12.0));
    }
    body
}

fn actions(s: &State, look: Look, routine: &Routine, unread: bool, layer: &mut Layer) -> El {
    let key = RoutineKey::of(routine);
    let menu_key = format!("routines/row/{}/menu", routine.id);
    let label = format!("Actions for {}", routine.name);
    let open = s.surfaces.is_open(&menu_key);
    let trigger =
        IconButton::new(format!("routines/row/{}/more", routine.id), &icons::MORE_HORIZONTAL, label.clone()).expanded(open).build(look);
    let access: crate::ui::overlay::Access<State> = |s| &mut s.surfaces;
    let chat = routine_chat(routine);
    let heartbeat = is_heartbeat(routine);
    let (editable, runnable, enabled, id) = (can_edit(routine), can_run_now(routine), routine.enabled, routine.id.clone());
    let rows = move |mut m: rune_kit::Menu| {
        let k = key.clone();
        m = if enabled {
            m.item(
                icon_action(look, "Pause", &icons::PAUSE_CIRCLE, access, move |s: &mut State, _| s.set_routine_enabled(&k, false))
                    .key("routines/menu/pause"),
            )
        } else {
            m.item(
                icon_action(look, "Resume", &icons::PLAY_CIRCLE, access, move |s: &mut State, _| s.set_routine_enabled(&k, true))
                    .key("routines/menu/resume"),
            )
        };
        if editable {
            let k = key.clone();
            m = m.item(
                icon_action(look, "Edit", &icons::PENCIL_EDIT_02, access, move |s: &mut State, _| s.routine_edit(&k))
                    .key("routines/menu/edit"),
            );
        }
        if runnable {
            let k = key.clone();
            m = m.item(
                icon_action(look, "Run now", &icons::PLAY, access, move |s: &mut State, _| s.run_routine_now(&k)).key("routines/menu/run"),
            );
        }
        if let Some(chat) = chat {
            let words = if heartbeat { "Open Chat" } else { "Open last Chat" };
            m = m.item(
                icon_action(look, words, &icons::BUBBLE_CHAT, access, move |s: &mut State, _| s.routine_open_chat(&chat))
                    .key("routines/menu/chat"),
            );
        }
        if unread {
            let id = id.clone();
            m = m.item(
                icon_action(look, "Mark as read", &icons::TICK_02, access, move |s: &mut State, _| s.mark_routine_read(&id))
                    .key("routines/menu/read"),
            );
        }
        let k = key.clone();
        m.item(
            icon_action(look, "Delete", &icons::DELETE_02, access, move |s: &mut State, _| s.routines.confirm_delete = Some(k.clone()))
                .key("routines/menu/delete")
                .danger(true),
        )
        .min_width(200.0)
    };
    menu(look, Spot::of(&s.surfaces, &menu_key, &label), trigger, rows, access, layer)
}
