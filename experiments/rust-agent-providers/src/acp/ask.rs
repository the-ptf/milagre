//! `askPermission` and `askQuestion`: what a `session/request_permission` becomes.
use super::{
    permission::{
        inside_workspace, is_plan_tool_call, outcome, permission_request, pick_option,
        read_only_denies, str_trim,
    },
    session::{PermissionToken, QuestionToken, Session},
};
use crate::pending::Added;
use milagre_acp::{events::is_question_call, RequestId};
use serde_json::{json, Value};

fn id_text(id: &RequestId) -> String {
    match id.to_value() {
        Value::String(text) => text,
        other => other.to_string(),
    }
}

fn capitalized(reason: &str) -> String {
    let mut characters = reason.chars();
    match characters.next() {
        Some(first) => format!("{}{}.", first.to_uppercase(), characters.as_str()),
        None => ".".into(),
    }
}

impl Session {
    /// `askPermission(id, params)`.
    pub(super) async fn ask_permission(&mut self, id: RequestId, raw: Value) {
        let options: Vec<Value> = raw["options"].as_array().cloned().unwrap_or_default();
        let tool_call = match &raw["toolCall"] {
            Value::Null => json!({}),
            call => self.driver.vendor.normalize_call(call),
        };
        if !self.turn_active || self.cancel_requested || self.closed {
            return self.reply(&id, outcome(None)).await;
        }
        if is_plan_tool_call(&tool_call) {
            return self
                .reply(&id, outcome(pick_option(&options, "allow", false)))
                .await;
        }
        let request_id = format!("{}:{}", self.process_count, id_text(&id));
        if is_question_call(tool_call.get("toolCallId")) {
            return self.ask_question(id, request_id, &tool_call, options).await;
        }
        let call = self.state.merged_call(&tool_call);
        let driver = self.driver.clone();
        let writes_remote = |command: &str| {
            driver
                .config
                .writes_remote
                .as_ref()
                .is_none_or(|writes| writes(command))
        };
        let mut request = permission_request(&request_id, &call, &options, &writes_remote);
        let kind = request
            .get("kind")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned();
        let command = request
            .get("command")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned();
        let once = kind == "command" && writes_remote(&command);
        if read_only_denies(&request, &self.read_only, &self.cwd) {
            return self
                .reply(&id, outcome(pick_option(&options, "deny", once)))
                .await;
        }
        let mut roots = vec![self.cwd.clone()];
        roots.extend(self.roots.clone().unwrap_or_default());
        let files = request
            .get("files")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let in_workspace =
            kind == "edit" && !files.is_empty() && inside_workspace(&roots, &files, &self.cwd);
        let auto = self.permissions.mode() == "auto";
        if in_workspace && auto {
            return self
                .reply(&id, outcome(pick_option(&options, "allow", once)))
                .await;
        }
        let risk = match (
            &driver.config.command_risk,
            driver.vendor.risk_filter() && kind == "command",
        ) {
            (Some(classify), true) => {
                let cwd = request
                    .get("cwd")
                    .and_then(Value::as_str)
                    .unwrap_or(&self.cwd)
                    .to_owned();
                Some(classify(&command, &cwd, &roots))
            }
            _ => None,
        };
        if auto {
            match &risk {
                Some(None) => {
                    return self
                        .reply(&id, outcome(pick_option(&options, "allow", once)))
                        .await
                }
                Some(Some(reason)) => {
                    request.insert("reason".into(), json!(capitalized(reason)));
                }
                None => {}
            }
        }
        let safe = matches!(risk, Some(None));
        let token = PermissionToken { id, options, once };
        match self.permissions.add(request, token, in_workspace, safe) {
            Added::Allow(token) => {
                let chosen = pick_option(&token.options, "allow", token.once);
                self.reply(&token.id, outcome(chosen)).await;
            }
            Added::Ask(event) => self.emit(event),
        }
    }

    /// `askQuestion(id, requestId, toolCall, options)`: Antigravity's choice as a question card.
    async fn ask_question(
        &mut self,
        id: RequestId,
        request_id: String,
        tool_call: &Value,
        options: Vec<Value>,
    ) {
        let question = str_trim(&tool_call["title"]);
        let choices: Vec<Value> = options
            .into_iter()
            .filter(|option| !str_trim(&option["name"]).is_empty())
            .collect();
        if question.is_empty() || choices.is_empty() {
            return self.reply(&id, outcome(None)).await;
        }
        let labels: Vec<Value> = choices
            .iter()
            .map(|choice| json!({ "label": str_trim(&choice["name"]) }))
            .collect();
        let request = json!({
            "requestId": request_id,
            "questions": [{
                "id": "0",
                "header": "",
                "question": question,
                "options": labels,
                "multiSelect": false,
                "allowOther": self.driver.vendor.steers(),
                "secret": false,
            }],
        });
        let Value::Object(request) = request else {
            return;
        };
        let event = self.questions.add(
            request,
            QuestionToken {
                id,
                question: question.to_owned(),
                choices,
            },
        );
        self.emit(event);
    }
}
