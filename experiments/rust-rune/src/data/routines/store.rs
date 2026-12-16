//! The fixture's Routines kept in memory: what `routines:list` answers on each computer and what every
//! [`RoutineCall`] does to them, so the pages can be driven end to end without a daemon.

use std::sync::Mutex;

use anyhow::{Result, anyhow};

use super::act;
use super::call::{RoutineCall, RoutineReply};
use super::fixture;
use super::flow::{Draft, FlowDef, FlowRun, FlowStatus, StepRun, StepStatus};
use super::model::{FlowInfo, Routine, Run, RunStatus, Target, Trigger};
use crate::data::Millis;
use crate::data::fixture::FixtureData;
use crate::logic::routines::form::{apply_patch, routine_from_input};

#[derive(Default)]
pub struct RoutineStore {
    routines: Mutex<Option<Vec<Routine>>>,
    created: Mutex<u32>,
}

impl RoutineStore {
    fn with<T>(&self, data: &FixtureData, edit: impl FnOnce(&mut Vec<Routine>) -> T) -> T {
        let mut guard = self.routines.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        edit(guard.get_or_insert_with(|| fixture::routines(data)))
    }

    /// `routines:list` on `computer`.
    pub fn list(&self, data: &FixtureData, computer: &str) -> Vec<Routine> {
        self.with(data, |routines| routines.iter().filter(|routine| routine.computer == computer).cloned().collect())
    }

    /// What `call` does on `computer` at `now`.
    pub fn call(&self, data: &FixtureData, computer: &str, call: RoutineCall, now: Millis) -> Result<RoutineReply> {
        match call {
            RoutineCall::Targets => return Ok(RoutineReply::Targets(fixture::targets(data))),
            RoutineCall::LinearOptions { .. } => return Ok(RoutineReply::Linear(fixture::linear_options())),
            RoutineCall::Create(input) => {
                let id = {
                    let mut created = self.created.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
                    *created += 1;
                    format!("rt-new-{created}")
                };
                let mut routine = routine_from_input(&id, &input, now);
                routine.computer = computer.into();
                routine.updated_at = now;
                let hook_url = hook(&routine);
                self.with(data, |routines| routines.insert(0, routine.clone()));
                return Ok(RoutineReply::Routine { routine: Box::new(routine), hook_url });
            }
            _ => {}
        }
        self.with(data, |routines| edit(routines, computer, call, now))
    }
}

fn hook(routine: &Routine) -> Option<String> {
    match &routine.trigger {
        Trigger::Webhook { hook_id, .. } => Some(format!("https://relay.example.com/hook/{hook_id}")),
        _ => None,
    }
}

fn find<'a>(routines: &'a mut [Routine], computer: &str, id: &str) -> Result<&'a mut Routine> {
    routines
        .iter_mut()
        .find(|routine| routine.computer == computer && routine.id == id)
        .ok_or_else(|| anyhow!("No Routine has the id {id}."))
}

fn updated(routine: &mut Routine, now: Millis) -> RoutineReply {
    routine.updated_at = now;
    RoutineReply::Routine { routine: Box::new(routine.clone()), hook_url: None }
}

fn edit(routines: &mut Vec<Routine>, computer: &str, call: RoutineCall, now: Millis) -> Result<RoutineReply> {
    match call {
        RoutineCall::Update { id, patch } => {
            let routine = find(routines, computer, &id)?;
            apply_patch(routine, &patch);
            Ok(updated(routine, now))
        }
        RoutineCall::SetEnabled { id, enabled } => {
            let routine = find(routines, computer, &id)?;
            routine.enabled = enabled;
            if enabled {
                routine.paused_reason = None;
            }
            Ok(updated(routine, now))
        }
        RoutineCall::SaveDraft { id, steps } => {
            let routine = find(routines, computer, &id)?;
            let info = routine.flow.get_or_insert_with(|| FlowInfo::new(0, 0));
            info.def.draft = steps.map(|steps| Draft { steps, updated_at: now });
            Ok(updated(routine, now))
        }
        RoutineCall::Publish { id, steps } => {
            let routine = find(routines, computer, &id)?;
            let info = routine.flow.get_or_insert_with(|| FlowInfo::new(0, 0));
            info.revision += 1;
            info.def = FlowDef { steps, published_at: now, draft: None };
            routine.enabled = true;
            Ok(updated(routine, now))
        }
        RoutineCall::Delete { id } => {
            let before = routines.len();
            routines.retain(|routine| !(routine.computer == computer && routine.id == id));
            if routines.len() == before { Err(anyhow!("No Routine has the id {id}.")) } else { Ok(RoutineReply::Done) }
        }
        RoutineCall::RunNow { id } => {
            let routine = find(routines, computer, &id)?;
            routine.run_count += 1;
            let mut run = Run::new(format!("{id}-now-{}", routine.run_count), now, RunStatus::Running);
            if let Some(info) = &routine.flow {
                run.flow = Some(started(&info.def, info.revision));
            }
            if let Target::Chat { chat_id } = &routine.target {
                run.chat_id = Some(chat_id.clone());
            }
            routine.last_run_at = Some(now);
            routine.runs.insert(0, run.clone());
            Ok(RoutineReply::Run(Some(Box::new(run))))
        }
        RoutineCall::FlowTest { id } => {
            let routine = find(routines, computer, &id)?;
            let info = routine.flow.as_ref().ok_or_else(|| anyhow!("Not a flow Routine"))?;
            let steps = info.def.draft.as_ref().map_or(&info.def.steps, |draft| &draft.steps);
            let flow = act::simulate(steps, info.revision, now);
            let mut run = Run::new(format!("{id}-test-{}", routine.runs.len() + 1), now, RunStatus::Acted);
            run.ended_at = Some(now);
            run.flow = Some(flow);
            routine.runs.insert(0, run.clone());
            Ok(RoutineReply::Run(Some(Box::new(run))))
        }
        RoutineCall::FlowAct { routine: id, run, act } => {
            let routine = find(routines, computer, &id)?;
            let target =
                routine.runs.iter_mut().find(|candidate| candidate.id == run).ok_or_else(|| anyhow!("No Run has the id {run}."))?;
            act::apply(target, act, now).map_err(|error| anyhow!(error))?;
            let moved = target.clone();
            if let Some(info) = routine.flow.as_mut() {
                info.waiting = crate::data::routines::flow_fixture::waiting_count(&routine.runs);
            }
            Ok(RoutineReply::Run(Some(Box::new(moved))))
        }
        RoutineCall::Hook { id } => {
            hook(find(routines, computer, &id)?).map(RoutineReply::Hook).ok_or_else(|| anyhow!("Not a webhook Routine"))
        }
        RoutineCall::RotateHook { id } => {
            let routine = find(routines, computer, &id)?;
            if let Trigger::Webhook { hook_id, .. } = &mut routine.trigger {
                *hook_id = format!("{hook_id}r");
            }
            hook(routine).map(RoutineReply::Hook).ok_or_else(|| anyhow!("Not a webhook Routine"))
        }
        RoutineCall::Create(_) | RoutineCall::Targets | RoutineCall::LinearOptions { .. } => Ok(RoutineReply::Done),
    }
}

fn started(def: &FlowDef, revision: u32) -> FlowRun {
    let mut state = std::collections::HashMap::new();
    if let Some(first) = def.steps.first() {
        state.insert(first.id.clone(), StepRun { started_at: None, ..StepRun::new(StepStatus::Running) });
    }
    FlowRun { revision, steps: def.steps.clone(), state, status: FlowStatus::Running, dry_run: false }
}
