//! The management tools' reads and changes on a Project's Chats (local-mcp-host.cjs).
use super::*;

impl Profile {
    /// scopeStates.chatMessages(projectPath, [id]).
    pub(super) fn chat_messages_of(
        &self,
        core: &mut Core,
        project: &str,
        id: i64,
    ) -> Tool<Vec<Value>> {
        if core
            .loaded
            .get(Path::new(project))
            .is_some_and(|loaded| loaded.unsaved.is_some())
        {
            return Ok(Vec::new());
        }
        let key = Path::new(project);
        core.host.states.assert_owned(key).map_err(store)?;
        let state = core.host.states.load(key, &[id]).map_err(store)?;
        Ok(state
            .message_list()
            .iter()
            .map(|message| message.value())
            .filter(|message| message.get("session_id").and_then(Value::as_f64) == Some(id as f64))
            .cloned()
            .collect())
    }

    /// projects.cjs chat:search with `{ limit, archived }`.
    pub(super) fn search_project(
        &self,
        core: &mut Core,
        project: &str,
        input: &Value,
    ) -> Tool<Value> {
        if core
            .loaded
            .get(Path::new(project))
            .is_some_and(|loaded| loaded.unsaved.is_some())
        {
            return Ok(json!([]));
        }
        core.host
            .states
            .assert_owned(Path::new(project))
            .map_err(store)?;
        let options = json!({"limit": input["limit"], "archived": input["archived"]});
        Ok(core
            .host
            .states
            .call(
                "chat:search",
                &[json!(project), input["query"].clone(), options],
            )
            .map_err(store)?)
    }

    /// ChatHost.updatePlan, answered with chat-plan-tools.cjs formatPlan.
    pub(super) fn update_plan(
        &self,
        core: &mut Core,
        chat: &str,
        publication: &Publication<'_>,
        change: impl FnOnce(Option<&Value>) -> Result<Value, String>,
    ) -> Tool {
        self.admit_chat_project(core, project_of_key(chat))?;
        let plan = core.host.update_plan(chat, change).map_err(store);
        self.publish_chat_notices(core, publication)?;
        Ok(crate::chat_plan::format_plan(Some(&plan?)))
    }

    /// local-mcp-host.cjs updateChat: a new title, or archived as chat-lifecycle.cjs patchChat archives.
    pub(super) fn update_chat(
        &self,
        core: &mut Core,
        input: &Value,
        publication: &Publication<'_>,
    ) -> Tool {
        let (_, target, _) = self.tool_chat(core, input, publication)?;
        let key = input["chatId"].as_str().unwrap_or_default().to_owned();
        let title = input["title"]
            .as_str()
            .map(|title| milagre_tools::schema::js_trim(title).to_owned());
        let archived = input["archived"].as_bool();
        if title.is_none() && archived.is_none() {
            return Err("Give a title, archived, or both.".into());
        }
        if archived == Some(true) && core.host.runs().contains_key(&key) {
            return Err("Stop the Chat before archiving it.".into());
        }
        let path = PathBuf::from(input["projectPath"].as_str().unwrap_or_default());
        self.admit_chat_project(core, &path.to_string_lossy())?;
        let mut patch: Vec<(&str, Value)> = Vec::new();
        if let Some(title) = &title {
            patch.push(("title", json!(title)));
        }
        match archived {
            Some(true) => patch.extend([("archived", json!(true)), ("snoozed_until", Value::Null)]),
            Some(false) => patch.extend([
                ("archived", json!(false)),
                ("done_at", Value::Null),
                ("snoozed_until", Value::Null),
            ]),
            None => {}
        }
        if archived == Some(true) {
            retire_gate(core, &key, false)?;
            if self.has_heartbeat(core, &key) {
                return Err(store(milagre_owner_store::chat_host::gate(
                    "Archiving a Chat with a Heartbeat",
                ))
                .into());
            }
            self.cancel_limit_resume(core, &path, target, None, publication)?;
            core.sessions.close(&key).map_err(failed)?;
        }
        self.edit(core, &path, &[], true, publication, |state| {
            let Some(Value::Object(session)) =
                state.sessions().and_then(|s| s.get(&target.to_string()))
            else {
                return Ok(None);
            };
            let mut next = session.clone();
            for (field, value) in &patch {
                if jsjson::truthy(Some(value)) {
                    next.insert((*field).into(), value.clone());
                } else {
                    next.shift_remove(*field);
                }
            }
            Ok((&next != session).then(|| with_session(state, target, next)))
        })?;
        let mut out = json!({"chatId": key});
        if let Some(title) = title {
            out["title"] = json!(title);
        }
        if let Some(archived) = archived {
            out["archived"] = json!(archived);
        }
        Ok(jsjson::to_string(&out))
    }

    /// A Heartbeat on the Chat that archiving ends (routines.cjs chatArchived), which this owner doesn't write yet.
    pub(super) fn has_heartbeat(&self, core: &Core, chat: &str) -> bool {
        let files = &core.settings.files;
        let routines = files.value("routines.json");
        let live = routines["routines"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|routine| {
                routine["target"]["kind"] == "chat"
                    && routine["target"]["chatId"] == chat
                    && !jsjson::truthy(routine.get("completedAt"))
            });
        live || (routines.is_null() && !files.missing("routines.json"))
    }

    /// linked-tools.cjs overview for a Chat no Link reaches.
    pub(super) fn linked_overview(&self, chat: &str) -> Tool {
        let snapshot = self.registry.snapshot().map_err(failed)?;
        let project = project_of_key(chat);
        let own = snapshot.value()["projects"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|entry| entry["path"] == project)
            .map(|entry| entry["id"].clone());
        let linked = own.is_some_and(|id| {
            snapshot.value()["links"]
                .as_array()
                .into_iter()
                .flatten()
                .any(|link| link["a"]["project_id"] == id || link["b"]["project_id"] == id)
        });
        if linked {
            return Err("Linked Worktrees aren't served by the Rust owner yet.".into());
        }
        Ok("No Worktrees are linked to this Chat.".into())
    }
}
