//! The selected step's text fields: each edits a [`TextEdit`] kept by field name, and [`sync`] writes what changed back
//! into the step, so the draft saves on the same timer as every other change.

use rune::TextEdit;

use crate::app::State;
use crate::data::routines::{FieldType, FlowStep, StepBody, Until};
use crate::logic::routines::ops::{MAX_ASK_HOURS, MAX_NAME, MAX_TIMEOUT_HOURS, MAX_WAIT_MINUTES};

/// The text of the field `name` of `step`.
pub fn value(step: &FlowStep, name: &str) -> String {
    let (head, index) = split(name);
    match (&step.body, head) {
        (_, "name") => step.name.clone(),
        (StepBody::Agent(agent), "prompt") => agent.prompt.clone(),
        (StepBody::Agent(agent), "field") => index.and_then(|i| agent.output.get(i)).map_or(String::new(), |field| field.name.clone()),
        (StepBody::Agent(agent), "choices") => {
            index.and_then(|i| agent.output.get(i)).map_or(String::new(), |field| field.choices.join(", "))
        }
        (StepBody::If(branching), "value") => branching.value.clone().unwrap_or_default(),
        (StepBody::Ask(ask), "message") => ask.message.clone(),
        (StepBody::Ask(ask), "hours") => ask.expires_in_hours.to_string(),
        (StepBody::Wait(wait), "minutes") => match &wait.until {
            Until::Time { minutes } => minutes.to_string(),
            _ => String::new(),
        },
        (StepBody::Wait(wait), "state") => match &wait.until {
            Until::LinearState { state } => state.clone(),
            _ => String::new(),
        },
        (StepBody::Wait(wait), "timeout") => wait.timeout_hours.to_string(),
        (StepBody::PullRequest(pr), "title") => pr.title.clone(),
        (StepBody::PullRequest(pr), "body") => pr.body.clone(),
        (StepBody::PullRequest(pr), "base") => pr.base.clone().unwrap_or_default(),
        (StepBody::LinearComment(comment), "body") => comment.body.clone(),
        _ => String::new(),
    }
}

fn split(name: &str) -> (&str, Option<usize>) {
    match name.split_once('/') {
        Some((head, index)) => (head, index.parse().ok()),
        None => (name, None),
    }
}

/// `NumberInput`: a whole number held between `min` and `max`; no number is `min`.
fn number(text: &str, min: u32, max: u32) -> u32 {
    text.trim().parse::<f64>().ok().filter(|n| n.is_finite()).map_or(min, |n| (n.round().max(0.0) as u32).clamp(min, max))
}

/// `step` with the field `name` set to `text`.
pub fn apply(step: &FlowStep, name: &str, text: &str) -> FlowStep {
    let mut next = step.clone();
    let (head, index) = split(name);
    match (&mut next.body, head) {
        (_, "name") => next.name = text.chars().take(MAX_NAME).collect(),
        (StepBody::Agent(agent), "prompt") => agent.prompt = text.to_string(),
        (StepBody::Agent(agent), "field") => {
            if let Some(field) = index.and_then(|i| agent.output.get_mut(i)) {
                field.name = text.to_string();
            }
        }
        (StepBody::Agent(agent), "choices") => {
            if let Some(field) = index.and_then(|i| agent.output.get_mut(i)).filter(|field| field.ty == FieldType::Choice) {
                field.choices = text.split(',').map(|choice| choice.trim_start().to_string()).collect();
            }
        }
        (StepBody::If(branching), "value") => branching.value = Some(text.to_string()),
        (StepBody::Ask(ask), "message") => ask.message = text.to_string(),
        (StepBody::Ask(ask), "hours") => ask.expires_in_hours = number(text, 1, MAX_ASK_HOURS),
        (StepBody::Wait(wait), "minutes") => wait.until = Until::Time { minutes: number(text, 1, MAX_WAIT_MINUTES) },
        (StepBody::Wait(wait), "state") => wait.until = Until::LinearState { state: text.to_string() },
        (StepBody::Wait(wait), "timeout") => wait.timeout_hours = number(text, 1, MAX_TIMEOUT_HOURS),
        (StepBody::PullRequest(pr), "title") => pr.title = text.to_string(),
        (StepBody::PullRequest(pr), "body") => pr.body = text.to_string(),
        (StepBody::PullRequest(pr), "base") => pr.base = (!text.is_empty()).then(|| text.to_string()),
        (StepBody::LinearComment(comment), "body") => comment.body = text.to_string(),
        _ => {}
    }
    next
}

/// The edit of field `name`, made from the selected step when it isn't being edited yet.
pub fn text_mut<'a>(s: &'a mut State, name: &str) -> &'a mut TextEdit {
    let current = s.flow_selected_step().map(|step| value(step, name)).unwrap_or_default();
    s.routines.flow.texts.entry(name.to_string()).or_insert_with(|| TextEdit::new(current))
}

/// What field `name` shows: its edit, else the step's value.
pub fn shown(s: &State, step: &FlowStep, name: &str) -> TextEdit {
    s.routines.flow.texts.get(name).cloned().unwrap_or_else(|| TextEdit::new(value(step, name)))
}

/// Writes the edited text fields into the selected step; true when it changed.
pub fn sync(s: &mut State) -> bool {
    let Some(step) = s.flow_selected_step().cloned() else { return false };
    let mut next = step.clone();
    for (name, edit) in &s.routines.flow.texts {
        if value(&next, name) != edit.text {
            next = apply(&next, name, &edit.text);
        }
    }
    if next == step {
        return false;
    }
    s.flow_replace(next);
    true
}

/// Drops the edits of fields whose shape changed, so they show the step again.
pub fn forget(s: &mut State, prefix: &str) {
    s.routines.flow.texts.retain(|name, _| !name.starts_with(prefix));
}
