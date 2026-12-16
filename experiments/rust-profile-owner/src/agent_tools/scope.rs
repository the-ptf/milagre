//! Which Projects a Chat's agent reaches (local-mcp.cjs agentScope, local-mcp-host.cjs validateProject).
use super::*;

pub(super) const OUTSIDE: &str = "Project is outside scope until opened in Milagre (or registered with project_add); its canonical path is required";
pub(super) const WAITS_ON_THE_USER: &str = "This Subchat is waiting on the user, so only they can";

/// local-mcp-store.cjs privateJson read: `{}` for a missing file.
pub(super) fn private_json(core: &Core, name: &str) -> Tool<Value> {
    match core.settings.files.read(name) {
        Ok(bytes) => jsjson::parse_bytes(&bytes).map_err(ToolError::Failed),
        Err(error) if error.code == "ENOENT" => Ok(json!({})),
        Err(error) => Err(error.into()),
    }
}

impl Profile {
    /// local-mcp.cjs agentScope: the Chat's own Project and the Projects granted to it.
    pub(super) fn scope_paths(&self, core: &Core, chat: &str) -> Tool<Vec<String>> {
        let mut paths = vec![project_of_key(chat).to_owned()];
        let grants = private_json(core, "local-mcp/chat-grants.json")?;
        for granted in grants[chat].as_array().into_iter().flatten() {
            if let Some(path) = granted
                .as_str()
                .filter(|path| !paths.iter().any(|known| known == path))
            {
                paths.push(path.to_owned());
            }
        }
        Ok(paths)
    }

    /// local-mcp-wiring.cjs projects(): the registered Projects without the Chats home.
    pub(super) fn listed_projects(&self) -> Result<Vec<Value>, RpcError> {
        let snapshot = self.registry.snapshot().map_err(failed)?;
        Ok(snapshot.value()["projects"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|entry| !self.is_chats_home(entry["path"].as_str().unwrap_or_default()))
            .cloned()
            .collect())
    }

    /// local-mcp-tools.cjs reachProject for the Chat's own agent.
    pub(super) fn permit(&self, core: &mut Core, chat: &str, project: &str) -> Tool<()> {
        let in_scope = self
            .scope_paths(core, chat)?
            .iter()
            .any(|path| path == project);
        self.validate_project(project)?;
        if in_scope || self.caller_mode(core, chat) == "full" {
            return Ok(());
        }
        self.request_scope(core, chat, project)
    }

    /// local-mcp-host.cjs validateProject.
    pub(super) fn validate_project(&self, project: &str) -> Tool<()> {
        let registered = self
            .listed_projects()?
            .iter()
            .any(|entry| entry["path"] == project);
        match std::fs::canonicalize(project) {
            Ok(real) if registered && real.as_os_str() == project => Ok(()),
            _ => Err(OUTSIDE.into()),
        }
    }

    /// local-mcp-host.cjs callerMode: the caller's live session's mode, else its latest turn settings, else its saved
    /// mode.
    pub(super) fn caller_mode(&self, core: &mut Core, chat: &str) -> &'static str {
        let latest = core.sessions.mode(chat).map(Value::String).or_else(|| {
            core.host
                .turn_settings(chat)
                .and_then(|settings| present(settings.get("permissionMode")).cloned())
        });
        let mode = latest.or_else(|| {
            let project = project_of_key(chat);
            let id = session_of_key(chat)?;
            let state = self.state(core, Path::new(project), project).ok()?;
            present(state["sessions"][id.to_string()].get("permissionMode")).cloned()
        });
        match mode.as_ref().and_then(Value::as_str) {
            Some("auto") => "auto",
            Some("full") => "full",
            _ => "ask",
        }
    }

    /// local-mcp-host.cjs project: readProject's state.
    pub(super) fn tool_project(
        &self,
        core: &mut Core,
        project: &str,
        publication: &Publication<'_>,
    ) -> Tool<Value> {
        self.validate_project(project)?;
        let read = self.read_project(core, project, publication)?;
        Ok(read["state"].clone())
    }

    /// local-mcp-host.cjs chat: the state, id and session `chatId` names in `projectPath`.
    pub(super) fn tool_chat(
        &self,
        core: &mut Core,
        input: &Value,
        publication: &Publication<'_>,
    ) -> Tool<(Value, i64, Value)> {
        let project = input["projectPath"].as_str().unwrap_or_default();
        let key = input["chatId"].as_str().unwrap_or_default();
        let id = session_of_key(key)
            .filter(|id| id.unsigned_abs() <= 9_007_199_254_740_991)
            .filter(|_| project_of_key(key) == project)
            .ok_or("Chat is outside this Project's scope")?;
        let state = self.tool_project(core, project, publication)?;
        let session = state["sessions"]
            .get(id.to_string())
            .filter(|session| jsjson::truthy(Some(session)))
            .cloned()
            .ok_or("Chat is unavailable")?;
        Ok((state, id, session))
    }

    /// local-mcp-host.cjs assertNotWaiting: an ancestor's agent can't act for a Subchat that waits on the user.
    pub(super) fn assert_not_waiting(
        &self,
        core: &Core,
        state: &Value,
        caller: &str,
        key: &str,
        target: i64,
        action: &str,
    ) -> Tool<()> {
        let ancestor = project_of_key(caller) == project_of_key(key)
            && session_of_key(caller)
                .is_some_and(|id| ancestors(&state["sessions"], target).contains(&json!(id)));
        let run = core.host.runs().get(key);
        if ancestor && (count(run, "approvals") > 0 || count(run, "questions") > 0) {
            return Err(format!("{WAITS_ON_THE_USER} {action} it. Tell them instead.").into());
        }
        Ok(())
    }
}
