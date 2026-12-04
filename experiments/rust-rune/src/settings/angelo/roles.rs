//! Roles and models (`OrchestratorRolesSettings.tsx`, `OrchestratorRoleModel.tsx`): each role's model and effort,
//! a way to turn it off, and its own instructions.

use rune::{El, TextEdit, Tx, col, row, text, text_input};
use rune_kit::{MenuItem, Placement};
use serde_json::{Value, json};

use super::model::save;
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::logic::copy::model_copy::effort_copy;
use crate::settings::rows::group;
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CONTROL;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, TEXT_13, weight};
use crate::ui::button::{IconButton, IconSide};
use crate::ui::overlay::menu::menu;
use crate::ui::overlay::{Layer, Spot, Surfaces};
use crate::workspace::chat::composer::catalog::{self, CATALOG, ModelOption, PROVIDERS, provider_name};

pub const FOOTER: &str = "A role with no model is off: the router never picks it.";

fn field(role: &Value, key: &str) -> Option<String> {
    role.get(key).and_then(Value::as_str).filter(|value| !value.is_empty()).map(str::to_string)
}

fn surfaces(s: &mut State) -> &mut Surfaces {
    &mut s.settings.surfaces
}

/// The models a role can pick: this computer's, or the catalog's while it reported none.
pub fn models(s: &State) -> Vec<ModelOption> {
    if s.composer.models.is_empty() { CATALOG.to_vec() } else { s.composer.models.to_vec() }
}

/// A model's name, or its id for one no list knows (`modelName`).
pub fn model_name(models: &[ModelOption], id: &str) -> String {
    models.iter().chain(CATALOG.iter()).find(|model| model.id == id).map_or_else(|| id.to_string(), |model| model.name.to_string())
}

/// The effort a newly picked model starts on: the role's when the model takes it, else the next-to-last level.
pub fn effort_after_pick(model: &ModelOption, current: Option<&str>) -> Option<&'static str> {
    let levels = model.efforts;
    current
        .and_then(|wanted| levels.iter().find(|level| **level == wanted).copied())
        .or_else(|| levels.len().checked_sub(2).and_then(|i| levels.get(i)).copied())
        .or_else(|| levels.first().copied())
}

fn update(s: &mut State, id: &str, change: impl FnOnce(&mut serde_json::Map<String, Value>)) {
    let mut roles = s.settings.pages.angelo.roles();
    if let Some(role) = roles.iter_mut().find(|role| role.get("id").and_then(Value::as_str) == Some(id)).and_then(Value::as_object_mut) {
        change(role);
    }
    save(s, json!({ "roles": roles }));
}

fn picker(look: Look, s: &State, role: &Value, layer: &mut Layer) -> El {
    let t = look.t;
    let id = field(role, "id").unwrap_or_default();
    let name = field(role, "name").unwrap_or_default();
    let list = models(s);
    let (provider, model) = (field(role, "provider"), field(role, "model"));
    let picked = provider.as_ref().zip(model.as_ref());
    let effort = field(role, "effort");
    let key = format!("settings/angelo-role/{id}/model");
    let label = format!("Model for {name}");
    let spot = Spot::of(&s.settings.surfaces, &key, &label);
    let mut trigger = row()
        .key(key.clone())
        .role("button")
        .label(label.clone())
        .expanded(spot.open)
        .h(28.0)
        .px(6.0)
        .gap(4.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .hover(t.hover)
        .no_window_drag();
    if spot.open {
        trigger = trigger.fill(t.hover);
    }
    let style = look.ui(weight(TEXT_12, MEDIUM));
    trigger = match picked {
        Some((provider, model)) => {
            let known = list.iter().find(|option| option.provider == provider.as_str() && option.id == model.as_str());
            let taken = effort.as_deref().filter(|effort| known.is_none_or(|option| option.efforts.contains(effort)));
            trigger
                .child(catalog::logo(provider, 14.0, t.ink2))
                .child(text(model_name(&list, model)).font(style).color(t.ink2).max_w(160.0).truncate())
                .children(taken.map(|effort| {
                    row()
                        .gap(4.0)
                        .child(text("·").font(style).color(t.ink3))
                        .child(text(effort_copy(effort).name).font(style).color(t.ink2))
                }))
        }
        None => trigger.child(text("Not set").font(style).color(t.ink2)),
    };
    let rows = {
        let list = list.clone();
        let (role_id, current, current_model) = (id.clone(), effort.clone(), picked.map(|(p, m)| (p.clone(), m.clone())));
        move |mut m: rune_kit::Menu| {
            m = m.placement(Placement::BottomEnd).min_width(300.0);
            for (index, provider) in PROVIDERS.iter().enumerate() {
                let options: Vec<&ModelOption> = list.iter().filter(|option| option.provider == *provider).collect();
                if options.is_empty() {
                    continue;
                }
                if index > 0 {
                    m = m.separator();
                }
                m = m.group_label(provider_name(provider));
                for option in options {
                    let on = current_model.as_ref().is_some_and(|(p, model)| p == option.provider && model == option.id);
                    let option = *option;
                    let (role_id, current) = (role_id.clone(), current.clone());
                    let item = MenuItem::new(option.name)
                        .key(format!("settings/angelo-role/{role_id}/model/{}", option.id))
                        .checked(on)
                        .lead(catalog::logo(option.provider, 14.0, t.ink2))
                        .on_select(move |s: &mut State| {
                            s.settings.surfaces.close();
                            let effort = effort_after_pick(&option, current.as_deref());
                            update(s, &role_id, |role| {
                                role.insert("provider".into(), json!(option.provider));
                                role.insert("model".into(), json!(option.id));
                                role.insert("effort".into(), json!(effort));
                            });
                        });
                    m = m.item(item);
                }
            }
            m
        }
    };
    let trigger = menu(look, spot, trigger, rows, surfaces, layer);
    let off = picked.map(|_| {
        let id = id.clone();
        IconButton::new(format!("settings/angelo-role/{id}/off"), &icons::CANCEL_01, format!("Turn off {name}"))
            .size(IconSide::S24)
            .on_press(move |s: &mut State, _: &mut Tx| {
                update(s, &id, |role| {
                    for key in ["provider", "model", "effort"] {
                        role.insert(key.into(), Value::Null);
                    }
                })
            })
            .build(look)
    });
    row().gap(2.0).center_y().child(trigger).children(off)
}

fn commit_instructions(s: &mut State, id: &str) {
    let draft = s.settings.pages.angelo.instructions.get(id).map(|edit| edit.text.trim().to_string()).unwrap_or_default();
    let roles = s.settings.pages.angelo.roles();
    let saved = roles
        .iter()
        .find(|role| role.get("id").and_then(Value::as_str) == Some(id))
        .and_then(|role| field(role, "instructions"))
        .unwrap_or_default();
    if draft != saved {
        let draft: String = draft.chars().take(4000).collect();
        update(s, id, |role| {
            role.insert("instructions".into(), if draft.is_empty() { Value::Null } else { json!(draft) });
        });
    }
}

fn instructions(look: Look, s: &State, role: &Value) -> El {
    let t = look.t;
    let id = field(role, "id").unwrap_or_default();
    let name = field(role, "name").unwrap_or_default();
    let description = field(role, "description").unwrap_or_default();
    let fallback = TextEdit::new(field(role, "instructions").unwrap_or_default());
    let edit = s.settings.pages.angelo.instructions.get(&id).unwrap_or(&fallback);
    let (edit_id, blur_id) = (id.clone(), id.clone());
    let input = text_input(edit, look.ui(weight(TEXT_13, REGULAR)))
        .key(format!("settings/angelo-role/{id}/instructions"))
        .label(format!("Instructions for {name}"))
        .placeholder(format!("You are the {name} agent. {description}"), t.ink3)
        .caret(t.ink, t.accent.alpha(0.25))
        .color(t.ink)
        .w_full()
        .on_edit(move |s: &mut State| {
            let roles = s.settings.pages.angelo.roles();
            let saved = roles
                .iter()
                .find(|role| field(role, "id").as_deref() == Some(edit_id.as_str()))
                .and_then(|role| field(role, "instructions"));
            s.settings.pages.angelo.instructions.entry(edit_id.clone()).or_insert_with(|| TextEdit::new(saved.unwrap_or_default()))
        })
        .on_focus_change(move |s: &mut State, focused, _: &mut Tx| {
            if !focused {
                commit_instructions(s, &blur_id);
            }
        });
    col().mb(6.0).mr(8.0).min_h(76.0).px(10.0).py(8.0).radius(RADIUS_CONTROL).fill(t.field).border(1.0, t.line_strong).child(input)
}

fn role_row(look: Look, s: &State, role: &Value, layer: &mut Layer) -> El {
    let t = look.t;
    let id = field(role, "id").unwrap_or_default();
    let name = field(role, "name").unwrap_or_default();
    let open = s.settings.pages.angelo.open_roles.contains(&id);
    let own = field(role, "instructions").is_some();
    let toggle_id = id.clone();
    let toggle = row()
        .key(format!("settings/angelo-role/{id}/toggle"))
        .role("button")
        .label("Instructions")
        .expanded(open)
        .focusable(true)
        .grow(1.0)
        .min_w(0.0)
        .gap(6.0)
        .center_y()
        .no_window_drag()
        .child(icons::glyph(if open { &icons::ARROW_DOWN_01 } else { &icons::ARROW_RIGHT_01 }, IconSize::S14, t.ink3))
        .child(text("Instructions").font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3))
        .child(text(if own { "Your own" } else { "Built-in" }).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2))
        .on_press(move |s: &mut State| {
            let roles = &mut s.settings.pages.angelo.open_roles;
            if !roles.remove(&toggle_id) {
                roles.insert(toggle_id.clone());
            }
        });
    let head = row()
        .min_h(36.0)
        .w_full()
        .gap(12.0)
        .center_y()
        .child(text(name).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).w(96.0))
        .child(toggle)
        .child(picker(look, s, role, layer));
    col()
        .key(format!("settings/angelo-role/{id}"))
        .w_full()
        .gap(8.0)
        .py(6.0)
        .pr(8.0)
        .pl(16.0)
        .child(head)
        .children(open.then(|| instructions(look, s, role)))
}

pub fn group_el(look: Look, s: &State, layer: &mut Layer) -> El {
    let rows = s.settings.pages.angelo.roles().iter().map(|role| role_row(look, s, role, layer)).collect();
    group(look, s, Some("Roles and models"), Some(FOOTER), rows)
}
