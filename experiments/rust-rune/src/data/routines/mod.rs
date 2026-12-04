//! Routines and flows: `Routine`, `RoutineRun`, `RoutineFlow` and `FlowRun` in `packages/shared/src/model.ts`, the
//! fixture's Routines, and what `routines:flow-act` does to the fixture's copy of a Run.

pub mod act;
pub mod call;
pub mod fixture;
pub mod flow;
pub mod flow_fixture;
pub mod model;
pub mod store;

pub use call::{RoutineCall, RoutineReply};
pub use flow::*;
pub use model::*;

#[cfg(test)]
mod tests;
