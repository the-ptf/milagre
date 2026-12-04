//! `packages/shared/src/routines.mjs`, `routine-form.mjs`, `routine-prompt.mjs`, `routine-flows.mjs` and
//! `routine-flow-graph.mjs` in Rust: the words a Routine is described in, the editor's form, its `{{` placeholders, the
//! flow edits and checks, and where the flow canvas puts each node.

pub mod flow_look;
pub mod form;
pub mod graph;
pub mod ops;
pub mod prompt;
pub mod words;

use crate::data::Provider;
use crate::workspace::chat::composer::catalog::CATALOG;

/// A model's name as the pickers say it, or its id when no picker knows it (`modelName`).
pub fn model_name(provider: Option<Provider>, id: &str) -> String {
    CATALOG
        .iter()
        .find(|model| model.id == id && provider.is_none_or(|p| p.id() == model.provider))
        .map_or(id.to_string(), |model| model.name.to_string())
}
