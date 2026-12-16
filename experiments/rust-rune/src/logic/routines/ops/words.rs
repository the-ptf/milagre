//! The words steps and Runs are described in, what a draft changes, and a Run's rows.

use super::tree::*;
use crate::data::Millis;
use crate::data::routines::flow::*;

/// An If's question: "If complexity is large" (`conditionText`).
pub fn condition_text(step: &IfStep) -> String {
    let field = step.field.rsplit('.').next().filter(|part| !part.is_empty()).unwrap_or("\u{2026}");
    if step.test == Test::IsSet {
        return format!("If {field} is set");
    }
    let value = step.value.as_deref().filter(|v| !v.is_empty()).unwrap_or("\u{2026}");
    format!("If {field} {} {value}", step.test.words())
}

/// "45 min", "2 h", "1 h 30 min", "3 d" (`durationText`).
pub fn duration_text(minutes: u32) -> String {
    if minutes < 60 {
        return format!("{minutes} min");
    }
    if minutes.is_multiple_of(1440) {
        return format!("{} d", minutes / 1440);
    }
    let (hours, rest) = (minutes / 60, minutes % 60);
    if rest > 0 { format!("{hours} h {rest} min") } else { format!("{hours} h") }
}

/// A step's title in lists: an If reads as its question (`stepTitle`).
pub fn step_title(step: &FlowStep) -> String {
    match &step.body {
        StepBody::If(branching) if step.name == "If" || step.name.is_empty() => condition_text(branching),
        _ => step.name.clone(),
    }
}

/// The second line under a step's name in the editor (`stepSubtitle`). `model_name` names a model.
pub fn step_subtitle(step: &FlowStep, model_name: &dyn Fn(Option<crate::data::Provider>, &str) -> String) -> String {
    match &step.body {
        StepBody::Agent(agent) => {
            let mut parts = vec!["Agent".to_string()];
            if let Some(model) = agent.model.as_deref().filter(|m| !m.is_empty()) {
                parts.push(model_name(agent.provider, model));
            }
            match agent.permission_mode.as_deref() {
                Some("auto") => parts.push("Auto mode".into()),
                Some("full") => parts.push("Full permission".into()),
                Some("ask") => parts.push("asks approval".into()),
                _ => {}
            }
            parts.push(if agent.chat == ChatUse::Own { "its own Chat".into() } else { "Run Chat".into() });
            parts.join(", ")
        }
        StepBody::If(branching) => format!("Condition, reads {}", if branching.field.is_empty() { "a field" } else { &branching.field }),
        StepBody::Ask(ask) => format!("Approval, {} h to answer, rejected or no answer ends the Run", ask.expires_in_hours),
        StepBody::Wait(wait) => match &wait.until {
            Until::Time { minutes } => format!("Waits {}", duration_text(*minutes)),
            Until::LinearState { state } => format!("Waits until the issue is {state}, up to {} h", wait.timeout_hours),
            Until::PrReview => format!("Waits for a review, up to {} h", wait.timeout_hours),
        },
        StepBody::PullRequest(pr) => [
            "Action",
            if pr.ask_first { "asks first" } else { "opens on its own" },
            if pr.draft { "draft PR" } else { "ready PR" },
            "keeps a receipt",
        ]
        .join(", "),
        StepBody::LinearComment(_) => "Action, posts once per Run".into(),
    }
}

/// A step's settings as `(key, value)`, in the order the TypeScript's objects list their keys; absent options are left
/// out, as an absent key is.
fn settings(step: &FlowStep) -> Vec<(&'static str, String)> {
    let mut out: Vec<(&'static str, String)> = vec![("name", step.name.clone())];
    let mut push = |key: &'static str, value: String| out.push((key, value));
    match &step.body {
        StepBody::Agent(agent) => {
            push("prompt", agent.prompt.clone());
            if let Some(provider) = agent.provider {
                push("provider", provider.id().to_string());
            }
            if let Some(model) = &agent.model {
                push("model", model.clone());
            }
            if let Some(effort) = &agent.effort {
                push("effort", effort.clone());
            }
            if let Some(mode) = &agent.permission_mode {
                push("permissionMode", mode.clone());
            }
            push("chat", format!("{:?}", agent.chat));
            push("output", format!("{:?}", agent.output));
            push("retries", agent.retries.to_string());
            push("onInvalid", format!("{:?}", agent.on_invalid));
        }
        StepBody::If(branching) => {
            push("field", branching.field.clone());
            push("test", branching.test.id().to_string());
            if let Some(value) = &branching.value {
                push("value", value.clone());
            }
        }
        StepBody::Ask(ask) => {
            push("message", ask.message.clone());
            push("expiresInHours", ask.expires_in_hours.to_string());
        }
        StepBody::Wait(wait) => {
            push("until", format!("{:?}", wait.until));
            push("timeoutHours", wait.timeout_hours.to_string());
        }
        StepBody::PullRequest(pr) => {
            push("title", pr.title.clone());
            push("body", pr.body.clone());
            if let Some(base) = &pr.base {
                push("base", base.clone());
            }
            push("draft", pr.draft.to_string());
            push("askFirst", pr.ask_first.to_string());
        }
        StepBody::LinearComment(comment) => push("body", comment.body.clone()),
    }
    out
}

fn setting_words(key: &str) -> String {
    match key {
        "prompt" => "prompt changed",
        "output" => "output changed",
        "model" | "provider" => "model changed",
        "effort" => "effort changed",
        "permissionMode" => "permissions changed",
        "chat" => "Chat changed",
        "retries" => "retries changed",
        "onInvalid" => "invalid output rule changed",
        "field" | "test" | "value" => "test changed",
        "message" => "message changed",
        "expiresInHours" | "timeoutHours" => "time limit changed",
        "until" => "wait changed",
        "title" => "title changed",
        "body" => "text changed",
        "base" => "base branch changed",
        "draft" => "draft setting changed",
        "askFirst" => "approval setting changed",
        "name" => "renamed",
        other => return format!("{other} changed"),
    }
    .to_string()
}

/// What a draft changes from the published steps, one line each: "Added Review", "Classify: prompt changed"
/// (`flowChanges`).
pub fn flow_changes(published: &[FlowStep], draft: &[FlowStep]) -> Vec<String> {
    let before = flatten(published);
    let after = flatten(draft);
    let mut lines = Vec::new();
    for entry in &after {
        let Some(old) = before.iter().find(|old| old.step.id == entry.step.id) else {
            lines.push(format!("Added {}", step_title(entry.step)));
            continue;
        };
        let (old_settings, new_settings) = (settings(old.step), settings(entry.step));
        let mut words: Vec<String> = Vec::new();
        let mut keys: Vec<&str> = Vec::new();
        for (key, _) in old_settings.iter().chain(new_settings.iter()) {
            if !keys.contains(key) {
                keys.push(key);
            }
        }
        for key in keys {
            let lookup = |list: &Vec<(&'static str, String)>| list.iter().find(|(k, _)| *k == key).map(|(_, v)| v.clone());
            if lookup(&old_settings) != lookup(&new_settings) {
                let word = setting_words(key);
                if !words.contains(&word) {
                    words.push(word);
                }
            }
        }
        if old.parent_id != entry.parent_id || old.branch != entry.branch || old.index != entry.index {
            let moved = "moved".to_string();
            if !words.contains(&moved) {
                words.push(moved);
            }
        }
        for word in words {
            lines.push(format!("{}: {word}", step_title(entry.step)));
        }
    }
    for old in &before {
        if !after.iter().any(|entry| entry.step.id == old.step.id) {
            lines.push(format!("Removed {}", step_title(old.step)));
        }
    }
    lines
}

/// One row of a Run's steps (`FlowRunRow`): a step with how it went, or the label of an If's path.
#[derive(Clone, Debug)]
pub enum RunRow<'a> {
    Step { step: &'a FlowStep, depth: usize, status: StepStatus, run: Option<&'a StepRun> },
    Path { path: Branch, parent_id: &'a str, depth: usize, taken: bool, decided: bool, empty: bool },
}

/// A flow Run's steps in run order with how each went; a step on the path an If didn't take is `NotTaken`, and a path's
/// label row comes before its steps (`runRows`).
pub fn run_rows(flow: &FlowRun) -> Vec<RunRow<'_>> {
    fn walk<'a>(flow: &'a FlowRun, steps: &'a [FlowStep], depth: usize, off_path: bool, rows: &mut Vec<RunRow<'a>>) {
        for step in steps {
            let run = flow.state.get(&step.id);
            let status = if off_path { StepStatus::NotTaken } else { run.map_or(StepStatus::Pending, |run| run.status) };
            rows.push(RunRow::Step { step, depth, status, run });
            let StepBody::If(branching) = &step.body else { continue };
            let taken = run.and_then(|run| run.taken);
            for path in [Branch::Yes, Branch::Otherwise] {
                let off = off_path || taken.is_some_and(|taken| taken != path);
                rows.push(RunRow::Path {
                    path,
                    parent_id: &step.id,
                    depth: depth + 1,
                    taken: taken == Some(path),
                    decided: taken.is_some(),
                    empty: branching.path(path).is_empty(),
                });
                walk(flow, branching.path(path), depth + 1, off, rows);
            }
        }
    }
    let mut rows = Vec::new();
    walk(flow, &flow.steps, 0, false, &mut rows);
    rows
}

/// The step a Run is on: the first one running or waiting (`currentStep`).
pub fn current_step(flow: &FlowRun) -> Option<&FlowStep> {
    flatten(&flow.steps)
        .into_iter()
        .find(|entry| flow.state.get(&entry.step.id).is_some_and(|run| matches!(run.status, StepStatus::Running | StepStatus::Waiting)))
        .map(|entry| entry.step)
}

/// The step a Run stopped at: the first failed one (`failedStep`).
pub fn failed_step(flow: &FlowRun) -> Option<&FlowStep> {
    flatten(&flow.steps)
        .into_iter()
        .find(|entry| flow.state.get(&entry.step.id).is_some_and(|run| run.status == StepStatus::Failed))
        .map(|entry| entry.step)
}

/// A Run's state in a few words: "Waiting for you at Open pull request", "Stopped at Implement" (`flowRunText`).
/// `error` is the Run's own, which an ended flow gives as its reason.
pub fn flow_run_text(flow: &FlowRun, error: Option<&str>) -> String {
    let current = current_step(flow);
    match flow.status {
        FlowStatus::Paused => current.map_or("Paused".into(), |step| format!("Paused at {}", step_title(step))),
        FlowStatus::Waiting if current.is_some() => {
            let step = current.expect("checked");
            let approval = flow.state.get(&step.id).and_then(|run| run.approval.as_ref());
            if approval.is_some_and(|approval| approval.decision.is_none()) {
                format!("Waiting for you at {}", step_title(step))
            } else {
                format!("Waiting at {}", step_title(step))
            }
        }
        FlowStatus::Running => current.map_or("Running".into(), |step| format!("Running {}", step_title(step))),
        FlowStatus::Failed => failed_step(flow).map_or("Stopped".into(), |step| format!("Stopped at {}", step_title(step))),
        FlowStatus::Ended => error.filter(|e| !e.is_empty()).map_or("Ended".into(), |e| format!("Ended, {e}")),
        _ => (if flow.dry_run { "Test run done" } else { "Done" }).into(),
    }
}

/// Whether the Run waits on the owner: an approval with no answer yet (`needsAnswer`).
pub fn needs_answer(flow: &FlowRun) -> bool {
    if flow.status != FlowStatus::Waiting {
        return false;
    }
    current_step(flow)
        .and_then(|step| flow.state.get(&step.id))
        .and_then(|run| run.approval.as_ref())
        .is_some_and(|approval| approval.decision.is_none())
}

/// The trigger's values for an event, as the object `trigger.<path>` refs read (`triggerValues`).
pub fn trigger_values(event: Option<&RunEvent>, at: Option<Millis>) -> Value {
    let mut values: Vec<(String, Value)> = Vec::new();
    match event {
        Some(RunEvent::Linear { issue, comment_author, comment_body, .. }) => {
            values.push((
                "issue".into(),
                Value::object([
                    ("key", Value::text(&issue.key)),
                    ("title", Value::text(&issue.title)),
                    ("description", Value::text(&issue.description)),
                    ("url", issue.url.as_ref().map_or(Value::Null, Value::text)),
                    ("labels", Value::text(issue.labels.join(", "))),
                    ("state", Value::text(&issue.state)),
                    ("team", Value::text(&issue.team)),
                ]),
            ));
            if comment_author.is_some() || comment_body.is_some() {
                values.push((
                    "comment".into(),
                    Value::object([
                        ("body", comment_body.as_ref().map_or(Value::Null, Value::text)),
                        ("author", comment_author.as_ref().map_or(Value::Null, Value::text)),
                    ]),
                ));
            }
        }
        Some(RunEvent::Webhook { delivery_id }) => values.push(("delivery".into(), Value::object([("id", Value::text(delivery_id))]))),
        _ => {}
    }
    if let Some(at) = at {
        let time = crate::logic::usage::time::local_time(at, &crate::logic::routines::words::ZONE);
        values.push((
            "time".into(),
            Value::text(format!(
                "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
                time.year,
                time.month,
                time.day,
                time.hour,
                time.minute,
                at.div_euclid(1000).rem_euclid(60),
                at.rem_euclid(1000)
            )),
        ));
    }
    Value::Object(values)
}
