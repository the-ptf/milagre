//! The checks a flow must pass to publish, and the running side (fill a template, test an If, check an output).

use std::collections::HashSet;

use super::tree::*;
use crate::data::routines::flow::*;

fn clean_field(field: &FlowField, where_: &str) -> Result<FlowField, String> {
    let name = field.name.trim().to_string();
    if !is_field_name(&name) {
        return Err(format!("{where_}: \"{name}\" isn't a field name (letters, digits and _; a letter first)"));
    }
    let mut clean = FlowField::new(name.clone(), field.ty);
    if field.ty == FieldType::Choice {
        let mut choices: Vec<String> = Vec::new();
        for choice in field.choices.iter().map(|choice| choice.trim()).filter(|choice| !choice.is_empty()) {
            if !choices.iter().any(|seen| seen == choice) {
                choices.push(choice.to_string());
            }
        }
        if choices.len() < 2 {
            return Err(format!("{where_}: field {name} needs at least two choices"));
        }
        if choices.len() > MAX_CHOICES {
            return Err(format!("{where_}: field {name} has too many choices"));
        }
        clean.choices = choices;
    }
    clean.description =
        field.description.as_deref().map(str::trim).filter(|d| !d.is_empty()).map(|d| d.chars().take(200).collect::<String>());
    Ok(clean)
}

fn bounded(value: u32, min: u32, max: u32, where_: &str, label: &str) -> Result<u32, String> {
    if value < min || value > max {
        return Err(format!("{where_}: {label} must be a whole number from {min} to {max}"));
    }
    Ok(value)
}

fn clean_text(value: &str, max: usize, where_: &str, label: &str, required: bool) -> Result<String, String> {
    if required && value.trim().is_empty() {
        return Err(format!("{where_}: add {label}"));
    }
    if value.chars().count() > max {
        return Err(format!("{where_}: {label} is too long"));
    }
    Ok(value.to_string())
}

fn clean_step(step: &FlowStep, depth: usize) -> Result<FlowStep, String> {
    let id = step.id.as_str();
    if id == "trigger" {
        return Err("\"trigger\" is reserved for the flow input".into());
    }
    if !is_step_id(id) {
        return Err(format!("\"{id}\" isn't a step id (lowercase letters, digits and -)"));
    }
    let name = step.name.trim().to_string();
    if name.is_empty() {
        return Err(format!("Step {id}: add a name"));
    }
    if name.chars().count() > MAX_NAME {
        return Err(format!("Step {id}: the name is too long"));
    }
    let where_ = format!("Step \"{name}\"");
    let body = match &step.body {
        StepBody::Agent(agent) => {
            let prompt = clean_text(&agent.prompt, MAX_PROMPT, &where_, "a prompt", true)?;
            let output: Result<Vec<FlowField>, String> = agent.output.iter().map(|field| clean_field(field, &where_)).collect();
            let output = output?;
            if output.len() > MAX_FIELDS {
                return Err(format!("{where_}: too many output fields"));
            }
            let names: HashSet<&str> = output.iter().map(|field| field.name.as_str()).collect();
            if names.len() != output.len() {
                return Err(format!("{where_}: two output fields have the same name"));
            }
            let retries = bounded(agent.retries, 0, MAX_RETRIES, &where_, "retries")?;
            StepBody::Agent(AgentStep { prompt, output, retries, ..agent.clone() })
        }
        StepBody::If(branching) => {
            if depth >= MAX_DEPTH {
                return Err(format!("{where_}: Ifs nest {MAX_DEPTH} deep at most"));
            }
            let field = branching.field.trim().to_string();
            if field.is_empty() {
                return Err(format!("{where_}: choose a field to test"));
            }
            let value = if branching.test == Test::IsSet {
                None
            } else {
                Some(clean_text(branching.value.as_deref().unwrap_or(""), 200, &where_, "a value", true)?)
            };
            StepBody::If(IfStep {
                field,
                test: branching.test,
                value,
                yes: clean_steps(&branching.yes, depth + 1)?,
                otherwise: clean_steps(&branching.otherwise, depth + 1)?,
            })
        }
        StepBody::Ask(ask) => StepBody::Ask(AskStep {
            message: clean_text(&ask.message, MAX_TEXT, &where_, "a message", false)?,
            expires_in_hours: bounded(ask.expires_in_hours, 1, MAX_ASK_HOURS, &where_, "the time limit")?,
        }),
        StepBody::Wait(wait) => {
            let until = match &wait.until {
                Until::Time { minutes } => Until::Time { minutes: bounded(*minutes, 1, MAX_WAIT_MINUTES, &where_, "minutes")? },
                Until::LinearState { state } => {
                    Until::LinearState { state: clean_text(state, 80, &where_, "a state", true)?.trim().to_string() }
                }
                Until::PrReview => Until::PrReview,
            };
            StepBody::Wait(WaitStep { until, timeout_hours: bounded(wait.timeout_hours, 1, MAX_TIMEOUT_HOURS, &where_, "the time limit")? })
        }
        StepBody::PullRequest(pr) => StepBody::PullRequest(PullRequestStep {
            title: clean_text(&pr.title, 300, &where_, "a title", true)?,
            body: clean_text(&pr.body, MAX_TEXT, &where_, "a description", false)?,
            base: pr.base.as_deref().map(str::trim).filter(|b| !b.is_empty()).map(str::to_string),
            draft: pr.draft,
            ask_first: pr.ask_first,
        }),
        StepBody::LinearComment(comment) => {
            StepBody::LinearComment(CommentStep { body: clean_text(&comment.body, MAX_TEXT, &where_, "the comment", true)? })
        }
    };
    Ok(FlowStep { id: step.id.clone(), name, body })
}

fn clean_steps(steps: &[FlowStep], depth: usize) -> Result<Vec<FlowStep>, String> {
    steps.iter().map(|step| clean_step(step, depth)).collect()
}

/// The flow's steps checked and cleaned, or the first problem: the shape of each step, then what the flow as a whole
/// needs (unique ids, at most 40 steps, every `{{ref}}` and If field readable where it is used, Linear steps only under
/// a Linear trigger, a review wait only after a pull request) (`checkFlowSteps`).
pub fn check_flow_steps(steps: &[FlowStep], trigger: TriggerKind) -> Result<Vec<FlowStep>, String> {
    let clean = clean_steps(steps, 0)?;
    match flow_problems(&clean, trigger).into_iter().next() {
        Some(problem) => Err(problem.message),
        None => Ok(clean),
    }
}

/// A problem with a flow: the step it is about (none for the flow as a whole) and what is wrong.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Problem {
    pub step_id: Option<String>,
    pub message: String,
}

/// Every problem with a flow; empty when it can run (`flowProblems`).
pub fn flow_problems(steps: &[FlowStep], trigger: TriggerKind) -> Vec<Problem> {
    let mut problems = Vec::new();
    let mut add = |step_id: Option<&str>, message: String| problems.push(Problem { step_id: step_id.map(str::to_string), message });
    let all = flatten(steps);
    if all.is_empty() {
        add(None, "Add at least one step".into());
    }
    if all.len() > MAX_STEPS {
        add(None, format!("A flow has {MAX_STEPS} steps at most"));
    }
    let mut seen = HashSet::new();
    for entry in &all {
        if !seen.insert(entry.step.id.as_str()) {
            add(Some(&entry.step.id), format!("Two steps have the id {}", entry.step.id));
        }
    }
    for entry in &all {
        let step = entry.step;
        let readable: HashSet<String> = fields_before(steps, Some(&step.id), trigger).into_iter().map(|field| field.ref_).collect();
        for read in step_reads(step) {
            if !readable.contains(&read) {
                add(Some(&step.id), format!("\"{}\" reads {read}, which no earlier step gives", step.name));
            }
        }
        match &step.body {
            StepBody::Agent(agent) if agent.prompt.trim().is_empty() => add(Some(&step.id), format!("\"{}\" needs a prompt", step.name)),
            StepBody::If(branching) if branching.field.is_empty() => {
                add(Some(&step.id), format!("\"{}\" needs a field to test", step.name));
            }
            _ => {}
        }
        let needs_issue = match &step.body {
            StepBody::LinearComment(_) => true,
            StepBody::Wait(wait) => matches!(wait.until, Until::LinearState { .. }),
            _ => false,
        };
        if needs_issue && trigger != TriggerKind::Linear {
            add(Some(&step.id), format!("\"{}\" needs a Linear trigger", step.name));
        }
        if let StepBody::Wait(WaitStep { until: Until::PrReview, .. }) = &step.body
            && !steps_before(steps, &step.id).iter().any(|earlier| earlier.kind() == StepKind::PullRequest)
        {
            add(Some(&step.id), format!("\"{}\" waits for a review, so a pull request must come first", step.name));
        }
    }
    problems
}

/// A draft as saved while it is edited: at most 40 steps, three Ifs deep, and nothing else checked (a step may still lack
/// its prompt). Publishing runs `check_flow_steps` (`checkDraftSteps`).
pub fn check_draft_steps(steps: &[FlowStep]) -> Result<Vec<FlowStep>, String> {
    fn visit(list: &[FlowStep], depth: usize) -> Result<(), String> {
        if depth > MAX_DEPTH {
            return Err(format!("Ifs nest {MAX_DEPTH} deep at most"));
        }
        for step in list {
            if !is_step_id(&step.id) {
                return Err("A step is missing its id or type".into());
            }
            if let StepBody::If(branching) = &step.body {
                visit(&branching.yes, depth + 1)?;
                visit(&branching.otherwise, depth + 1)?;
            }
        }
        Ok(())
    }
    visit(steps, 0)?;
    if flatten(steps).len() > MAX_STEPS {
        return Err(format!("A flow has {MAX_STEPS} steps at most"));
    }
    Ok(steps.to_vec())
}

/// `value` read through a dotted path (`readRef`); `None` for a part that is not there.
pub fn read_ref<'a>(values: &'a Value, ref_: &str) -> Option<&'a Value> {
    let mut current = values;
    for part in ref_.split('.') {
        let Value::Object(entries) = current else { return None };
        current = &entries.iter().find(|(key, _)| key == part)?.1;
    }
    Some(current)
}

fn value_text(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::Bool(on) => on.to_string(),
        Value::Num(n) => n.to_string(),
        Value::Text(text) => text.clone(),
        Value::Object(entries) => {
            let inner: Vec<String> = entries.iter().map(|(key, value)| format!("\"{key}\":{}", json_value(value))).collect();
            format!("{{{}}}", inner.join(","))
        }
    }
}

fn json_value(value: &Value) -> String {
    match value {
        Value::Text(text) => format!("\"{text}\""),
        Value::Null => "null".into(),
        other => value_text(other),
    }
}

/// `text` with every `{{ref}}` replaced by what it reads; a ref with nothing to read becomes empty (`fillTemplate`).
pub fn fill_template(text: &str, values: &Value) -> String {
    let mut out = String::new();
    let mut at = 0;
    for found in scan_placeholders(text) {
        out.push_str(&text[at..found.start]);
        if let Some(value) = read_ref(values, &found.name) {
            out.push_str(&value_text(value));
        }
        at = found.end;
    }
    out.push_str(&text[at..]);
    out
}

/// Whether an If's test holds for `values` (`testCondition`).
pub fn test_condition(field: &str, test: Test, value: &str, values: &Value) -> bool {
    let found = read_ref(values, field);
    if test == Test::IsSet {
        return match found {
            None | Some(Value::Null) | Some(Value::Bool(false)) => false,
            Some(Value::Text(text)) => !text.is_empty(),
            Some(_) => true,
        };
    }
    let actual = found.map(value_text).unwrap_or_default().trim().to_lowercase();
    let expected = value.trim().to_lowercase();
    if test == Test::Contains {
        return actual.contains(&expected);
    }
    let options: Vec<&str> =
        expected.split(',').flat_map(|part| part.split(" or ")).map(str::trim).filter(|part| !part.is_empty()).collect();
    let matches = if options.len() > 1 { options.contains(&actual.as_str()) } else { actual == expected };
    if test == Test::Is { matches } else { !matches }
}

/// `value` checked against an agent step's fields: each in its type, or what to fix, for the agent to read
/// (`checkOutput`).
pub fn check_output(fields: &[FlowField], value: &Value) -> Result<Vec<(String, Value)>, String> {
    let Value::Object(entries) = value else { return Err("Send the fields as an object".into()) };
    let mut output = Vec::new();
    let mut errors = Vec::new();
    for field in fields {
        let raw = entries.iter().find(|(key, _)| key == &field.name).map(|(_, value)| value);
        let raw = match raw {
            None | Some(Value::Null) => {
                errors.push(format!("{} is missing", field.name));
                continue;
            }
            Some(Value::Text(text)) if text.is_empty() => {
                errors.push(format!("{} is missing", field.name));
                continue;
            }
            Some(raw) => raw,
        };
        let text = value_text(raw);
        let trimmed = text.trim();
        match field.ty {
            FieldType::Choice => match field.choices.iter().find(|choice| choice.to_lowercase() == trimmed.to_lowercase()) {
                Some(choice) => output.push((field.name.clone(), Value::Text(choice.clone()))),
                None => errors.push(format!("{} must be one of {}", field.name, field.choices.join(", "))),
            },
            FieldType::YesNo => {
                if let Value::Bool(on) = raw {
                    output.push((field.name.clone(), Value::Bool(*on)));
                } else if trimmed.eq_ignore_ascii_case("yes") || trimmed.eq_ignore_ascii_case("true") {
                    output.push((field.name.clone(), Value::Bool(true)));
                } else if trimmed.eq_ignore_ascii_case("no") || trimmed.eq_ignore_ascii_case("false") {
                    output.push((field.name.clone(), Value::Bool(false)));
                } else {
                    errors.push(format!("{} must be yes or no", field.name));
                }
            }
            FieldType::Number => match trimmed.parse::<f64>() {
                Ok(number) if number.is_finite() => output.push((field.name.clone(), Value::Num(number))),
                _ => errors.push(format!("{} must be a number", field.name)),
            },
            FieldType::Link => {
                let link = trimmed.strip_prefix("https://").or_else(|| trimmed.strip_prefix("http://"));
                if link.is_some_and(|rest| !rest.is_empty() && !rest.contains(char::is_whitespace)) {
                    output.push((field.name.clone(), Value::Text(trimmed.to_string())));
                } else {
                    errors.push(format!("{} must be an http(s) link", field.name));
                }
            }
            FieldType::Text => output.push((field.name.clone(), Value::Text(text.chars().take(4000).collect()))),
        }
    }
    if errors.is_empty() { Ok(output) } else { Err(errors.join("; ")) }
}

/// The lines appended to an agent step's prompt telling it how to hand its output back (`outputInstructions`).
pub fn output_instructions(fields: &[FlowField]) -> String {
    if fields.is_empty() {
        return "When you are done, call the flow_step_output tool once with an empty object.".into();
    }
    let mut lines = vec!["When you are done, call the flow_step_output tool once with these fields:".to_string()];
    for field in fields {
        let kind = match field.ty {
            FieldType::Choice => format!("one of {}", field.choices.join(", ")),
            FieldType::YesNo => "yes or no".into(),
            FieldType::Number => "a number".into(),
            FieldType::Link => "an http(s) link".into(),
            FieldType::Text => "text".into(),
        };
        let description = field.description.as_ref().map_or(String::new(), |d| format!(" ({d})"));
        lines.push(format!("- {}: {kind}{description}", field.name));
    }
    lines.join("\n")
}

/// Short text for a step's output: "complexity large, area relay" (`outputSummary`).
pub fn output_summary(output: &[(String, Value)]) -> String {
    output
        .iter()
        .filter(|(_, value)| !matches!(value, Value::Text(text) if text.chars().count() > 40))
        .take(3)
        .map(|(key, value)| match value {
            Value::Bool(on) => format!("{key} {}", if *on { "yes" } else { "no" }),
            other => format!("{key} {}", value_text(other)),
        })
        .collect::<Vec<_>>()
        .join(", ")
}
