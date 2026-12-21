//! agent:respond-permission and agent:set-permission-mode (runtime/chat-lifecycle.cjs respondPermission and
//! setPermissionMode): the user's answer to a card in a Chat and the permission mode of its live session. Milagre's
//! own cards close here; the agent's go to its session and settle later, waited for outside the publication lock.
use super::*;
use milagre_owner_store::chat_host::{AnswerResult, AnswerTicket, ModeResult, ModeTicket};

pub(super) const METHODS: &[&str] = &[
    "agent:respond-permission",
    "agent:set-permission-mode",
    "agent:answer-question",
];

const USER_DECISIONS: [&str; 3] = ["allow", "allow-for-chat", "deny"];

/// Answers and mode changes the host settled, by their ids, until their commands take them.
#[derive(Default)]
pub(crate) struct Settled {
    answers: Vec<(u64, RpcResult)>,
    modes: Vec<(u64, RpcResult)>,
}

impl Settled {
    pub(super) fn answer(&mut self, id: u64, result: &AnswerResult) {
        let result = match result {
            AnswerResult::Accepted => Ok(json!(true)),
            AnswerResult::NotWaiting => Ok(json!(false)),
            AnswerResult::Failed(message) => Err(RpcError::new("ANSWER_FAILED", message.clone())),
            AnswerResult::Uncertain(_) => Err(RpcError::new(
                "ANSWER_DELIVERY_UNKNOWN",
                "The agent has not confirmed delivery of this answer.",
            )),
        };
        self.answers.push((id, result));
    }

    pub(super) fn take_answer(&mut self, id: u64) -> Option<RpcResult> {
        take(&mut self.answers, id)
    }

    pub(super) fn take_mode(&mut self, id: u64) -> Option<RpcResult> {
        take(&mut self.modes, id)
    }

    pub(super) fn mode(&mut self, id: u64, result: &ModeResult) {
        let result = match result {
            ModeResult::Applied => Ok(Value::Null),
            ModeResult::Failed(message) => {
                Err(RpcError::new("MODE_CHANGE_FAILED", message.clone()))
            }
            ModeResult::Uncertain(_) => Err(RpcError::new(
                "MODE_DELIVERY_UNKNOWN",
                "The agent has not confirmed the permission change.",
            )),
        };
        self.modes.push((id, result));
    }
}

pub(super) enum Ticket {
    Done(Value),
    Answer(u64),
    Mode(u64),
}

fn take(list: &mut Vec<(u64, RpcResult)>, id: u64) -> Option<RpcResult> {
    let index = list.iter().position(|(known, _)| *known == id)?;
    Some(list.remove(index).1)
}

impl Profile {
    /// The agent events waiting in the providers reach the host and are announced now.
    pub(super) fn pump_chats(
        &self,
        core: &mut Core,
        publication: &milagre_owner_wire::Publication<'_>,
    ) -> Result<(), RpcError> {
        for error in core.host.pump() {
            eprintln!("profile ChatHost: {error}");
        }
        self.publish_chat_notices(core, publication)
    }

    pub(super) fn answer_invoke(
        &self,
        method: &str,
        args: &[Value],
        context: &ClientContext,
    ) -> RpcResult {
        let ticket = context.events.transaction(|publication| {
            let mut core = self.begin(publication)?;
            let ticket = self.answer_command(&mut core, method, args);
            self.pump_chats(&mut core, publication)?;
            ticket
        })?;
        let wanted = match ticket {
            Ticket::Done(value) => return Ok(value),
            other => other,
        };
        loop {
            std::thread::sleep(std::time::Duration::from_millis(20));
            let settled = context.events.transaction(|publication| {
                let mut core = self.begin(publication)?;
                Ok(match wanted {
                    Ticket::Answer(id) => core.settled.take_answer(id),
                    Ticket::Mode(id) => core.settled.take_mode(id),
                    Ticket::Done(_) => None,
                })
            })?;
            if let Some(result) = settled {
                return result;
            }
        }
    }

    pub(super) fn answer_command(
        &self,
        core: &mut Core,
        method: &str,
        args: &[Value],
    ) -> Result<Ticket, RpcError> {
        let request = args.first().cloned().unwrap_or(Value::Null);
        if method == "agent:answer-question" {
            return Ok(match core.host.answer_question(&request).map_err(store)? {
                AnswerTicket::Settled(answered) => Ticket::Done(json!(answered)),
                AnswerTicket::Pending(answer) => Ticket::Answer(answer.0),
            });
        }
        if method == "agent:set-permission-mode" {
            if let Some(chat) = request.get("chatId").and_then(Value::as_str).filter(|_| {
                request
                    .get("mode")
                    .and_then(Value::as_str)
                    .is_some_and(|mode| matches!(mode, "ask" | "auto" | "full"))
            }) {
                self.admit_chat_project(
                    core,
                    milagre_owner_store::agent_runs::project_of_key(chat),
                )?;
            }
            let request = json!({"chatId": request.get("chatId"), "mode": request.get("mode")});
            return Ok(
                match core.host.set_permission_mode(&request).map_err(store)? {
                    ModeTicket::Settled => Ticket::Done(Value::Null),
                    ModeTicket::Pending(change) => Ticket::Mode(change.0),
                },
            );
        }
        let id = request.get("requestId").and_then(Value::as_str);
        let routed =
            id.is_some_and(|id| id.starts_with("setup-review-") || id.starts_with("advisor:"));
        if !routed {
            let decision = request.get("decision");
            let Some(decision) = decision
                .and_then(Value::as_str)
                .filter(|decision| USER_DECISIONS.contains(decision))
            else {
                return Err(failed(format!(
                    "Unknown permission decision: {}",
                    jsjson::property_key(decision)
                )));
            };
            let chat = request.get("chatId").and_then(Value::as_str);
            if let Some(answered) = chat
                .zip(id)
                .and_then(|(chat, id)| core.sessions.resolve(chat, id, decision))
            {
                return Ok(Ticket::Done(json!(answered)));
            }
            let admitted = chat.is_some_and(|chat| {
                core.chat_admitted.contains(Path::new(
                    milagre_owner_store::agent_runs::project_of_key(chat),
                ))
            });
            if !admitted {
                return Ok(Ticket::Done(json!(false)));
            }
        }
        Ok(
            match core.host.respond_permission(&request).map_err(store)? {
                AnswerTicket::Settled(answered) => Ticket::Done(json!(answered)),
                AnswerTicket::Pending(answer) => Ticket::Answer(answer.0),
            },
        )
    }
}
