//! The pills' panels, above the pill row: the plan (`TaskTrack`), the agents with Stop, Archive finished, Stop all
//! and the start form (`SubagentTrack`, `AgentStart`), the undo points (`UndoPanel`), and the confirm a provider
//! asks for when its subagents only stop with the Chat's turn (`useAgentStops`).

use rune::{Align, El, Tx, col, el, row, text};

use super::agents::{AgentEntry, AgentKind, agents, agents_summary, archive, start, start_copy, stop, stop_all, stop_session};
use super::faces::row_face;
use super::{Panel, StartMode};
use crate::app::State;
use crate::data::ChatAction;
use crate::icons::{self, IconSize};
use crate::logic::plan::{ChatTask, TaskStatus, task_counts};
use crate::theme::Look;
use crate::theme::elevation::{shadow_raised, with_shadows};
use crate::theme::metrics::{CONTROL_MD, RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, IconButton, IconSide, Size, Variant};
use crate::ui::field::{FieldLook, text_area};
use crate::workspace::chat::transcript::SubchatTone;
use crate::workspace::chat::transcript::state::{Then, act};

const TASKS_WIDTH: f32 = 380.0;
const TASKS_HEIGHT: f32 = 520.0;
const AGENTS_WIDTH: f32 = 420.0;
const AGENTS_HEIGHT: f32 = 460.0;
const UNDO_HEIGHT: f32 = 420.0;
const CONFIRM_WIDTH: f32 = 400.0;
const TASK_INDENT: f32 = 16.0;
const MARKER: f32 = 16.0;

fn surface(look: Look, key: &str, label: &str, height: f32) -> El {
    let t = look.t;
    let panel = col()
        .key(key.to_owned())
        .w_full()
        .max_h(height)
        .padding(4.0)
        .radius(RADIUS_CARD)
        .fill(t.surface)
        .role("dialog")
        .label(label.to_owned())
        .clip_rounded(RADIUS_CARD);
    with_shadows(panel, shadow_raised(t))
}

fn section_label(look: Look, title: &str) -> El {
    text(title.to_owned()).font(look.ui(weight(TEXT_12, MEDIUM))).color(look.t.ink3).nowrap()
}

fn collapse(look: Look, key: &str, label: &str) -> El {
    IconButton::new(key, &icons::ARROW_SHRINK_02, label)
        .size(IconSide::S24)
        .on_press(|s: &mut State, _| s.chat_column.pills.open = None)
        .build(look)
}

fn marker(look: Look, status: TaskStatus) -> El {
    let t = look.t;
    let slot = el().size(MARKER, MARKER).center();
    match status {
        TaskStatus::InProgress => slot.child(crate::ui::spinner(t, 12.0)),
        TaskStatus::Completed => slot.child(rune::icon(&icons::TICK_02, 14.0).color(t.ink3)),
        TaskStatus::Pending => slot.child(el().size(12.0, 12.0).radius(6.0).border(1.5, t.line_strong)),
    }
}

fn task_rows(s: &State, look: Look, tasks: &[ChatTask], depth: usize, out: &mut Vec<El>) {
    let t = look.t;
    for (index, task) in tasks.iter().enumerate() {
        let parent = !task.children.is_empty();
        let folded = s.chat_column.pills.folded.contains(&task.id);
        let label = match (&task.active_form, task.status) {
            (Some(active), TaskStatus::InProgress) if !parent => active.clone(),
            _ => task.title.clone(),
        };
        let chevron = if parent {
            let id = task.id.clone();
            el().size(12.0, 12.0)
                .role("button")
                .label(if folded { "Show subtasks" } else { "Hide subtasks" })
                .on_press(move |s: &mut State| {
                    if !s.chat_column.pills.folded.remove(&id) {
                        s.chat_column.pills.folded.insert(id.clone());
                    }
                })
                .child(icons::glyph(if folded { &icons::ARROW_RIGHT_01 } else { &icons::ARROW_DOWN_01 }, IconSize::S12, t.ink3))
        } else {
            el().size(12.0, 12.0)
        };
        let current = task.status == TaskStatus::InProgress && !parent;
        let mut line = row()
            .key(format!("pills/tasks/{}", task.id))
            .w_full()
            .gap(8.0)
            .items_center()
            .radius(RADIUS_CONTROL)
            .py(6.0)
            .pr(8.0)
            .pl(8.0 + depth as f32 * TASK_INDENT)
            .role("listitem")
            .label(format!("{label}, {}", task.status.label()))
            .child(chevron)
            .child(
                el().min_w(16.0)
                    .h(16.0)
                    .center()
                    .radius(4.0)
                    .fill(t.hover)
                    .px(4.0)
                    .child(text((index + 1).to_string()).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3).nowrap()),
            )
            .child(
                text(label)
                    .font(look.ui(weight(TEXT_13, REGULAR)))
                    .color(if task.status == TaskStatus::Completed && !parent { t.ink3 } else { t.ink })
                    .wrap()
                    .grow(1.0)
                    .shrink(),
            )
            .child(marker(look, task.status));
        if current {
            line = line.fill(t.hover).box_shadow(rune::Shadow {
                x: 0.0,
                y: 0.0,
                blur: 0.0,
                spread: 1.0,
                color: t.accent.alpha(0.5),
                inset: false,
            });
        }
        out.push(line);
        if !folded {
            task_rows(s, look, &task.children, depth + 1, out);
        }
    }
}

fn tasks(s: &State, look: Look) -> El {
    let Some(plan) = s.model.info.record.as_ref().and_then(|chat| chat.plan.as_ref()) else { return el() };
    let (done, total) = task_counts(&plan.tasks);
    let mut rows = Vec::new();
    task_rows(s, look, &plan.tasks, 0, &mut rows);
    let header = row()
        .w_full()
        .gap(8.0)
        .items_center()
        .px(8.0)
        .pt(4.0)
        .child(section_label(look, "Tasks"))
        .child(el().grow(1.0))
        .child(text(format!("{done}/{total}")).font(look.ui(weight(TEXT_12, MEDIUM))).color(look.t.ink3).nowrap())
        .child(collapse(look, "pills/tasks/collapse", "Collapse tasks"));
    surface(look, "pills/tasks/panel", "Tasks", TASKS_HEIGHT)
        .child(header)
        .child(col().w_full().min_h(0.0).shrink().scroll(rune::ScrollSpec::default()).role("list").children(rows))
}

fn summary_text(look: Look, entries: &[AgentEntry]) -> El {
    let t = look.t;
    let parts = agents_summary(entries);
    let lead = match entries.first().map(|entry| entry.tone) {
        Some(SubchatTone::NeedsYou) => t.orange_ink,
        Some(SubchatTone::Failed) => t.red_ink,
        _ => t.ink3,
    };
    row().gap(0.0).children(parts.iter().enumerate().map(|(i, part)| {
        let shown = if i == 0 { part.clone() } else { format!(" · {part}") };
        text(shown).font(look.ui(weight(TEXT_12, MEDIUM))).color(if i == 0 { lead } else { t.ink3 }).nowrap()
    }))
}

fn tone_label(look: Look, tone: SubchatTone) -> El {
    let t = look.t;
    let (label, color) = match tone {
        SubchatTone::NeedsYou => ("Needs you", t.orange_ink),
        SubchatTone::Working => ("Working", t.ink2),
        SubchatTone::Failed => ("Failed", t.red_ink),
        SubchatTone::Done => ("Done", t.ink3),
    };
    text(label).font(look.ui(weight(TEXT_11, MEDIUM))).color(color).nowrap()
}

fn row_action(look: Look, key: &str, entry: &AgentEntry) -> Option<El> {
    let target = entry.clone();
    if entry.live() {
        return Some(
            IconButton::new(format!("{key}/stop"), &icons::STOP, format!("Stop {}", entry.title))
                .size(IconSide::S24)
                .on_press(move |s: &mut State, _| stop(s, &target))
                .build(look)
                .help("Stop")
                .group_opacity(0.0, 1.0),
        );
    }
    (entry.kind == AgentKind::Subagent).then(|| {
        IconButton::new(format!("{key}/archive"), &icons::ARCHIVE_02, format!("Archive {}", entry.title))
            .size(IconSide::S24)
            .on_press(move |s: &mut State, _| archive(s, &target))
            .build(look)
            .help("Archive subagent")
            .group_opacity(0.0, 1.0)
    })
}

fn agent_row(s: &State, look: Look, entry: &AgentEntry) -> El {
    let t = look.t;
    let key = format!("pills/agents/{}", entry.id);
    let detail_color = match entry.tone {
        SubchatTone::NeedsYou => t.orange_ink,
        SubchatTone::Failed => t.red_ink,
        SubchatTone::Working => t.ink2,
        SubchatTone::Done => t.ink3,
    };
    let words = col()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .child(text(entry.title.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(if entry.live() { t.ink } else { t.ink2 }).truncate())
        .child(text(entry.byline.clone()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).truncate())
        .children(
            entry
                .activity
                .clone()
                .map(|activity| text(activity).font(look.ui(weight(TEXT_12, REGULAR))).color(detail_color).wrap().max_lines(2)),
        );
    let mut button = row().grow(1.0).shrink().min_w(0.0).gap(8.0).py(8.0).pl(4.0).child(row_face(s, look, entry)).child(words);
    if entry.kind == AgentKind::Subchat {
        let chat = entry.id.clone();
        button = button.role("button").label(format!("Open {}", entry.title)).on_press(move |s: &mut State| s.open_chat(&chat));
    }
    let right = col()
        .items_end()
        .gap(2.0)
        .pt(6.0)
        .pr(4.0)
        .children(row_action(look, &key, entry))
        .children((entry.kind == AgentKind::Subchat).then(|| tone_label(look, entry.tone)));
    row().key(key).w_full().gap(4.0).px(4.0).radius(RADIUS_CONTROL).hover(t.hover).hover_group().role("listitem").child(button).child(right)
}

fn start_form(s: &State, look: Look, mode: StartMode) -> El {
    let (_, _, placeholder, submit) = start_copy(mode);
    let ready = !s.chat_column.pills.draft.text.trim().is_empty();
    col()
        .key("pills/agents/start")
        .w_full()
        .gap(8.0)
        .padding(8.0)
        .child(text_area(
            look,
            "pills/agents/draft",
            &s.chat_column.pills.draft,
            64.0,
            FieldLook { label: placeholder, placeholder, ..FieldLook::default() },
            |s: &mut State| &mut s.chat_column.pills.draft,
        ))
        .child(
            row()
                .w_full()
                .gap(8.0)
                .justify_end()
                .child(
                    Button::new("pills/agents/cancel", "Cancel")
                        .variant(Variant::Secondary)
                        .size(Size::Sm)
                        .on_press(|s: &mut State, _| s.chat_column.pills.start = None)
                        .build(look),
                )
                .child(
                    Button::new("pills/agents/submit", submit)
                        .size(Size::Sm)
                        .disabled(!ready)
                        .on_press(|s: &mut State, _| start(s))
                        .build(look),
                ),
        )
}

fn start_menu(look: Look) -> El {
    let t = look.t;
    let item = |mode: StartMode| {
        let (title, subtitle, _, _) = start_copy(mode);
        let key = if mode == StartMode::Subchat { "pills/agents/new-subchat" } else { "pills/agents/ask-advisor" };
        row()
            .key(key)
            .w_full()
            .gap(8.0)
            .px(8.0)
            .py(6.0)
            .radius(RADIUS_CONTROL)
            .hover(t.hover)
            .role("menuitem")
            .label(title)
            .on_press(move |s: &mut State| {
                s.chat_column.pills.start_menu = false;
                s.chat_column.pills.start = Some(mode);
            })
            .child(icons::glyph(if mode == StartMode::Subchat { &icons::BUBBLE_CHAT_ADD } else { &icons::IDEA_01 }, IconSize::S16, t.ink2))
            .child(
                col()
                    .child(text(title).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
                    .child(text(subtitle).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3)),
            )
    };
    col().key("pills/agents/menu").w_full().padding(4.0).role("menu").child(item(StartMode::Subchat)).child(item(StartMode::Advisor))
}

fn footer(look: Look, entries: &[AgentEntry]) -> El {
    let t = look.t;
    let live = entries.iter().filter(|entry| entry.live()).count();
    let finished: Vec<AgentEntry> = entries.iter().filter(|entry| entry.kind == AgentKind::Subagent && !entry.live()).cloned().collect();
    let archive_all = Button::new("pills/agents/archive-finished", "Archive finished")
        .variant(Variant::Quiet)
        .size(Size::Xs)
        .icon(&icons::ARCHIVE_02)
        .disabled(finished.is_empty())
        .on_press(move |s: &mut State, _| {
            for entry in &finished {
                archive(s, entry);
            }
        })
        .build(look);
    row()
        .w_full()
        .gap(4.0)
        .mt(4.0)
        .pt(4.0)
        .items_center()
        .border_sides([1.0, 0.0, 0.0, 0.0], t.line)
        .child(archive_all)
        .child(el().grow(1.0))
        .children((live > 0).then(|| {
            Button::new("pills/agents/stop-all", format!("Stop all {live}"))
                .variant(Variant::DangerGhost)
                .size(Size::Xs)
                .icon(&icons::STOP)
                .on_press(|s: &mut State, _| stop_all(s))
                .build(look)
        }))
}

fn agents_panel(s: &State, look: Look) -> El {
    let t = look.t;
    let entries = agents(s);
    let pills = &s.chat_column.pills;
    let add = IconButton::new("pills/agents/add", &icons::ADD_01, "Start an agent")
        .size(IconSide::S24)
        .expanded(pills.start_menu || pills.start.is_some())
        .on_press(|s: &mut State, _| {
            let pills = &mut s.chat_column.pills;
            pills.start_menu = !pills.start_menu && pills.start.is_none();
            pills.start = None;
        })
        .build(look);
    let header = row()
        .w_full()
        .gap(8.0)
        .items_center()
        .px(8.0)
        .pt(4.0)
        .pb(4.0)
        .child(section_label(look, "Agents"))
        .child(el().grow(1.0))
        .child(summary_text(look, &entries))
        .child(add)
        .child(collapse(look, "pills/agents/collapse", "Collapse agents"));
    let list = col()
        .w_full()
        .min_h(0.0)
        .shrink()
        .gap(2.0)
        .scroll(rune::ScrollSpec::default())
        .role("list")
        .children(entries.iter().map(|entry| agent_row(s, look, entry)));
    let empty = (entries.is_empty() && pills.start.is_none())
        .then(|| text("No agents to show").font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink3).align(Align::Center).w_full().py(16.0));
    surface(look, "pills/agents/panel", "Agents", AGENTS_HEIGHT)
        .child(header)
        .children(pills.start_menu.then(|| start_menu(look)))
        .children(pills.start.map(|mode| start_form(s, look, mode)))
        .child(list)
        .children(empty)
        .child(footer(look, &entries))
}

fn undo_panel(s: &State, look: Look) -> El {
    let t = look.t;
    let points = s.chat_column.pills.checkpoints.clone().unwrap_or_default();
    let header = row()
        .w_full()
        .gap(8.0)
        .items_center()
        .px(12.0)
        .pt(8.0)
        .pb(6.0)
        .child(icons::glyph(&icons::UNDO_02, IconSize::S14, t.ink2))
        .child(text("Undo a task's changes").font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink2).nowrap())
        .child(el().grow(1.0))
        .child(text("⏎ preview  ⎋ close").font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3).nowrap());
    let empty = points
        .is_empty()
        .then(|| text("No task has changed files yet").font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink3).px(12.0).py(8.0));
    let rows = points.into_iter().map(|point| {
        let id = point.id.clone();
        let files = match point.changed {
            1 => "1 file".to_owned(),
            n => format!("{n} files"),
        };
        row()
            .key(format!("pills/undo/{}", point.id))
            .w_full()
            .h(CONTROL_MD)
            .gap(16.0)
            .items_center()
            .px(10.0)
            .radius(RADIUS_CONTROL)
            .hover(t.hover2)
            .child(text(point.prompt.to_string()).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink).truncate().grow(1.0).shrink())
            .child(
                text(format!("{files} · +{} −{}", point.added, point.removed))
                    .font(look.ui(weight(TEXT_12, REGULAR)))
                    .color(t.ink3)
                    .nowrap(),
            )
            .child(
                Button::new(format!("pills/undo/{}/restore", point.id), "Undo")
                    .variant(Variant::Secondary)
                    .size(Size::Xs)
                    .on_press(move |s: &mut State, _| {
                        let chat = s.model.chat.key.clone();
                        s.chat_column.pills.open = None;
                        act(s, ChatAction::RestoreCheckpoint { chat, checkpoint: id.clone() }, Then::Nothing);
                    })
                    .build(look),
            )
    });
    let panel = col()
        .key("pills/undo/panel")
        .w_full()
        .max_h(UNDO_HEIGHT)
        .radius(crate::theme::metrics::RADIUS_WINDOW)
        .fill(t.surface)
        .border(1.0, t.line_strong)
        .role("dialog")
        .label("Undo")
        .child(header)
        .children(empty)
        .child(col().w_full().px(6.0).pb(6.0).min_h(0.0).shrink().scroll(rune::ScrollSpec::default()).children(rows));
    with_shadows(panel, crate::theme::elevation::shadow_btn(t))
}

fn confirm(look: Look) -> El {
    let t = look.t;
    let dialog = col()
        .key("pills/confirm")
        .w(CONFIRM_WIDTH)
        .gap(12.0)
        .padding(20.0)
        .radius(RADIUS_CARD)
        .fill(t.surface)
        .role("alertdialog")
        .label("Stop this Chat's work?")
        .child(text("Stop this Chat's work?").font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
        .child(
            text("This provider cannot stop its subagents on their own. Stopping them also stops the Chat and its other running work.")
                .font(look.ui(weight(TEXT_13, REGULAR)))
                .color(t.ink2)
                .wrap(),
        )
        .child(
            row()
                .w_full()
                .gap(8.0)
                .justify_end()
                .child(
                    Button::new("pills/confirm/cancel", "Cancel")
                        .variant(Variant::Secondary)
                        .size(Size::Sm)
                        .on_press(|s: &mut State, _| s.chat_column.pills.confirm_stop = None)
                        .build(look),
                )
                .child(
                    Button::new("pills/confirm/stop", "Stop all work")
                        .variant(Variant::Danger)
                        .size(Size::Sm)
                        .on_press(|s: &mut State, _| stop_session(s))
                        .build(look),
                ),
        );
    el().key("pills/confirm/scrim")
        .absolute(0.0, 0.0)
        .w_full()
        .h_full()
        .center()
        .fill(t.scrim)
        .child(with_shadows(dialog, crate::theme::elevation::shadow_overlay(t)))
}

/// The open panel, `bottom` points above the card's foot, hanging from the row's right; and the confirm.
pub fn overlay(s: &State, look: Look, column: f32, bottom: f32) -> Option<El> {
    let pills = &s.chat_column.pills;
    if pills.confirm_stop.is_some() {
        return Some(confirm(look));
    }
    let (panel, width) = match pills.open? {
        Panel::Tasks => (tasks(s, look), TASKS_WIDTH),
        Panel::Agents => (agents_panel(s, look), AGENTS_WIDTH),
        Panel::Undo => (undo_panel(s, look), column),
        Panel::Documents => (super::documents::panel(s, look), super::documents::WIDTH),
    };
    Some(
        col().key("pills/overlay").absolute(0.0, 0.0).w_full().h_full().items_center().justify_end().pb(bottom).child(
            row().w_full().max_w(column).px(12.0).justify_end().child(
                el().key("pills/panel")
                    .w(width.min(column))
                    .on_any_press(|s: &mut State, _, p, tx: &mut Tx| super::press_outside(s, p, tx))
                    .child(panel),
            ),
        ),
    )
}
