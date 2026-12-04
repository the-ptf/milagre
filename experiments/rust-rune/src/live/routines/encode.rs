//! A [`RoutineCall`] as the daemon method's JSON arguments (`RoutineCreate`, `RoutineUpdate`, `FlowStep` in
//! `apps/desktop/app/src/electron.d.ts` and `packages/shared/src/model.ts`).

use serde_json::{Map, Value as Json, json};

use crate::data::routines::*;
use crate::logic::routines::form::{RoutineInput, RoutinePatch};

fn put(map: &mut Map<String, Json>, key: &str, value: Option<impl Into<Json>>) {
    if let Some(value) = value {
        map.insert(key.into(), value.into());
    }
}

fn trigger(trigger: &Trigger) -> Json {
    match trigger {
        Trigger::Schedule { cron, timezone } => json!({ "kind": "schedule", "cron": cron, "timezone": timezone }),
        Trigger::Linear { workspace, event, team, label, state } => {
            let mut map = Map::new();
            map.insert("kind".into(), "linear".into());
            map.insert("workspace".into(), workspace.clone().into());
            map.insert("event".into(), event.id().into());
            put(&mut map, "team", team.clone());
            put(&mut map, "label", label.clone());
            put(&mut map, "state", state.clone());
            Json::Object(map)
        }
        Trigger::Webhook { signed, .. } => json!({ "kind": "webhook", "signed": signed }),
        Trigger::PullRequest { number } => json!({ "kind": "pull-request", "number": number }),
    }
}

fn target(target: &Target) -> Json {
    match target {
        Target::Chat { chat_id } => json!({ "kind": "chat", "chatId": chat_id }),
        Target::NewChat { project_path, workspace } => json!({
            "kind": "new-chat",
            "projectPath": project_path,
            "workspace": if *workspace == Workspace::Project { "project" } else { "worktree" },
        }),
        Target::Orchestrator => json!({ "kind": "orchestrator" }),
    }
}

fn fallback(fallback: &Fallback) -> Json {
    let mut map = Map::new();
    map.insert("provider".into(), fallback.provider.id().into());
    map.insert("model".into(), fallback.model.clone().into());
    put(&mut map, "effort", fallback.effort.clone());
    Json::Object(map)
}

fn field(field: &FlowField) -> Json {
    let mut map = Map::new();
    map.insert("name".into(), field.name.clone().into());
    map.insert("type".into(), field.ty.id().into());
    if field.ty == FieldType::Choice {
        map.insert("choices".into(), field.choices.clone().into());
    }
    put(&mut map, "description", field.description.clone());
    Json::Object(map)
}

/// A `FlowStep`.
pub fn step(step: &FlowStep) -> Json {
    let mut map = Map::new();
    map.insert("id".into(), step.id.clone().into());
    map.insert("name".into(), step.name.clone().into());
    map.insert("kind".into(), step.kind().id().into());
    match &step.body {
        StepBody::Agent(agent) => {
            map.insert("prompt".into(), agent.prompt.clone().into());
            put(&mut map, "provider", agent.provider.map(|provider| provider.id()));
            put(&mut map, "model", agent.model.clone());
            put(&mut map, "effort", agent.effort.clone());
            put(&mut map, "permissionMode", agent.permission_mode.clone());
            map.insert("chat".into(), if agent.chat == ChatUse::Own { "own" } else { "run" }.into());
            map.insert("output".into(), agent.output.iter().map(field).collect::<Vec<_>>().into());
            map.insert("retries".into(), agent.retries.into());
            map.insert("onInvalid".into(), if agent.on_invalid == OnInvalid::Stop { "stop" } else { "ask-once" }.into());
        }
        StepBody::If(branching) => {
            map.insert("field".into(), branching.field.clone().into());
            map.insert("test".into(), branching.test.id().into());
            put(&mut map, "value", branching.value.clone());
            map.insert("yes".into(), steps(&branching.yes));
            map.insert("otherwise".into(), steps(&branching.otherwise));
        }
        StepBody::Ask(ask) => {
            map.insert("message".into(), ask.message.clone().into());
            map.insert("expiresInHours".into(), ask.expires_in_hours.into());
        }
        StepBody::Wait(wait) => {
            let until = match &wait.until {
                Until::Time { minutes } => json!({ "kind": "time", "minutes": minutes }),
                Until::LinearState { state } => json!({ "kind": "linear-state", "state": state }),
                Until::PrReview => json!({ "kind": "pr-review" }),
            };
            map.insert("until".into(), until);
            map.insert("timeoutHours".into(), wait.timeout_hours.into());
        }
        StepBody::PullRequest(pr) => {
            map.insert("title".into(), pr.title.clone().into());
            map.insert("body".into(), pr.body.clone().into());
            put(&mut map, "base", pr.base.clone());
            map.insert("draft".into(), pr.draft.into());
            map.insert("askFirst".into(), pr.ask_first.into());
        }
        StepBody::LinearComment(comment) => {
            map.insert("body".into(), comment.body.clone().into());
        }
    }
    Json::Object(map)
}

pub fn steps(list: &[FlowStep]) -> Json {
    Json::Array(list.iter().map(step).collect())
}

/// `RoutineCreate`.
pub fn input(input: &RoutineInput) -> Json {
    let mut map = Map::new();
    map.insert("name".into(), input.name.clone().into());
    map.insert("prompt".into(), input.prompt.clone().into());
    map.insert("trigger".into(), trigger(&input.trigger));
    map.insert("target".into(), target(&input.target));
    put(&mut map, "signingSecret", input.signing_secret.clone());
    put(&mut map, "signingHeader", input.signing_header.clone());
    put(&mut map, "provider", input.provider.map(|provider| provider.id()));
    put(&mut map, "model", input.model.clone());
    put(&mut map, "permissionMode", input.permission_mode.clone());
    put(&mut map, "fallback", input.fallback.as_ref().map(fallback));
    put(&mut map, "maxRuns", input.max_runs);
    put(&mut map, "expiresAt", input.expires_at);
    if input.flow {
        map.insert("flow".into(), json!({ "steps": [], "publish": false }));
    }
    Json::Object(map)
}

fn nullable(value: Option<impl Into<Json>>) -> Json {
    value.map_or(Json::Null, Into::into)
}

/// `RoutineUpdate` from the editor: `null` clears the model, mode and end.
pub fn patch(patch: &RoutinePatch) -> Json {
    let mut map = Map::new();
    map.insert("name".into(), patch.name.clone().into());
    map.insert("prompt".into(), patch.prompt.clone().into());
    map.insert("trigger".into(), trigger(&patch.trigger));
    put(&mut map, "target", patch.target.as_ref().map(target));
    map.insert("provider".into(), nullable(patch.provider.map(|provider| provider.id())));
    map.insert("model".into(), nullable(patch.model.clone()));
    map.insert("permissionMode".into(), nullable(patch.permission_mode.clone()));
    if let Some(choice) = &patch.fallback {
        map.insert("fallback".into(), nullable(choice.as_ref().map(fallback)));
    }
    map.insert("maxRuns".into(), nullable(patch.max_runs));
    map.insert("expiresAt".into(), nullable(patch.expires_at));
    put(&mut map, "signingSecret", patch.signing_secret.clone());
    if let Some(header) = &patch.signing_header {
        map.insert("signingHeader".into(), nullable(header.clone()));
    }
    Json::Object(map)
}

/// The daemon method's arguments for `call`.
pub fn args(call: &RoutineCall) -> Json {
    match call {
        RoutineCall::Create(made) => json!([input(made)]),
        RoutineCall::Update { id, patch: edit } => json!([id, patch(edit)]),
        RoutineCall::SetEnabled { id, enabled } => json!([id, { "enabled": enabled }]),
        RoutineCall::SaveDraft { id, steps: draft } => json!([id, { "flowDraft": draft.as_deref().map_or(Json::Null, steps) }]),
        RoutineCall::Publish { id, steps: draft } => json!([id, { "flowDraft": steps(draft), "publishFlow": true }]),
        RoutineCall::Delete { id } | RoutineCall::RunNow { id } | RoutineCall::FlowTest { id } => json!([id]),
        RoutineCall::Hook { id } | RoutineCall::RotateHook { id } => json!([id]),
        RoutineCall::FlowAct { routine, run, act } => {
            let (action, options) = match act {
                act::Act::Approve => ("approve", Json::Null),
                act::Act::Reject { reason } => ("reject", json!({ "reason": reason })),
                act::Act::Pause => ("pause", Json::Null),
                act::Act::Resume => ("resume", Json::Null),
                act::Act::End => ("end", Json::Null),
                act::Act::Retry { note } => ("retry", json!({ "note": note })),
            };
            if options.is_null() { json!([routine, run, action]) } else { json!([routine, run, action, options]) }
        }
        RoutineCall::Targets => json!([]),
        RoutineCall::LinearOptions { workspace, team } => json!([{ "workspace": workspace, "team": team }]),
    }
}
