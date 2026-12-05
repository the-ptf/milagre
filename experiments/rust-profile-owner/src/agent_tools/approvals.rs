//! The approval cards a tool raises in its caller's Chat (local-mcp-host.cjs `approve`, `confirm` and
//! `requestProjectScope`), and the agents' answers it waits on. A command waiting on one runs again from its start
//! once it settled, outside the publication lock, with what its earlier runs already got.
use super::*;
use crate::asks::Asked;
use milagre_owner_wire::ClientContext;

/// What a command waits on: a card it raised, or a permission-mode change or answer it handed to an agent.
enum Wait {
    Card(String),
    Mode(u64),
    Answer(u64),
}

/// What handing a mode change or answer to an agent came to at once, or what to wait for.
pub(super) enum Handed {
    Done(Value),
    Mode(u64),
    Answer(u64),
}

/// What a command's earlier runs got, by what they waited on, and what its latest run waits on.
#[derive(Default)]
pub(crate) struct Replay {
    answers: Vec<(String, Value)>,
    used: Vec<bool>,
    wait: Option<(String, Wait)>,
    /// The cards this run raised so far: a card is known by its place among them.
    cards: usize,
}

/// A run of a command: its result, what it waits on, and what it and the runs before it got.
type Waited = (RpcResult, Option<(String, Wait)>, Vec<(String, Value)>);

fn settled(result: RpcResult) -> Value {
    result.unwrap_or_else(|error| json!({"failed": error.message}))
}

impl Profile {
    /// command:list, command:describe and command:run: what the command waits on is waited for here.
    pub(in crate::handler) fn agent_invoke(
        &self,
        method: &str,
        args: &[Value],
        context: &ClientContext,
    ) -> RpcResult {
        let mut answers: Vec<(String, Value)> = Vec::new();
        loop {
            let (result, wait, kept): Waited = context.events.transaction(|publication| {
                let mut core = self.begin(publication)?;
                core.replay = Replay {
                    used: vec![false; answers.len()],
                    answers: std::mem::take(&mut answers),
                    wait: None,
                    cards: 0,
                };
                let result = self.agent_command(&mut core, method, args, publication);
                let replay = std::mem::take(&mut core.replay);
                Ok((result, replay.wait, replay.answers))
            })?;
            answers = kept;
            let Some((key, wait)) = wait else {
                return result;
            };
            answers.push((key, self.await_settled(&wait, context)?));
        }
    }

    fn await_settled(&self, wait: &Wait, context: &ClientContext) -> Result<Value, RpcError> {
        loop {
            let done = context.events.transaction(|publication| {
                let mut core = self.begin(publication)?;
                let done = match wait {
                    Wait::Card(id) => core.sessions.decided(id).map(Value::String),
                    Wait::Mode(id) => core.settled.take_mode(*id).map(settled),
                    Wait::Answer(id) => core.settled.take_answer(*id).map(settled),
                };
                if done.is_some() {
                    self.pump_chats(&mut core, publication)?;
                }
                Ok(done)
            })?;
            if let Some(done) = done {
                return Ok(done);
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
    }

    /// What an earlier run of the command got for `key`, once per run.
    pub(super) fn replayed(core: &mut Core, key: &str) -> Option<Value> {
        let replay = &mut core.replay;
        let index = (0..replay.answers.len())
            .find(|&index| !replay.used[index] && replay.answers[index].0 == key)?;
        replay.used[index] = true;
        Some(replay.answers[index].1.clone())
    }

    /// Keeps what `key` got for the command's later runs.
    pub(super) fn remember(core: &mut Core, key: String, value: Value) {
        core.replay.answers.push((key, value));
        core.replay.used.push(true);
    }

    /// A change made once per command: what its first run got.
    pub(super) fn once(
        core: &mut Core,
        key: String,
        change: impl FnOnce(&mut Core) -> Tool<Value>,
    ) -> Tool<Value> {
        if let Some(done) = Self::replayed(core, &key) {
            return Ok(done);
        }
        let done = change(core)?;
        Self::remember(core, key, done.clone());
        Ok(done)
    }

    /// A mode change or answer handed to an agent once per command: its result once settled.
    pub(super) fn hand_over(
        core: &mut Core,
        key: String,
        hand: impl FnOnce(&mut Core) -> Tool<Handed>,
    ) -> Tool<Value> {
        if let Some(done) = Self::replayed(core, &key) {
            return match done.get("failed").and_then(Value::as_str) {
                Some(message) => Err(message.into()),
                None => Ok(done),
            };
        }
        let wait = match hand(core)? {
            Handed::Done(done) => {
                Self::remember(core, key, done.clone());
                return Ok(done);
            }
            Handed::Mode(id) => Wait::Mode(id),
            Handed::Answer(id) => Wait::Answer(id),
        };
        core.replay.wait = Some((key, wait));
        Err(ToolError::Waits)
    }

    /// session-manager.cjs askApproval through the caller's session: the decision, or the card to wait on.
    pub(super) fn approve(&self, core: &mut Core, chat: &str, request: Value) -> Tool<String> {
        let key = format!("card\0{}", core.replay.cards);
        core.replay.cards += 1;
        if let Some(decision) = Self::replayed(core, &key) {
            return Ok(decision.as_str().unwrap_or_default().to_owned());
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
                Self::remember(core, key, json!(decision));
                Ok(decision)
            }
            Asked::Waiting(id) => {
                core.replay.wait = Some((key, Wait::Card(id)));
                Err(ToolError::Waits)
            }
        }
    }

    /// local-mcp-host.cjs confirm: the user approves on a card in the caller's Chat.
    pub(super) fn confirm(&self, core: &mut Core, chat: &str, request: Value) -> Tool<()> {
        let title = request["title"].as_str().unwrap_or_default();
        let action = title.strip_suffix('?').unwrap_or(title).to_owned();
        let key = format!("card\0{}", core.replay.cards);
        let replayed = (0..core.replay.answers.len())
            .any(|index| !core.replay.used[index] && core.replay.answers[index].0 == key);
        if !replayed && core.sessions.mode(chat).is_none() {
            return Err(format!("PERMISSION_APPROVAL_REQUIRED: {action} needs the user's approval on a card in the calling Chat, which has no running agent to show it. Nobody declined. Run the calling Chat in a mode that allows this (Full permission does), or do it in Milagre.").into());
        }
        match self.approve(core, chat, request)?.as_str() {
            "cancelled" => Err(format!("APPROVAL_CANCELLED: the card for {action} closed before anyone answered it (the calling Chat's turn ended). Nobody declined.").into()),
            "allow" | "allow-for-chat" => Ok(()),
            _ => Err("The user declined.".into()),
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
