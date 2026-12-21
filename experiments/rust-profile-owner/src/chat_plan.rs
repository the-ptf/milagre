//! A Chat's task list and phases, as shared/chat-plan.mjs keeps them and chat-plan-tools.cjs shows them.
use milagre_owner_store::jsjson;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};

const MAX_DEPTH: usize = 3;
const MAX_TASKS: usize = 100;
const MAX_PHASES: usize = 200;

fn text(value: Option<&Value>) -> String {
    value
        .and_then(Value::as_str)
        .map(|text| milagre_tools::schema::js_trim(text).to_owned())
        .unwrap_or_default()
}

fn truthy(value: &Value) -> bool {
    jsjson::truthy(Some(value))
}

/// `${value}` for the ids and titles a plan holds.
fn shown(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        other => jsjson::to_string(other),
    }
}

fn tasks_of(plan: Option<&Value>) -> Vec<Value> {
    plan.and_then(|plan| plan["tasks"].as_array())
        .cloned()
        .unwrap_or_default()
}

fn by_id(tasks: &[Value], out: &mut HashMap<String, Value>, order: &mut Vec<String>) {
    for task in tasks {
        let id = task["id"].as_str().unwrap_or_default().to_owned();
        if out.insert(id.clone(), task.clone()).is_none() {
            order.push(id);
        }
        if let Some(children) = task["children"].as_array() {
            by_id(children, out, order);
        }
    }
}

fn derive(tasks: &[Value]) -> Vec<Value> {
    tasks
        .iter()
        .map(|task| {
            let mut task = task.as_object().cloned().unwrap_or_default();
            let children = task
                .get("children")
                .and_then(Value::as_array)
                .filter(|children| !children.is_empty())
                .cloned();
            let Some(children) = children else {
                task.shift_remove("children");
                return Value::Object(task);
            };
            let children = derive(&children);
            let done = children
                .iter()
                .filter(|child| child["status"] == "completed")
                .count();
            let status = if done == children.len() {
                "completed"
            } else if done > 0
                || children
                    .iter()
                    .any(|child| child["status"] == "in_progress")
            {
                "in_progress"
            } else {
                "pending"
            };
            task.insert("status".into(), json!(status));
            task.insert("children".into(), Value::Array(children));
            Value::Object(task)
        })
        .collect()
}

fn phases_of(plan: Option<&Value>) -> Value {
    plan.and_then(|plan| plan.get("phases"))
        .cloned()
        .unwrap_or_else(|| json!([]))
}

struct Builder<'a> {
    known: &'a HashMap<String, Value>,
    explicit: HashSet<String>,
    count: usize,
}

impl Builder<'_> {
    fn build(&mut self, items: &[Value], prefix: &str, depth: usize) -> Result<Vec<Value>, String> {
        if depth > MAX_DEPTH {
            return Err(format!(
                "Tasks nest at most {MAX_DEPTH} levels; \"{}\" is level {depth}.",
                text(items.first().and_then(|item| item.get("title")))
            ));
        }
        let mut next = 1;
        let mut out = Vec::new();
        for (index, item) in items.iter().enumerate() {
            let title = text(item.get("title"));
            if title.is_empty() {
                return Err(format!("Task {prefix}{} has no title.", index + 1));
            }
            self.count += 1;
            if self.count > MAX_TASKS {
                return Err(format!("A task list holds at most {MAX_TASKS} tasks."));
            }
            let named = text(item.get("id"));
            let id = if named.is_empty() {
                while self.explicit.contains(&format!("{prefix}{next}")) {
                    next += 1;
                }
                let id = format!("{prefix}{next}");
                self.explicit.insert(id.clone());
                id
            } else {
                named.clone()
            };
            let previous = (!named.is_empty()).then(|| self.known.get(&id)).flatten();
            let active = text(item.get("activeForm"));
            let active = if active.is_empty() {
                previous
                    .and_then(|task| task.get("activeForm"))
                    .filter(|form| truthy(form))
                    .cloned()
            } else {
                Some(json!(active))
            };
            let children = item["children"]
                .as_array()
                .filter(|children| !children.is_empty())
                .map(|children| self.build(children, &format!("{id}."), depth + 1))
                .transpose()?;
            let mut task = Map::new();
            task.insert("id".into(), json!(id));
            task.insert("title".into(), json!(title));
            if let Some(active) = active {
                task.insert("activeForm".into(), active);
            }
            let status = item
                .get("status")
                .filter(|status| !status.is_null())
                .or_else(|| previous.and_then(|task| task.get("status")))
                .filter(|status| !status.is_null())
                .cloned()
                .unwrap_or_else(|| json!("pending"));
            task.insert("status".into(), status);
            if let Some(children) = children {
                task.insert("children".into(), Value::Array(children));
            }
            out.push(Value::Object(task));
        }
        Ok(out)
    }
}

fn collect(items: &[Value], explicit: &mut HashSet<String>) -> Result<(), String> {
    for item in items {
        let id = text(item.get("id"));
        if !id.is_empty() && !explicit.insert(id.clone()) {
            return Err(format!("Task id {id} is used twice."));
        }
        if let Some(children) = item["children"].as_array() {
            collect(children, explicit)?;
        }
    }
    Ok(())
}

pub fn set_tasks(plan: Option<&Value>, input: &[Value], now: i64) -> Result<Value, String> {
    let mut known = HashMap::new();
    by_id(&tasks_of(plan), &mut known, &mut Vec::new());
    let mut explicit = HashSet::new();
    collect(input, &mut explicit)?;
    let mut builder = Builder {
        known: &known,
        explicit,
        count: 0,
    };
    let tasks = derive(&builder.build(input, "", 1)?);
    Ok(json!({"source": "milagre", "tasks": tasks, "phases": phases_of(plan), "updatedAt": now}))
}

pub fn update_task(plan: Option<&Value>, change: &Value, now: i64) -> Result<Value, String> {
    let Some(plan) = plan.filter(|plan| plan["source"] == "milagre") else {
        return Err("This Chat has no task list yet: write one with tasks_set.".into());
    };
    let mut all = HashMap::new();
    let mut order = Vec::new();
    by_id(&tasks_of(Some(plan)), &mut all, &mut order);
    let id = change["id"].as_str().unwrap_or_default();
    let Some(target) = all.get(id) else {
        return Err(format!("No task {id}. Task ids: {}.", order.join(", ")));
    };
    let has_children = target["children"]
        .as_array()
        .is_some_and(|children| !children.is_empty());
    if truthy(&change["status"]) && has_children {
        return Err(format!(
            "Task {id} has subtasks: set the status of its subtasks instead."
        ));
    }
    fn patch(tasks: &[Value], change: &Value, id: &str) -> Vec<Value> {
        tasks
            .iter()
            .map(|task| {
                let mut task = task.as_object().cloned().unwrap_or_default();
                if task.get("id").and_then(Value::as_str) == Some(id) {
                    let title = text(change.get("title"));
                    if !title.is_empty() {
                        task.insert("title".into(), json!(title));
                    }
                    let active = text(change.get("activeForm"));
                    if !active.is_empty() {
                        task.insert("activeForm".into(), json!(active));
                    }
                    if truthy(&change["status"]) {
                        task.insert("status".into(), change["status"].clone());
                    }
                } else if let Some(children) = task.get("children").and_then(Value::as_array) {
                    let children = patch(children, change, id);
                    task.insert("children".into(), Value::Array(children));
                }
                Value::Object(task)
            })
            .collect()
    }
    let mut next = plan.as_object().cloned().unwrap_or_default();
    next.insert(
        "tasks".into(),
        Value::Array(derive(&patch(&tasks_of(Some(plan)), change, id))),
    );
    next.insert("updatedAt".into(), json!(now));
    Ok(Value::Object(next))
}

pub fn current_phase(plan: Option<&Value>) -> Option<&str> {
    plan?["phases"].as_array()?.last()?["phase"].as_str()
}

/// The same phase twice in a row is one entry.
pub fn set_phase(plan: Option<&Value>, phase: &str, now: i64) -> Value {
    let base = plan.filter(|plan| truthy(plan)).cloned().unwrap_or_else(
        || json!({"source": "native", "tasks": [], "phases": [], "updatedAt": now}),
    );
    if current_phase(Some(&base)) == Some(phase) {
        return base;
    }
    let mut phases = base["phases"].as_array().cloned().unwrap_or_default();
    phases.push(json!({"phase": phase, "at": now}));
    let skip = phases.len().saturating_sub(MAX_PHASES);
    let mut next = base.as_object().cloned().unwrap_or_default();
    next.insert("phases".into(), Value::Array(phases.split_off(skip)));
    next.insert("updatedAt".into(), json!(now));
    Value::Object(next)
}

fn task_line(item: &Value, depth: usize) -> String {
    let mark = match item["status"].as_str() {
        Some("completed") => "[x]",
        Some("in_progress") => "[~]",
        Some("pending") => "[ ]",
        _ => "undefined",
    };
    format!(
        "{}{mark} {} {}",
        "  ".repeat(depth),
        shown(&item["id"]),
        shown(&item["title"])
    )
}

fn task_path<'a>(tasks: &'a [Value], id: &str) -> Option<Vec<&'a Value>> {
    tasks.iter().find_map(|item| {
        if item["id"] == id {
            return Some(vec![item]);
        }
        let mut path = task_path(item["children"].as_array()?, id)?;
        path.insert(0, item);
        Some(path)
    })
}

/// chat-plan-tools.cjs formatTask: one task under its parents.
pub fn format_task(plan: Option<&Value>, id: &str) -> String {
    let tasks = tasks_of(plan);
    task_path(&tasks, id).map_or_else(
        || format_plan(plan),
        |path| {
            path.iter()
                .enumerate()
                .map(|(depth, item)| task_line(item, depth))
                .collect::<Vec<_>>()
                .join("\n")
        },
    )
}

/// chat-plan-tools.cjs formatPlan.
pub fn format_plan(plan: Option<&Value>) -> String {
    let plan = plan.filter(|plan| truthy(plan));
    let empty = |key: &str| plan.is_none_or(|plan| plan[key].as_array().is_none_or(Vec::is_empty));
    if plan.is_none() || (empty("tasks") && empty("phases")) {
        return "No task list yet.".into();
    }
    let mut lines = Vec::new();
    if let Some(phase) = current_phase(plan) {
        lines.push(format!("Phase: {phase}"));
    }
    fn walk(tasks: &[Value], depth: usize, lines: &mut Vec<String>) {
        for item in tasks {
            lines.push(task_line(item, depth));
            if let Some(children) = item["children"].as_array() {
                walk(children, depth + 1, lines);
            }
        }
    }
    walk(&tasks_of(plan), 0, &mut lines);
    lines.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_statuses_and_phases_follow_chat_plan() {
        let plan = set_tasks(
            None,
            &[
                json!({"title": " Build ", "children": [{"title": "a", "status": "completed"}, {"id": "x", "title": "b"}]}),
                json!({"title": "Ship"}),
            ],
            5,
        )
        .unwrap();
        assert_eq!(
            format_plan(Some(&plan)),
            "[~] 1 Build\n  [x] 1.1 a\n  [ ] x b\n[ ] 2 Ship"
        );
        let plan = update_task(Some(&plan), &json!({"id": "x", "status": "completed"}), 6).unwrap();
        assert_eq!(plan["tasks"][0]["status"], "completed");
        assert_eq!(format_task(Some(&plan), "x"), "[x] 1 Build\n  [x] x b");
        assert_eq!(
            update_task(Some(&plan), &json!({"id": "1", "status": "pending"}), 7).unwrap_err(),
            "Task 1 has subtasks: set the status of its subtasks instead."
        );
        let phased = set_phase(Some(&plan), "build", 8);
        assert_eq!(set_phase(Some(&phased), "build", 9), phased);
        assert!(format_plan(Some(&phased)).starts_with("Phase: build\n"));
        assert_eq!(
            set_tasks(
                None,
                &[
                    json!({"id": "a", "title": "t"}),
                    json!({"id": "a", "title": "u"})
                ],
                1
            )
            .unwrap_err(),
            "Task id a is used twice."
        );
    }
}
