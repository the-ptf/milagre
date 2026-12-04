//! The editor's form, top to bottom (`RoutineEditor`'s render).

use std::rc::Rc;

use rune::{El, Icon, Tx, col, row, text, text_input};

use super::panels::{field_error, linear_rows, popover_chip, problem, schedule_panel, text_field, webhook_rows, where_panel};
use super::pick::{Opt, Trigger, select};
use super::{Editor, Panel, text_of, with};
use crate::app::State;
use crate::data::Provider;
use crate::icons::{self, IconSize};
use crate::logic::copy::model_copy::PermissionMode;
use crate::logic::routines::form::{Field, RunIn, StopKind, TriggerKind, fallback_applies, first_run_at, prompt_hint};
use crate::logic::routines::words::{clock, delete_warning};
use crate::routines::list::{inline_error, page_column, page_scroll, section_label};
use crate::routines::row::routine_icon;
use crate::theme::Look;
use crate::theme::elevation::{shadow_btn, with_shadows};
use crate::theme::metrics::{CONTROL_SM, RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, TEXT_13, TEXT_22, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::chip::{Chip, ChipKind};
use crate::ui::field::{FieldLook, FieldSize};
use crate::ui::overlay::Layer;
use crate::workspace::chat::composer::catalog::{CATALOG, ModelOption, logo};

type Pick = Rc<dyn Fn(&mut State, usize, &mut Tx)>;

/// `Segmented` at its large size with a glyph before each label.
fn segmented_icons(
    look: Look,
    key: &str,
    label: &str,
    items: &[(&str, &'static Icon)],
    selected: usize,
    on_select: impl Fn(&mut State, usize, &mut Tx) + 'static,
) -> El {
    let t = look.t;
    let on_select: Pick = Rc::new(on_select);
    let mut track = row().key(key).role("radiogroup").label(label).padding(2.0).gap(2.0).radius(RADIUS_CONTROL).fill(t.field);
    for (i, (item, icon)) in items.iter().enumerate() {
        let on = i == selected;
        let ink = if on { t.ink } else { t.ink2 };
        let pick = on_select.clone();
        let mut segment = row()
            .key(format!("{key}/{i}"))
            .role("radio")
            .label(*item)
            .checked(on)
            .focusable(true)
            .h(CONTROL_SM)
            .px(12.0)
            .gap(6.0)
            .center()
            .radius(RADIUS_CONTROL - 2.0)
            .no_window_drag()
            .child(icons::glyph(icon, IconSize::S14, ink))
            .child(text(*item).font(look.ui(weight(TEXT_13, MEDIUM))).color(ink).nowrap())
            .on_press_tx(move |s: &mut State, tx: &mut Tx| pick(s, i, tx));
        segment = if on { with_shadows(segment.fill(t.surface), shadow_btn(t)) } else { segment.hover(t.hover) };
        track = track.child(segment);
    }
    row().child(track)
}

fn field_label(look: Look, words: &str) -> El {
    text(words.to_string()).font(look.ui(weight(TEXT_12, MEDIUM))).color(look.t.ink2)
}

fn header(editor: &Editor, look: Look, name_error: bool) -> El {
    let t = look.t;
    let name = text_input(&editor.texts.name, look.ui(TEXT_22))
        .key("routines/editor/name")
        .label("Name")
        .placeholder("Name this Routine", t.ink3)
        .caret(t.ink, t.accent.alpha(0.25))
        .color(t.ink)
        .grow(1.0)
        .min_w(0.0)
        .single_line()
        .on_edit(|s: &mut State| text_of(s, |t| &mut t.name));
    let name = row()
        .key("routines/editor/name-box")
        .h(40.0)
        .px(12.0)
        .grow(1.0)
        .min_w(0.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .fill(t.surface)
        .border(1.0, if name_error { t.red } else { t.line_strong })
        .child(name);
    let editing = editor.editing.is_some();
    let save = if editor.busy() {
        "Saving…"
    } else if editor.created {
        "Created"
    } else if editing {
        "Save"
    } else if editor.flow {
        "Create flow"
    } else {
        "Create Routine"
    };
    row()
        .gap(12.0)
        .center_y()
        .child(name)
        .child(
            Button::new("routines/editor/cancel", "Cancel")
                .variant(Variant::Secondary)
                .on_press(|s: &mut State, _| s.routine_cancel())
                .build(look),
        )
        .child(
            Button::new("routines/editor/save", save)
                .disabled(editor.busy() || editor.created || (!editing && !editor.ready()))
                .on_press(|s: &mut State, _| s.routine_save())
                .build(look),
        )
}

fn discard(look: Look) -> El {
    let t = look.t;
    row()
        .key("routines/editor/discard")
        .role("alertdialog")
        .label("Discard changes")
        .mt(12.0)
        .gap(12.0)
        .center_y()
        .px(16.0)
        .py(8.0)
        .radius(RADIUS_CARD)
        .border(1.0, t.line)
        .child(text("Discard your changes to this Routine?").font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink).grow(1.0).min_w(0.0))
        .child(
            Button::new("routines/editor/discard-keep", "Keep editing")
                .variant(Variant::Secondary)
                .size(Size::Sm)
                .on_press(|s: &mut State, _| with(s, |editor| editor.asking = false))
                .build(look),
        )
        .child(
            Button::new("routines/editor/discard-confirm", "Discard")
                .variant(Variant::Danger)
                .size(Size::Sm)
                .on_press(|s: &mut State, _| s.routines.editor = None)
                .build(look),
        )
}

pub fn models() -> Vec<&'static ModelOption> {
    Provider::ALL.iter().flat_map(|provider| CATALOG.iter().filter(move |model| model.provider == provider.id())).collect()
}

pub fn provider_lead(model: &ModelOption, look: Look) -> El {
    logo(model.provider, 14.0, look.t.ink2)
}

pub fn group_of(model: &ModelOption) -> Option<String> {
    Provider::from_id(model.provider).map(|provider| provider.name().to_string())
}

fn model_chip(s: &State, editor: &Editor, look: Look, layer: &mut Layer) -> El {
    let list = models();
    let mut options = vec![Opt::new("Default model")];
    options.extend(list.iter().map(|model| Opt { lead: Some(provider_lead(model, look)), group: group_of(model), ..Opt::new(model.name) }));
    let model = &editor.fields.model;
    let picked = if model.is_empty() { 0 } else { list.iter().position(|m| m.id == model).map_or(usize::MAX, |i| i + 1) };
    if picked == usize::MAX {
        options.push(Opt::new(model.clone()));
    }
    let picked = if picked == usize::MAX { options.len() - 1 } else { picked };
    select(
        s,
        look,
        "routines/editor/model",
        "Model",
        Trigger::Chip { icon: &icons::SPARKLES, invalid: false },
        options,
        picked,
        260.0,
        move |s, i, _| {
            with(s, |editor| match i.checked_sub(1).and_then(|i| list.get(i)) {
                Some(model) => {
                    editor.fields.model = model.id.to_string();
                    editor.fields.provider = Provider::from_id(model.provider);
                }
                None if i == 0 => {
                    editor.fields.model.clear();
                    editor.fields.provider = None;
                }
                None => {}
            })
        },
        layer,
    )
}

fn fallback_model(editor: &Editor) -> Option<&'static ModelOption> {
    let form = &editor.fields;
    let provider = form.fallback_provider?;
    CATALOG.iter().find(|model| model.provider == provider.id() && model.id == form.fallback_model)
}

fn fallback_chip(s: &State, editor: &Editor, look: Look, layer: &mut Layer) -> El {
    let list = models();
    let mut options =
        vec![Opt::new("Retry on another provider").note("When a Run fails on its model, it retries once on another installed provider")];
    options.extend(list.iter().map(|model| Opt {
        lead: Some(provider_lead(model, look)),
        group: group_of(model),
        ..Opt::new(format!("Retry on {}", model.name))
    }));
    let form = &editor.fields;
    let mut picked = 0;
    if !form.fallback_model.is_empty() {
        picked = match fallback_model(editor).and_then(|found| list.iter().position(|model| std::ptr::eq(*model, found))) {
            Some(i) => i + 1,
            None => {
                options.push(Opt::new(format!("Retry on {}", form.fallback_model)));
                options.len() - 1
            }
        };
    }
    select(
        s,
        look,
        "routines/editor/fallback",
        "Fallback",
        Trigger::Chip { icon: &icons::REFRESH, invalid: false },
        options,
        picked,
        300.0,
        move |s, i, _| {
            with(s, |editor| {
                let form = &mut editor.fields;
                match i.checked_sub(1).and_then(|i| list.get(i)) {
                    Some(model) => {
                        form.fallback_provider = Provider::from_id(model.provider);
                        form.fallback_model = model.id.to_string();
                        if !model.efforts.contains(&form.fallback_effort.as_str()) {
                            form.fallback_effort.clear();
                        }
                    }
                    None if i == 0 => {
                        form.fallback_provider = None;
                        form.fallback_model.clear();
                        form.fallback_effort.clear();
                    }
                    None => {}
                }
            })
        },
        layer,
    )
}

fn effort_chip(s: &State, editor: &Editor, look: Look, layer: &mut Layer) -> Option<El> {
    let form = &editor.fields;
    if form.fallback_model.is_empty() {
        return None;
    }
    let efforts: Vec<&'static str> = fallback_model(editor).map(|model| model.efforts.to_vec()).unwrap_or_default();
    if efforts.is_empty() && form.fallback_effort.is_empty() {
        return None;
    }
    let mut values = vec![String::new()];
    let mut options = vec![Opt::new("Default effort")];
    for effort in &efforts {
        let mut chars = effort.chars();
        let label = chars.next().map(|first| format!("{}{} effort", first.to_uppercase(), chars.as_str())).unwrap_or_default();
        values.push(effort.to_string());
        options.push(Opt::new(label));
    }
    if !form.fallback_effort.is_empty() && !efforts.contains(&form.fallback_effort.as_str()) {
        values.push(form.fallback_effort.clone());
        options.push(Opt::new(format!("{} effort", form.fallback_effort)));
    }
    let picked = values.iter().position(|value| *value == form.fallback_effort).unwrap_or(0);
    Some(select(
        s,
        look,
        "routines/editor/fallback-effort",
        "Fallback effort",
        Trigger::Chip { icon: &icons::REFRESH, invalid: false },
        options,
        picked,
        200.0,
        move |s, i, _| {
            let effort = values[i].clone();
            with(s, |editor| editor.fields.fallback_effort = effort);
        },
        layer,
    ))
}

fn mode_chip(s: &State, editor: &Editor, look: Look, layer: &mut Layer) -> El {
    let mut options = vec![Opt::new("Default mode")];
    options.extend(PermissionMode::ALL.iter().map(|mode| Opt::new(mode.label()).note(mode.description())));
    let picked = PermissionMode::ALL.iter().position(|mode| mode.id() == editor.fields.permission_mode).map_or(0, |i| i + 1);
    select(
        s,
        look,
        "routines/editor/mode",
        "Mode",
        Trigger::Chip { icon: &icons::SECURITY_CHECK, invalid: false },
        options,
        picked,
        320.0,
        |s, i, _| {
            with(s, |editor| {
                editor.fields.permission_mode = i.checked_sub(1).map(|i| PermissionMode::ALL[i].id().to_string()).unwrap_or_default()
            })
        },
        layer,
    )
}

fn trigger_icon(s: &State, editor: &Editor) -> &'static Icon {
    if let Some(routine) = s.routine_editing() {
        return routine_icon(routine);
    }
    match editor.fields.trigger {
        TriggerKind::Linear => &icons::TAG_01,
        TriggerKind::Webhook => &icons::WEBHOOK,
        TriggerKind::Schedule => &icons::CLOCK_01,
    }
}

fn where_icon(editor: &Editor) -> &'static Icon {
    if editor.orchestrated() {
        &icons::SPARKLES
    } else if editor.heartbeat() || editor.comment() {
        &icons::BUBBLE_CHAT
    } else if editor.fields.run_in == RunIn::Worktree {
        &icons::GIT_BRANCH
    } else {
        &icons::FOLDER_01
    }
}

fn chips(s: &State, editor: &Editor, look: Look, layer: &mut Layer) -> El {
    let zone = s.routines.zone();
    let mut line = row().key("routines/editor/chips").mt(16.0).w_full().gap(8.0).center_y().flex_wrap();
    let words = editor.trigger_text(zone);
    line = line.child(if editor.fields.trigger == TriggerKind::Schedule {
        let invalid = problem(editor, zone, &[Field::Schedule, Field::Timezone]).is_some();
        popover_chip(
            s,
            look,
            "routines/editor/schedule",
            "Schedule",
            trigger_icon(s, editor),
            &words,
            340.0,
            invalid,
            Panel::Schedule,
            |inner| schedule_panel(s, editor, look, inner),
            layer,
        )
    } else {
        Chip::new("routines/editor/trigger", words).kind(ChipKind::Static).icon(trigger_icon(s, editor)).build(look)
    });
    let invalid = problem(editor, zone, &[Field::Project, Field::RunIn, Field::Chat]).is_some();
    line = line.child(popover_chip(
        s,
        look,
        "routines/editor/where",
        "Where",
        where_icon(editor),
        &editor.where_text(),
        300.0,
        invalid,
        Panel::Where,
        |inner| where_panel(s, editor, look, inner),
        layer,
    ));
    if !editor.orchestrated() {
        line = line.child(model_chip(s, editor, look, layer));
    }
    if fallback_applies(&editor.fields) {
        line = line.child(fallback_chip(s, editor, look, layer));
        line = line.children(effort_chip(s, editor, look, layer));
    }
    line.child(mode_chip(s, editor, look, layer))
}

fn note(look: Look, key: &str, words: &str, top: f32) -> El {
    text(words.to_string()).key(key).mt(top).font(look.ui(weight(TEXT_12, REGULAR))).color(look.t.ink2).wrap()
}

fn run_note(editor: &Editor, look: Look) -> Option<El> {
    if editor.comment() {
        return Some(note(look, "routines/editor/comment-note", "Comments go into the Chat linked to the issue.", 12.0));
    }
    editor.orchestrated().then(|| {
        note(
            look,
            "routines/editor/orchestrator-note",
            "Each Run sends the prompt to Angelo as a new task. It picks the Project, role and model, as it does for your own messages.",
            12.0,
        )
    })
}

fn stop(s: &State, editor: &Editor, look: Look, layer: &mut Layer) -> El {
    let zone = s.routines.zone();
    let kinds = [StopKind::Never, StopKind::Runs, StopKind::Date];
    let options = vec![Opt::new("Never").off(editor.heartbeat()), Opt::new("After a number of Runs"), Opt::new("On a date")];
    let picked = kinds.iter().position(|kind| *kind == editor.fields.stop.kind).unwrap_or(0);
    let kind = select(
        s,
        look,
        "routines/editor/stop",
        "Stop after",
        Trigger::Field { full: false, width: Some(200.0) },
        options,
        picked,
        220.0,
        move |s, i, _| with(s, |editor| editor.set_stop(kinds[i])),
        layer,
    );
    let mut line = row().gap(8.0).center_y().child(kind);
    match editor.fields.stop.kind {
        StopKind::Runs => {
            line = line.child(
                text_field(
                    look,
                    "routines/editor/runs",
                    &editor.texts.runs,
                    |t| &mut t.runs,
                    FieldSize::Md,
                    FieldLook { label: "Runs", placeholder: "", invalid: false },
                )
                .max_w(90.0),
            );
        }
        StopKind::Date => {
            line = line.child(
                text_field(
                    look,
                    "routines/editor/date",
                    &editor.texts.date,
                    |t| &mut t.date,
                    FieldSize::Md,
                    FieldLook { label: "Stop date", placeholder: "YYYY-MM-DD", invalid: false },
                )
                .max_w(160.0),
            );
        }
        StopKind::Never => {}
    }
    col().mt(20.0).gap(6.0).child(field_label(look, "Stop after")).child(line).children(field_error(
        look,
        "routines/editor/stop-error",
        problem(editor, zone, &[Field::Stop]),
    ))
}

fn delete_box(s: &State, editor: &Editor, look: Look) -> Option<El> {
    let routine = s.routine_editing()?;
    let t = look.t;
    let warning = delete_warning(routine);
    let words = if editor.confirming { format!("Delete {}? {warning}", routine.name) } else { warning.to_string() };
    let mut line = row()
        .key("routines/editor/delete")
        .mt(32.0)
        .min_h(48.0)
        .gap(12.0)
        .center_y()
        .px(16.0)
        .py(8.0)
        .radius(RADIUS_CARD)
        .border(1.0, t.line)
        .child(text(words).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).grow(1.0).min_w(0.0).wrap());
    line = if editor.confirming {
        line.child(
            Button::new("routines/editor/delete-cancel", "Cancel")
                .variant(Variant::Secondary)
                .size(Size::Sm)
                .on_press(|s: &mut State, _| with(s, |editor| editor.confirming = false))
                .build(look),
        )
        .child(
            Button::new("routines/editor/delete-confirm", "Delete")
                .variant(Variant::Danger)
                .size(Size::Sm)
                .on_press(|s: &mut State, _| s.routine_editor_delete())
                .build(look),
        )
    } else {
        line.child(
            Button::new("routines/editor/delete-start", "Delete Routine")
                .variant(Variant::DangerGhost)
                .size(Size::Sm)
                .icon(&icons::DELETE_02)
                .on_press(|s: &mut State, _| {
                    with(s, |editor| {
                        editor.confirming = true;
                        editor.delete_error = None;
                    })
                })
                .build(look),
        )
    };
    Some(line)
}

fn prompt_section(s: &State, editor: &Editor, look: Look, layer: &mut Layer) -> El {
    let zone = s.routines.zone();
    let error = problem(editor, zone, &[Field::Prompt]);
    col()
        .key("routines/editor/prompt-section")
        .mt(24.0)
        .gap(6.0)
        .child(field_label(look, "Prompt"))
        .child(super::prompt::view(editor, look, error.is_some(), layer))
        .child(
            text(prompt_hint(editor.fields.trigger))
                .key("routines/editor/prompt-hint")
                .font(look.ui(weight(TEXT_12, REGULAR)))
                .color(look.t.ink3)
                .wrap(),
        )
        .children(field_error(look, "routines/editor/prompt-error", error))
}

fn runs_placeholder(s: &State, editor: &Editor, look: Look) -> El {
    let zone = s.routines.zone();
    let mut words = "Runs show here once the Routine is created.".to_string();
    if editor.fields.trigger == TriggerKind::Schedule
        && let Some(first) = first_run_at(&editor.form(zone), editor.opened_at, zone)
    {
        words.push_str(&format!(" The first one starts at {}.", clock(first, zone)));
    }
    col()
        .key("routines/editor/runs-placeholder")
        .mt(32.0)
        .gap(6.0)
        .child(section_label(look, "Runs"))
        .child(text(words).font(look.ui(weight(TEXT_12, REGULAR))).color(look.t.ink3).wrap())
}

fn kind_pickers(editor: &Editor, look: Look, zone: &dyn crate::logic::usage::time::Zone) -> Vec<El> {
    let runs = segmented_icons(
        look,
        "routines/editor/kind",
        "Runs",
        &[("Single prompt", &icons::TEXT), ("Flow", &icons::SPLIT)],
        usize::from(editor.flow),
        |s, i, _| {
            let now = s.routines.now();
            with(s, |editor| editor.set_flow(i == 1, now));
        },
    );
    let triggers = [TriggerKind::Schedule, TriggerKind::Linear, TriggerKind::Webhook];
    let starts = segmented_icons(
        look,
        "routines/editor/starts",
        "Starts",
        &[("On a schedule", &icons::CLOCK_01), ("Linear event", &icons::TAG_01), ("Webhook", &icons::WEBHOOK)],
        triggers.iter().position(|trigger| *trigger == editor.fields.trigger).unwrap_or(0),
        move |s, i, _| {
            with(s, |editor| editor.set_trigger(triggers[i]));
            s.routine_editor_landed();
        },
    );
    vec![
        col().mt(20.0).gap(6.0).child(field_label(look, "Runs")).child(runs),
        col().mt(16.0).gap(6.0).child(field_label(look, "Starts")).child(starts).children(field_error(
            look,
            "routines/editor/trigger-error",
            problem(editor, zone, &[Field::Trigger]),
        )),
    ]
}

pub fn view(s: &State, editor: &Editor, look: Look, layer: &mut Layer) -> El {
    page_scroll(look, "routines/editor-scroll", form(s, editor, look, layer, false))
}

/// The form; `embedded` is a flow page's Settings tab, where the page scrolls it and gives it no padding.
pub fn form(s: &State, editor: &Editor, look: Look, layer: &mut Layer, embedded: bool) -> El {
    let zone = s.routines.zone();
    let editing = editor.editing.is_some();
    let name_error = problem(editor, zone, &[Field::Name]);
    let column =
        if embedded { col().key("routines/editor").w_full().max_w(680.0).pb(40.0) } else { page_column("routines/editor", 680.0, false) };
    let mut form = column
        .role("form")
        .label(if editing { "Edit Routine" } else { "New Routine" })
        .child(header(editor, look, name_error.is_some()))
        .children(field_error(look, "routines/editor/name-error", name_error))
        .children(editor.asking.then(|| discard(look)))
        .children(s.routines.error.as_deref().map(|error| inline_error(look, "routines/editor/page-error", error).mt(12.0)))
        .children(editor.top_error.as_deref().map(|error| inline_error(look, "routines/editor/top-error", error).mt(12.0)));
    if !editing {
        form = form.children(kind_pickers(editor, look, zone));
    }
    form = form.child(chips(s, editor, look, layer)).child(
        col()
            .mt(6.0)
            .gap(4.0)
            .children(field_error(look, "routines/editor/schedule-chip-error", problem(editor, zone, &[Field::Schedule, Field::Timezone])))
            .children(field_error(
                look,
                "routines/editor/where-chip-error",
                problem(editor, zone, &[Field::Project, Field::RunIn, Field::Chat]),
            )),
    );
    match editor.fields.trigger {
        TriggerKind::Linear => form = form.child(col().mt(12.0).child(linear_rows(s, editor, look, layer))),
        TriggerKind::Webhook => form = form.child(col().mt(12.0).child(webhook_rows(s, editor, look))),
        TriggerKind::Schedule => {}
    }
    form = form.children(run_note(editor, look));
    if editor.flow && !editing {
        form = form.child(note(
            look,
            "routines/editor/flow-note",
            "You add the steps after you create it: agents, conditions, approvals, waits and actions. A flow stays off until you publish it.",
            24.0,
        ));
    }
    if !editor.flow {
        form = form.child(prompt_section(s, editor, look, layer));
    }
    form = form.child(stop(s, editor, look, layer)).children(delete_box(s, editor, look)).children(field_error(
        look,
        "routines/editor/delete-error",
        editor.delete_error.clone(),
    ));
    if !editing && !editor.flow {
        form = form.child(runs_placeholder(s, editor, look));
    }
    form
}
