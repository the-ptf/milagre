//! What the Routines pages ask a computer to do: one variant per `routines:*` daemon method the desktop's bridge calls
//! (`apps/desktop/electron/preload.cjs`), and what each answers.

use super::act::Act;
use super::flow::FlowStep;
use super::model::{LinearOptions, Routine, Run, TargetProject};
use crate::logic::routines::form::{RoutineInput, RoutinePatch};

#[derive(Clone, Debug, PartialEq)]
pub enum RoutineCall {
    /// `routines:create`.
    Create(RoutineInput),
    /// `routines:update [id, patch]` with the editor's patch.
    Update { id: String, patch: RoutinePatch },
    /// `routines:update [id, { enabled }]`: Pause or Resume.
    SetEnabled { id: String, enabled: bool },
    /// `routines:update [id, { flowDraft }]`: a flow's draft saved, or dropped with `None`.
    SaveDraft { id: String, steps: Option<Vec<FlowStep>> },
    /// `routines:update [id, { flowDraft, publishFlow: true }]`.
    Publish { id: String, steps: Vec<FlowStep> },
    /// `routines:delete`.
    Delete { id: String },
    /// `routines:run-now`.
    RunNow { id: String },
    /// `routines:flow-act [routineId, runId, action, options]`.
    FlowAct { routine: String, run: String, act: Act },
    /// `routines:flow-test`.
    FlowTest { id: String },
    /// `routines:targets`.
    Targets,
    /// `routines:linear-options [{ workspace, team }]`.
    LinearOptions { workspace: String, team: Option<String> },
    /// `routines:hook`: a webhook Routine's URL.
    Hook { id: String },
    /// `routines:rotate-hook`: a new URL; the old one stops working.
    RotateHook { id: String },
}

impl RoutineCall {
    pub fn method(&self) -> &'static str {
        match self {
            RoutineCall::Create(_) => "routines:create",
            RoutineCall::Update { .. } | RoutineCall::SetEnabled { .. } | RoutineCall::SaveDraft { .. } | RoutineCall::Publish { .. } => {
                "routines:update"
            }
            RoutineCall::Delete { .. } => "routines:delete",
            RoutineCall::RunNow { .. } => "routines:run-now",
            RoutineCall::FlowAct { .. } => "routines:flow-act",
            RoutineCall::FlowTest { .. } => "routines:flow-test",
            RoutineCall::Targets => "routines:targets",
            RoutineCall::LinearOptions { .. } => "routines:linear-options",
            RoutineCall::Hook { .. } => "routines:hook",
            RoutineCall::RotateHook { .. } => "routines:rotate-hook",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum RoutineReply {
    Done,
    /// A created or updated Routine; a new webhook Routine comes with its URL.
    Routine {
        routine: Box<Routine>,
        hook_url: Option<String>,
    },
    /// The Run a Run now, a flow act or a Test run started or moved, when there is one.
    Run(Option<Box<Run>>),
    Targets(Vec<TargetProject>),
    Linear(LinearOptions),
    Hook(String),
}
