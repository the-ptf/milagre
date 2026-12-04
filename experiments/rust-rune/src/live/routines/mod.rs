//! The Routines daemon methods over the live connection: `routines:list` decoded into the domain types, and each
//! [`RoutineCall`] encoded as its method's arguments, its answer decoded back. Reads run when polled on [`READS`];
//! changes start at once on [`WRITES`], so neither holds the window.

pub mod decode;
pub mod encode;

use std::sync::Arc;

use serde_json::Value as Json;

use super::calls::{Commands, WRITES};
use crate::data::routines::{Routine, RoutineCall, RoutineReply};
use crate::data::{DataFuture, then};

/// The lane the Routines pages read on.
pub const READS: &str = "routines";

#[cfg(test)]
mod tests;

/// `routines:list` on `computer`. An older computer that answers `routines:enabled:read` with `false` has none.
pub fn list(commands: Arc<dyn Commands>, computer: &str) -> DataFuture<Vec<Routine>> {
    let computer = computer.to_owned();
    Box::pin(async move {
        let enabled = commands.request(READS, &computer, "routines:enabled:read", Json::Array(Vec::new())).await?;
        if enabled.get("enabled").and_then(Json::as_bool) == Some(false) {
            return Ok(Vec::new());
        }
        let answer = commands.request(READS, &computer, "routines:list", Json::Array(Vec::new())).await?;
        Ok(routines(&answer, &computer))
    })
}

pub fn routines(answer: &Json, computer: &str) -> Vec<Routine> {
    answer
        .get("routines")
        .and_then(Json::as_array)
        .map(|list| list.iter().map(|entry| decode::routine(entry, computer)).collect())
        .unwrap_or_default()
}

/// `call` on `computer`, its answer decoded.
pub fn call(commands: &dyn Commands, computer: &str, call: RoutineCall) -> DataFuture<RoutineReply> {
    let args = encode::args(&call);
    let answer = if reads(&call) {
        commands.request(READS, computer, call.method(), args)
    } else {
        commands.send(WRITES, computer, call.method(), args)
    };
    let computer = computer.to_owned();
    then(answer, move |answer| reply(&call, &answer, &computer))
}

fn reads(call: &RoutineCall) -> bool {
    matches!(call, RoutineCall::Targets | RoutineCall::LinearOptions { .. } | RoutineCall::Hook { .. })
}

pub fn reply(call: &RoutineCall, answer: &Json, computer: &str) -> anyhow::Result<RoutineReply> {
    let run = |json: Option<&Json>| json.filter(|run| run.is_object()).map(|run| Box::new(decode::run(run)));
    Ok(match call {
        RoutineCall::Create(_) => RoutineReply::Routine {
            routine: Box::new(decode::routine(answer.get("routine").unwrap_or(&Json::Null), computer)),
            hook_url: answer.get("hookUrl").and_then(Json::as_str).map(str::to_string),
        },
        RoutineCall::Update { .. } | RoutineCall::SetEnabled { .. } | RoutineCall::SaveDraft { .. } | RoutineCall::Publish { .. } => {
            RoutineReply::Routine { routine: Box::new(decode::routine(answer, computer)), hook_url: None }
        }
        RoutineCall::RunNow { .. } => RoutineReply::Run(run(Some(answer))),
        RoutineCall::FlowAct { .. } | RoutineCall::FlowTest { .. } => RoutineReply::Run(run(answer.get("run"))),
        RoutineCall::Targets => RoutineReply::Targets(decode::targets(answer, computer)),
        RoutineCall::LinearOptions { .. } => RoutineReply::Linear(decode::linear_options(answer)?),
        RoutineCall::Hook { .. } | RoutineCall::RotateHook { .. } => {
            RoutineReply::Hook(answer.get("url").or_else(|| answer.get("hookUrl")).and_then(Json::as_str).unwrap_or_default().to_string())
        }
        RoutineCall::Delete { .. } => RoutineReply::Done,
    })
}
