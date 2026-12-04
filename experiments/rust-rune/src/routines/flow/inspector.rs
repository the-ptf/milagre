//! The inspector beside the canvas (`FlowInspector.tsx`): the selected step's form, one per step type, and the
//! trigger's card with what it gives every step.

use rune::{El, Tx, col, row, text};
use rune_kit::{Menu, MenuItem};

use super::canvas::{field_icon, tile};
use super::fields::{forget, shown, text_mut};
use crate::app::State;
use crate::data::routines::{AgentStep, FieldType, FlowStep, Routine, StepBody, StepKind, Test, Until};
use crate::icons::{self, IconSize};
use crate::logic::routines::flow_look::{trigger_kind, trigger_title};
use crate::logic::routines::ops::{Readable, fields_before, step_reads, trigger_fields};
use crate::routines::editor::pick::{Opt, Trigger, searchable, select};
use crate::theme::Look;
use crate::theme::elevation::{shadow_card, with_shadows};
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CHIP, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_11, TEXT_12, TEXT_13, TEXT_15, weight};
use crate::ui::choice::{Check, Checkbox};
use crate::ui::field::{FieldLook, FieldSize, field, text_area};
use crate::ui::overlay::menu::menu;
use crate::ui::overlay::{Access, Layer, Spot};

const ACCESS: Access<State> = |s| &mut s.surfaces;

fn kind_words(kind: StepKind) -> &'static str {
    match kind {
        StepKind::Agent => "Agent step",
        StepKind::If => "Condition",
        StepKind::Ask => "Approval",
        StepKind::Wait => "Wait",
        StepKind::PullRequest | StepKind::LinearComment => "Action",
    }
}

/// `InspectorCard`: a step's tile, name and subtitle over its body.
pub fn card(look: Look, key: &str, kind: Option<StepKind>, title: String, subtitle: String, menu: Option<El>, body: Vec<El>) -> El {
    let t = look.t;
    let head = row()
        .gap(12.0)
        .child(tile(look, kind))
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .gap(2.0)
                .child(text(title).font(look.ui(weight(TEXT_15, SEMIBOLD))).color(t.ink).truncate().role("heading").level(3))
                .child(text(subtitle).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).wrap()),
        )
        .children(menu);
    with_shadows(
        col()
            .key(key)
            .w_full()
            .padding(16.0)
            .radius(RADIUS_CARD)
            .fill(t.surface)
            .child(head)
            .child(col().mt(16.0).gap(16.0).children(body)),
        shadow_card(t),
    )
}

/// `Row`: a label and its control, over a hairline.
pub(super) fn line(look: Look, label: &str, control: El) -> El {
    let t = look.t;
    row()
        .w_full()
        .min_h(36.0)
        .py(4.0)
        .gap(12.0)
        .center_y()
        .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
        .child(text(label.to_string()).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2).nowrap())
        .child(row().grow(1.0).min_w(0.0).justify_end().child(control))
}

/// `Labeled`: a 12 label with an optional action, over its control.
pub(super) fn labeled(look: Look, label: &str, trailing: Option<El>, control: El) -> El {
    col()
        .w_full()
        .gap(8.0)
        .child(
            row()
                .min_h(24.0)
                .gap(8.0)
                .center_y()
                .child(text(label.to_string()).font(look.ui(weight(TEXT_12, MEDIUM))).color(look.t.ink2).grow(1.0))
                .children(trailing),
        )
        .child(control)
}

pub(super) fn small(look: Look, words: &str) -> El {
    text(words.to_string()).font(look.ui(weight(TEXT_12, REGULAR))).color(look.t.ink3).w_full().wrap()
}

/// Changes the selected step.
pub(super) fn change(s: &mut State, f: impl FnOnce(&mut FlowStep)) {
    if let Some(mut step) = s.flow_selected_step().cloned() {
        f(&mut step);
        s.flow_replace(step);
    }
}

pub(super) fn agent_of(step: &mut FlowStep) -> Option<&mut AgentStep> {
    match &mut step.body {
        StepBody::Agent(agent) => Some(agent),
        _ => None,
    }
}

/// The most readable fields an If's Field select lists before it takes a search field (`fields.length > 8`).
pub const SEARCH_FIELDS: usize = 8;

#[allow(clippy::too_many_arguments)]
pub(super) fn pick(
    s: &State,
    look: Look,
    key: &str,
    label: &str,
    options: Vec<Opt>,
    picked: usize,
    width: f32,
    on: impl Fn(&mut State, usize) + 'static,
    layer: &mut Layer,
) -> El {
    select(
        s,
        look,
        &format!("flow/inspector/{key}"),
        label,
        Trigger::Text,
        options,
        picked,
        width,
        move |s: &mut State, i, _: &mut Tx| on(s, i),
        layer,
    )
}

#[allow(clippy::too_many_arguments)]
fn one_line(
    s: &State,
    look: Look,
    step: &FlowStep,
    name: &'static str,
    label: &str,
    placeholder: &str,
    width: Option<f32>,
    invalid: bool,
) -> El {
    let e = field(
        look,
        &format!("flow/inspector/{name}"),
        &shown(s, step, name),
        FieldSize::Md,
        FieldLook { label, placeholder, invalid },
        move |s: &mut State| text_mut(s, name),
    );
    match width {
        Some(width) => e.w(width),
        None => e.w_full(),
    }
}

/// Puts `{{reference}}` where the caret is in the text field `name`.
fn insert(s: &mut State, name: &str, reference: &str) {
    let edit = text_mut(s, name);
    let at = edit.focus.min(edit.text.len());
    let next = format!("{}{{{{{reference}}}}}{}", &edit.text[..at], &edit.text[at..]);
    let mut replaced = rune::TextEdit::new(next);
    replaced.anchor = at + reference.len() + 4;
    replaced.focus = replaced.anchor;
    *edit = replaced;
}

fn insert_field(s: &State, look: Look, name: &'static str, fields: &[Readable], layer: &mut Layer) -> El {
    let t = look.t;
    let key = format!("flow/inspector/{name}/insert");
    let spot = Spot::of(&s.surfaces, &key, "Insert field");
    let off = fields.is_empty();
    let mut trigger = row()
        .key(key.clone())
        .role("button")
        .label("Insert field")
        .h(24.0)
        .px(6.0)
        .gap(4.0)
        .center_y()
        .radius(RADIUS_CHIP)
        .no_window_drag()
        .child(icons::glyph(&icons::PLUS_SIGN, IconSize::S12, t.accent_ink))
        .child(text("Insert field").font(look.ui(weight(TEXT_12, MEDIUM))).color(t.accent_ink).nowrap());
    if off {
        return trigger.opacity(0.4);
    }
    trigger = trigger.hover(t.accent_tint);
    let (fields, key) = (fields.to_vec(), key.clone());
    let rows = move |mut m: Menu| {
        m = m.min_width(300.0);
        let mut group = String::new();
        for field in fields {
            if field.step_name != group {
                m = m.group_label(field.step_name.clone());
                group = field.step_name.clone();
            }
            let reference = field.ref_.clone();
            m = m.item(
                MenuItem::new(field.label.clone())
                    .key(format!("{key}/{}", field.ref_))
                    .lead(icons::glyph(field_icon(field.ty), IconSize::S14, t.ink3))
                    .shortcut(field.ref_.clone())
                    .on_select_tx(move |s: &mut State, _: &mut Tx| {
                        s.surfaces.close();
                        insert(s, name, &reference);
                    }),
            );
        }
        m
    };
    menu(look, spot, trigger, rows, ACCESS, layer)
}

#[allow(clippy::too_many_arguments)]
pub(super) fn field_text(
    s: &State,
    look: Look,
    step: &FlowStep,
    name: &'static str,
    label: &'static str,
    rows: f32,
    placeholder: &'static str,
    invalid: bool,
    fields: &[Readable],
    layer: &mut Layer,
) -> El {
    let area = text_area(
        look,
        &format!("flow/inspector/{name}"),
        &shown(s, step, name),
        rows * 20.0 + 16.0,
        FieldLook { label, placeholder, invalid },
        move |s: &mut State| text_mut(s, name),
    );
    labeled(look, label, Some(insert_field(s, look, name, fields, layer)), area)
}

pub(super) fn name_field(s: &State, look: Look, step: &FlowStep) -> El {
    labeled(look, "Name", None, one_line(s, look, step, "name", "Step name", "", None, false))
}

pub(super) fn reads(look: Look, step: &FlowStep, fields: &[Readable]) -> Option<El> {
    let t = look.t;
    let refs = step_reads(step);
    if refs.is_empty() {
        return None;
    }
    let chips =
        refs.iter().map(|reference| {
            let ok = fields.iter().any(|field| field.ref_ == *reference);
            let (fill, ink) = if ok { (t.purple_tint, t.purple_ink) } else { (t.red_tint, t.red_ink) };
            row().key(format!("flow/read/{reference}")).h(24.0).px(8.0).center_y().radius(RADIUS_CHIP).fill(fill).child(
                text(reference.trim_start_matches("trigger.").to_string()).font(look.ui(weight(TEXT_12, REGULAR))).color(ink).nowrap(),
            )
        });
    Some(labeled(look, "Reads", None, row().key("flow/reads").gap(6.0).flex_wrap().children(chips)))
}

fn if_body(s: &State, look: Look, step: &FlowStep, fields: &[Readable], layer: &mut Layer) -> Vec<El> {
    let Some(branching) = step.as_if() else { return Vec::new() };
    let mut refs: Vec<String> = fields.iter().map(|field| field.ref_.clone()).collect();
    let mut options: Vec<Opt> =
        fields.iter().map(|field| Opt { group: Some(field.step_name.clone()), ..Opt::new(field.label.clone()) }).collect();
    if !branching.field.is_empty() && !refs.contains(&branching.field) {
        options.insert(0, Opt::new(format!("{} (not readable here)", branching.field)));
        refs.insert(0, branching.field.clone());
    }
    if branching.field.is_empty() {
        options.insert(0, Opt::new("Choose a field").off(true));
        refs.insert(0, String::new());
    }
    let picked = refs.iter().position(|r| *r == branching.field).unwrap_or(0);
    let choose = refs.clone();
    let on = move |s: &mut State, i: usize, _: &mut Tx| {
        let next = choose[i].clone();
        forget(s, "value");
        change(s, |step| {
            if let StepBody::If(branching) = &mut step.body {
                branching.field = next;
                branching.value = Some(String::new());
            }
        })
    };
    let choose_field = if fields.len() > SEARCH_FIELDS { searchable } else { select };
    let field = choose_field(s, look, "flow/inspector/field", "Field", Trigger::Text, options, picked, 280.0, on, layer);
    let mut rows = vec![line(look, "Field", field)];
    let tests = Test::ALL.iter().map(|test| Opt::new(test.words())).collect();
    let picked = Test::ALL.iter().position(|test| *test == branching.test).unwrap_or(0);
    rows.push(line(
        look,
        "Test",
        pick(
            s,
            look,
            "test",
            "Test",
            tests,
            picked,
            160.0,
            |s, i| {
                change(s, |step| {
                    if let StepBody::If(branching) = &mut step.body {
                        branching.test = Test::ALL[i];
                    }
                })
            },
            layer,
        ),
    ));
    if branching.test != Test::IsSet {
        let field = fields.iter().find(|field| field.ref_ == branching.field);
        let mut values: Option<Vec<(String, String)>> = match field.map(|field| field.ty) {
            Some(FieldType::Choice) if field.is_some_and(|f| !f.choices.is_empty()) => {
                field.map(|f| f.choices.iter().map(|c| (c.clone(), c.clone())).collect())
            }
            Some(FieldType::YesNo) => Some(vec![("true".into(), "yes".into()), ("false".into(), "no".into())]),
            _ => None,
        };
        let value = branching.value.clone().unwrap_or_default();
        if let Some(values) = values.as_mut() {
            if !value.is_empty() && !values.iter().any(|(v, _)| *v == value) {
                values.insert(0, (value.clone(), value.clone()));
            }
            if value.is_empty() {
                values.insert(0, (String::new(), "Choose a value".into()));
            }
        }
        let control = match values.filter(|_| branching.test != Test::Contains) {
            Some(values) => {
                let picked = values.iter().position(|(v, _)| *v == value).unwrap_or(0);
                let options = values.iter().map(|(v, label)| Opt::new(label.clone()).off(v.is_empty())).collect();
                pick(
                    s,
                    look,
                    "value-choice",
                    "Value",
                    options,
                    picked,
                    200.0,
                    move |s, i| {
                        let next = values[i].0.clone();
                        change(s, |step| {
                            if let StepBody::If(branching) = &mut step.body {
                                branching.value = Some(next);
                            }
                        })
                    },
                    layer,
                )
            }
            None => one_line(s, look, step, "value", "Value", "", Some(192.0), false),
        };
        rows.push(line(look, "Value", control));
    }
    vec![
        name_field(s, look, step),
        col().w_full().children(rows),
        small(
            look,
            "Steps under Yes run when the test holds; steps under Otherwise run when it doesn't. Then the flow goes on after the If.",
        ),
    ]
}

fn wait_body(s: &State, look: Look, step: &FlowStep, layer: &mut Layer) -> Vec<El> {
    let StepBody::Wait(wait) = &step.body else { return Vec::new() };
    let kinds = vec![Opt::new("Some time passes"), Opt::new("The issue reaches a state"), Opt::new("The pull request is reviewed")];
    let picked = match wait.until {
        Until::Time { .. } => 0,
        Until::LinearState { .. } => 1,
        Until::PrReview => 2,
    };
    let mut rows = vec![line(
        look,
        "Until",
        pick(
            s,
            look,
            "until",
            "Until",
            kinds,
            picked,
            260.0,
            |s, i| {
                forget(s, "minutes");
                forget(s, "state");
                change(s, |step| {
                    if let StepBody::Wait(wait) = &mut step.body {
                        wait.until = match i {
                            0 => Until::Time { minutes: 60 },
                            1 => Until::LinearState { state: String::new() },
                            _ => Until::PrReview,
                        };
                    }
                })
            },
            layer,
        ),
    )];
    match wait.until {
        Until::Time { .. } => rows.push(line(look, "Minutes", one_line(s, look, step, "minutes", "Minutes", "", Some(80.0), false))),
        Until::LinearState { .. } => {
            rows.push(line(look, "State", one_line(s, look, step, "state", "State", "In Review", Some(192.0), false)))
        }
        Until::PrReview => {}
    }
    let timed = matches!(wait.until, Until::Time { .. });
    if !timed {
        rows.push(line(look, "Time limit, hours", one_line(s, look, step, "timeout", "Time limit in hours", "", Some(80.0), false)));
    }
    let mut body = vec![name_field(s, look, step), col().w_full().children(rows)];
    if !timed {
        body.push(small(look, "The step fails when the time limit passes first."));
    }
    body
}

fn pr_body(s: &State, look: Look, step: &FlowStep, fields: &[Readable], layer: &mut Layer) -> Vec<El> {
    let StepBody::PullRequest(pr) = &step.body else { return Vec::new() };
    let check = |on: bool| if on { Check::On } else { Check::Off };
    let title_blank = shown(s, step, "title").text.trim().is_empty();
    vec![
        name_field(s, look, step),
        field_text(s, look, step, "title", "Title", 2.0, "", title_blank, fields, layer),
        field_text(s, look, step, "body", "Description", 5.0, "What the pull request does", false, fields, layer),
        line(look, "Base branch", one_line(s, look, step, "base", "Base branch", "The repository's default", Some(192.0), false)),
        col()
            .gap(8.0)
            .child(
                Checkbox::new("flow/inspector/draft", "Open as draft", check(pr.draft))
                    .on_toggle(|s: &mut State, _: &mut Tx| {
                        change(s, |step| {
                            if let StepBody::PullRequest(pr) = &mut step.body {
                                pr.draft = !pr.draft;
                            }
                        })
                    })
                    .build(look),
            )
            .child(
                Checkbox::new("flow/inspector/ask-first", "Ask me first", check(pr.ask_first))
                    .on_toggle(|s: &mut State, _: &mut Tx| {
                        change(s, |step| {
                            if let StepBody::PullRequest(pr) = &mut step.body {
                                pr.ask_first = !pr.ask_first;
                            }
                        })
                    })
                    .build(look),
            ),
        small(
            look,
            "Pushes the Run's branch and opens the pull request once. It keeps a receipt, so a restart or a retry never opens a second one.",
        ),
    ]
}

fn problems_box(look: Look, problems: &[String]) -> Option<El> {
    let t = look.t;
    (!problems.is_empty()).then(|| {
        col().key("flow/inspector/problems").w_full().gap(4.0).px(12.0).py(8.0).radius(RADIUS_CONTROL).fill(t.red_tint).children(
            problems.iter().map(|problem| {
                row()
                    .gap(8.0)
                    .child(icons::glyph(&icons::ALERT_02, IconSize::S14, t.red_ink).mt(1.0))
                    .child(text(problem.clone()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.red_ink).grow(1.0).min_w(0.0).wrap())
            }),
        )
    })
}

/// `StepInspector`: the selected step's form, with its problems, its menu and what a Test run uses.
#[allow(clippy::too_many_arguments)]
pub fn step(
    s: &State,
    look: Look,
    routine: &Routine,
    step: &FlowStep,
    status: Option<&str>,
    problems: &[String],
    test_issue: Option<&str>,
    menu: El,
    layer: &mut Layer,
) -> El {
    let t = look.t;
    let fields = fields_before(&s.routines.flow.steps, Some(&step.id), trigger_kind(&routine.trigger));
    let mut body: Vec<El> = problems_box(look, problems).into_iter().collect();
    body.extend(match &step.body {
        StepBody::Agent(_) => super::agent::agent_body(s, look, step, &fields, layer),
        StepBody::If(_) => if_body(s, look, step, &fields, layer),
        StepBody::Ask(_) => vec![
            name_field(s, look, step),
            field_text(s, look, step, "message", "Message", 4.0, "What should you check before the flow goes on?", false, &fields, layer),
            line(look, "Hours to answer", one_line(s, look, step, "hours", "Hours to answer", "", Some(80.0), false)),
            small(look, "You can answer on any device. Rejecting it, or no answer in time, ends the Run."),
        ],
        StepBody::Wait(_) => wait_body(s, look, step, layer),
        StepBody::PullRequest(_) => pr_body(s, look, step, &fields, layer),
        StepBody::LinearComment(_) => {
            let blank = shown(s, step, "body").text.trim().is_empty();
            vec![
                name_field(s, look, step),
                field_text(s, look, step, "body", "Comment", 5.0, "What to post on the issue", blank, &fields, layer),
                small(look, "Posts to the Run's Linear issue once per Run."),
            ]
        }
    });
    if step.kind() == StepKind::Agent {
        let uses = test_issue.map_or("Test run uses sample or saved fields.".to_string(), |issue| {
            format!("Test run uses {issue}, the last issue this flow ran on.")
        });
        body.push(
            row()
                .key("flow/inspector/test-note")
                .w_full()
                .gap(8.0)
                .px(12.0)
                .py(8.0)
                .radius(RADIUS_CONTROL)
                .fill(t.page)
                .child(icons::glyph(&icons::TEST_TUBE_01, IconSize::S14, t.ink3).mt(1.0))
                .child(
                    text(format!("{uses} It is a dry run: agents use sample or saved fields; actions and waits do not run."))
                        .font(look.ui(weight(TEXT_12, REGULAR)))
                        .color(t.ink2)
                        .grow(1.0)
                        .min_w(0.0)
                        .wrap(),
                ),
        );
    }
    let title = if step.name.is_empty() { "Untitled step".to_string() } else { step.name.clone() };
    let words = kind_words(step.kind());
    let subtitle = status.map_or(words.to_string(), |status| format!("{words}, {status}"));
    card(look, &format!("flow/inspector/{}", step.id), Some(step.kind()), title, subtitle, Some(menu), body)
}

/// `TriggerInspector`: what starts the flow and what it gives every step.
pub fn trigger(look: Look, routine: &Routine, words: &str) -> El {
    let t = look.t;
    let gives = trigger_fields(trigger_kind(&routine.trigger));
    let mut body = Vec::new();
    if !gives.is_empty() {
        let chips = gives.iter().map(|field| {
            row()
                .key(format!("flow/field-chip/{}", field.label))
                .h(24.0)
                .max_w(140.0)
                .px(6.0)
                .gap(4.0)
                .center_y()
                .radius(RADIUS_CHIP)
                .border(1.0, t.line)
                .child(icons::glyph(field_icon(field.ty), IconSize::S12, t.ink3))
                .child(text(field.label.clone()).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink2).truncate())
        });
        body.push(labeled(look, "Gives every step", None, row().gap(6.0).flex_wrap().children(chips)));
    }
    let example = gives.first().map_or("trigger.time".to_string(), |field| field.ref_.clone());
    body.push(small(look, &format!("A step reads one as {{{{trigger.<field>}}}}, for example {{{{{example}}}}}.")));
    body.push(row().child(super::parts::outline(
        look,
        "flow/trigger-settings",
        None,
        "Change it in Settings",
        false,
        |s: &mut State, _: &mut Tx| s.flow_set_tab(super::Tab::Settings),
    )));
    card(look, "flow/inspector/trigger", None, trigger_title(&routine.trigger).to_string(), format!("Trigger, {words}"), None, body)
}
