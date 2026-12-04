//! The step types and limits, the tree edits, and what each step can read.

use std::collections::HashSet;

use crate::data::routines::flow::*;

pub const MAX_STEPS: usize = 40;
pub const MAX_DEPTH: usize = 3;
pub const MAX_NAME: usize = 60;
pub const MAX_PROMPT: usize = 4000;
pub const MAX_TEXT: usize = 2000;
pub const MAX_FIELDS: usize = 12;
pub const MAX_CHOICES: usize = 12;
pub const MAX_ASK_HOURS: u32 = 168;
pub const MAX_WAIT_MINUTES: u32 = 10080;
pub const MAX_TIMEOUT_HOURS: u32 = 168;
pub const MAX_RETRIES: u32 = 5;

/// The words for a step type: the Add step menu's name, a tile's name and what it does.
#[derive(Clone, Copy, Debug)]
pub struct StepType {
    pub kind: StepKind,
    pub name: &'static str,
    pub short: &'static str,
    pub description: &'static str,
}

/// `FLOW_STEP_TYPES`, in the order the Add step menu lists them.
pub const STEP_TYPES: [StepType; 6] = [
    StepType {
        kind: StepKind::Agent,
        name: "Ask an agent",
        short: "Ask an agent",
        description: "A turn in a Chat that returns fields you define",
    },
    StepType { kind: StepKind::If, name: "If", short: "If", description: "Pick a path from a field of an earlier step" },
    StepType { kind: StepKind::Ask, name: "Ask me", short: "Ask me", description: "Waits for your approval on any device" },
    StepType { kind: StepKind::Wait, name: "Wait for", short: "Wait for", description: "A Linear state, a PR review or a time" },
    StepType {
        kind: StepKind::PullRequest,
        name: "Open pull request",
        short: "Open PR",
        description: "Asks first, keeps a receipt, never opens twice",
    },
    StepType { kind: StepKind::LinearComment, name: "Comment on Linear", short: "Comment", description: "Posts to the issue once per Run" },
];

pub fn step_type(kind: StepKind) -> StepType {
    STEP_TYPES.into_iter().find(|ty| ty.kind == kind).expect("every kind has a type")
}

/// A field a step can read, as `{{ref}}` in its texts or an If's field.
#[derive(Clone, Debug, PartialEq)]
pub struct Readable {
    pub ref_: String,
    pub label: String,
    pub ty: FieldType,
    pub choices: Vec<String>,
    /// The step that gives it, "Trigger" for the trigger's.
    pub step_name: String,
}

/// What the trigger gives every step: `(path, type, label)`.
fn trigger_table(kind: TriggerKind) -> &'static [(&'static str, FieldType, &'static str)] {
    use FieldType::{Link, Text};
    match kind {
        TriggerKind::Linear => &[
            ("issue.key", Text, "issue.key"),
            ("issue.title", Text, "issue.title"),
            ("issue.description", Text, "issue.body"),
            ("issue.url", Link, "issue.url"),
            ("issue.labels", Text, "issue.labels"),
            ("issue.state", Text, "issue.state"),
            ("issue.team", Text, "issue.team"),
            ("comment.body", Text, "comment.body"),
            ("comment.author", Text, "comment.author"),
        ],
        TriggerKind::Webhook => &[("delivery.id", Text, "delivery.id")],
        TriggerKind::Schedule => &[("time", Text, "time")],
        TriggerKind::PullRequest => &[],
    }
}

/// The trigger's fields as refs a step can read (`triggerFields`).
pub fn trigger_fields(kind: TriggerKind) -> Vec<Readable> {
    trigger_table(kind)
        .iter()
        .map(|(path, ty, label)| Readable {
            ref_: format!("trigger.{path}"),
            label: (*label).to_string(),
            ty: *ty,
            choices: Vec::new(),
            step_name: "Trigger".into(),
        })
        .collect()
}

pub(super) fn is_step_id(id: &str) -> bool {
    let mut chars = id.chars();
    chars.next().is_some_and(|c| c.is_ascii_lowercase())
        && id.len() <= 40
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

pub fn is_field_name(name: &str) -> bool {
    let mut chars = name.chars();
    chars.next().is_some_and(|c| c.is_ascii_alphabetic()) && name.len() <= 40 && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// A step id made from `name` that no step in `steps` has: "classify", then "classify-2" (`newStepId`).
pub fn new_step_id(steps: &[FlowStep], name: &str) -> String {
    let taken: HashSet<String> = flatten(steps).into_iter().map(|entry| entry.step.id.clone()).collect();
    let mut base = String::new();
    for c in name.to_lowercase().chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            base.push(c);
        } else if !base.ends_with('-') {
            base.push('-');
        }
    }
    let base = base.trim_matches('-').trim_start_matches(|c: char| !c.is_ascii_lowercase()).to_string();
    let base: String = base.chars().take(32).collect();
    let base = if base.is_empty() { "step".to_string() } else { base };
    if !taken.contains(&base) {
        return base;
    }
    (2..).map(|n| format!("{base}-{n}")).find(|id| !taken.contains(id)).expect("an unused id")
}

/// A new step of `kind` with the defaults the editor starts from (`newStep`).
pub fn new_step(kind: StepKind, steps: &[FlowStep]) -> FlowStep {
    let (name, id_from, body) = match kind {
        StepKind::Agent => (
            "Ask an agent",
            "agent",
            StepBody::Agent(AgentStep {
                prompt: String::new(),
                provider: None,
                model: None,
                effort: None,
                permission_mode: None,
                chat: ChatUse::Run,
                output: Vec::new(),
                retries: 1,
                on_invalid: OnInvalid::AskOnce,
            }),
        ),
        StepKind::If => (
            "If",
            "if",
            StepBody::If(IfStep {
                field: String::new(),
                test: Test::Is,
                value: Some(String::new()),
                yes: Vec::new(),
                otherwise: Vec::new(),
            }),
        ),
        StepKind::Ask => {
            ("Ask before going on", "Ask before going on", StepBody::Ask(AskStep { message: String::new(), expires_in_hours: 24 }))
        }
        StepKind::Wait => ("Wait", "Wait", StepBody::Wait(WaitStep { until: Until::Time { minutes: 60 }, timeout_hours: 24 })),
        StepKind::PullRequest => (
            "Open pull request",
            "Open pull request",
            StepBody::PullRequest(PullRequestStep {
                title: "{{trigger.issue.key}} {{trigger.issue.title}}".into(),
                body: String::new(),
                base: None,
                draft: true,
                ask_first: true,
            }),
        ),
        StepKind::LinearComment => ("Comment on Linear", "Comment on Linear", StepBody::LinearComment(CommentStep { body: String::new() })),
    };
    FlowStep { id: new_step_id(steps, id_from), name: name.to_string(), body }
}

/// A step with where it sits (`flattenSteps`): `depth` (0 at the top), the If it is under and which path, and its
/// `index` in that list.
#[derive(Clone, Copy, Debug)]
pub struct Flat<'a> {
    pub step: &'a FlowStep,
    pub depth: usize,
    pub parent_id: Option<&'a str>,
    pub branch: Option<Branch>,
    pub index: usize,
}

/// Every step in run order.
pub fn flatten(steps: &[FlowStep]) -> Vec<Flat<'_>> {
    fn walk<'a>(steps: &'a [FlowStep], depth: usize, parent: Option<&'a str>, branch: Option<Branch>, out: &mut Vec<Flat<'a>>) {
        for (index, step) in steps.iter().enumerate() {
            out.push(Flat { step, depth, parent_id: parent, branch, index });
            if let StepBody::If(branching) = &step.body {
                walk(&branching.yes, depth + 1, Some(&step.id), Some(Branch::Yes), out);
                walk(&branching.otherwise, depth + 1, Some(&step.id), Some(Branch::Otherwise), out);
            }
        }
    }
    let mut out = Vec::new();
    walk(steps, 0, None, None, &mut out);
    out
}

/// The step with `id`, if any.
pub fn find_step<'a>(steps: &'a [FlowStep], id: &str) -> Option<&'a FlowStep> {
    flatten(steps).into_iter().find(|entry| entry.step.id == id).map(|entry| entry.step)
}

type Edit<'a> = &'a mut dyn FnMut(Vec<FlowStep>, Option<&str>, Option<Branch>) -> Vec<FlowStep>;

/// Rebuilds the tree with `edit(list, parentId, branch)` applied to every list (the top one too), deepest first.
fn map_lists(steps: &[FlowStep], edit: Edit<'_>, parent: Option<&str>, branch: Option<Branch>) -> Vec<FlowStep> {
    let mut list = Vec::with_capacity(steps.len());
    for step in steps {
        let mut next = step.clone();
        if let (StepBody::If(from), StepBody::If(to)) = (&step.body, &mut next.body) {
            to.yes = map_lists(&from.yes, &mut *edit, Some(&step.id), Some(Branch::Yes));
            to.otherwise = map_lists(&from.otherwise, &mut *edit, Some(&step.id), Some(Branch::Otherwise));
        }
        list.push(next);
    }
    edit(list, parent, branch)
}

/// Where a step goes: the list under If `parent_id`'s `branch` (the top list when `parent_id` is `None`) and the index.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Where {
    pub parent_id: Option<String>,
    pub branch: Option<Branch>,
    pub index: Option<usize>,
}

impl Where {
    pub fn top(index: usize) -> Self {
        Where { parent_id: None, branch: None, index: Some(index) }
    }

    pub fn path(parent: &str, branch: Branch, index: usize) -> Self {
        Where { parent_id: Some(parent.to_string()), branch: Some(branch), index: Some(index) }
    }
}

/// `steps` with `step` put at `where_` (`insertStep`); an error for a place that is not in the flow.
pub fn insert_step(steps: &[FlowStep], where_: &Where, step: FlowStep) -> Result<Vec<FlowStep>, String> {
    let mut placed = false;
    let mut once = Some(step);
    let next = map_lists(
        steps,
        &mut |list, parent, branch| {
            if parent != where_.parent_id.as_deref() || (where_.parent_id.is_some() && branch != where_.branch) {
                return list;
            }
            let Some(step) = once.take() else { return list };
            placed = true;
            let at = where_.index.unwrap_or(list.len()).min(list.len());
            let mut list = list;
            list.insert(at, step);
            list
        },
        None,
        None,
    );
    if placed { Ok(next) } else { Err("No such place in the flow".into()) }
}

/// `steps` without the step `id`, and for an If the steps on its paths (`removeStep`).
pub fn remove_step(steps: &[FlowStep], id: &str) -> Vec<FlowStep> {
    map_lists(steps, &mut |list, _, _| list.into_iter().filter(|step| step.id != id).collect(), None, None)
}

/// `steps` with the step `id` replaced by `next` (`replaceStep`). An If keeps its paths: they change by inserting,
/// moving and removing steps, never by replacing the If.
pub fn replace_step(steps: &[FlowStep], id: &str, next: &FlowStep) -> Vec<FlowStep> {
    map_lists(
        steps,
        &mut |list, _, _| {
            list.into_iter()
                .map(|step| {
                    if step.id != id {
                        return step;
                    }
                    match (&step.body, &next.body) {
                        (StepBody::If(old), StepBody::If(new)) => FlowStep {
                            id: next.id.clone(),
                            name: next.name.clone(),
                            body: StepBody::If(IfStep { yes: old.yes.clone(), otherwise: old.otherwise.clone(), ..new.clone() }),
                        },
                        _ => next.clone(),
                    }
                })
                .collect()
        },
        None,
        None,
    )
}

/// `steps` with step `id` moved one place up (-1) or down (+1) within its list; unchanged at an end (`moveStep`).
pub fn move_step(steps: &[FlowStep], id: &str, by: i32) -> Vec<FlowStep> {
    map_lists(
        steps,
        &mut |mut list, _, _| {
            let Some(at) = list.iter().position(|step| step.id == id) else { return list };
            let to = at as i64 + i64::from(by);
            if to < 0 || to >= list.len() as i64 {
                return list;
            }
            list.swap(at, to as usize);
            list
        },
        None,
        None,
    )
}

/// The steps that have run by the time step `id` starts, on any path that reaches it: the earlier steps of its list, and of
/// every list above it (an If's paths come after the If itself, so the If's own earlier steps count, its other path not).
pub(super) fn steps_before<'a>(steps: &'a [FlowStep], id: &str) -> Vec<&'a FlowStep> {
    fn search<'a>(list: &'a [FlowStep], id: &str, before: &mut Vec<&'a FlowStep>) -> bool {
        for step in list {
            if step.id == id {
                return true;
            }
            if let StepBody::If(branching) = &step.body {
                let mark = before.len();
                before.push(step);
                if search(&branching.yes, id, before) {
                    return true;
                }
                before.truncate(mark + 1);
                if search(&branching.otherwise, id, before) {
                    return true;
                }
                before.truncate(mark);
            }
            before.push(step);
        }
        false
    }
    let mut before = Vec::new();
    search(steps, id, &mut before);
    before
}

/// The fields step `id` can read: the trigger's, then each earlier agent step's outputs, then an earlier pull request's
/// url. With no `id`, every agent step's fields (`fieldsBefore`).
pub fn fields_before(steps: &[FlowStep], id: Option<&str>, trigger: TriggerKind) -> Vec<Readable> {
    let earlier: Vec<&FlowStep> = match id {
        Some(id) => steps_before(steps, id),
        None => flatten(steps).into_iter().map(|entry| entry.step).collect(),
    };
    let mut fields = trigger_fields(trigger);
    for step in &earlier {
        if let StepBody::Agent(agent) = &step.body {
            for field in &agent.output {
                fields.push(Readable {
                    ref_: format!("{}.{}", step.id, field.name),
                    label: field.name.clone(),
                    ty: field.ty,
                    choices: field.choices.clone(),
                    step_name: step.name.clone(),
                });
            }
        }
    }
    for step in &earlier {
        if step.kind() == StepKind::PullRequest {
            fields.push(Readable {
                ref_: format!("{}.url", step.id),
                label: "url".into(),
                ty: FieldType::Link,
                choices: Vec::new(),
                step_name: step.name.clone(),
            });
        }
    }
    fields
}

/// The refs a text reads as `{{ref}}`, each once, in order (`placeholders`).
pub fn placeholders(text: &str) -> Vec<String> {
    let mut refs: Vec<String> = Vec::new();
    for found in scan_placeholders(text) {
        if !refs.contains(&found.name) {
            refs.push(found.name);
        }
    }
    refs
}

pub(super) struct Found {
    pub(super) start: usize,
    pub(super) end: usize,
    pub(super) name: String,
}

/// `{{\s*([a-zA-Z][\w.-]*)\s*}}`, scanned by hand.
pub(super) fn scan_placeholders(text: &str) -> Vec<Found> {
    let bytes = text.as_bytes();
    let mut found = Vec::new();
    let mut at = 0;
    while at + 1 < bytes.len() {
        if bytes[at] != b'{' || bytes[at + 1] != b'{' {
            at += 1;
            continue;
        }
        let mut i = at + 2;
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let name_start = i;
        if i < bytes.len() && bytes[i].is_ascii_alphabetic() {
            i += 1;
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || matches!(bytes[i], b'_' | b'.' | b'-')) {
                i += 1;
            }
            let name_end = i;
            while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            if i + 1 < bytes.len() && bytes[i] == b'}' && bytes[i + 1] == b'}' {
                found.push(Found { start: at, end: i + 2, name: text[name_start..name_end].to_string() });
                at = i + 2;
                continue;
            }
        }
        at += 1;
    }
    found
}

/// What a step reads: the refs in its texts and, for an If, its field (`stepReads`).
pub fn step_reads(step: &FlowStep) -> Vec<String> {
    match &step.body {
        StepBody::Agent(agent) => placeholders(&agent.prompt),
        StepBody::If(branching) => {
            if branching.field.is_empty() {
                Vec::new()
            } else {
                vec![branching.field.clone()]
            }
        }
        StepBody::Ask(ask) => placeholders(&ask.message),
        StepBody::PullRequest(pr) => {
            let mut refs = placeholders(&pr.title);
            for found in placeholders(&pr.body) {
                if !refs.contains(&found) {
                    refs.push(found);
                }
            }
            refs
        }
        StepBody::LinearComment(comment) => placeholders(&comment.body),
        StepBody::Wait(_) => Vec::new(),
    }
}

/// How many steps read `ref_` (`usedBy`).
pub fn used_by(steps: &[FlowStep], ref_: &str) -> usize {
    flatten(steps).into_iter().filter(|entry| step_reads(entry.step).iter().any(|read| read == ref_)).count()
}
