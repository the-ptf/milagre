//! The Skills page's two views: every skill, grouped by scope, and one skill with its SKILL.md.

use rune::{El, Tx, col, row, text};

use super::{
    EMPTY, INTRO, Model, NO_EDITOR, NO_PROJECT, PROVIDERS, SCOPES, Skill, local, others, provider_label, scope_label, shorten_home,
    skill_body,
};
use crate::app::State;
use crate::settings::browser::parts::{empty_compact, inline_error, list, mono, pill, section_label};
use crate::settings::editors::pick;
use crate::settings::rows::{page_title, select_w};
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CARD;
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_11, TEXT_12, TEXT_13, TEXT_15, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::field::{FieldLook, FieldSize, field};
use crate::ui::overlay::Layer;

const FILTER_WIDTH: f32 = 160.0;

fn secondary(key: impl Into<String>, label: impl Into<String>) -> Button {
    Button::new(key, label).variant(Variant::Secondary).size(Size::Sm)
}

fn skill_row(look: Look, i: usize, skill: &Skill, hidden: usize) -> El {
    let t = look.t;
    let path = skill.path.clone();
    let head = row()
        .gap(8.0)
        .center_y()
        .min_w(0.0)
        .child(text(format!("/{}", skill.name)).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).min_w(0.0).truncate())
        .child(pill(look, &provider_label(&skill.provider)))
        .children((hidden > 0).then(|| text(others(hidden)).font(look.ui(weight(TEXT_11, REGULAR))).color(t.orange_ink).nowrap()));
    col()
        .key(format!("settings/skills/skill/{i}"))
        .role("button")
        .label(format!("/{}", skill.name))
        .focusable(true)
        .no_window_drag()
        .w_full()
        .px(16.0)
        .py(8.0)
        .gap(2.0)
        .hover(t.hover)
        .on_press(move |s: &mut State| s.skills_open(&path))
        .child(head)
        .child(text(&skill.description).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).w_full().truncate())
        .children(
            (!skill.path.is_empty()).then(|| text(shorten_home(&skill.path)).font(mono(look, 11.0)).color(t.ink3).w_full().truncate()),
        )
}

fn filters(look: Look, s: &State, model: &Model, layer: &mut Layer) -> El {
    let search = FieldLook { label: "Search skills", placeholder: "Search skills", invalid: false };
    let scopes: Vec<&str> = std::iter::once("All scopes").chain(SCOPES.iter().map(|(_, label)| *label)).collect();
    let sources: Vec<&str> = std::iter::once("All sources").chain(PROVIDERS.iter().map(|(_, label)| *label)).collect();
    row()
        .w_full()
        .gap(8.0)
        .center_y()
        .child(
            field(look, "settings/skills/search", &model.query, FieldSize::Md, search, |s: &mut State| &mut s.settings.pages.skills.query)
                .grow(1.0)
                .min_w(0.0),
        )
        .child(select_w(look, s, "settings/skills/scope", "Scope", &scopes, model.scope, FILTER_WIDTH, layer, |s, i, _| {
            s.settings.pages.skills.scope = i;
        }))
        .child(select_w(look, s, "settings/skills/source", "Source", &sources, model.provider, FILTER_WIDTH, layer, |s, i, _| {
            s.settings.pages.skills.provider = i;
        }))
}

fn catalog(look: Look, s: &State, model: &Model, layer: &mut Layer) -> El {
    let t = look.t;
    let loading = s.settings_loading(super::LIST);
    let reload = secondary("settings/skills/reload", if loading { "Reloading…" } else { "Reload" })
        .disabled(loading)
        .on_press(|s: &mut State, _: &mut Tx| super::load(s))
        .build(look);
    let intro = row()
        .w_full()
        .gap(24.0)
        .justify_between()
        .child(text(INTRO).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink3).max_w(430.0).wrap())
        .child(reload);
    let mut body = col().w_full().mt(24.0).gap(20.0).key("settings/skills/list").child(intro).child(filters(look, s, model, layer));
    let groups = model.groups();
    let mut at = 0;
    for (scope, label, skills) in &groups {
        let rows = skills
            .iter()
            .map(|skill| {
                at += 1;
                skill_row(look, at - 1, skill, model.hidden_by(skill).len())
            })
            .collect();
        body = body.child(
            col()
                .key(format!("settings/skills/group/{scope}"))
                .w_full()
                .child(section_label(look, &format!("{label} · {}", skills.len())))
                .child(list(look, rows)),
        );
    }
    if groups.is_empty() && !loading {
        body = body.child(empty_compact(look, "settings/skills/empty", EMPTY));
    }
    if !model.warnings.is_empty() {
        let rows = model
            .warnings
            .iter()
            .map(|w| text(shorten_home(w)).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).w_full().wrap().px(16.0).py(8.0))
            .collect();
        body = body.child(
            col()
                .key("settings/skills/warnings")
                .w_full()
                .child(section_label(look, &format!("Warnings · {}", model.warnings.len())))
                .child(list(look, rows)),
        );
    }
    body
}

fn actions(look: Look, s: &State, model: &Model, skill: &Skill) -> El {
    let mut buttons = row().gap(8.0).flex_wrap();
    if !skill.path.is_empty() && local(model) {
        let editor = pick(&s.settings.editors, &s.settings.store.editor);
        let file = skill.path.clone();
        buttons = buttons.child(match editor {
            Some(editor) => secondary("settings/skills/open", format!("Open in {}", editor.name))
                .on_press(move |s: &mut State, _: &mut Tx| s.skills_open_in_editor(&file))
                .build(look),
            None => secondary("settings/skills/open", "Open in editor").disabled(true).build(look).description(NO_EDITOR),
        });
        let file = skill.path.clone();
        buttons = buttons.child(
            secondary("settings/skills/reveal", "Show in Finder")
                .on_press(move |s: &mut State, _: &mut Tx| s.skills_reveal(&file))
                .build(look),
        );
    }
    let copied = model.copied;
    let name = skill.name.clone();
    let copy_label = if copied { "Copied".to_string() } else { format!("Copy /{}", skill.name) };
    buttons.child(
        secondary("settings/skills/copy", copy_label).on_press(move |s: &mut State, tx: &mut Tx| s.skills_copy(&name, tx)).build(look),
    )
}

fn card(look: Look) -> El {
    let t = look.t;
    col().w_full().radius(RADIUS_CARD).border(1.0, t.line).fill(t.surface)
}

fn detail(look: Look, s: &State, model: &Model, skill: &Skill) -> El {
    let t = look.t;
    let head = row()
        .gap(8.0)
        .center_y()
        .min_w(0.0)
        .child(
            text(format!("/{}", skill.name))
                .font(look.ui(weight(TEXT_15, SEMIBOLD)))
                .color(t.ink)
                .min_w(0.0)
                .truncate()
                .role("heading")
                .level(2),
        )
        .child(pill(look, &provider_label(&skill.provider)))
        .child(pill(look, scope_label(&skill.scope)));
    let summary = card(look)
        .key("settings/skills/detail")
        .padding(16.0)
        .gap(12.0)
        .child(head)
        .child(text(&skill.description).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2).w_full().wrap())
        .children(
            (!skill.path.is_empty()).then(|| text(shorten_home(&skill.path)).font(mono(look, 11.0)).color(t.ink3).w_full().wrap_anywhere()),
        )
        .child(actions(look, s, model, skill))
        .children(model.notice.as_deref().map(|notice| inline_error(look, notice, 12.0)));
    let back = secondary("settings/skills/back", "All skills").on_press(|s: &mut State, _: &mut Tx| s.skills_back()).build(look);
    let mut body = col().w_full().mt(24.0).gap(20.0).child(row().child(back)).child(summary);
    let hidden = model.hidden_by(skill);
    if !hidden.is_empty() {
        let rows = hidden
            .iter()
            .map(|item| {
                col()
                    .w_full()
                    .px(16.0)
                    .py(8.0)
                    .gap(2.0)
                    .child(
                        row()
                            .gap(8.0)
                            .center_y()
                            .child(pill(look, &provider_label(&item.provider)))
                            .child(text(scope_label(&item.scope)).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2)),
                    )
                    .child(text(shorten_home(&item.path)).font(mono(look, 11.0)).color(t.ink3).w_full().wrap_anywhere())
            })
            .collect();
        body = body.child(
            col().key("settings/skills/shadowed").w_full().child(section_label(look, &others(hidden.len()))).child(list(look, rows)),
        );
    }
    let content = match &model.content {
        None => text("Reading SKILL.md…").font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink3).role("status"),
        Some(Err(error)) => inline_error(look, &format!("Couldn't read this skill: {error}"), 13.0),
        Some(Ok(file)) => crate::markdown::pull_request_text(s, look, "settings/skills/body", &skill_body(file)),
    };
    body.child(card(look).px(20.0).py(16.0).child(content))
}

pub fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    let model = &s.settings.pages.skills;
    let page = col().w_full().child(page_title(look, "Skills"));
    if model.project.is_none() {
        return page
            .child(text(NO_PROJECT).font(look.ui(weight(TEXT_13, REGULAR))).color(look.t.ink3).mt(24.0).key("settings/skills/none"));
    }
    match model.selected() {
        Some(skill) => page.child(detail(look, s, model, skill)),
        None => page.child(catalog(look, s, model, layer)),
    }
}
