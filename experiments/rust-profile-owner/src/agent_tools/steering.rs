//! chat_set_mode and chat_respond (local-mcp-host.cjs setMode, respond, checkMode, kinOf and familyResponse).
use super::approvals::Handed;
use super::*;
use crate::handler::answers::Ticket;
use scope::WAITS_ON_THE_USER;

/// permissions.cjs modeRank: an unknown mode ranks above every mode.
fn mode_rank(mode: &str) -> u8 {
    match mode {
        "ask" => 0,
        "auto" => 1,
        "full" => 2,
        _ => 3,
    }
}

fn named(session: &Value) -> Option<&str> {
    ["title", "generatedTitle"]
        .iter()
        .find_map(|field| session[*field].as_str().filter(|name| !name.is_empty()))
}

fn handed(ticket: Ticket) -> Handed {
    match ticket {
        Ticket::Done(done) => Handed::Done(done),
        Ticket::Answer(id) => Handed::Answer(id),
        Ticket::Mode(id) => Handed::Mode(id),
    }
}

/// local-mcp-host.cjs kinOf: whether the caller is the Chat's ancestor, or in its family of Subchats.
fn kin_of(state: &Value, caller: &str, chat: &str) -> Option<&'static str> {
    if project_of_key(caller) != project_of_key(chat) {
        return None;
    }
    let caller_id = session_of_key(caller)?;
    let chat_id = session_of_key(chat)?;
    let above = ancestors(&state["sessions"], chat_id);
    if above.contains(&json!(caller_id)) {
        return Some("ancestor");
    }
    let root = |chain: Vec<Value>, id: i64| chain.last().cloned().unwrap_or(json!(id));
    (root(ancestors(&state["sessions"], caller_id), caller_id) == root(above, chat_id))
        .then_some("family")
}

/// local-mcp-host.cjs answerSummary.
fn answer_summary(questions: &[Value], answers: &Value) -> String {
    let shown = |question: &Value| {
        let secret = jsjson::truthy(question.get("secret"));
        let labels: Vec<&Value> = question["options"]
            .as_array()
            .into_iter()
            .flatten()
            .collect();
        answers[jsjson::property_key(question.get("id"))]
            .as_array()
            .into_iter()
            .flatten()
            .map(|value| {
                if secret && !labels.iter().any(|option| option["label"] == *value) {
                    "••••••".to_owned()
                } else {
                    value.as_str().unwrap_or_default().to_owned()
                }
            })
            .collect::<Vec<_>>()
            .join(", ")
    };
    if questions.len() == 1 {
        return shown(&questions[0]);
    }
    questions
        .iter()
        .enumerate()
        .map(|(index, question)| {
            let header = question["header"]
                .as_str()
                .filter(|header| !header.is_empty())
                .map_or_else(|| format!("Question {}", index + 1), str::to_owned);
            format!("{header}: {}", shown(question))
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// local-mcp-host.cjs givenAnswers: the trimmed answers to the questions asked.
fn given_answers(question: &Value, answers: Option<&Value>) -> Tool<Value> {
    let asked: Vec<&Value> = question["questions"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|item| &item["id"])
        .collect();
    let mut given = Map::new();
    for (id, values) in answers.and_then(Value::as_object).into_iter().flatten() {
        let kept: Vec<Value> = values
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(milagre_tools::schema::js_trim)
            .filter(|value| !value.is_empty())
            .map(|value| json!(value))
            .collect();
        if asked.iter().any(|known| known.as_str() == Some(id)) && !kept.is_empty() {
            given.insert(id.clone(), Value::Array(kept));
        }
    }
    if given.is_empty() {
        return Err("Give answers: the picked labels or typed text per question id.".into());
    }
    Ok(Value::Object(given))
}

/// local-mcp-host.cjs onlyTheUserAnswers.
fn only_the_user(request: &str, question: &Value) -> Option<&'static str> {
    if request.starts_with("milagre-bug-report-") {
        return Some("Only the user can approve or cancel a Milagre bug report, after reading its exact text. Tell them it is waiting.");
    }
    let secret = question["questions"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|item| jsjson::truthy(item.get("secret")));
    (request.starts_with("milagre-secret-") || secret)
        .then_some("Only the user can give this secret or allow its use. Tell them it is waiting.")
}

impl Profile {
    /// local-mcp-host.cjs checkMode: running a Chat in more than the caller's mode needs the user's approval.
    pub(super) fn check_mode(
        &self,
        core: &mut Core,
        caller: &str,
        session: &Value,
        mode: &str,
        prompt: Option<&str>,
        asked: bool,
    ) -> Tool<bool> {
        if mode_rank(mode) <= mode_rank(self.caller_mode(core, caller)) {
            return Ok(false);
        }
        let chat_name =
            named(session).map_or_else(|| "another Chat".to_owned(), |name| format!("\"{name}\""));
        let mode_name = if mode == "full" {
            "Full permission"
        } else {
            "Auto mode"
        };
        let mut request = if asked {
            json!({
                "title": format!("Run {chat_name} in {mode_name}?"),
                "description": "This Chat's agent asks to give it more permission than it has itself.",
            })
        } else {
            json!({
                "title": format!("Run a prompt in {chat_name} in {mode_name}?"),
                "description": format!("That Chat runs in {mode_name}, more than this Chat's agent has, and the prompt would run there with it."),
            })
        };
        if let Some(prompt) = prompt.filter(|prompt| !prompt.is_empty()) {
            request["detail"] = json!(crate::settings::pretty(
                &json!({"permissionMode": mode, "prompt": prompt}),
                0
            ));
        }
        self.confirm(core, caller, request)?;
        Ok(true)
    }

    /// runtime/chat-lifecycle.cjs setPermissionMode, once per command.
    pub(super) fn change_mode(&self, core: &mut Core, chat: &str, mode: &str) -> Tool<()> {
        Self::hand_over(core, format!("mode\0{chat}\0{mode}"), |core| {
            let request = json!({"chatId": chat, "mode": mode});
            Ok(handed(self.answer_command(
                core,
                "agent:set-permission-mode",
                &[request],
            )?))
        })
        .map(drop)
    }

    /// chat_set_mode.
    pub(super) fn set_chat_mode(
        &self,
        core: &mut Core,
        caller: &str,
        input: &Value,
        publication: &Publication<'_>,
    ) -> Tool<Value> {
        let (state, target, session) = self.tool_chat(core, input, publication)?;
        let chat = input["chatId"].as_str().unwrap_or_default();
        self.assert_not_waiting(core, &state, caller, chat, target, "change the mode of")?;
        let mode = input["permissionMode"].as_str().unwrap_or_default();
        if !core.host.runs().contains_key(chat) && core.sessions.mode(chat).is_none() {
            return Err("This Chat has no running agent. Pass permissionMode to chat_start to start it in that mode.".into());
        }
        self.check_mode(core, caller, &session, mode, None, true)?;
        self.change_mode(core, chat, mode)?;
        Ok(json!({"chatId": chat, "permissionMode": mode}))
    }

    /// chat_respond.
    pub(super) fn respond(
        &self,
        core: &mut Core,
        caller: &str,
        input: &Value,
        publication: &Publication<'_>,
    ) -> Tool<Value> {
        let (state, _, session) = self.tool_chat(core, input, publication)?;
        let chat = input["chatId"].as_str().unwrap_or_default();
        if caller == chat {
            return Err("A Chat can't answer its own approvals or questions.".into());
        }
        let request = input["requestId"].as_str().unwrap_or_default();
        let waiting = pending(core.host.runs().get(chat));
        let find = |list: &str| {
            waiting[list]
                .as_array()
                .into_iter()
                .flatten()
                .find(|item| item["requestId"] == request)
                .cloned()
        };
        let found = Self::once(core, format!("waiting\0{chat}\0{request}"), |_| {
            Ok(json!([find("approvals"), find("questions")]))
        })?;
        let kept = |index: usize| Some(found[index].clone()).filter(|item| !item.is_null());
        let (approval, question) = (kept(0), kept(1));
        if approval.is_none() && question.is_none() {
            return Err(
                "Nothing with that requestId is waiting in this Chat. chat_read lists what is."
                    .into(),
            );
        }
        if let Some(why) = question
            .as_ref()
            .and_then(|question| only_the_user(request, question))
        {
            return Err(why.into());
        }
        let answers = present(input.get("answers"));
        let kin = kin_of(&state, caller, chat);
        if input["suggest"] == json!(true) && kin.is_none() {
            return Err("suggest is for a question in this Chat's own family of Subchats.".into());
        }
        let accepted = |accepted: Value| json!({"chatId": chat, "requestId": request, "accepted": jsjson::truthy(Some(&accepted))});
        if kin.is_some() {
            if approval.is_some() {
                return Err(format!("{WAITS_ON_THE_USER} answer this approval. Tell them what it wants and what you recommend.").into());
            }
            let question = question.unwrap_or_default();
            if answers.is_some_and(Value::is_null) {
                return Err(format!("{WAITS_ON_THE_USER} dismiss this question.").into());
            }
            let given = given_answers(&question, answers)?;
            if input["suggest"] == json!(true) {
                return Err(
                    "Suggesting an answer to a Subchat isn't supported by the Rust owner yet."
                        .into(),
                );
            }
            if self.caller_mode(core, caller) != "full" {
                return Err("Only a Chat in Full permission answers a Subchat's question alone. Use suggest: true, and the human decides.".into());
            }
            return Ok(accepted(self.answer(core, chat, request, &given, None)?));
        }
        let asking = format!("\"{}\"", named(&session).unwrap_or("Another Chat"));
        let full = self.caller_mode(core, caller) == "full";
        if let Some(approval) = approval {
            let Some(decision) = present(input.get("decision")).and_then(Value::as_str) else {
                return Err("Give a decision: allow, allow-for-chat or deny.".into());
            };
            if decision != "deny" && !full {
                let title = approval["title"].as_str().unwrap_or_default();
                let mut card = json!({
                    "title": if decision == "allow-for-chat" { format!("Always allow this in {asking}?") } else { format!("Allow this in {asking}?") },
                    "description": format!("That Chat asks: {}. This Chat's agent wants to answer for you.", title.strip_suffix('?').unwrap_or(title)),
                });
                for field in ["command", "cwd", "files", "reason"] {
                    if jsjson::truthy(approval.get(field)) {
                        card[field] = approval[field].clone();
                    }
                }
                if !jsjson::truthy(approval.get("command"))
                    && !jsjson::truthy(approval.get("files"))
                {
                    card["detail"] = json!(crate::settings::pretty(&approval, 0));
                }
                self.confirm(core, caller, card)?;
            }
            let answered =
                Self::hand_over(core, format!("permission\0{chat}\0{request}"), |core| {
                    let answer =
                        json!({"chatId": chat, "requestId": request, "decision": decision});
                    Ok(handed(self.answer_command(
                        core,
                        "agent:respond-permission",
                        &[answer],
                    )?))
                })?;
            return Ok(accepted(answered));
        }
        let Some(answers) = answers else {
            return Err("Give answers: the picked labels or typed text per question id, or null to dismiss.".into());
        };
        let question = question.unwrap_or_default();
        let questions = question["questions"]
            .as_array()
            .cloned()
            .unwrap_or_default();
        let summary = jsjson::truthy(Some(answers)).then(|| answer_summary(&questions, answers));
        if let Some(summary) = summary.as_ref().filter(|_| !full) {
            self.confirm(
                core,
                caller,
                json!({
                    "title": format!("Answer {asking}'s questions?"),
                    "description": "This Chat's agent wants to answer them for you.",
                    "reason": summary,
                }),
            )?;
        }
        Ok(accepted(
            self.answer(core, chat, request, answers, summary)?,
        ))
    }

    /// runtime/chat-lifecycle.cjs answerQuestion, once per command.
    fn answer(
        &self,
        core: &mut Core,
        chat: &str,
        request: &str,
        answers: &Value,
        summary: Option<String>,
    ) -> Tool<Value> {
        Self::hand_over(core, format!("answer\0{chat}\0{request}"), |core| {
            let mut answer = json!({"chatId": chat, "requestId": request, "answers": answers});
            if let Some(summary) = summary {
                answer["summary"] = json!(summary);
            }
            Ok(handed(self.answer_command(
                core,
                "agent:answer-question",
                &[answer],
            )?))
        })
    }
}
