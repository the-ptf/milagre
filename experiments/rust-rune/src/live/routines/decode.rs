//! `routines:list`'s JSON (`Routine & { runs: RoutineRun[] }` in `packages/shared/src/model.ts`) into the domain types.

use std::collections::HashMap;

use serde_json::Value as Json;

use crate::data::Provider;
use crate::data::routines::*;

fn text(json: &Json, key: &str) -> Option<String> {
    json.get(key).and_then(Json::as_str).map(str::to_string)
}

fn string(json: &Json, key: &str) -> String {
    text(json, key).unwrap_or_default()
}

fn number(json: &Json, key: &str) -> Option<i64> {
    json.get(key).and_then(Json::as_f64).map(|value| value as i64)
}

fn count(json: &Json, key: &str) -> u32 {
    number(json, key).unwrap_or(0).max(0) as u32
}

fn flag(json: &Json, key: &str) -> bool {
    json.get(key).and_then(Json::as_bool).unwrap_or(false)
}

fn list<'a>(json: &'a Json, key: &str) -> &'a [Json] {
    json.get(key).and_then(Json::as_array).map_or(&[], Vec::as_slice)
}

fn provider(json: &Json, key: &str) -> Option<Provider> {
    json.get(key).and_then(Json::as_str).and_then(Provider::from_id)
}

fn event(id: &str) -> LinearEvent {
    LinearEvent::from_id(id).unwrap_or(LinearEvent::LabelAdded)
}

fn trigger(json: &Json) -> Trigger {
    match json.get("kind").and_then(Json::as_str) {
        Some("linear") => Trigger::Linear {
            workspace: string(json, "workspace"),
            event: event(&string(json, "event")),
            team: text(json, "team"),
            label: text(json, "label"),
            state: text(json, "state"),
        },
        Some("webhook") => Trigger::Webhook { hook_id: string(json, "hookId"), signed: flag(json, "signed") },
        Some("pull-request") => Trigger::PullRequest { number: count(json, "number") },
        _ => Trigger::Schedule { cron: string(json, "cron"), timezone: string(json, "timezone") },
    }
}

fn target(json: &Json) -> Target {
    match json.get("kind").and_then(Json::as_str) {
        Some("chat") => Target::Chat { chat_id: string(json, "chatId") },
        Some("orchestrator") => Target::Orchestrator,
        _ => Target::NewChat {
            project_path: string(json, "projectPath"),
            workspace: if text(json, "workspace").as_deref() == Some("project") { Workspace::Project } else { Workspace::Worktree },
        },
    }
}

fn fallback(json: &Json) -> Option<Fallback> {
    let json = json.get("fallback")?;
    Some(Fallback { provider: provider(json, "provider")?, model: text(json, "model")?, effort: text(json, "effort") })
}

fn field(json: &Json) -> FlowField {
    FlowField {
        name: string(json, "name"),
        ty: FieldType::from_id(&string(json, "type")),
        choices: list(json, "choices").iter().filter_map(Json::as_str).map(str::to_string).collect(),
        description: text(json, "description"),
    }
}

fn until(json: &Json) -> Until {
    match json.get("kind").and_then(Json::as_str) {
        Some("time") => Until::Time { minutes: count(json, "minutes") },
        Some("linear-state") => Until::LinearState { state: string(json, "state") },
        _ => Until::PrReview,
    }
}

/// A `FlowStep`.
pub fn step(json: &Json) -> FlowStep {
    let body = match json.get("kind").and_then(Json::as_str) {
        Some("if") => StepBody::If(IfStep {
            field: string(json, "field"),
            test: Test::from_id(&string(json, "test")),
            value: text(json, "value"),
            yes: list(json, "yes").iter().map(step).collect(),
            otherwise: list(json, "otherwise").iter().map(step).collect(),
        }),
        Some("ask") => StepBody::Ask(AskStep { message: string(json, "message"), expires_in_hours: count(json, "expiresInHours") }),
        Some("wait") => {
            StepBody::Wait(WaitStep { until: json.get("until").map_or(Until::PrReview, until), timeout_hours: count(json, "timeoutHours") })
        }
        Some("pull-request") => StepBody::PullRequest(PullRequestStep {
            title: string(json, "title"),
            body: string(json, "body"),
            base: text(json, "base"),
            draft: flag(json, "draft"),
            ask_first: flag(json, "askFirst"),
        }),
        Some("linear-comment") => StepBody::LinearComment(CommentStep { body: string(json, "body") }),
        _ => StepBody::Agent(AgentStep {
            prompt: string(json, "prompt"),
            provider: provider(json, "provider"),
            model: text(json, "model"),
            effort: text(json, "effort"),
            permission_mode: text(json, "permissionMode"),
            chat: if text(json, "chat").as_deref() == Some("own") { ChatUse::Own } else { ChatUse::Run },
            output: list(json, "output").iter().map(field).collect(),
            retries: count(json, "retries"),
            on_invalid: if text(json, "onInvalid").as_deref() == Some("stop") { OnInvalid::Stop } else { OnInvalid::AskOnce },
        }),
    };
    FlowStep { id: string(json, "id"), name: string(json, "name"), body }
}

fn value(json: &Json) -> Value {
    match json {
        Json::Bool(flag) => Value::Bool(*flag),
        Json::Number(number) => Value::Num(number.as_f64().unwrap_or(0.0)),
        Json::String(text) => Value::Text(text.clone()),
        Json::Object(map) => Value::Object(map.iter().map(|(key, entry)| (key.clone(), value(entry))).collect()),
        _ => Value::Null,
    }
}

fn status(id: &str) -> StepStatus {
    match id {
        "running" => StepStatus::Running,
        "waiting" => StepStatus::Waiting,
        "done" => StepStatus::Done,
        "failed" => StepStatus::Failed,
        "skipped" => StepStatus::Skipped,
        "not-run" => StepStatus::NotRun,
        _ => StepStatus::Pending,
    }
}

fn preview(json: &Json) -> PrPreview {
    PrPreview {
        repository: text(json, "repository"),
        branch: string(json, "branch"),
        base: string(json, "base"),
        title: string(json, "title"),
        body: string(json, "body"),
        draft: flag(json, "draft"),
        changes: text(json, "changes"),
    }
}

fn approval(json: &Json) -> Approval {
    Approval {
        asked_at: number(json, "askedAt").unwrap_or(0),
        expires_at: number(json, "expiresAt").unwrap_or(0),
        message: string(json, "message"),
        preview: json.get("preview").map(preview),
        decision: match json.get("decision").and_then(Json::as_str) {
            Some("approved") => Some(Decision::Approved),
            Some("rejected") => Some(Decision::Rejected),
            Some("expired") => Some(Decision::Expired),
            _ => None,
        },
        decided_at: number(json, "decidedAt"),
        reason: text(json, "reason"),
    }
}

fn receipt(json: &Json) -> Option<Receipt> {
    let at = number(json, "at").unwrap_or(0);
    match json.get("kind").and_then(Json::as_str)? {
        "pull-request" => Some(Receipt::PullRequest {
            url: string(json, "url"),
            number: count(json, "number"),
            branch: string(json, "branch"),
            draft: flag(json, "draft"),
            matched: flag(json, "matched"),
            at,
        }),
        "linear-comment" => Some(Receipt::LinearComment { issue: string(json, "issue"), url: text(json, "url"), at }),
        _ => None,
    }
}

fn step_run(json: &Json) -> StepRun {
    StepRun {
        status: status(&string(json, "status")),
        started_at: number(json, "startedAt"),
        ended_at: number(json, "endedAt"),
        chat_id: text(json, "chatId"),
        output: json
            .get("output")
            .and_then(Json::as_object)
            .map(|map| map.iter().map(|(key, entry)| (key.clone(), value(entry))).collect())
            .unwrap_or_default(),
        error: text(json, "error"),
        summary: text(json, "summary"),
        tries: list(json, "tries")
            .iter()
            .map(|entry| Try {
                started_at: number(entry, "startedAt").unwrap_or(0),
                ended_at: number(entry, "endedAt").unwrap_or(0),
                error: string(entry, "error"),
                chat_id: text(entry, "chatId"),
            })
            .collect(),
        taken: match json.get("taken").and_then(Json::as_str) {
            Some("yes") => Some(Branch::Yes),
            Some("otherwise") => Some(Branch::Otherwise),
            _ => None,
        },
        note: text(json, "note"),
        approval: json.get("approval").map(approval),
        receipt: json.get("receipt").and_then(receipt),
        wait_until: number(json, "waitUntil"),
    }
}

fn flow_run(json: &Json) -> FlowRun {
    let state: HashMap<String, StepRun> = json
        .get("state")
        .and_then(Json::as_object)
        .map(|map| map.iter().map(|(id, run)| (id.clone(), step_run(run))).collect())
        .unwrap_or_default();
    FlowRun {
        revision: count(json, "revision"),
        steps: list(json, "steps").iter().map(step).collect(),
        state,
        status: match json.get("status").and_then(Json::as_str) {
            Some("waiting") => FlowStatus::Waiting,
            Some("paused") => FlowStatus::Paused,
            Some("done") => FlowStatus::Done,
            Some("failed") => FlowStatus::Failed,
            Some("ended") => FlowStatus::Ended,
            _ => FlowStatus::Running,
        },
        dry_run: flag(json, "dryRun"),
    }
}

fn run_event(json: &Json) -> Option<RunEvent> {
    match json.get("kind").and_then(Json::as_str)? {
        "schedule" => Some(RunEvent::Schedule),
        "webhook" => Some(RunEvent::Webhook { delivery_id: string(json, "deliveryId") }),
        "linear" => {
            let issue = json.get("issue").cloned().unwrap_or_default();
            let comment = json.get("comment");
            Some(RunEvent::Linear {
                change: event(&string(json, "change")),
                issue: IssueSnapshot {
                    key: string(&issue, "key"),
                    title: string(&issue, "title"),
                    description: string(&issue, "description"),
                    url: text(&issue, "url"),
                    labels: list(&issue, "labels").iter().filter_map(Json::as_str).map(str::to_string).collect(),
                    state: string(&issue, "state"),
                    team: string(&issue, "team"),
                },
                comment_author: comment.and_then(|comment| text(comment, "author")),
                comment_body: comment.and_then(|comment| text(comment, "body")),
            })
        }
        _ => None,
    }
}

fn run_status(id: &str) -> RunStatus {
    match id {
        "running" => RunStatus::Running,
        "acted" => RunStatus::Acted,
        "failed" => RunStatus::Failed,
        "skipped-busy" => RunStatus::SkippedBusy,
        "missed" => RunStatus::Missed,
        "ended" => RunStatus::Ended,
        _ => RunStatus::Quiet,
    }
}

/// A `RoutineRun`.
pub fn run(json: &Json) -> Run {
    let event = json.get("event").and_then(run_event);
    let issue = match &event {
        Some(RunEvent::Linear { issue, .. }) => Some(Issue { key: issue.key.clone(), title: Some(issue.title.clone()) }),
        _ => None,
    };
    Run {
        id: string(json, "id"),
        started_at: number(json, "startedAt").unwrap_or(0),
        ended_at: number(json, "endedAt"),
        status: run_status(&string(json, "status")),
        rejected: flag(json, "rejected"),
        summary: text(json, "summary"),
        title: text(json, "title"),
        error: text(json, "error"),
        chat_id: text(json, "chatId"),
        task_id: text(json, "taskId"),
        issue,
        attempts: list(json, "attempts")
            .iter()
            .map(|entry| Attempt {
                model: text(entry, "model"),
                effort: text(entry, "effort"),
                error: text(entry, "error"),
                ended_at: number(entry, "endedAt").unwrap_or(0),
                chat_id: text(entry, "chatId"),
            })
            .collect(),
        fallback: json.get("fallback").map(|entry| RunFallback { model: text(entry, "model"), effort: text(entry, "effort") }),
        event,
        flow: json.get("flow").map(flow_run),
    }
}

fn flow(json: &Json, runs: &[Run]) -> FlowInfo {
    let draft = json
        .get("draft")
        .map(|draft| Draft { steps: list(draft, "steps").iter().map(step).collect(), updated_at: number(draft, "updatedAt").unwrap_or(0) });
    FlowInfo {
        revision: count(json, "revision"),
        waiting: runs.iter().filter(|run| run.flow.as_ref().is_some_and(crate::logic::routines::ops::needs_answer)).count() as u32,
        def: FlowDef {
            steps: list(json, "steps").iter().map(step).collect(),
            published_at: number(json, "publishedAt").unwrap_or(0),
            draft,
        },
    }
}

/// A `Routine` with its Runs, on `computer`.
pub fn routine(json: &Json, computer: &str) -> Routine {
    let runs: Vec<Run> = list(json, "runs").iter().map(run).collect();
    let mut routine = Routine::new(
        string(json, "id"),
        string(json, "name"),
        json.get("trigger").map_or_else(|| trigger(&Json::Null), trigger),
        json.get("target").map_or_else(|| target(&Json::Null), target),
    );
    routine.computer = computer.into();
    routine.prompt = string(json, "prompt");
    routine.enabled = flag(json, "enabled");
    routine.provider = provider(json, "provider");
    routine.model = text(json, "model");
    routine.permission_mode = text(json, "permissionMode");
    routine.fallback = fallback(json);
    routine.max_runs = number(json, "maxRuns").map(|runs| runs.max(0) as u32);
    routine.expires_at = number(json, "expiresAt");
    routine.run_count = count(json, "runCount");
    routine.next_run_at = number(json, "nextRunAt");
    routine.last_run_at = number(json, "lastRunAt");
    routine.last_error = text(json, "lastError");
    routine.paused_reason = text(json, "pausedReason");
    routine.signing_header = text(json, "signingHeader");
    routine.updated_at = number(json, "updatedAt").unwrap_or(0);
    routine.flow = json.get("flow").map(|entry| flow(entry, &runs));
    routine.runs = runs;
    routine
}

/// `routines:targets`.
pub fn targets(json: &Json, computer: &str) -> Vec<TargetProject> {
    list(json, "projects")
        .iter()
        .map(|project| TargetProject {
            path: string(project, "path"),
            name: string(project, "name"),
            computer: computer.into(),
            chats: list(project, "chats").iter().map(|chat| (string(chat, "chatId"), string(chat, "title"))).collect(),
        })
        .collect()
}

/// `routines:linear-options`; an `error` the host sends becomes the read's error.
pub fn linear_options(json: &Json) -> anyhow::Result<LinearOptions> {
    if let Some(error) = text(json, "error") {
        anyhow::bail!(error);
    }
    let names = |key: &str| -> Vec<String> {
        list(json, key).iter().filter_map(|entry| entry.as_str().map(str::to_string).or_else(|| text(entry, "name"))).collect()
    };
    Ok(LinearOptions {
        workspaces: list(json, "workspaces").iter().map(|entry| (string(entry, "id"), string(entry, "name"))).collect(),
        teams: list(json, "teams").iter().map(|team| (string(team, "key"), string(team, "name"))).collect(),
        labels: names("labels"),
        states: names("states"),
    })
}
