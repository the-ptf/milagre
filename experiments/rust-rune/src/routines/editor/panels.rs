//! The Schedule and Where popovers (`PopoverChip`, `SchedulePanel`, `WherePanel`) and the rows under the chips for a
//! Linear or webhook trigger (`LinearRows`, `WebhookRows`, `HookUrl`).

use rune::{El, HasPopup, Icon, TextEdit, Tx, col, row, text, text_input};
use rune_kit::{Placement, popover, scrim_tx};

use super::pick::{Opt, Trigger, chip, searchable, select};
use super::{Editor, Panel, text_of, with};
use crate::app::State;
use crate::data::routines::model::LinearEvent;
use crate::logic::copy::model_copy::UI_COPY;
use crate::logic::routines::form::{EVERY_HOURS, EVERY_MINUTES, EveryUnit, Field, RunIn, ScheduleMode, TriggerKind};
use crate::logic::usage::time::Zone;
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CONTROL;
use crate::theme::typography::{CODE_TEXT, MEDIUM, REGULAR, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::choice::{Check, Checkbox, SegmentSize, segmented};
use crate::ui::field::{FieldLook, FieldSize, field};
use crate::ui::overlay::{Layer, overlay_kit, raised};

const DAYS: [&str; 7] = ["S", "M", "T", "W", "T", "F", "S"];
const DAY_NAMES: [&str; 7] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DEFAULT_SIGNATURE_HEADER: &str = "sentry-hook-signature";

/// `FieldError`: 12 red text, nothing when there is no problem.
pub fn field_error(look: Look, key: &str, words: Option<String>) -> Option<El> {
    words.map(|words| text(words).key(key).font(look.ui(weight(TEXT_12, REGULAR))).color(look.t.red_ink).wrap().role("alert"))
}

/// The problem shown for any of `fields`.
pub fn problem(editor: &Editor, zone: &dyn Zone, fields: &[Field]) -> Option<String> {
    editor.problem(zone).filter(|error| fields.contains(&error.field)).map(|error| error.error.clone())
}

/// `FIELD_LABEL` over its control, with its problem under it.
pub fn labeled(look: Look, label: &str, control: El, error: Option<El>) -> El {
    col()
        .gap(6.0)
        .min_w(0.0)
        .child(text(label.to_string()).font(look.ui(weight(TEXT_12, MEDIUM))).color(look.t.ink2))
        .child(control)
        .children(error)
}

/// A one-line field showing `value`, its edits going to the editor's field `pick` chooses.
pub fn text_field(
    look: Look,
    key: &str,
    value: &TextEdit,
    pick: fn(&mut super::Texts) -> &mut TextEdit,
    size: FieldSize,
    spec: FieldLook,
) -> El {
    field(look, key, value, size, spec, move |s: &mut State| text_of(s, pick))
}

/// A field in mono, or masked, in the 36 field's box.
pub fn special_field(
    look: Look,
    key: &str,
    value: &TextEdit,
    spec: FieldLook,
    mono: bool,
    pick: fn(&mut super::Texts) -> &mut TextEdit,
) -> El {
    let t = look.t;
    let style = if mono { rune::TextStyle { size: 13.0, ..CODE_TEXT } } else { look.ui(weight(TEXT_13, REGULAR)) };
    let mut input = text_input(value, style)
        .key(key)
        .label(spec.label)
        .placeholder(spec.placeholder, t.ink3)
        .caret(t.ink, t.accent.alpha(0.25))
        .color(t.ink)
        .grow(1.0)
        .min_w(0.0)
        .single_line()
        .on_edit(move |s: &mut State| text_of(s, pick));
    if !mono {
        input = input.secure();
    }
    row()
        .key(format!("{key}-box"))
        .h(FieldSize::Lg.height())
        .px(10.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .fill(t.field)
        .border(1.0, if spec.invalid { t.red } else { t.line_strong })
        .child(input)
}

/// `PopoverChip`: a field chip opening a 12-padded panel under it, `content` drawing into its own layer so a select
/// inside opens above the panel.
#[allow(clippy::too_many_arguments)]
pub fn popover_chip(
    s: &State,
    look: Look,
    key: &str,
    label: &str,
    icon: &'static Icon,
    words: &str,
    width: f32,
    invalid: bool,
    panel: Panel,
    content: impl FnOnce(&mut Layer) -> Vec<El>,
    layer: &mut Layer,
) -> El {
    let open = s.routines.editor.as_ref().is_some_and(|editor| editor.panel == Some(panel));
    let anchor = format!("{key}-trigger");
    let trigger = chip(look, key, icon, words, open, invalid)
        .label(format!("{label}: {words}"))
        .expanded(open)
        .has_popup(HasPopup::Dialog)
        .focusable(true)
        .on_press(move |s: &mut State| with(s, |editor| editor.panel = if editor.panel == Some(panel) { None } else { Some(panel) }));
    let trigger = row().key(anchor.clone()).child(trigger);
    if !open {
        return trigger;
    }
    let mut inner = Vec::new();
    let body = content(&mut inner);
    layer.push(scrim_tx(format!("{key}-scrim"), move |s: &mut State, _: &mut Tx| with(s, |editor| editor.panel = None)));
    let surface = raised(look, col().w(width).gap(12.0).children(body))
        .padding(12.0)
        .key(format!("{key}-content"))
        .role("dialog")
        .label(label)
        .on_escape(move |s: &mut State, _: &mut Tx| with(s, |editor| editor.panel = None))
        .focus_return(anchor.clone());
    layer.push(popover::anchored(&overlay_kit(look), surface, &anchor, Placement::BottomStart, 6.0));
    layer.extend(inner);
    trigger
}

fn timezone(s: &State, editor: &Editor, look: Look, layer: &mut Layer) -> El {
    let current = editor.fields.schedule.timezone.clone();
    let mut zones = vec![current.clone()];
    for zone in crate::settings::notifications::time_zones(&editor.zone) {
        if !zones.contains(&zone) {
            zones.push(zone);
        }
    }
    let options = zones.iter().map(|zone| Opt::new(zone.replace('_', " "))).collect();
    let picked = searchable(
        s,
        look,
        "routines/editor/timezone",
        "Timezone",
        Trigger::Field { full: true, width: None },
        options,
        0,
        260.0,
        move |s, i, _| {
            let zone = zones[i].clone();
            with(s, |editor| editor.fields.schedule.timezone = zone);
        },
        layer,
    );
    let zone = s.routines.zone();
    labeled(look, "Timezone", picked, field_error(look, "routines/editor/timezone-error", problem(editor, zone, &[Field::Timezone])))
}

fn day_toggle(look: Look, index: usize, on: bool) -> El {
    let t = look.t;
    let mut b = row()
        .key(format!("routines/editor/day/{index}"))
        .role("button")
        .label(DAY_NAMES[index])
        .checked(on)
        .focusable(true)
        .size(28.0, 28.0)
        .center()
        .radius(RADIUS_CONTROL)
        .no_window_drag()
        .child(text(DAYS[index]).font(look.ui(weight(TEXT_12, MEDIUM))).color(if on { t.on_ink } else { t.ink2 }));
    b = if on { b.fill(t.ink) } else { b.fill(t.surface).border(1.0, t.line_strong).hover(t.hover) };
    let day = index as u8;
    b.on_press(move |s: &mut State| {
        with(s, |editor| {
            let days = &mut editor.fields.schedule.days;
            if days.contains(&day) {
                days.retain(|d| *d != day);
            } else {
                days.push(day);
            }
        })
    })
}

/// `SchedulePanel`: Every, At a time or Cron, and the zone.
pub fn schedule_panel(s: &State, editor: &Editor, look: Look, layer: &mut Layer) -> Vec<El> {
    let zone = s.routines.zone();
    let schedule = &editor.fields.schedule;
    let mode = match schedule.mode {
        ScheduleMode::Every => 0,
        ScheduleMode::At => 1,
        ScheduleMode::Cron => 2,
    };
    let modes = segmented(
        look,
        "routines/editor/schedule-mode",
        "Runs",
        &["Every", "At a time", "Cron"],
        mode,
        SegmentSize::Small,
        |s: &mut State, i, _| {
            let mode = [ScheduleMode::Every, ScheduleMode::At, ScheduleMode::Cron][i];
            with(s, |editor| editor.set_schedule_mode(mode));
        },
    );
    let error = || field_error(look, "routines/editor/schedule-error", problem(editor, zone, &[Field::Schedule]));
    let mut out = vec![modes];
    match schedule.mode {
        ScheduleMode::Every => {
            let steps: Vec<u32> = if schedule.unit == EveryUnit::Hour { EVERY_HOURS.to_vec() } else { EVERY_MINUTES.to_vec() };
            let picked = steps.iter().position(|step| *step == schedule.every).unwrap_or(0);
            let options = steps.iter().map(|step| Opt::new(step.to_string())).collect();
            let every = select(
                s,
                look,
                "routines/editor/every",
                "Every",
                Trigger::Field { full: false, width: Some(84.0) },
                options,
                picked,
                120.0,
                move |s, i, _| {
                    let every = steps[i];
                    with(s, |editor| editor.fields.schedule.every = every);
                },
                layer,
            );
            let unit = select(
                s,
                look,
                "routines/editor/unit",
                "Unit",
                Trigger::Field { full: true, width: None },
                vec![Opt::new("minutes"), Opt::new("hours")],
                usize::from(schedule.unit == EveryUnit::Hour),
                160.0,
                |s, i, _| {
                    with(s, |editor| {
                        let unit = if i == 1 { EveryUnit::Hour } else { EveryUnit::Min };
                        let steps: &[u32] = if unit == EveryUnit::Hour { &EVERY_HOURS } else { &EVERY_MINUTES };
                        let current = editor.fields.schedule.every;
                        let every = if steps.contains(&current) {
                            current
                        } else {
                            steps.iter().rev().find(|step| **step <= current).copied().unwrap_or(steps[0])
                        };
                        editor.fields.schedule.unit = unit;
                        editor.fields.schedule.every = every;
                    })
                },
                layer,
            );
            out.push(
                col()
                    .gap(6.0)
                    .child(row().gap(8.0).center_y().child(every).child(col().grow(1.0).min_w(0.0).child(unit)))
                    .children(error()),
            );
        }
        ScheduleMode::At => {
            let time = text_field(
                look,
                "routines/editor/time",
                &editor.texts.time,
                |t| &mut t.time,
                FieldSize::Md,
                FieldLook { label: "Time", placeholder: "09:00", invalid: false },
            )
            .max_w(104.0);
            let days = (0..7).fold(row().gap(4.0), |r, i| r.child(day_toggle(look, i, schedule.days.contains(&(i as u8)))));
            out.push(col().gap(6.0).child(row().gap(8.0).center_y().child(time).child(days)).children(error()));
            out.push(timezone(s, editor, look, layer));
        }
        ScheduleMode::Cron => {
            let invalid = problem(editor, zone, &[Field::Schedule]).is_some();
            let cron = special_field(
                look,
                "routines/editor/cron",
                &editor.texts.cron,
                FieldLook { label: "Cron", placeholder: "30 8 * * 1-5", invalid },
                true,
                |t| &mut t.cron,
            );
            out.push(col().gap(6.0).child(cron).children(error()));
            out.push(timezone(s, editor, look, layer));
        }
    }
    out
}

/// Where each Run can land (`runInChoices`), with the choice each row picks.
fn run_in_choices(editor: &Editor) -> Vec<(RunIn, Opt)> {
    let (flow, editing, heartbeat, orchestrated) = (editor.flow, editor.editing.is_some(), editor.heartbeat(), editor.orchestrated());
    let orchestrator = Opt::new("Angelo task")
        .note(if flow { "Not for a flow" } else { "Angelo picks the Project, role and model" })
        .off(flow || (editing && !orchestrated));
    if editor.comment_trigger() {
        return vec![
            (
                RunIn::Worktree,
                Opt::new("The issue's Chat").note("Comments go into the Chat linked to the issue").off(editing && orchestrated),
            ),
            (RunIn::Orchestrator, orchestrator),
        ];
    }
    let project_run = editing && (heartbeat || orchestrated);
    let schedule = editor.fields.trigger == TriggerKind::Schedule;
    let chat_note = if flow {
        "Not for a flow"
    } else if schedule {
        "A Heartbeat that checks back on one Chat"
    } else {
        "Schedules only"
    };
    vec![
        (RunIn::Worktree, Opt::new(UI_COPY.new_worktree).note("A new Chat in its own Worktree").off(project_run)),
        (RunIn::Project, Opt::new("Project folder").note("A new Chat in the Project folder").off(project_run)),
        (RunIn::Chat, Opt::new("An existing Chat").note(chat_note).off(flow || !schedule || (editing && !heartbeat))),
        (RunIn::Orchestrator, orchestrator),
    ]
}

/// `WherePanel`: the Project, where each Run lands, and a Heartbeat's Chat.
pub fn where_panel(s: &State, editor: &Editor, look: Look, layer: &mut Layer) -> Vec<El> {
    let zone = s.routines.zone();
    let mut out = Vec::new();
    if !editor.orchestrated() && !editor.comment_trigger() {
        let computers = s.sidebar.data.computers.ids();
        let mut paths = Vec::new();
        let mut options = Vec::new();
        for project in editor.projects() {
            let mut option = Opt::new(project.name.clone());
            if computers.len() > 1 {
                option.group = Some(s.sidebar.data.computers.name_of(&project.computer).to_string());
            }
            paths.push(project.path.clone());
            options.push(option);
        }
        let path = editor.fields.project_path.clone();
        if !path.is_empty() && !paths.contains(&path) {
            paths.insert(0, path.clone());
            options.insert(0, Opt::new(path.rsplit('/').find(|part| !part.is_empty()).unwrap_or(&path).to_string()));
        }
        if options.is_empty() {
            options.push(Opt::new(if editor.targets_loading() { "Loading…" } else { "No Projects" }).off(true));
        }
        let picked = paths.iter().position(|known| *known == path).unwrap_or(0);
        let project = select(
            s,
            look,
            "routines/editor/project",
            "Project",
            Trigger::Field { full: true, width: None },
            options,
            picked,
            260.0,
            move |s, i, _| {
                let Some(path) = paths.get(i).cloned() else { return };
                with(s, |editor| {
                    editor.fields.project_path = path;
                    editor.fields.chat_id.clear();
                });
                s.routine_editor_landed();
            },
            layer,
        );
        out.push(labeled(
            look,
            "Project",
            project,
            field_error(look, "routines/editor/project-error", problem(editor, zone, &[Field::Project])),
        ));
    }
    let choices = run_in_choices(editor);
    let picked = choices.iter().position(|(run_in, _)| *run_in == editor.fields.run_in).unwrap_or(0);
    let order: Vec<RunIn> = choices.iter().map(|(run_in, _)| *run_in).collect();
    let each = select(
        s,
        look,
        "routines/editor/run-in",
        "Each Run",
        Trigger::Field { full: true, width: None },
        choices.into_iter().map(|(_, option)| option).collect(),
        picked,
        280.0,
        move |s, i, _| {
            let now = s.routines.now();
            let zone = s.routines.zone();
            let run_in = order[i];
            with(s, |editor| editor.set_run_in(run_in, now, zone));
        },
        layer,
    );
    out.push(labeled(look, "Each Run", each, field_error(look, "routines/editor/run-in-error", problem(editor, zone, &[Field::RunIn]))));
    if editor.heartbeat() {
        let chats = editor.chat_choices();
        let picked = chats.iter().position(|(id, _)| *id == editor.fields.chat_id).unwrap_or(0);
        let mut options: Vec<Opt> = chats.iter().map(|(_, title)| Opt::new(title.clone())).collect();
        if options.is_empty() {
            options.push(Opt::new("No Chats").off(true));
        }
        let ids: Vec<String> = chats.into_iter().map(|(id, _)| id).collect();
        let chat = select(
            s,
            look,
            "routines/editor/chat",
            "Chat",
            Trigger::Field { full: true, width: None },
            options,
            picked,
            280.0,
            move |s, i, _| {
                let Some(id) = ids.get(i).cloned() else { return };
                with(s, |editor| editor.fields.chat_id = id);
            },
            layer,
        );
        out.push(labeled(look, "Chat", chat, field_error(look, "routines/editor/chat-error", problem(editor, zone, &[Field::Chat]))));
    }
    out
}

fn linear_when(event: LinearEvent) -> &'static str {
    match event {
        LinearEvent::LabelAdded => "Label added",
        LinearEvent::Assigned => "Assigned to me",
        LinearEvent::State => "Moved to a state",
        LinearEvent::Comment => "New comment",
    }
}

/// The Label or State row: a select of the workspace's, or a field when it has none.
fn label_or_state(s: &State, editor: &Editor, look: Look, state: bool, layer: &mut Layer) -> El {
    let zone = s.routines.zone();
    let (title, field_of, placeholder): (&str, Field, &str) =
        if state { ("State", Field::State, "Todo") } else { ("Label", Field::Label, "agent") };
    let error = problem(editor, zone, &[field_of]);
    let options = editor.linear_options();
    let choices: Vec<String> = options.map(|o| if state { o.states.clone() } else { o.labels.clone() }).unwrap_or_default();
    let value = if state { editor.texts.state.text.clone() } else { editor.texts.label.text.clone() };
    let control = if choices.is_empty() {
        let pick: fn(&mut super::Texts) -> &mut TextEdit = if state { |t| &mut t.state } else { |t| &mut t.label };
        let current = if state { &editor.texts.state } else { &editor.texts.label };
        text_field(
            look,
            &format!("routines/editor/{}", title.to_lowercase()),
            current,
            pick,
            FieldSize::Md,
            FieldLook { label: title, placeholder, invalid: error.is_some() },
        )
    } else {
        let mut all = Vec::new();
        if !value.is_empty() && !choices.contains(&value) {
            all.push(value.clone());
        }
        all.extend(choices);
        let picked = all.iter().position(|choice| *choice == value).unwrap_or(usize::MAX);
        let options = all.iter().map(|choice| Opt::new(choice.clone())).collect();
        select(
            s,
            look,
            &format!("routines/editor/{}", title.to_lowercase()),
            title,
            Trigger::Field { full: true, width: None },
            options,
            picked,
            200.0,
            move |s, i, _| {
                let choice = all[i].clone();
                with(s, |editor| {
                    if state {
                        editor.texts.state = TextEdit::new(choice);
                    } else {
                        editor.texts.label = TextEdit::new(choice);
                    }
                });
            },
            layer,
        )
    };
    labeled(look, title, control, field_error(look, &format!("routines/editor/{}-error", title.to_lowercase()), error)).grow(1.0).w(0.0)
}

/// `LinearRows`: When, its Label or State, the Team, and the Workspace when there are several.
pub fn linear_rows(s: &State, editor: &Editor, look: Look, layer: &mut Layer) -> El {
    let zone = s.routines.zone();
    let linear = &editor.fields.linear;
    let when = select(
        s,
        look,
        "routines/editor/when",
        "When",
        Trigger::Field { full: true, width: None },
        LinearEvent::ALL.iter().map(|event| Opt::new(linear_when(*event))).collect(),
        LinearEvent::ALL.iter().position(|event| *event == linear.event).unwrap_or(0),
        200.0,
        |s, i, _| with(s, |editor| editor.fields.linear.event = LinearEvent::ALL[i]),
        layer,
    );
    let mut line = row().gap(8.0).child(labeled(look, "When", when, None).grow(1.0).w(0.0));
    if linear.event == LinearEvent::LabelAdded {
        line = line.child(label_or_state(s, editor, look, false, layer));
    }
    if linear.event == LinearEvent::State {
        line = line.child(label_or_state(s, editor, look, true, layer));
    }
    let options = editor.linear_options();
    let mut teams: Vec<(String, String)> = vec![(String::new(), "Any team".into())];
    if !linear.team.is_empty() && !options.is_some_and(|o| o.teams.iter().any(|(key, _)| *key == linear.team)) {
        teams.push((linear.team.clone(), linear.team.clone()));
    }
    teams.extend(
        options.map(|o| o.teams.iter().map(|(key, name)| (key.clone(), format!("{key} · {name}"))).collect::<Vec<_>>()).unwrap_or_default(),
    );
    let picked = teams.iter().position(|(key, _)| *key == linear.team).unwrap_or(0);
    let labels = teams.iter().map(|(_, label)| Opt::new(label.clone())).collect();
    let keys: Vec<String> = teams.into_iter().map(|(key, _)| key).collect();
    let team = select(
        s,
        look,
        "routines/editor/team",
        "Team",
        Trigger::Field { full: true, width: None },
        labels,
        picked,
        240.0,
        move |s, i, _| {
            let team = keys[i].clone();
            with(s, |editor| {
                editor.fields.linear.team = team;
                editor.texts.label = TextEdit::default();
                editor.texts.state = TextEdit::default();
            });
            s.routine_editor_landed();
        },
        layer,
    );
    line = line.child(labeled(look, "Team", team, None).grow(1.0).w(0.0));
    let workspaces = options.map(|o| o.workspaces.clone()).unwrap_or_default();
    let mut out = col().key("routines/editor/linear").gap(8.0).child(line);
    let workspace_error = problem(editor, zone, &[Field::Workspace]);
    if workspaces.len() > 1 {
        let picked = workspaces.iter().position(|(id, _)| *id == linear.workspace).unwrap_or(usize::MAX);
        let labels = workspaces.iter().map(|(_, name)| Opt::new(name.clone())).collect();
        let ids: Vec<String> = workspaces.iter().map(|(id, _)| id.clone()).collect();
        let workspace = select(
            s,
            look,
            "routines/editor/workspace",
            "Workspace",
            Trigger::Field { full: false, width: Some(168.0) },
            labels,
            picked,
            200.0,
            move |s, i, _| {
                let id = ids[i].clone();
                with(s, |editor| {
                    editor.fields.linear.workspace = id;
                    editor.fields.linear.team.clear();
                    editor.texts.label = TextEdit::default();
                    editor.texts.state = TextEdit::default();
                });
                s.routine_editor_landed();
            },
            layer,
        );
        out = out.child(labeled(look, "Workspace", workspace, field_error(look, "routines/editor/workspace-error", workspace_error)));
    } else if let Some(words) = editor.linear.error().map(str::to_string).or(workspace_error) {
        out = out.children(field_error(look, "routines/editor/workspace-error", Some(words)));
    }
    out
}

/// The editor's `HookUrl`: Copy, and Rotate with its question when editing.
fn hook(s: &State, editor: &Editor, look: Look) -> El {
    let editing = editor.editing.is_some();
    let url = editor.hook_url();
    let placeholder = if editing { "Reading the URL…" } else { "The URL appears after you create the Routine." };
    let rotate = (url.is_some() && editing && !editor.rotating).then(|| {
        Button::new("routines/editor/hook-rotate", "Rotate")
            .variant(Variant::Secondary)
            .size(Size::Sm)
            .icon(&crate::icons::REFRESH)
            .on_press(|s: &mut State, _| with(s, |editor| editor.rotating = true))
            .build(look)
    });
    let question = editor.rotating.then(|| {
        row()
            .gap(8.0)
            .center_y()
            .child(
                text("The old URL stops working at once.").font(look.ui(weight(TEXT_12, REGULAR))).color(look.t.ink).grow(1.0).min_w(0.0),
            )
            .child(
                Button::new("routines/editor/hook-rotate-cancel", "Cancel")
                    .variant(Variant::Secondary)
                    .size(Size::Sm)
                    .on_press(|s: &mut State, _| with(s, |editor| editor.rotating = false))
                    .build(look),
            )
            .child(
                Button::new("routines/editor/hook-rotate-confirm", "Rotate")
                    .variant(Variant::Danger)
                    .size(Size::Sm)
                    .on_press(|s: &mut State, _| s.routine_rotate_hook())
                    .build(look),
            )
    });
    super::super::page::hook_url(look, url, placeholder, s.routines_is_copied(), rotate, question)
}

/// `WebhookRows`: the URL, the signature header and secret, and whether to check the signature.
pub fn webhook_rows(s: &State, editor: &Editor, look: Look) -> El {
    let zone = s.routines.zone();
    let error = problem(editor, zone, &[Field::SigningSecret]);
    let header = text_field(
        look,
        "routines/editor/header",
        &editor.texts.header,
        |t| &mut t.header,
        FieldSize::Lg,
        FieldLook { label: "Signature header", placeholder: DEFAULT_SIGNATURE_HEADER, invalid: false },
    );
    let signed = editor.fields.webhook.signed;
    let secret = special_field(
        look,
        "routines/editor/secret",
        &editor.texts.secret,
        FieldLook {
            label: "Signing secret",
            placeholder: if signed { "Kept; type to replace" } else { "HMAC SHA-256 secret" },
            invalid: error.is_some(),
        },
        false,
        |t| &mut t.secret,
    );
    let was_signed = s
        .routine_editing()
        .is_some_and(|routine| matches!(routine.trigger, crate::data::routines::model::Trigger::Webhook { signed: true, .. }));
    let check = was_signed.then(|| {
        Checkbox::new("routines/editor/check-signature", "Check the signature", if signed { Check::On } else { Check::Off })
            .on_toggle(|s: &mut State, _| {
                with(s, |editor| {
                    editor.fields.webhook.signed = !editor.fields.webhook.signed;
                    editor.texts.secret = TextEdit::default();
                })
            })
            .build(look)
    });
    col()
        .key("routines/editor/webhook")
        .gap(8.0)
        .child(hook(s, editor, look))
        .child(row().gap(8.0).child(labeled(look, "Signature header (optional)", header, None).grow(1.0).w(0.0)).child(
            labeled(look, "Signing secret (optional)", secret, field_error(look, "routines/editor/secret-error", error)).grow(1.0).w(0.0),
        ))
        .children(check)
}
