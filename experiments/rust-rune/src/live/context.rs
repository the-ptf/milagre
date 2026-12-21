//! What the live writes read of the window's data ([`super::writes::Context`]): a Chat's Worktree and provider from
//! the [`super::store::LiveStore`], the reply style and default permission mode from Settings › Chat.

use std::sync::Arc;

use serde_json::Value;

use super::store::LiveStore;
use super::writes::{Context, Style};
use crate::data::{ChatId, MemorySettings, PermissionMode, ScopeState, WorktreeId};
use crate::logic::identity::scopes::{computer_of_key, unqualify_key};

/// `ASSISTANT_TASK_ID`: the task id of Angelo's own assistant Chat, which no send is checked against.
pub const ASSISTANT_TASK_ID: &str = "orchestrator-assistant";

/// The live window's [`Context`].
pub struct LiveContext<'a> {
    pub store: &'a LiveStore,
    pub settings: &'a MemorySettings,
}

impl LiveContext<'_> {
    fn with_state<T>(&self, scope: &str, read: impl FnOnce(&ScopeState) -> Option<T>) -> Option<T> {
        let state = self.store.read(|reducer| reducer.state_of(scope))?;
        read(&state.state)
    }

    fn setting(&self, key: &str) -> Option<Value> {
        self.settings.read().get(key).cloned()
    }
}

/// The Worktree a new Chat in This checkout works in: the one at the Project's own folder, else the first.
pub fn checkout_of(state: &ScopeState, folder: &str) -> Option<WorktreeId> {
    let own = state.worktrees.values().find(|worktree| worktree.path.as_ref() == folder);
    own.or_else(|| state.worktrees.values().next()).map(|worktree| worktree.id)
}

/// `defaultPermissionMode` as Settings › Chat keeps it.
pub fn permission_mode(value: Option<&str>) -> PermissionMode {
    match value {
        Some("auto") => PermissionMode::Auto,
        Some("full") => PermissionMode::Full,
        _ => PermissionMode::Ask,
    }
}

impl Context for LiveContext<'_> {
    fn worktree(&self, scope: &str, chat: ChatId) -> Option<WorktreeId> {
        self.with_state(scope, |state| state.chat(chat).map(|chat| chat.worktree_id))
    }

    fn checkout(&self, scope: &str) -> Option<WorktreeId> {
        let folder = unqualify_key(scope);
        self.with_state(scope, |state| checkout_of(state, &folder))
    }

    fn worktree_at(&self, computer: &str, folder: &str) -> Option<(String, WorktreeId)> {
        self.store.read(|reducer| reducer.worktree_at(computer, folder))
    }

    fn style(&self) -> Style {
        let concise = self.setting("claudeReplies").and_then(|value| value.as_str().map(|replies| replies != "normal"));
        Style { concise: concise.unwrap_or(true) }
    }

    fn running(&self, chat_key: &str) -> bool {
        self.store.read(|reducer| reducer.runs_of(computer_of_key(chat_key)).get(chat_key).is_some())
    }

    fn model(&self, scope: &str, chat: ChatId) -> (Arc<str>, Arc<str>) {
        let provider = self.with_state(scope, |state| state.chat(chat).and_then(|chat| chat.provider_id.clone()));
        (provider.unwrap_or_else(|| "claude".into()), "".into())
    }

    fn task_of(&self, scope: &str, chat: ChatId) -> Option<Arc<str>> {
        let task = self.with_state(scope, |state| state.chat(chat).and_then(|chat| chat.orchestrator.as_ref()?.task_id.clone()))?;
        (task.as_ref() != ASSISTANT_TASK_ID).then_some(task)
    }

    fn permission(&self) -> PermissionMode {
        permission_mode(self.setting("defaultPermissionMode").as_ref().and_then(Value::as_str))
    }
}
