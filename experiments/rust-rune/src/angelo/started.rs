use std::collections::HashSet;

use rune::{El, row, text};
use serde_json::{Value, json};

use super::{Snapshot, Task};
use crate::app::State;
use crate::data::LOCAL;
use crate::settings::angelo::look::mascot;
use crate::theme::Look;
use crate::theme::elevation::{shadow_overlay, with_shadows};
use crate::theme::metrics::RADIUS_CARD;
use crate::theme::typography::{MEDIUM, TEXT_13, weight};

const KEY: &str = "angelo/started-toast";

#[derive(Default)]
pub(super) struct Started {
    sent: HashSet<String>,
    pub(super) task: Option<Task>,
}

impl State {
    pub(crate) fn angelo_sent(&mut self, value: &Value) {
        if let Some(id) = value["id"].as_str() {
            if value["state"] != "started" {
                self.angelo.started.sent.insert(id.into());
            }
        } else if let (Some(path), Some(session)) = (value["projectPath"].as_str(), value["sessionId"].as_u64()) {
            self.angelo_open_task(&crate::data::ScopeKey::project(LOCAL, path).chat_key(session));
        }
    }

    pub(super) fn angelo_check_started(&mut self, snapshot: &Snapshot) {
        let mut newest = None;
        for task in &snapshot.tasks {
            if task.state == "started"
                && self.angelo.started.sent.remove(&task.id)
                && !self.angelo.snapshot.tasks.iter().any(|old| old.id == task.id && old.state == "started")
            {
                newest = Some(task.clone());
            }
        }
        if let Some(task) = newest {
            self.angelo_show_started(task);
        }
    }

    pub(super) fn angelo_show_started(&mut self, task: Task) {
        self.angelo.started.task = Some(task);
        self.timers.after(KEY, 5.0, |s| s.angelo.started.task = None);
    }

    fn angelo_dismiss_started(&mut self) {
        self.timers.cancel(KEY);
        self.angelo.started.task = None;
    }
}

pub(crate) fn overlay(s: &State, look: Look) -> Option<El> {
    let task = s.angelo.started.task.as_ref()?;
    let chat = s.task_chat_key(task);
    let id = task.id.clone();
    let project = s.angelo_project_name(task.project.as_deref());
    let left = crate::workspace::main_left(s);
    let card = row()
        .key(KEY)
        .role("status")
        .live_region(rune::LiveRegion::Polite)
        .min_h(44.0)
        .max_w(440.0)
        .gap(10.0)
        .px(12.0)
        .py(8.0)
        .center_y()
        .radius(RADIUS_CARD)
        .fill(look.t.ink)
        .child(mascot(look, 20.0, &s.angelo.snapshot.color))
        .child(text(format!("Started in {project}")).font(look.ui(weight(TEXT_13, MEDIUM))).color(look.t.on_ink).truncate())
        .child(button(look, "Undo", move |s| {
            s.angelo_dismiss_started();
            s.angelo_task_call("orchestrator:task:undo", json!([id]), "Couldn't undo the task: ");
        }))
        .children(chat.map(|chat| {
            button(look, "Open", move |s| {
                s.angelo_dismiss_started();
                s.angelo_open_task(&chat);
            })
        }));
    Some(row().pin(Some(left), None, Some(12.0), Some(16.0)).justify_center().child(with_shadows(card, shadow_overlay(look.t))))
}

fn button(look: Look, label: &'static str, press: impl Fn(&mut State) + 'static) -> El {
    row()
        .key(format!("{KEY}/{}", label.to_lowercase()))
        .role("button")
        .label(label)
        .focusable(true)
        .px(8.0)
        .h(28.0)
        .center()
        .radius(7.0)
        .hover_fill(look.t.on_ink.alpha(0.16))
        .on_press(press)
        .child(text(label).font(look.ui(weight(TEXT_13, MEDIUM))).color(look.t.on_ink))
}
