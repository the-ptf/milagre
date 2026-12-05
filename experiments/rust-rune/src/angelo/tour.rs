use std::collections::HashMap;

use rune::{El, col, el, row, text};
use serde_json::json;

use super::thread::{line, panel};
use crate::app::State;
use crate::data::LOCAL;
use crate::routines::list::{inline_error, page_scroll, section_label};
use crate::settings::angelo::{
    look::mascot,
    model::{AUTOPILOT, MEMORY_GROUPS, parse_memory},
};
use crate::theme::Look;
use crate::theme::typography::{MEDIUM, TEXT_13, TEXT_22, weight};
use crate::ui::button::{Button, Size, Variant};

#[derive(Default)]
pub(super) struct Tour {
    pub(super) step: u8,
    pub(super) review: bool,
    reading: bool,
    saving: bool,
    notes: HashMap<String, bool>,
    error: Option<String>,
}

impl State {
    pub(super) fn angelo_tour_refresh(&mut self) {
        if !self.angelo.tour.reading || self.settings_loading("angelo/tour/import") {
            return;
        }
        let memory = &self.angelo.snapshot.memory;
        let started = memory["importStartedAt"].as_i64();
        let imported = memory["importedAt"].as_i64();
        if started.is_some_and(|at| imported.is_none_or(|last| at > last) && self.angelo.now().saturating_sub(at) < 300_000) {
            return;
        }
        self.angelo.tour.reading = false;
        self.angelo.tour.review = true;
    }

    fn angelo_tour_read(&mut self) {
        self.angelo.tour.reading = true;
        self.angelo.tour.error = None;
        self.settings_request("angelo/tour/import", LOCAL, "orchestrator:memory:import", json!([]), |s, answer| match answer {
            Ok(memory) => {
                s.angelo.snapshot.memory = memory;
                s.angelo_tour_refresh();
            }
            Err(error) => {
                s.angelo.tour.reading = false;
                s.angelo.tour.review = true;
                s.angelo.tour.error = Some(format!("Couldn't read your agents' notes: {error}"));
            }
        });
    }

    fn angelo_tour_finish(&mut self, keep_notes: bool) {
        if self.angelo.tour.saving {
            return;
        }
        self.angelo.tour.saving = true;
        self.angelo.tour.error = None;
        if !keep_notes {
            self.angelo_tour_save();
            return;
        }
        let memory = parse_memory(Some(&self.angelo.snapshot.memory));
        let notes: Vec<_> = memory
            .notes
            .into_iter()
            .map(|note| {
                let mut value = note.raw;
                value["enabled"] = json!(self.angelo.tour.notes.get(&note.id).copied().unwrap_or(note.enabled));
                value
            })
            .collect();
        self.settings_request("angelo/tour/notes", LOCAL, "orchestrator:memory:save", json!([notes]), |s, answer| match answer {
            Ok(memory) => {
                s.angelo.snapshot.memory = memory;
                s.angelo_tour_save();
            }
            Err(error) => {
                s.angelo.tour.saving = false;
                s.angelo.tour.error = Some(error.to_string());
            }
        });
    }

    fn angelo_tour_save(&mut self) {
        self.settings_request("angelo/tour/save", LOCAL, "orchestrator:settings:save", json!([{ "tourDone": true }]), |s, answer| {
            s.angelo.tour.saving = false;
            match answer {
                Ok(_) => {
                    s.angelo.snapshot.tour_done = true;
                    s.angelo.tour = Tour::default();
                    s.angelo_read();
                }
                Err(error) => s.angelo.tour.error = Some(error.to_string()),
            }
        });
    }
}

fn centered() -> El {
    col().w_full().grow(1.0).min_h(0.0).gap(16.0).center().px(24.0)
}

fn heading(look: Look, words: impl Into<String>) -> El {
    text(words.into()).font(look.ui(weight(TEXT_22, MEDIUM))).color(look.t.ink).wrap().role("heading").level(1)
}

fn description(look: Look, words: impl Into<String>) -> El {
    text(words.into()).font(look.ui(TEXT_13)).color(look.t.ink2).wrap()
}

fn controls(look: Look, step: u8) -> El {
    row()
        .gap(12.0)
        .center_y()
        .justify_center()
        .child(
            Button::new("angelo/tour/skip", "Skip tour")
                .size(Size::Sm)
                .variant(Variant::Quiet)
                .on_press(|s: &mut State, _| s.angelo.tour.step = 3)
                .build(look),
        )
        .child(line(look, format!("{} of 3", step + 1)))
        .children((step > 0).then(|| {
            Button::new("angelo/tour/back", "Back")
                .size(Size::Sm)
                .variant(Variant::Secondary)
                .on_press(move |s: &mut State, _| s.angelo.tour.step = step - 1)
                .build(look)
        }))
        .child(
            Button::new("angelo/tour/next", if step == 2 { "Done" } else { "Next" })
                .size(Size::Sm)
                .on_press(move |s: &mut State, _| s.angelo.tour.step = step + 1)
                .build(look),
        )
}

fn demo(s: &State, look: Look, step: u8) -> El {
    let caption = if step == 1 {
        "Type anything. I pick the Project, the model, the account and the computer."
    } else {
        "I answer simple questions for you. Anything you can't undo waits for you to decide."
    };
    let project = s.angelo.projects.first().map_or("Your Project", |(_, name)| name);
    let route = panel(look, 240.0)
        .padding(12.0)
        .gap(6.0)
        .child(description(look, "Sign-in button on Safari"))
        .child(line(look, format!("{project} · Opus 5.5 · High")).wrap())
        .child(line(look, "Least used account · This computer").wrap());
    col()
        .w_full()
        .max_w(720.0)
        .grow(1.0)
        .gap(20.0)
        .pt(36.0)
        .child(description(look, caption))
        .child(
            row()
                .gap(12.0)
                .child(mascot(look, 48.0, &s.angelo.snapshot.color))
                .child(panel(look, 650.0).min_h(72.0).padding(16.0).child(line(look, "Ask for anything, in any Project…"))),
        )
        .child(row().gap(12.0).child(route).children((step == 2).then(|| {
            col()
                .gap(8.0)
                .grow(1.0)
                .child(panel(look, 340.0).px(14.0).py(10.0).child(description(look, "The sign-in button works in Safari now.")))
                .child(
                    panel(look, 340.0)
                        .px(14.0)
                        .py(10.0)
                        .gap(4.0)
                        .child(description(look, "Merge the PR into main?"))
                        .child(text("Waiting for you").font(look.ui(TEXT_13)).color(look.t.orange_ink)),
                )
        })))
}

fn consent(s: &State, look: Look) -> El {
    let name = &s.angelo.snapshot.name;
    centered().key("angelo/tour/consent")
        .child(mascot(look, 72.0, &s.angelo.snapshot.color))
        .child(heading(look, "Can I read what your agents already know about you?"))
        .child(description(look, format!("{name} reads the instructions and memories of Claude Code, Codex, Antigravity and Kiro on this computer. You choose which notes to keep. Kept notes are saved in Milagre on your computers and sent to the router model you picked in Settings each time it routes a task.")).max_w(480.0))
        .children(s.angelo.tour.error.as_ref().map(|error| inline_error(look, "angelo/tour/error", error).max_w(480.0)))
        .child(row().gap(8.0)
            .child(Button::new("angelo/tour/not-now", "Not now").variant(Variant::Secondary).disabled(s.angelo.tour.saving)
                .on_press(|s: &mut State, _| s.angelo_tour_finish(false)).build(look))
            .child(Button::new("angelo/tour/read", "Read them").disabled(s.angelo.tour.saving)
                .on_press(|s: &mut State, _| s.angelo_tour_read()).build(look)))
}

fn source_chips(s: &State, look: Look) -> El {
    let sources = s.angelo.snapshot.memory["sources"].as_array().map(Vec::as_slice).unwrap_or_default();
    let mut names = vec!["Claude Code", "Codex", "Antigravity", "Kiro"];
    for source in sources {
        if let Some(name) = source["name"].as_str().filter(|name| !names.contains(name)) {
            names.push(name);
        }
    }
    row().gap(8.0).flex_wrap().justify_center().children(names.into_iter().map(|name| {
        let source = sources.iter().find(|source| source["name"] == name);
        let words = match source {
            Some(source) if source["found"] == true => {
                let count = source["count"].as_u64().unwrap_or(0);
                let unit = if source["unit"] == "rules" { "rule" } else { "note" };
                format!("✓  {name} · {count} {unit}{}", if count == 1 { "" } else { "s" })
            }
            Some(_) => format!("−  {name} · nothing found"),
            None => format!("−  {name}"),
        };
        el().h(28.0).px(10.0).radius(14.0).fill(look.t.surface).center().child(line(look, words))
    }))
}

fn summary(s: &State, look: Look) -> El {
    let memory = parse_memory(Some(&s.angelo.snapshot.memory));
    let mut body = col()
        .key("angelo/tour/summary")
        .w_full()
        .max_w(720.0)
        .px(24.0)
        .pt(56.0)
        .pb(40.0)
        .gap(16.0)
        .child(row().gap(14.0).center_y().child(mascot(look, 56.0, &s.angelo.snapshot.color)).child(
            col().grow(1.0).min_w(0.0).child(heading(look, "Here's what I already know about you")).child(description(
                look,
                "Read on this computer from your agents' instructions and memories. Untick anything I shouldn't keep.",
            )),
        ))
        .child(source_chips(s, look))
        .children(s.angelo.tour.error.as_ref().map(|error| inline_error(look, "angelo/tour/error", error)))
        .children(memory.notes.is_empty().then(|| {
            panel(look, 720.0)
                .padding(14.0)
                .child(description(look, "I didn't find any notes from your agents on this computer. I'll learn from how you correct me."))
        }));
    for (group, title) in MEMORY_GROUPS {
        let notes: Vec<_> = memory.notes.iter().filter(|note| note.group == group).collect();
        if notes.is_empty() {
            continue;
        }
        let list = crate::routines::list::card(
            look,
            &format!("angelo/tour/{group}"),
            notes
                .iter()
                .map(|note| {
                    let id = note.id.clone();
                    let checked = s.angelo.tour.notes.get(&id).copied().unwrap_or(note.enabled);
                    row()
                        .key(format!("angelo/tour/note/{id}"))
                        .w_full()
                        .min_h(40.0)
                        .px(14.0)
                        .py(6.0)
                        .gap(10.0)
                        .center_y()
                        .role("checkbox")
                        .focusable(true)
                        .checked(checked)
                        .label(note.text.clone())
                        .hover_fill(look.t.hover)
                        .on_press(move |s: &mut State| {
                            if !s.angelo.tour.saving {
                                s.angelo.tour.notes.insert(id.clone(), !checked);
                            }
                        })
                        .child(crate::ui::choice::check_box(
                            look,
                            if checked { crate::ui::choice::Check::On } else { crate::ui::choice::Check::Off },
                            false,
                        ))
                        .child(description(look, &note.text).grow(1.0))
                        .child(line(look, &note.source))
                })
                .collect(),
        );
        body = body.child(col().gap(6.0).child(section_label(look, title)).child(list));
    }
    let autopilot = AUTOPILOT.iter().find(|(id, _)| *id == s.angelo.snapshot.autopilot).map_or("Answer for me", |(_, words)| *words);
    body = body.child(
        row()
            .gap(8.0)
            .center_y()
            .child(line(look, format!("Answer threads for me is set to {autopilot}. You can change it in Settings.")).wrap().grow(1.0))
            .child(
                Button::new("angelo/tour/start", "Start")
                    .disabled(s.angelo.tour.saving)
                    .on_press(|s: &mut State, _| s.angelo_tour_finish(true))
                    .build(look),
            ),
    );
    page_scroll(look, "angelo/tour/scroll", body)
}

pub(super) fn view(s: &State, look: Look) -> El {
    let step = s.angelo.tour.step;
    let memory = &s.angelo.snapshot.memory;
    let imported = memory["importedAt"].is_number() && memory["notes"].as_array().is_some_and(|notes| !notes.is_empty());
    if step >= 3 && !s.angelo.tour.reading {
        return if s.angelo.tour.review || imported { summary(s, look) } else { consent(s, look) };
    }
    let body = if step == 0 {
        centered()
            .child(mascot(look, 96.0, &s.angelo.snapshot.color))
            .child(heading(look, format!("Hi, I'm {}.", s.angelo.snapshot.name)))
            .child(description(look, "One box for every Project. Here is how it works."))
    } else {
        demo(s, look, step)
    };
    col().key("angelo/tour").w_full().h_full().min_h(0.0).px(24.0).pb(24.0).items_center().child(body).child(if s.angelo.tour.reading {
        row().gap(8.0).center_y().child(crate::ui::spinner(look.t, 14.0)).child(description(look, "Reading what your agents already know…"))
    } else {
        controls(look, step)
    })
}
