//! The agent step's form (`AgentStepFields`): its model, effort, permissions, Chat and retries, and the output fields
//! later steps read.

use rune::{El, col, row, text};

use super::canvas::field_icon;
use super::fields::{forget, shown, text_mut};
use super::inspector::{agent_of, change, field_text, labeled, line, name_field, pick, reads, small};
use crate::app::State;
use crate::data::Provider;
use crate::data::routines::{AgentStep, ChatUse, FieldType, FlowField, FlowStep, OnInvalid};
use crate::icons::{self, IconSize};
use crate::logic::copy::model_copy::PermissionMode;
use crate::logic::routines::ops::{MAX_FIELDS, MAX_RETRIES, Readable, is_field_name, used_by};
use crate::routines::editor::pick::Opt;
use crate::routines::editor::view::{group_of, models, provider_lead};
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CHIP, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_11, TEXT_12, weight};
use crate::ui::field::{FieldLook, FieldSize, field};
use crate::ui::overlay::Layer;

fn retry_words(n: u32) -> String {
    match n {
        0 => "Stop at once".into(),
        1 => "Retry once, then stop".into(),
        2 => "Retry twice, then stop".into(),
        n => format!("Retry {n} times, then stop"),
    }
}

fn capitalized(word: &str) -> String {
    let mut chars = word.chars();
    chars.next().map_or(String::new(), |first| first.to_uppercase().chain(chars).collect())
}

fn model_rows(s: &State, look: Look, step: &AgentStep, layer: &mut Layer) -> Vec<El> {
    let list = models();
    let mut options = vec![Opt::new("The flow's model")];
    options.extend(list.iter().map(|model| Opt { lead: Some(provider_lead(model, look)), group: group_of(model), ..Opt::new(model.name) }));
    let found =
        step.model.as_deref().and_then(|id| list.iter().position(|m| m.id == id && step.provider.is_none_or(|p| p.id() == m.provider)));
    let picked = match (&step.model, found) {
        (None, _) => 0,
        (Some(_), Some(i)) => i + 1,
        (Some(id), None) => {
            options.push(Opt::new(id.clone()));
            options.len() - 1
        }
    };
    let chosen = list.clone();
    let mut rows = vec![line(
        look,
        "Model",
        pick(
            s,
            look,
            "model",
            "Model",
            options,
            picked,
            280.0,
            move |s, i| {
                change(s, |step| {
                    let Some(agent) = agent_of(step) else { return };
                    match i.checked_sub(1).and_then(|i| chosen.get(i)) {
                        Some(model) => {
                            agent.provider = Provider::from_id(model.provider);
                            agent.model = Some(model.id.to_string());
                            if agent.effort.as_deref().is_some_and(|effort| !model.efforts.contains(&effort)) {
                                agent.effort = None;
                            }
                        }
                        None if i == 0 => {
                            agent.provider = None;
                            agent.model = None;
                            agent.effort = None;
                        }
                        None => {}
                    }
                })
            },
            layer,
        ),
    )];
    let efforts: Vec<&'static str> = found.map(|i| list[i].efforts.to_vec()).unwrap_or_default();
    if !efforts.is_empty() || step.effort.is_some() {
        let mut choices: Vec<String> = efforts.iter().map(|e| (*e).to_string()).collect();
        let mut options = vec![Opt::new("Default effort")];
        options.extend(efforts.iter().map(|effort| Opt::new(format!("{} effort", capitalized(effort)))));
        if let Some(effort) = step.effort.as_ref().filter(|effort| !efforts.contains(&effort.as_str())) {
            options.push(Opt::new(format!("{effort} effort")));
            choices.push(effort.clone());
        }
        let picked = step.effort.as_ref().and_then(|effort| choices.iter().position(|c| c == effort)).map_or(0, |i| i + 1);
        rows.push(line(
            look,
            "Effort",
            pick(
                s,
                look,
                "effort",
                "Effort",
                options,
                picked,
                200.0,
                move |s, i| {
                    let effort = i.checked_sub(1).and_then(|i| choices.get(i).cloned());
                    change(s, |step| {
                        if let Some(agent) = agent_of(step) {
                            agent.effort = effort;
                        }
                    })
                },
                layer,
            ),
        ));
    }
    let mut modes = vec![Opt::new("The flow's mode")];
    modes.extend(PermissionMode::ALL.iter().map(|mode| Opt::new(mode.label()).note(mode.description())));
    let picked =
        step.permission_mode.as_deref().and_then(|id| PermissionMode::ALL.iter().position(|mode| mode.id() == id)).map_or(0, |i| i + 1);
    rows.push(line(
        look,
        "Permissions",
        pick(
            s,
            look,
            "mode",
            "Permissions",
            modes,
            picked,
            300.0,
            |s, i| {
                change(s, |step| {
                    if let Some(agent) = agent_of(step) {
                        agent.permission_mode = i.checked_sub(1).map(|i| PermissionMode::ALL[i].id().to_string());
                    }
                })
            },
            layer,
        ),
    ));
    let chats = vec![
        Opt::new("Run Chat").note("The Chat the Run's first agent step made"),
        Opt::new("Its own Chat").note("A new Chat in the same Worktree"),
    ];
    rows.push(line(
        look,
        "Chat",
        pick(
            s,
            look,
            "chat",
            "Chat",
            chats,
            usize::from(step.chat == ChatUse::Own),
            280.0,
            |s, i| {
                change(s, |step| {
                    if let Some(agent) = agent_of(step) {
                        agent.chat = if i == 1 { ChatUse::Own } else { ChatUse::Run };
                    }
                })
            },
            layer,
        ),
    ));
    let retries = (0..=MAX_RETRIES).map(|n| Opt::new(retry_words(n))).collect();
    rows.push(line(
        look,
        "If it fails",
        pick(
            s,
            look,
            "retries",
            "If it fails",
            retries,
            step.retries as usize,
            220.0,
            |s, i| {
                change(s, |step| {
                    if let Some(agent) = agent_of(step) {
                        agent.retries = i as u32;
                    }
                })
            },
            layer,
        ),
    ));
    rows
}

fn output(s: &State, look: Look, step: &FlowStep, agent: &AgentStep, layer: &mut Layer) -> El {
    let t = look.t;
    let steps = &s.routines.flow.steps;
    let add = (agent.output.len() < MAX_FIELDS).then(|| {
        row()
            .key("flow/inspector/add-field")
            .role("button")
            .label("Add field")
            .h(24.0)
            .px(6.0)
            .gap(4.0)
            .center_y()
            .radius(RADIUS_CHIP)
            .hover(t.accent_tint)
            .no_window_drag()
            .focusable(true)
            .on_press(|s: &mut State| {
                change(s, |step| {
                    let Some(agent) = agent_of(step) else { return };
                    let mut n = agent.output.len() + 1;
                    while agent.output.iter().any(|field| field.name == format!("field{n}")) {
                        n += 1;
                    }
                    agent.output.push(FlowField::new(format!("field{n}"), FieldType::Text));
                })
            })
            .child(icons::glyph(&icons::PLUS_SIGN, IconSize::S12, t.accent_ink))
            .child(text("Add field").font(look.ui(weight(TEXT_12, MEDIUM))).color(t.accent_ink).nowrap())
    });
    if agent.output.is_empty() {
        return labeled(look, "Output", add, small(look, "No fields. Add one for later steps to read what this agent decides."));
    }
    let mut list = col().key("flow/output-fields").w_full().radius(RADIUS_CONTROL).border(1.0, t.line);
    for (i, out) in agent.output.iter().enumerate() {
        let name_key = format!("field/{i}");
        let choices_key = format!("choices/{i}");
        let typed = shown(s, step, &name_key).text.clone();
        let readers = used_by(steps, &format!("{}.{}", step.id, out.name));
        let bad_name = !is_field_name(&typed);
        let few = out.ty == FieldType::Choice && out.choices.iter().filter(|c| !c.trim().is_empty()).count() < 2;
        let types = FieldType::ALL.iter().map(|ty| Opt::new(ty.words())).collect();
        let picked = FieldType::ALL.iter().position(|ty| *ty == out.ty).unwrap_or(0);
        let head = row()
            .gap(8.0)
            .center_y()
            .child(icons::glyph(field_icon(out.ty), IconSize::S14, t.ink3))
            .child(
                field(
                    look,
                    &format!("flow/inspector/{name_key}"),
                    &shown(s, step, &name_key),
                    FieldSize::Sm,
                    FieldLook { label: "Field name", placeholder: "", invalid: bad_name },
                    move |s: &mut State| text_mut(s, &name_key),
                )
                .grow(1.0)
                .min_w(0.0),
            )
            .child(pick(
                s,
                look,
                &format!("type/{i}"),
                "Field type",
                types,
                picked,
                160.0,
                move |s, chosen| {
                    let ty = FieldType::ALL[chosen];
                    forget(s, &format!("choices/{i}"));
                    change(s, |step| {
                        if let Some(field) = agent_of(step).and_then(|agent| agent.output.get_mut(i)) {
                            field.ty = ty;
                            field.choices = if ty == FieldType::Choice && field.choices.is_empty() {
                                vec![String::new(), String::new()]
                            } else if ty == FieldType::Choice {
                                field.choices.clone()
                            } else {
                                Vec::new()
                            };
                        }
                    })
                },
                layer,
            ))
            .child(
                text(if readers > 0 { format!("used by {readers}") } else { "unused".into() })
                    .font(look.ui(weight(TEXT_11, REGULAR)))
                    .color(if readers > 0 { t.accent_ink } else { t.ink3 })
                    .w(56.0)
                    .nowrap(),
            )
            .child(
                row()
                    .key(format!("flow/inspector/remove/{i}"))
                    .role("button")
                    .label(format!("Remove {}", out.name))
                    .size(24.0, 24.0)
                    .center()
                    .radius(RADIUS_CONTROL)
                    .hover(t.hover)
                    .no_window_drag()
                    .on_press(move |s: &mut State| {
                        forget(s, "field/");
                        forget(s, "choices/");
                        change(s, |step| {
                            if let Some(agent) = agent_of(step) {
                                agent.output.remove(i);
                            }
                        })
                    })
                    .child(icons::glyph(&icons::CANCEL_01, IconSize::S12, t.ink3)),
            );
        let mut entry = col().key(format!("flow/output-field/{}", out.name)).gap(6.0).px(8.0).py(8.0).child(head);
        if out.ty == FieldType::Choice {
            entry = entry.child(field(
                look,
                &format!("flow/inspector/{choices_key}"),
                &shown(s, step, &choices_key),
                FieldSize::Sm,
                FieldLook { label: "Choices", placeholder: "small, medium, large", invalid: few },
                move |s: &mut State| text_mut(s, &choices_key),
            ));
        }
        let error = if bad_name {
            Some("Letters, digits and _, starting with a letter")
        } else if few {
            Some("Give at least two choices, separated by commas")
        } else {
            None
        };
        entry = entry.children(error.map(|words| text(words).font(look.ui(weight(TEXT_11, REGULAR))).color(t.red_ink)));
        if i > 0 {
            entry = entry.border_sides([1.0, 0.0, 0.0, 0.0], t.line);
        }
        list = list.child(entry);
    }
    labeled(look, "Output", add, list)
}

pub fn agent_body(s: &State, look: Look, step: &FlowStep, fields: &[Readable], layer: &mut Layer) -> Vec<El> {
    let Some(agent) = step.as_agent() else { return Vec::new() };
    let prompt_blank = shown(s, step, "prompt").text.trim().is_empty();
    let invalid = vec![Opt::new("Ask the agent once, then stop"), Opt::new("Stop")];
    let on_invalid = pick(
        s,
        look,
        "on-invalid",
        "If output is invalid",
        invalid,
        usize::from(agent.on_invalid == OnInvalid::Stop),
        260.0,
        |s, i| {
            change(s, |step| {
                if let Some(agent) = agent_of(step) {
                    agent.on_invalid = if i == 1 { OnInvalid::Stop } else { OnInvalid::AskOnce };
                }
            })
        },
        layer,
    );
    let mut body = vec![
        name_field(s, look, step),
        field_text(s, look, step, "prompt", "Prompt", 5.0, "What should the agent do?", prompt_blank, fields, layer),
    ];
    body.extend(reads(look, step, fields));
    body.push(col().w_full().children(model_rows(s, look, agent, layer)));
    body.push(output(s, look, step, agent, layer));
    body.push(line(look, "If output is invalid", on_invalid));
    body
}
