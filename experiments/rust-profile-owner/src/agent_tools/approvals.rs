//! The approval cards a tool raises in its caller's Chat (local-mcp-host.cjs `approve`, `confirm` and
//! `requestProjectScope`). A command waiting on one runs again from its start once the card closed, outside the
//! publication lock, with the decisions it already got.
use super::*;
use crate::asks::Asked;
use milagre_owner_wire::ClientContext;

/// The decisions a command's earlier runs got, by card, and the card its latest run waits on.
#[derive(Default)]
pub(crate) struct Replay {
    answers: Vec<(String, String)>,
    used: Vec<bool>,
    card: Option<(String, String)>,
}

fn card_key(request: &Value) -> String {
    format!(
        "{}\0{}",
        jsjson::to_string(&request["title"]),
        jsjson::to_string(&request["detail"])
    )
}

impl Profile {
    /// command:list, command:describe and command:run: a card the command waits on is waited for here.
    pub(in crate::handler) fn agent_invoke(
        &self,
        method: &str,
        args: &[Value],
        context: &ClientContext,
    ) -> RpcResult {
        let mut answers: Vec<(String, String)> = Vec::new();
        loop {
            let (result, card): (RpcResult, Option<(String, String)>) =
                context.events.transaction(|publication| {
                    let mut core = self.begin(publication)?;
                    core.replay = Replay {
                        used: vec![false; answers.len()],
                        answers: answers.clone(),
                        card: None,
                    };
                    let result = self.agent_command(&mut core, method, args, publication);
                    Ok((result, core.replay.card.take()))
                })?;
            let Some((key, id)) = card else {
                return result;
            };
            answers.push((key, self.await_card(&id, context)?));
        }
    }

    fn await_card(&self, id: &str, context: &ClientContext) -> Result<String, RpcError> {
        loop {
            let decided = context.events.transaction(|publication| {
                let mut core = self.begin(publication)?;
                let decided = core.sessions.decided(id);
                if decided.is_some() {
                    self.pump_chats(&mut core, publication)?;
                }
                Ok(decided)
            })?;
            if let Some(decision) = decided {
                return Ok(decision);
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
    }

    /// session-manager.cjs askApproval through the caller's session: the decision, or the card to wait on.
    pub(super) fn approve(&self, core: &mut Core, chat: &str, request: Value) -> Tool<String> {
        let key = card_key(&request);
        let replay = &mut core.replay;
        if let Some(index) = (0..replay.answers.len())
            .find(|&index| !replay.used[index] && replay.answers[index].0 == key)
        {
            replay.used[index] = true;
            return Ok(replay.answers[index].1.clone());
        }
        let mut card = json!({
            "requestId": format!("mcp-{}", milagre_owner_store::ownership::random_uuid()),
            "kind": "other",
            "tool": "Milagre",
            "allowForChat": false,
        });
        if let (Some(card), Some(request)) = (card.as_object_mut(), request.as_object()) {
            card.extend(request.clone());
        }
        match core.sessions.ask(chat, card) {
            Asked::Decided(decision) => {
                core.replay.answers.push((key, decision.clone()));
                core.replay.used.push(true);
                Ok(decision)
            }
            Asked::Waiting(id) => {
                core.replay.card = Some((key, id));
                Err(ToolError::Waits)
            }
        }
    }

    /// local-mcp-host.cjs requestProjectScope: the user lets the caller reach another Project, once or for the Chat.
    pub(super) fn request_scope(&self, core: &mut Core, chat: &str, project: &str) -> Tool<()> {
        let registered = self
            .listed_projects()?
            .into_iter()
            .find(|entry| entry["path"] == project);
        let name = registered
            .as_ref()
            .and_then(|entry| entry["name"].as_str())
            .filter(|name| !name.is_empty())
            .map(str::to_owned)
            .unwrap_or_else(|| project_name(project));
        let decision = self.approve(
            core,
            chat,
            json!({
                "allowForChat": true,
                "title": format!("Allow this Chat to access \"{name}\"?"),
                "description": "Its agent could inspect and manage Worktrees and Chats in that Project.",
                "detail": crate::settings::pretty(&json!({"projectPath": project}), 0),
            }),
        )?;
        if decision == "allow-for-chat" {
            self.grant(core, chat, project)?;
        }
        match decision.as_str() {
            "cancelled" => Err("The approval card closed before the user answered.".into()),
            "allow" | "allow-for-chat" => Ok(()),
            _ => Err("The user declined access to that Project. Link the Projects on the canvas or with worktree_link if cross-Project collaboration is needed.".into()),
        }
    }

    /// local-mcp.cjs grantChatProject.
    fn grant(&self, core: &mut Core, chat: &str, project: &str) -> Tool<()> {
        const FILE: &str = "local-mcp/chat-grants.json";
        let mut grants = scope::private_json(core, FILE)?
            .as_object()
            .cloned()
            .unwrap_or_default();
        let mut current = grants
            .get(chat)
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        if current.iter().any(|known| known == project) {
            return Ok(());
        }
        current.push(json!(project));
        grants.insert(chat.to_owned(), Value::Array(current));
        core.settings
            .files
            .save(FILE, &Value::Object(grants), true)
            .map_err(ToolError::from)
    }
}
