//! Angelo › Memory (`OrchestratorMemorySettings.tsx`): read the agents' memories again, learn from the conversation,
//! the notes by group with a tick and a delete each, and Forget everything behind a confirm.

use rune::{El, Tx, col, row, text};
use serde_json::{Value, json};

use super::model::{MEMORY_GROUPS, Note, memory_call, memory_running, notes_count, read_from, save};
use crate::app::State;
use crate::icons;
use crate::settings::rows::{check, check_box, group, setting};
use crate::theme::Look;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, IconButton, IconSide, Size, Variant};

const IMPORT: &str = "orchestrator:memory:import";
const FORGET: &str = "orchestrator:memory:forget";

fn busy(s: &State) -> bool {
    memory_running(s, IMPORT) || memory_running(s, FORGET)
}

fn save_notes(s: &mut State, notes: Vec<Value>) {
    memory_call(s, "orchestrator:memory:save", json!([notes]));
}

fn with_note(s: &State, id: &str, change: impl Fn(&Note) -> Option<Value>) -> Vec<Value> {
    s.settings
        .pages
        .angelo
        .memory
        .notes
        .iter()
        .filter_map(|note| if note.id == id { change(note) } else { Some(note.raw.clone()) })
        .collect()
}

fn project_name(s: &State, path: &str) -> String {
    s.settings
        .pages
        .angelo
        .projects
        .iter()
        .flatten()
        .find(|project| project.path == path)
        .map_or_else(|| path.rsplit('/').next().unwrap_or(path).to_string(), |project| project.name.clone())
}

fn note_row(look: Look, s: &State, note: &Note) -> El {
    let t = look.t;
    let (tick_id, delete_id, on) = (note.id.clone(), note.id.clone(), note.enabled);
    let tick = row()
        .key(format!("settings/angelo-note/{}", note.id))
        .role("checkbox")
        .label(note.text.clone())
        .checked(note.enabled)
        .focusable(true)
        .no_window_drag()
        .child(check_box(look, note.enabled))
        .on_press(move |s: &mut State| {
            let notes = with_note(s, &tick_id, |note| {
                let mut raw = note.raw.clone();
                raw["enabled"] = json!(!on);
                Some(raw)
            });
            save_notes(s, notes);
        });
    let delete = IconButton::new(format!("settings/angelo-note/{}/delete", note.id), &icons::DELETE_02, "Delete note")
        .size(IconSide::S24)
        .on_press(move |s: &mut State, _: &mut Tx| {
            let notes = with_note(s, &delete_id, |_| None);
            save_notes(s, notes);
        })
        .build(look);
    row()
        .min_h(32.0)
        .w_full()
        .gap(10.0)
        .center_y()
        .child(tick)
        .child(
            text(note.text.clone())
                .font(look.ui(weight(TEXT_13, REGULAR)))
                .color(if note.enabled { t.ink } else { t.ink3 })
                .grow(1.0)
                .min_w(0.0)
                .wrap(),
        )
        .children(note.project.as_ref().map(|path| {
            row()
                .px(6.0)
                .radius(10.0)
                .fill(t.field)
                .child(text(project_name(s, path)).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3))
        }))
        .child(text(note.source.clone()).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3).nowrap())
        .child(delete)
}

fn forget(look: Look, s: &State) -> El {
    if !s.settings.pages.angelo.confirm_forget {
        return Button::new("settings/angelo-forget", "Forget")
            .variant(Variant::DangerGhost)
            .size(Size::Sm)
            .on_press(|s: &mut State, _: &mut Tx| s.settings.pages.angelo.confirm_forget = true)
            .build(look);
    }
    row()
        .gap(6.0)
        .child(
            Button::new("settings/angelo-forget/cancel", "Cancel")
                .variant(Variant::Ghost)
                .size(Size::Sm)
                .on_press(|s: &mut State, _: &mut Tx| s.settings.pages.angelo.confirm_forget = false)
                .build(look),
        )
        .child(
            Button::new("settings/angelo-forget/confirm", "Forget")
                .variant(Variant::Danger)
                .size(Size::Sm)
                .disabled(busy(s))
                .on_press(|s: &mut State, _: &mut Tx| {
                    s.settings.pages.angelo.confirm_forget = false;
                    memory_call(s, FORGET, json!([]));
                })
                .build(look),
        )
}

pub fn page(look: Look, s: &State) -> El {
    let t = look.t;
    let angelo = &s.settings.pages.angelo;
    let memory = &angelo.memory;
    let known = if memory.imported || !memory.notes.is_empty() {
        format!("{}{}. Untick a note to stop using it.", notes_count(memory.notes.len()), read_from(memory))
    } else {
        "Nothing read yet. It reads your agents' instructions and memories on this computer.".into()
    };
    let read = Button::new("settings/angelo-memory-read", "Read again")
        .variant(Variant::Secondary)
        .size(Size::Sm)
        .busy(memory_running(s, IMPORT))
        .disabled(busy(s))
        .on_press(|s: &mut State, _: &mut Tx| memory_call(s, IMPORT, json!([])))
        .build(look);
    let mut rows = vec![
        setting(look, s, "What it knows about you", Some(&known), read),
        check(
            look,
            s,
            "Learn from the conversation",
            Some(
                "Keeps the preferences and decisions you tell it, per Project or for all your work, so you don't repeat them. They're listed below",
            ),
            angelo.flag("learnFromChat"),
            |s, on| save(s, json!({ "learnFromChat": on })),
        ),
    ];
    for (id, title) in MEMORY_GROUPS {
        let notes: Vec<&Note> = memory.notes.iter().filter(|note| note.group == id).collect();
        if notes.is_empty() {
            continue;
        }
        let mut block = col()
            .key(format!("settings/angelo-notes/{id}"))
            .w_full()
            .px(16.0)
            .py(12.0)
            .child(text(title).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink3).pb(6.0));
        for note in notes {
            block = block.child(note_row(look, s, note));
        }
        rows.push(block);
    }
    rows.push(setting(look, s, "Forget everything", Some("Drops every note and what it learned from your corrections"), forget(look, s)));
    if let Some(error) = &angelo.memory_error {
        rows.push(text(error.clone()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.red_ink).px(16.0).py(12.0).w_full().wrap());
    }
    group(look, s, Some("Memory"), None, rows)
}
