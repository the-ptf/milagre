//! `PlaceholderTextarea`: the prompt, where typing `{{` lists the trigger's placeholders with an example of each under
//! it. Up and Down move, Enter or Tab inserts, Escape dismisses and goes no further, so the form stays open.

use rune::{El, Key, KeyEvent, TextEdit, Tx, col, row, text};
use rune_kit::{Placement, popover};

use super::{Editor, with};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::logic::routines::form::PROMPT_PLACEHOLDER;
use crate::logic::routines::prompt::{
    Placeholder, PlaceholderQuery, dynamic_prefix, insert_placeholder, placeholder_query, placeholders_for,
};
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CONTROL;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_11, TEXT_13, weight};
use crate::ui::field::{FieldLook, text_area};
use crate::ui::overlay::{Layer, overlay_kit, raised};

const KEY: &str = "routines/editor/prompt";
const LIST: &str = "routines/editor/placeholders";

fn placeholders(editor: &Editor) -> Vec<Placeholder> {
    placeholders_for(editor.fields.trigger, editor.fields.linear.event)
}

fn raw_query(editor: &Editor) -> Option<PlaceholderQuery> {
    let edit = &editor.texts.prompt;
    let names: Vec<&'static str> = placeholders(editor).iter().map(|p| p.name).collect();
    placeholder_query(&edit.text, edit.focus, &names)
}

/// The `{{` being typed, when its list shows.
fn query(editor: &Editor) -> Option<PlaceholderQuery> {
    if !editor.texts.prompt.focused {
        return None;
    }
    raw_query(editor).filter(|found| Some(found.start) != editor.prompt_list.dismissed && !found.matches.is_empty())
}

pub fn list_open(editor: &Editor) -> bool {
    query(editor).is_some()
}

/// Escape on the list: it stays shut for this `{{`.
pub fn dismiss(editor: &mut Editor) {
    if let Some(found) = raw_query(editor) {
        editor.prompt_list.dismissed = Some(found.start);
    }
}

/// Puts the placeholder `name` in for what was typed after the `{{`; a dynamic one leaves the caret where its path goes.
pub fn choose(editor: &mut Editor, name: &str) {
    let Some(found) = raw_query(editor) else { return };
    let edit = &editor.texts.prompt;
    let caret = edit.focus.min(edit.text.len());
    let (next, at) = match dynamic_prefix(name) {
        Some(prefix) => (format!("{}{{{{{prefix}{}", &edit.text[..found.start], &edit.text[caret..]), found.start + 2 + prefix.len()),
        None => insert_placeholder(&edit.text, found.start, caret, name),
    };
    let focused = edit.focused;
    let mut replaced = TextEdit::new(next);
    replaced.anchor = at;
    replaced.focus = at;
    replaced.focused = focused;
    editor.texts.prompt = replaced;
    editor.prompt_list.active = 0;
}

fn on_key(s: &mut State, key: &KeyEvent) -> bool {
    let Some(editor) = s.routines.editor.as_mut() else { return false };
    if raw_query(editor).is_none() {
        editor.prompt_list.dismissed = None;
    }
    let Some(found) = query(editor) else { return false };
    let count = found.matches.len();
    match key.key {
        Key::Down => editor.prompt_list.active = (editor.prompt_list.active + 1) % count,
        Key::Up => editor.prompt_list.active = (editor.prompt_list.active + count - 1) % count,
        Key::Enter | Key::Tab => {
            let name = found.matches[editor.prompt_list.active.min(count - 1)];
            choose(editor, name);
        }
        Key::Escape => dismiss(editor),
        _ => return false,
    }
    true
}

fn list_row(look: Look, entry: Placeholder, active: bool) -> El {
    let t = look.t;
    let name = entry.name;
    let mut line = row()
        .key(format!("{LIST}/{name}"))
        .role("option")
        .label(name)
        .checked(active)
        .w_full()
        .h(32.0)
        .px(8.0)
        .gap(8.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .no_window_drag()
        .child(rune::el().size(20.0, 20.0).center().child(icons::glyph(&icons::CODE, IconSize::S16, t.ink2)))
        .child(text(name).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).nowrap())
        .child(text(entry.example).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3).grow(1.0).min_w(0.0).truncate().justify_end());
    line = if active { line.fill(t.hover2) } else { line.hover(t.hover) };
    line.on_press(move |s: &mut State| with(s, |editor| choose(editor, name)))
}

/// The prompt with its list.
pub fn view(editor: &Editor, look: Look, invalid: bool, layer: &mut Layer) -> El {
    let area = text_area(
        look,
        KEY,
        &editor.texts.prompt,
        5.0 * 20.0 + 16.0,
        FieldLook { label: "Prompt", placeholder: PROMPT_PLACEHOLDER, invalid },
        |s: &mut State| super::text_of(s, |t| &mut t.prompt),
    );
    let anchor = format!("{KEY}-anchor");
    let found = query(editor);
    let wrap = col()
        .key(anchor.clone())
        .w_full()
        .expanded(found.is_some())
        .on_key_preview(|s: &mut State, key: &KeyEvent, _: &mut Tx| on_key(s, key))
        .child(area);
    if let Some(found) = found {
        let entries = placeholders(editor);
        let active = editor.prompt_list.active.min(found.matches.len() - 1);
        let rows = found
            .matches
            .iter()
            .enumerate()
            .filter_map(|(i, name)| entries.iter().find(|entry| entry.name == *name).map(|entry| list_row(look, *entry, i == active)));
        let list = raised(look, col().w(320.0).children(rows)).key(LIST).role("listbox").label("Placeholders").max_h(280.0);
        layer.push(popover::anchored(&overlay_kit(look), list, &anchor, Placement::BottomStart, 4.0));
    }
    wrap
}
