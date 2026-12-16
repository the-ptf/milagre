//! What the owner does to Angelo's tasks by hand (`orchestrator-store.ts`): move a task Chat to another column, keep
//! it on the board or show it in the sidebar, delete, dismiss, cancel, answer, pick its Project or route it again, and
//! open Angelo's own Chat. Each sends its `orchestrator:*` method and reads the snapshot again; a refusal shows as a
//! toast. A move and a sidebar change also land on the task's Chat at once, as the host's state patch will.

use serde_json::{Value, json};

use super::tasks::Column;
use crate::app::State;
use crate::data::{LOCAL, TaskMark};

impl State {
    pub(super) fn angelo_task_call(&mut self, method: &str, args: Value, failure: &'static str) {
        let slot = format!("angelo/task/{method}/{}", args.get(0).and_then(Value::as_str).unwrap_or_default());
        self.settings_request(slot, LOCAL, method, args, move |s, answer| match answer {
            Ok(_) => s.angelo_read(),
            Err(error) => {
                s.sidebar.book.history.notify(&format!("{failure}{error}"), None);
                s.angelo_read();
            }
        });
    }

    fn task_chat_mark(&mut self, id: &str, apply: impl FnOnce(&mut crate::data::Chat)) {
        let Some(task) = self.angelo.snapshot.tasks.iter().find(|task| task.id == id).cloned() else { return };
        let Some(key) = self.task_chat_key(&task) else { return };
        if let Some(chat) = self.sidebar.data.chat_mut(&key) {
            apply(chat);
        }
        self.sidebar.refresh();
    }

    /// The board's Move to (`moveTask`): Done marks the Chat Done; another column holds until its next turn.
    pub fn angelo_move(&mut self, id: &str, column: Column) {
        let now = self.angelo.now();
        self.task_chat_mark(id, |chat| {
            chat.done_at = (column == Column::Done).then_some(now);
            let mark = chat.orchestrator.get_or_insert_with(TaskMark::default);
            mark.column = (column != Column::Done).then(|| column.id().into());
        });
        self.angelo_task_call("orchestrator:task:move", json!([id, column.id()]), "Couldn't move the task: ");
    }

    /// Move to the sidebar, or Keep it on the board only (`showTaskInSidebar`).
    pub fn angelo_show_in_sidebar(&mut self, id: &str, shown: bool) {
        self.task_chat_mark(id, |chat| chat.orchestrator.get_or_insert_with(TaskMark::default).hidden = !shown);
        self.angelo_task_call("orchestrator:task:sidebar", json!([id, shown]), "");
    }

    pub fn angelo_delete(&mut self, id: &str) {
        self.angelo_task_call("orchestrator:task:delete", json!([id]), "");
    }

    pub fn angelo_dismiss(&mut self, id: &str) {
        self.angelo_task_call("orchestrator:task:dismiss", json!([id]), "");
    }

    pub fn angelo_cancel(&mut self, id: &str) {
        self.angelo_task_call("orchestrator:task:cancel", json!([id]), "");
    }

    /// One of the options Angelo asked about before starting (`answerTask`).
    pub fn angelo_answer(&mut self, id: &str, answer: &str) {
        self.angelo_task_call("orchestrator:task:answer", json!([id, answer]), "");
    }

    /// The Project a task without one runs in (`pickTaskProject`).
    pub fn angelo_pick_project(&mut self, id: &str, path: &str) {
        self.angelo_task_call("orchestrator:task:project", json!([id, path]), "");
    }

    /// Re-route: a failed task goes back to the router (`rerouteTask`).
    pub fn angelo_reroute(&mut self, id: &str) {
        self.angelo_task_call("orchestrator:task:reroute", json!([id, {}]), "");
    }

    /// The thinking line's Stop (`stopOrchestratorMessage`): stops the work on the owner's message so a new question
    /// doesn't wait behind it.
    pub fn angelo_stop_message(&mut self, id: &str) {
        self.angelo_task_call("orchestrator:message:stop", json!([id]), "");
    }

    /// The header's Open Angelo's Chat (`assistantChatKey`): the Chat the host keeps for Angelo's own conversation.
    pub fn angelo_open_assistant(&mut self) {
        self.settings_request("angelo/assistant", LOCAL, "orchestrator:assistant:open", json!([]), |s, answer| {
            let key = answer.and_then(|value| {
                let path = value["projectPath"].as_str().ok_or_else(|| anyhow::anyhow!("It has no Project."))?;
                let id = value["sessionId"].as_u64().ok_or_else(|| anyhow::anyhow!("It has no Chat."))?;
                Ok(crate::data::ScopeKey::project(LOCAL, path).chat_key(id))
            });
            match key {
                Ok(key) => s.angelo_open_task(&key),
                Err(error) => {
                    let words = format!("Couldn't open {}'s Chat: {error}", s.angelo.snapshot.name);
                    s.sidebar.book.history.notify(&words, None);
                }
            }
        });
    }

    /// A task's Chat, from a card or a row (`onOpen`): beside the page, in the side panel's place, read.
    pub fn angelo_open_task(&mut self, key: &str) {
        if !self.angelo.open {
            self.open_chat(key);
            return;
        }
        self.angelo.pane = Some(key.to_string());
        self.angelo.why = false;
        self.angelo.rerouting = false;
        let at = self.sidebar_clock();
        if let Ok(model) = crate::workspace::ShellModel::load_at(self.source.as_ref(), Some(key), at) {
            *self.open = Some(model.chat.key.clone()).filter(|key| !key.is_empty());
            self.model.set(model);
            self.reload_composer();
        }
        if let Some(row) = self.sidebar.data.chat_mut(key) {
            row.unread = false;
        }
    }

    /// Back to the tasks, or Close.
    pub fn angelo_close_pane(&mut self) {
        self.angelo.pane = None;
        self.angelo.why = false;
        self.angelo.rerouting = false;
    }

    /// The task followed after a re-route (`followTask`): once it has a Chat other than the one it left, that opens.
    pub(super) fn angelo_follow(&mut self) {
        let Some((id, leaving)) = self.angelo.follow.clone() else { return };
        let Some(task) = self.angelo.snapshot.tasks.iter().find(|task| task.id == id) else {
            self.angelo.follow = None;
            return;
        };
        if let Some(key) = self.task_chat_key(task).filter(|key| Some(key) != leaving.as_ref()) {
            self.angelo.follow = None;
            self.angelo_open_task(&key);
        }
    }
}
