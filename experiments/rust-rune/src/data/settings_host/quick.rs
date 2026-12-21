//! The fixture's answers to the palette's one-shot methods: `validation:run` (a run starts), `triage:prepare` (the
//! triage prompt for this build), `github:issues` (a made-up repository's issues, filtered by the query),
//! `linear:issues` (made-up Linear issues in two workspaces, the first listed unless one is asked for) and `worktree:link-issue` / `-unlink-issue` (renaming a branch the first
//! time, keeping it after).

use serde_json::{Value, json};

use super::Handler;

const REPO: &str = "alex/fieldnotes";

type GithubIssue = (u64, &'static str, &'static str, Option<&'static str>, &'static [&'static str]);

const GITHUB: &[GithubIssue] = &[
    (231, "Rest timer keeps counting after the workout ends", "open", None, &["bug"]),
    (228, "Show weekly volume per muscle group", "open", None, &["enhancement"]),
    (224, "Journal search misses accented words", "open", None, &["bug", "search"]),
    (219, "Export workouts as CSV", "closed", Some("completed"), &[]),
    (215, "Apple Watch complication", "closed", Some("not_planned"), &["watch"]),
];

const LINEAR: &[(&str, &str, &str, &str)] = &[
    ("fieldnotes", "FLD-42", "Rest timer drifts on the lock screen", "In Progress"),
    ("fieldnotes", "FLD-39", "Sync journal photos over cellular", "Todo"),
    ("fieldnotes", "FLD-31", "Onboarding asks for HealthKit twice", "Backlog"),
    ("harbor-labs", "HBR-12", "Ferry times are an hour off after the clocks change", "Todo"),
    ("harbor-labs", "HBR-9", "Dock map pins overlap when zoomed out", "In Review"),
];

const WORKSPACES: &[(&str, &str)] = &[("fieldnotes", "Fieldnotes"), ("harbor-labs", "Harbor Labs")];

#[derive(Debug, Default)]
pub struct Host {
    runs: u64,
    linked: Vec<(String, u64)>,
}

fn query(args: &Value) -> String {
    let words = args.get(0).and_then(|a| a.get("query")).and_then(Value::as_str).unwrap_or_default().trim().to_lowercase();
    if words == "assignee:@me" { String::new() } else { words }
}

fn worktree(args: &Value) -> (String, u64) {
    let target = args.get(0).cloned().unwrap_or(Value::Null);
    let project = target.get("projectPath").and_then(Value::as_str).unwrap_or_default().to_owned();
    (project, target.get("worktreeId").and_then(Value::as_u64).unwrap_or_default())
}

fn github(args: &Value) -> Value {
    let words = query(args);
    let wanted = words.trim_start_matches('#');
    let issues: Vec<Value> = GITHUB
        .iter()
        .filter(|(number, title, state, ..)| {
            if words.is_empty() {
                return *state == "open";
            }
            title.to_lowercase().contains(&words) || number.to_string() == wanted
        })
        .map(|(number, title, state, closed_as, labels)| {
            json!({
                "repo": REPO,
                "number": number,
                "title": title,
                "url": format!("https://github.com/{REPO}/issues/{number}"),
                "state": state,
                "closedAs": closed_as,
                "labels": labels,
            })
        })
        .collect();
    json!({ "repo": REPO, "issues": issues })
}

fn linear(args: &Value) -> Value {
    let words = query(args);
    let asked = args.get(0).and_then(|a| a.get("workspace")).and_then(Value::as_str);
    let workspace = WORKSPACES.iter().map(|(id, _)| *id).find(|id| Some(*id) == asked).unwrap_or(WORKSPACES[0].0);
    let issues: Vec<Value> = LINEAR
        .iter()
        .filter(|(space, ..)| *space == workspace)
        .filter(|(_, key, title, _)| words.is_empty() || title.to_lowercase().contains(&words) || key.to_lowercase() == words)
        .map(|(space, key, title, state)| {
            json!({
                "key": key,
                "title": title,
                "state": { "name": state },
                "workspace": space,
                "url": format!("https://linear.app/{space}/issue/{key}"),
            })
        })
        .collect();
    let workspaces: Vec<Value> = WORKSPACES.iter().map(|(id, name)| json!({ "id": id, "name": name })).collect();
    json!({ "issues": issues, "workspaces": workspaces, "workspace": workspace })
}

impl Handler for Host {
    fn call(&mut self, _computer: &str, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        Some(Ok(match method {
            "validation:run" => {
                self.runs += 1;
                json!({ "runId": format!("run-{}", self.runs) })
            }
            "triage:prepare" => {
                let build = args.get(0).and_then(Value::as_str).unwrap_or("Milagre desktop");
                json!({ "prompt": format!("Help me triage a problem in {build}. Ask what happened, then find the cause.") })
            }
            "github:issues" => github(args),
            "linear:issues" => linear(args),
            "worktree:link-issue" => {
                let target = worktree(args);
                let key = args.get(0).and_then(|a| a.get("key")).and_then(Value::as_str).unwrap_or_default().to_lowercase();
                let renamed = !self.linked.contains(&target);
                self.linked.push(target);
                json!({ "mode": if renamed { "renamed" } else { "kept" }, "branch": format!("alex/{key}") })
            }
            "worktree:unlink-issue" => {
                let target = worktree(args);
                self.linked.retain(|linked| *linked != target);
                json!({})
            }
            _ => return None,
        }))
    }
}
