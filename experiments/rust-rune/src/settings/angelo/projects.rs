//! Projects and memory (`OrchestratorProjectsSettings.tsx`): the Memory row, a search over the Projects, a row per
//! Project to route to or not, and the dialog that edits a Project's hints.

use rune::{El, TextEdit, Tx, col, row, text, text_input};

use super::model::{memory_summary, save_project};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::settings::rows::{check_box, group};
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CONTROL;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::field::{FieldLook, text_area};
use crate::ui::overlay::Layer;
use crate::ui::overlay::dialog::{DialogSpec, dialog};
use crate::ui::project_tile;

pub const FOOTER: &str = "Hints tell the router what each Project is. Empty, it reads the Project's AGENTS.md, CLAUDE.md or README.";

fn memory_row(look: Look, s: &State) -> El {
    let t = look.t;
    row()
        .key("settings/angelo-memory")
        .role("button")
        .label("Memory")
        .focusable(true)
        .min_h(48.0)
        .w_full()
        .px(16.0)
        .py(8.0)
        .gap(24.0)
        .center_y()
        .justify_between()
        .hover(t.hover)
        .no_window_drag()
        .child(
            col()
                .min_w(0.0)
                .gap(2.0)
                .child(text("Memory").font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink))
                .child(text(memory_summary(&s.settings.pages.angelo.memory)).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3)),
        )
        .child(icons::glyph(&icons::ARROW_RIGHT_01, IconSize::S16, t.ink3))
        .on_press(|s: &mut State| s.settings.pages.angelo.memory_page = true)
}

fn line(look: Look, words: String) -> El {
    text(words).font(look.ui(weight(TEXT_12, REGULAR))).color(look.t.ink3).px(16.0).py(12.0).w_full().wrap()
}

fn project_row(look: Look, project: &super::model::Project) -> El {
    let t = look.t;
    let hint = project.hints.clone().or_else(|| project.default_hints.clone());
    let path = project.path.clone();
    let (included, hints) = (project.included, project.hints.clone());
    let include = row()
        .key(format!("settings/angelo-project/{}/route", project.path))
        .role("checkbox")
        .label(format!("Route to {}", project.name))
        .checked(project.included)
        .focusable(true)
        .no_window_drag()
        .child(check_box(look, project.included))
        .on_press(move |s: &mut State| save_project(s, &path, !included, hints.clone()));
    let path = project.path.clone();
    let initial = project.name.chars().next().map(|c| c.to_uppercase().to_string()).unwrap_or_else(|| "?".into());
    let open = row()
        .key(format!("settings/angelo-project/{}", project.path))
        .role("button")
        .label(project.name.clone())
        .focusable(true)
        .grow(1.0)
        .min_w(0.0)
        .gap(12.0)
        .center_y()
        .no_window_drag()
        .child(project_tile(look, &initial, None, 24.0))
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .gap(2.0)
                .child(text(project.name.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).truncate())
                .children(hint.map(|hint| text(hint).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).truncate())),
        )
        .on_press(move |s: &mut State| {
            let angelo = &mut s.settings.pages.angelo;
            let draft = angelo.projects.iter().flatten().find(|p| p.path == path).and_then(|p| p.hints.clone()).unwrap_or_default();
            let mut edit = TextEdit::new(draft);
            edit.focused = true;
            angelo.hint = Some((path.clone(), edit));
        });
    row()
        .min_h(48.0)
        .w_full()
        .px(16.0)
        .py(8.0)
        .gap(12.0)
        .center_y()
        .opacity(if project.included { 1.0 } else { 0.6 })
        .child(include)
        .child(open)
}

pub fn group_el(look: Look, s: &State) -> El {
    let t = look.t;
    let angelo = &s.settings.pages.angelo;
    let mut rows = vec![memory_row(look, s)];
    let projects = angelo.projects.as_deref();
    let needle = angelo.query.text.trim().to_lowercase();
    if projects.is_some_and(|list| !list.is_empty()) {
        let input = text_input(&angelo.query, look.ui(weight(TEXT_12, REGULAR)))
            .key("settings/angelo-projects-search")
            .label("Search Projects")
            .placeholder("Search Projects…", t.ink3)
            .caret(t.ink, t.accent.alpha(0.25))
            .color(t.ink)
            .single_line()
            .grow(1.0)
            .min_w(0.0)
            .on_edit(|s: &mut State| &mut s.settings.pages.angelo.query);
        let search = row()
            .key("settings/angelo-projects-search-box")
            .w_full()
            .h(28.0)
            .px(8.0)
            .gap(6.0)
            .center_y()
            .radius(RADIUS_CONTROL)
            .fill(t.field)
            .border(1.0, t.line_strong)
            .child(icons::glyph(&icons::SEARCH_01, IconSize::S14, t.ink3))
            .child(input);
        rows.push(row().w_full().px(16.0).py(8.0).child(search));
    }
    match projects {
        None => rows.push(line(look, "Loading Projects…".into())),
        Some([]) => rows.push(line(look, "No Projects yet.".into())),
        Some(list) => {
            let shown: Vec<_> = list.iter().filter(|project| project.name.to_lowercase().contains(&needle)).collect();
            if shown.is_empty() {
                rows.push(line(look, format!("No Projects match \"{}\".", angelo.query.text.trim())));
            }
            rows.extend(shown.into_iter().map(|project| project_row(look, project)));
        }
    }
    group(look, s, Some("Projects and memory"), Some(FOOTER), rows)
}

fn close(s: &mut State, _: &mut Tx) {
    s.settings.pages.angelo.hint = None;
}

fn save_hints(s: &mut State, hints: Option<String>) {
    let Some((path, _)) = s.settings.pages.angelo.hint.take() else { return };
    let included = s.settings.pages.angelo.projects.iter().flatten().find(|p| p.path == path).is_none_or(|p| p.included);
    save_project(s, &path, included, hints);
}

/// `HintDialog`: what a Project is, for the router; Save keeps the draft, the quiet button goes back to the files.
pub fn hint_dialog(look: Look, s: &State, layer: &mut Layer) {
    let angelo = &s.settings.pages.angelo;
    let Some((path, draft)) = &angelo.hint else { return };
    let Some(project) = angelo.projects.iter().flatten().find(|p| &p.path == path) else { return };
    let placeholder = project.default_hints.clone().unwrap_or_else(|| "What this Project is, so the router can tell it apart".into());
    let label = format!("Hints for {}", project.name);
    let spec = FieldLook { label: &label, placeholder: &placeholder, invalid: false };
    let body = col().w_full().pb(4.0).child(text_area(look, "settings/angelo-hints", draft, 104.0, spec, |s: &mut State| {
        &mut s.settings.pages.angelo.hint.as_mut().expect("the dialog is open").1
    }));
    let has = project.hints.is_some() || !draft.text.is_empty();
    let files = Button::new("settings/angelo-hints/files", "Use the Project's own files")
        .variant(Variant::Quiet)
        .size(Size::Sm)
        .disabled(!has)
        .on_press(|s: &mut State, _: &mut Tx| save_hints(s, None))
        .build(look);
    let cancel = Button::new("settings/angelo-hints/cancel", "Cancel").variant(Variant::Ghost).on_press(close).build(look);
    let save = Button::new("settings/angelo-hints/save", "Save")
        .on_press(|s: &mut State, _: &mut Tx| {
            let draft = s.settings.pages.angelo.hint.as_ref().map(|(_, edit)| edit.text.trim().to_string()).unwrap_or_default();
            let draft: String = draft.chars().take(600).collect();
            save_hints(s, (!draft.is_empty()).then_some(draft));
        })
        .build(look);
    let spec = DialogSpec {
        key: "settings/angelo-hints-dialog",
        title: &project.name,
        description: Some("What this Project is, so the router can tell it apart."),
        width: 480.0,
        bar: true,
    };
    let start = row().grow(1.0).child(files);
    dialog(look, spec, body, vec![start, cancel, save], close, layer);
}
