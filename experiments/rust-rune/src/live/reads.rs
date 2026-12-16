//! Decoders for the reads views take at once and the live source holds ([`super::topics::Follow::Cached`]), and the
//! requests for them:
//!
//! - `project:files [root, ""]` → `string[]`: the composer's `@` files, read from the Project's own folder.
//! - `skills:list [projectPath]` → `SkillOption[]`: its `/` skills.
//! - `checkpoint:list [{ chatId }]` → `Checkpoint[]`: the Undo panel's tasks, filtered as `undoableTasks` does.
//! - `project:open [folder, { takeNotice: true }]` → `OpenProject`: Add Project's Open a folder.
//! - `onboarding:clone` / `onboarding:create` ([`new_project_args`]) → `OpenProject`: Clone and Start from scratch.
//! - `usage:cached` and `agent:models` on a paired computer ([`remote_key`]): its usage and its Chats' models.

use std::sync::Arc;

use serde_json::{Value, json};

use crate::data::{Checkpoint, Skill, SkillScope};

/// How long a held read stays fresh before a view's next ask reads it again.
pub const FRESH_FOR: std::time::Duration = std::time::Duration::from_secs(60);

fn text(value: &Value, key: &str) -> Arc<str> {
    value[key].as_str().unwrap_or_default().into()
}

/// Where the window holds a paired computer's own read of `method` (`usage:cached`, `agent:models`).
pub fn remote_key(method: &str, computer: &str) -> String {
    format!("{method}@{computer}")
}

/// `onboarding:clone [url, parent]` (`null` parent: the host's `~/Code`) or `onboarding:create [name]`.
pub fn new_project_args(how: &crate::data::NewProject) -> Value {
    match how {
        crate::data::NewProject::Clone { url, parent } => json!([url, parent]),
        crate::data::NewProject::Create { name } => json!([name]),
    }
}

/// The `project:files` request for a scope's own folder (the host strips a paired computer's prefix).
pub fn files_request(scope: &str) -> Value {
    json!([scope, ""])
}

pub fn files(answer: &Value) -> Vec<Arc<str>> {
    answer.as_array().map(|files| files.iter().filter_map(|file| file.as_str().map(Arc::from)).collect()).unwrap_or_default()
}

/// The store's key for `skills:list` on `scope`, which [`super::topics::Follow::Cached`] lands under.
pub fn skills_key(scope: &str) -> String {
    format!("skills:list|{scope}")
}

pub fn skills(answer: &Value) -> Vec<Skill> {
    let list = answer.as_array().map(Vec::as_slice).unwrap_or_default();
    list.iter()
        .filter(|skill| skill["name"].is_string())
        .map(|skill| Skill {
            name: text(skill, "name"),
            description: text(skill, "description"),
            scope: match skill["scope"].as_str() {
                Some("bundled") => SkillScope::Bundled,
                Some("user") => SkillScope::User,
                _ => SkillScope::Workspace,
            },
            provider: text(skill, "provider"),
        })
        .collect()
}

/// `undoableTasks`: tasks that changed files, or ended without a final capture.
pub fn checkpoints(answer: &Value) -> Vec<Checkpoint> {
    let list = answer.as_array().map(Vec::as_slice).unwrap_or_default();
    list.iter()
        .filter(|point| point["kind"] == "task" && point["changed"].as_u64() != Some(0))
        .filter_map(|point| {
            Some(Checkpoint {
                id: point["id"].as_str()?.into(),
                message_id: point["messageId"].as_u64().unwrap_or_default(),
                prompt: text(point, "prompt"),
                at: point["completedAt"].as_i64().or_else(|| point["createdAt"].as_i64()).unwrap_or_default(),
                files: Vec::new(),
                added: 0,
                removed: 0,
                changed: point["changed"].as_u64().unwrap_or_default() as u32,
            })
        })
        .collect()
}
