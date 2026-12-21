//! Edits to a Chat that leave its agent alone or only stop it: `chat:patch`, `chat:archive-subagent` and
//! `chat:git-note` (chat-lifecycle.cjs).
use super::*;
use milagre_owner_store::{
    agent_runs::{project_of_key, with_session},
    chat_patch::Patch,
};
use milagre_owner_wire::Publication;

pub(super) const METHODS: &[&str] = &["chat:patch", "chat:archive-subagent", "chat:git-note"];

impl Profile {
    pub(super) fn edit_command(
        &self,
        core: &mut Core,
        method: &str,
        args: &[Value],
        publication: &Publication<'_>,
    ) -> RpcResult {
        let Some(scope) = args.first().and_then(Value::as_str) else {
            return Ok(Value::Null);
        };
        let project = if method == "chat:git-note" {
            project_of_key(scope)
        } else {
            scope
        };
        if !core.loaded.contains_key(Path::new(project)) {
            return Ok(Value::Null);
        }
        self.admit_chat_project(core, project)?;
        let path = Path::new(project);
        if method == "chat:git-note" {
            if let Some(body) = args.get(1).and_then(Value::as_str) {
                core.host
                    .add_note(scope, body, json!({"kind": "git-action"}))
                    .map_err(store)?;
                self.publish_chat_notices(core, publication)?;
            }
            return Ok(Value::Null);
        }
        let Some(id) = args.get(1).and_then(Value::as_i64) else {
            return Ok(Value::Null);
        };
        if method == "chat:archive-subagent" {
            let agent = jsjson::property_key(args.get(2));
            let archived = args.get(3) == Some(&Value::Bool(true));
            self.edit(core, path, &[], true, publication, |state| {
                Ok(archive_subagent(state, id, &agent, archived))
            })?;
            return Ok(Value::Null);
        }
        let patch = Patch::taken(args.get(2).unwrap_or(&Value::Null), now_ms());
        let chat = format!("{project}#{id}");
        if patch.archived {
            self.cancel_limit_resume(core, path, id, None, publication)?;
        }
        self.edit(core, path, &[], true, publication, |state| {
            Ok(state
                .sessions()
                .map(|sessions| patch.edit(sessions, id))
                .and_then(|edit| patch.update(state, &edit)))
        })?;
        if patch.archived {
            if core.host.is_busy(&chat) {
                core.host.interrupt(&chat).map_err(store)?;
            }
            core.sessions.close(&chat).map_err(failed)?;
            self.publish_chat_notices(core, publication)?;
        }
        Ok(Value::Null)
    }
}

/// project-edits.mjs `archiveSubagent`.
fn archive_subagent(
    state: &ProjectState,
    id: i64,
    agent: &str,
    archived: bool,
) -> Option<ProjectState> {
    let mut session = state.sessions()?.get(&id.to_string())?.as_object()?.clone();
    let agents = session.get_mut("subagents")?.as_array_mut()?;
    let mut found = false;
    for item in agents.iter_mut().filter(|item| item["id"] == agent) {
        item["archived"] = json!(archived);
        found = true;
    }
    found.then(|| with_session(state, id, session))
}
