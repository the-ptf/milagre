//! `AskedQuestion`: the question Angelo asks before starting a task, answered right in the conversation, under the
//! message that began the task: pick an option, or type one in Other. An answer is `orchestrator:task:answer`.

use rune::{El, TextEdit, Tx, col, el, row, text};

use super::queue::{Pick, heading, option_row};
use super::snapshot::Task;
use super::thread::panel;
use super::view::COLUMN;
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::field::entry;

impl State {
    fn angelo_other(&mut self, task: &str) -> &mut TextEdit {
        self.angelo.other.entry(task.to_owned()).or_default()
    }

    fn angelo_send_asked(&mut self, task: &str, answer: &str) {
        if self.angelo.asked_busy.insert(task.to_owned()) {
            self.angelo_answer(task, answer);
        }
    }

    /// Drops the busy marks of questions the host no longer holds.
    pub(super) fn angelo_prune_asked(&mut self) {
        let waiting: Vec<_> =
            self.angelo.snapshot.tasks.iter().filter(|task| task.state == "needs-answer").map(|task| task.id.clone()).collect();
        self.angelo.asked_busy.retain(|id| waiting.contains(id));
        self.angelo.other.retain(|id, _| waiting.contains(id));
    }
}

fn other_row(s: &State, look: Look, key: &str, task: &Task, index: usize) -> El {
    let t = look.t;
    let busy = s.angelo.asked_busy.contains(&task.id);
    let empty = TextEdit::default();
    let edit = s.angelo.other.get(&task.id).unwrap_or(&empty);
    let typed = edit.text.trim().to_string();
    let (edit_id, submit_id, send_id) = (task.id.clone(), task.id.clone(), task.id.clone());
    let input = entry(look, edit, look.ui(weight(TEXT_13, MEDIUM)), "Other")
        .key(format!("{key}/other"))
        .label("Other answer")
        .single_line()
        .grow(1.0)
        .min_w(0.0)
        .disabled(busy)
        .on_edit(move |s: &mut State| s.angelo_other(&edit_id))
        .on_submit(move |s: &mut State, _: &mut Tx| {
            let typed = s.angelo_other(&submit_id).text.trim().to_string();
            if !typed.is_empty() {
                s.angelo_send_asked(&submit_id, &typed);
            }
        });
    let number = el().size(20.0, 20.0).radius(crate::theme::metrics::RADIUS_CHIP).fill(t.field).center().child(
        text(if index < 9 { (index + 1).to_string() } else { String::new() }).font(look.ui(weight(TEXT_11, SEMIBOLD))).color(t.ink2),
    );
    let send = (!typed.is_empty()).then(|| {
        el().key(format!("{key}/other-send"))
            .role("button")
            .label("Send answer")
            .size(24.0, 24.0)
            .radius(12.0)
            .fill(t.ink)
            .center()
            .opacity(if busy { 0.4 } else { 1.0 })
            .child(icons::glyph(&icons::ARROW_UP_02, IconSize::S14, t.on_ink))
            .on_press(move |s: &mut State| s.angelo_send_asked(&send_id, &typed))
    });
    row()
        .key(format!("{key}/other-row"))
        .w_full()
        .gap(10.0)
        .center_y()
        .px(6.0)
        .py(4.0)
        .radius(crate::theme::metrics::RADIUS_CONTROL)
        .hover(t.hover)
        .child(number)
        .child(input)
        .children(send)
}

pub(super) fn asked_question(s: &State, look: Look, task: &Task) -> Option<El> {
    let t = look.t;
    let question = task.question.as_ref()?;
    let key = format!("angelo/asked/{}", task.id);
    let busy = s.angelo.asked_busy.contains(&task.id);
    let rows: Vec<El> = question
        .options
        .iter()
        .enumerate()
        .map(|(i, option)| {
            let (id, label) = (task.id.clone(), option.label.clone());
            option_row(look, &key, i, &option.label, Some(&option.description), Pick { on: false, multi: false, disabled: busy })
                .on_press(move |s: &mut State| s.angelo_send_asked(&id, &label))
        })
        .collect();
    Some(
        panel(look, COLUMN * 0.85)
            .key(key.clone())
            .role("region")
            .label(format!("{}: {}", task.title, question.text))
            .px(16.0)
            .py(12.0)
            .gap(8.0)
            .child(
                row().gap(8.0).center_y().min_w(0.0).child(el().size(8.0, 8.0).radius(4.0).fill(t.orange)).child(
                    text(format!("Before I start: {}", task.title))
                        .font(look.ui(weight(TEXT_12, REGULAR)))
                        .color(t.ink3)
                        .truncate()
                        .min_w(0.0)
                        .shrink(),
                ),
            )
            .child(heading(look, &question.text).px(0.0))
            .child(col().w_full().gap(2.0).role("radiogroup").label(question.text.clone()).children(rows).child(other_row(
                s,
                look,
                &key,
                task,
                question.options.len(),
            ))),
    )
}
