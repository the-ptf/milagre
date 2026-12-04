//! The pills' panels, above the pill row: the plan with its phase, the agents with Stop and Stop all and the start
//! form, the undo points with Restore, and the confirm a subagent asks for before the whole turn stops.

use rune::{El, col, el, row, text};

use super::agents::{AgentEntry, AgentKind, agents, archive, start, start_copy, stop, stop_all, stop_session};
use super::{Panel, StartMode};
use crate::app::State;
use crate::data::ChatAction;
use crate::icons::{self, IconSize};
use crate::logic::plan::{ChatTask, TaskStatus, current_phase, task_counts};
use crate::theme::Look;
use crate::theme::metrics::{CONTROL_SM, RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::field::{FieldLook, text_area};
use crate::workspace::chat::transcript::SubchatTone;
use crate::workspace::chat::transcript::state::{Then, act};

const PANEL_MAX: f32 = 360.0;
const CONFIRM_WIDTH: f32 = 360.0;

fn surface(look: Look, key: &str, label: &str) -> El {
    let t = look.t;
    col()
        .key(key.to_owned())
        .w_full()
        .max_h(PANEL_MAX)
        .gap(4.0)
        .padding(8.0)
        .radius(RADIUS_CARD)
        .fill(t.surface)
        .border(1.0, t.line_strong)
        .role("dialog")
        .label(label.to_owned())
        .clip_rounded(RADIUS_CARD)
}

fn header(look: Look, title: String, trailing: Vec<El>) -> El {
    row()
        .w_full()
        .h(CONTROL_SM)
        .gap(6.0)
        .items_center()
        .px(6.0)
        .child(text(title).font(look.ui(weight(TEXT_13, MEDIUM))).color(look.t.ink))
        .child(el().grow(1.0))
        .children(trailing)
}

fn task_rows(look: Look, tasks: &[ChatTask], depth: usize, out: &mut Vec<El>) {
    let t = look.t;
    for task in tasks {
        let (icon, color) = match task.status {
            TaskStatus::Completed => (&icons::CHECKMARK_CIRCLE_02, t.green_ink),
            TaskStatus::InProgress => (&icons::LOADING_03, t.ink),
            TaskStatus::Pending => (&icons::CIRCLE, t.ink4),
        };
        let label = match (&task.active_form, task.status) {
            (Some(active), TaskStatus::InProgress) => active.clone(),
            _ => task.title.clone(),
        };
        out.push(
            row()
                .key(format!("pills/tasks/{}", task.id))
                .w_full()
                .gap(8.0)
                .items_center()
                .px(6.0)
                .pl(6.0 + depth as f32 * 18.0)
                .py(4.0)
                .child(icons::glyph(icon, IconSize::S14, color))
                .child(
                    text(label)
                        .font(look.ui(weight(TEXT_13, REGULAR)))
                        .color(if task.status == TaskStatus::Completed { t.ink3 } else { t.ink })
                        .wrap()
                        .shrink(),
                ),
        );
        task_rows(look, &task.children, depth + 1, out);
    }
}

fn tasks(s: &State, look: Look) -> El {
    let Some(plan) = s.model.chat.thread.chat.as_ref().and_then(|chat| chat.plan.as_ref()) else { return el() };
    let (done, total) = task_counts(&plan.tasks);
    let phase = current_phase(plan).map(|phase| crate::ui::chip::badge(look, phase.label()));
    let mut rows = Vec::new();
    task_rows(look, &plan.tasks, 0, &mut rows);
    surface(look, "pills/tasks/panel", "Tasks")
        .child(header(look, format!("Tasks {done}/{total}"), phase.into_iter().collect()))
        .children(rows)
}

fn tone_label(look: Look, tone: SubchatTone) -> El {
    let t = look.t;
    let (label, color) = match tone {
        SubchatTone::NeedsYou => ("Needs you", t.orange_ink),
        SubchatTone::Working => ("Working", t.ink3),
        SubchatTone::Failed => ("Failed", t.red_ink),
        SubchatTone::Done => ("Done", t.green_ink),
    };
    text(label).font(look.ui(TEXT_12)).color(color).nowrap()
}

fn agent_row(look: Look, entry: &AgentEntry) -> El {
    let t = look.t;
    let key = format!("pills/agents/{}", entry.id);
    let icon = match entry.kind {
        AgentKind::Subchat => &icons::BUBBLE_CHAT,
        AgentKind::Subagent => &icons::BOT,
        AgentKind::Advisor => &icons::SPARKLES,
    };
    let action = if entry.live() {
        let target = entry.clone();
        Some(
            Button::new(format!("{key}/stop"), "Stop")
                .variant(Variant::DangerGhost)
                .size(Size::Xs)
                .on_press(move |s: &mut State, _| stop(s, &target))
                .build(look)
                .label(format!("Stop {}", entry.title)),
        )
    } else if entry.kind == AgentKind::Subagent {
        let target = entry.clone();
        Some(
            Button::new(format!("{key}/archive"), "Archive")
                .variant(Variant::Ghost)
                .size(Size::Xs)
                .on_press(move |s: &mut State, _| archive(s, &target))
                .build(look),
        )
    } else {
        None
    };
    let open = (entry.kind == AgentKind::Subchat).then(|| entry.id.clone());
    let mut line = row()
        .key(key)
        .w_full()
        .gap(8.0)
        .items_center()
        .px(6.0)
        .py(4.0)
        .radius(RADIUS_CONTROL)
        .child(icons::glyph(icon, IconSize::S14, t.ink3))
        .child(
            col().shrink().grow(1.0).child(text(entry.title.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).truncate()).child(
                text(match &entry.activity {
                    Some(activity) => format!("{} · {activity}", entry.kind.label()),
                    None => entry.kind.label().to_owned(),
                })
                .font(look.ui(TEXT_12))
                .color(t.ink4)
                .truncate(),
            ),
        )
        .child(tone_label(look, entry.tone))
        .children(action);
    if let Some(key) = open {
        line = line.hover(t.hover).on_press(move |s: &mut State| s.open_chat(&key));
    }
    line
}

fn start_form(s: &State, look: Look, mode: StartMode) -> El {
    let t = look.t;
    let (title, subtitle, placeholder, submit) = start_copy(mode);
    let ready = !s.chat_column.pills.draft.text.trim().is_empty();
    col()
        .key("pills/agents/start")
        .w_full()
        .gap(6.0)
        .padding(6.0)
        .child(text(title).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
        .child(text(subtitle).font(look.ui(TEXT_12)).color(t.ink3))
        .child(text_area(
            look,
            "pills/agents/draft",
            &s.chat_column.pills.draft,
            64.0,
            FieldLook { placeholder, ..FieldLook::default() },
            |s: &mut State| &mut s.chat_column.pills.draft,
        ))
        .child(
            row()
                .w_full()
                .gap(6.0)
                .justify_end()
                .child(
                    Button::new("pills/agents/cancel", "Cancel")
                        .variant(Variant::Ghost)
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
    let item = |mode: StartMode| {
        let (title, subtitle, _, _) = start_copy(mode);
        let key = if mode == StartMode::Subchat { "pills/agents/new-subchat" } else { "pills/agents/ask-advisor" };
        row()
            .key(key)
            .w_full()
            .gap(8.0)
            .px(6.0)
            .py(6.0)
            .radius(RADIUS_CONTROL)
            .hover(look.t.hover)
            .role("menuitem")
            .label(title)
            .on_press(move |s: &mut State| {
                s.chat_column.pills.start_menu = false;
                s.chat_column.pills.start = Some(mode);
            })
            .child(icons::glyph(
                if mode == StartMode::Subchat { &icons::BUBBLE_CHAT } else { &icons::SPARKLES },
                IconSize::S14,
                look.t.ink3,
            ))
            .child(
                col()
                    .child(text(title).font(look.ui(weight(TEXT_13, MEDIUM))).color(look.t.ink))
                    .child(text(subtitle).font(look.ui(TEXT_12)).color(look.t.ink3)),
            )
    };
    col().key("pills/agents/menu").w_full().role("menu").child(item(StartMode::Subchat)).child(item(StartMode::Advisor))
}

fn agents_panel(s: &State, look: Look) -> El {
    let entries = agents(s);
    let any_live = entries.iter().any(AgentEntry::live);
    let mut trailing = Vec::new();
    if any_live {
        trailing.push(
            Button::new("pills/agents/stop-all", "Stop all")
                .variant(Variant::DangerGhost)
                .size(Size::Xs)
                .on_press(|s: &mut State, _| stop_all(s))
                .build(look),
        );
    }
    trailing.push(
        crate::ui::icon_button(look, "pills/agents/add", &icons::PLUS_SIGN, "Start an agent", crate::theme::metrics::CONTROL_XS).on_press(
            |s: &mut State| {
                let pills = &mut s.chat_column.pills;
                pills.start_menu = !pills.start_menu;
                pills.start = None;
            },
        ),
    );
    let pills = &s.chat_column.pills;
    surface(look, "pills/agents/panel", "Agents")
        .child(header(look, "Agents".into(), trailing))
        .children(pills.start_menu.then(|| start_menu(look)))
        .children(pills.start.map(|mode| start_form(s, look, mode)))
        .children(entries.iter().map(|entry| agent_row(look, entry)))
}

fn undo_panel(s: &State, look: Look) -> El {
    let t = look.t;
    let points = s.chat_column.pills.checkpoints.clone().unwrap_or_default();
    surface(look, "pills/undo/panel", "Undo").child(header(look, "Undo changes".into(), Vec::new())).children(points.into_iter().map(
        |point| {
            let id = point.id.clone();
            let files = match point.files.len() {
                1 => point.files[0].rsplit('/').next().unwrap_or_default().to_owned(),
                n => format!("{n} files"),
            };
            row()
                .key(format!("pills/undo/{}", point.id))
                .w_full()
                .gap(8.0)
                .items_center()
                .px(6.0)
                .py(4.0)
                .child(
                    col()
                        .grow(1.0)
                        .shrink()
                        .child(text(point.prompt.to_string()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).truncate())
                        .child(
                            row()
                                .gap(6.0)
                                .child(text(files).font(look.ui(TEXT_12)).color(t.ink4))
                                .child(text(format!("+{}", point.added)).font(look.ui(TEXT_12)).color(t.green_ink))
                                .child(text(format!("−{}", point.removed)).font(look.ui(TEXT_12)).color(t.red_ink)),
                        ),
                )
                .child(
                    Button::new(format!("pills/undo/{}/restore", point.id), "Restore")
                        .variant(Variant::Secondary)
                        .size(Size::Xs)
                        .on_press(move |s: &mut State, _| {
                            let chat = s.model.chat.key.clone();
                            s.chat_column.pills.open = None;
                            act(s, ChatAction::RestoreCheckpoint { chat, checkpoint: id.clone() }, Then::Nothing);
                        })
                        .build(look),
                )
        },
    ))
}

fn confirm(look: Look, title: &str) -> El {
    let t = look.t;
    el().key("pills/confirm/scrim").absolute(0.0, 0.0).w_full().h_full().center().fill(t.scrim).child(
        col()
            .key("pills/confirm")
            .w(CONFIRM_WIDTH)
            .gap(12.0)
            .padding(20.0)
            .radius(RADIUS_CARD)
            .fill(t.surface)
            .border(1.0, t.line_strong)
            .role("alertdialog")
            .label("Stop this Chat's work?")
            .child(text("Stop this Chat's work?").font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
            .child(
                text(format!("{title} can only stop with the Chat's turn. Stopping it stops everything this Chat is doing."))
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
                            .variant(Variant::Ghost)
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
            ),
    )
}

/// The open panel, `bottom` points above the card's foot, and the confirm.
pub fn overlay(s: &State, look: Look, column: f32, bottom: f32) -> Option<El> {
    let pills = &s.chat_column.pills;
    if let Some(title) = &pills.confirm_stop {
        return Some(confirm(look, title));
    }
    let panel = match pills.open? {
        Panel::Tasks => tasks(s, look),
        Panel::Agents => agents_panel(s, look),
        Panel::Undo => undo_panel(s, look),
    };
    Some(
        col()
            .key("pills/overlay")
            .absolute(0.0, 0.0)
            .w_full()
            .h_full()
            .items_center()
            .justify_end()
            .pb(bottom)
            .child(row().w_full().max_w(column).child(el().w(column.min(420.0)).child(panel))),
    )
}
