//! What the session asks the user: OpenCode's permissions (`askPermission`) and forms (`askForm`).
use super::events;
use super::js::{self, given, str_of, string, truthy};
use super::permissions::{access_kind, claude_request, inside_workspace};
use super::session::{FormToken, PermissionToken, Session, STOPPED};
use crate::pending::{Added, Resolution};
use serde_json::{json, Map, Value};

const DECLINED: &str =
    "The user declined this tool call. Don't retry it; carry on without it or ask the user how to proceed.";
const DISMISSED: &str =
    "The user closed this question without answering. Carry on without the answer, or ask in your reply.";
const UNSHOWN: &str = "Milagre couldn't show this question. Ask it in your reply instead.";

/// `formAnswer(fields, answers)`: an option's value for its label, or the text typed in.
pub fn form_answer(fields: &[Value], answers: &Map<String, Value>) -> Value {
    let mut out = Map::new();
    for field in fields {
        let key = string(field.get("key"));
        let given: Vec<Value> = answers
            .get(&key)
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let options = field.get("options").and_then(Value::as_array);
        let values: Vec<Value> = given
            .into_iter()
            .map(|label| {
                options
                    .and_then(|options| {
                        options
                            .iter()
                            .find(|option| option.get("label") == Some(&label))
                    })
                    .and_then(|option| js::given(option.get("value")))
                    .cloned()
                    .unwrap_or(label)
            })
            .collect();
        let value = if field.get("type").and_then(Value::as_str) == Some("multiselect") {
            Value::Array(values)
        } else {
            values.into_iter().next().unwrap_or_else(|| json!(""))
        };
        out.insert(key, value);
    }
    Value::Object(out)
}

fn capitalised(text: &str) -> String {
    let mut chars = text.chars();
    match chars.next() {
        Some(first) => format!("{}{}.", first.to_uppercase(), chars.as_str()),
        None => ".".into(),
    }
}

impl Session {
    fn reply(&self, session: &str, id: &Value, decision: &str, message: Option<&str>) {
        let body = if decision == "allow" || decision == "allow-for-chat" {
            json!({ "decision": "once" })
        } else {
            json!({ "decision": "reject", "message": message.filter(|text| !text.is_empty()).unwrap_or(DECLINED) })
        };
        self.fire(
            "POST",
            format!(
                "/api/session/{session}/permission/{}/reply",
                string(Some(id))
            ),
            Some(body),
            Vec::new(),
        );
    }

    /// `permissionTool(data)`: the Claude Code tool a permission is about.
    fn permission_tool(&self, data: &Value) -> (String, Value) {
        let source = string(given(
            data.get("source").and_then(|source| source.get("id")),
        ));
        let resource = data
            .get("resources")
            .and_then(Value::as_array)
            .and_then(|resources| resources.first())
            .cloned();
        if let Some(call) = self.state.call(&source) {
            return events::as_claude_tool(&call.name, &call.input, &self.cwd, &self.state.servers);
        }
        let action = data.get("action").and_then(Value::as_str);
        if action == Some("shell") {
            let command = resource
                .map(|resource| string(Some(&resource)))
                .unwrap_or_default();
            return ("Bash".into(), json!({ "command": command }));
        }
        if matches!(action, Some("edit") | Some("external_directory")) {
            let input = match resource {
                Some(resource) => json!({ "path": resource }),
                None => json!({}),
            };
            return events::as_claude_tool("edit", &input, &self.cwd, &Map::new());
        }
        let name = given(data.get("action"))
            .map_or_else(|| "tool".to_owned(), |action| string(Some(action)));
        let resources = given(data.get("resources"))
            .cloned()
            .unwrap_or_else(|| json!([]));
        events::as_claude_tool(
            &name,
            &json!({ "resources": resources }),
            &self.cwd,
            &self.state.servers,
        )
    }

    pub(super) fn ask_permission(&mut self, data: &Value) {
        let session = string(data.get("sessionID"));
        let id = data.get("id").cloned().unwrap_or(Value::Null);
        if !self.turn_active || self.cancel_requested || self.closed {
            return self.reply(&session, &id, "deny", Some(STOPPED));
        }
        let (name, input) = self.permission_tool(data);
        if let Some(escalation) = &self.escalation {
            let refused = escalation.denial(&name, &input);
            let decision = if refused.is_some() { "deny" } else { "allow" };
            return self.reply(&session, &id, decision, refused);
        }
        let request_id = format!("{}:{}", self.process_count, string(Some(&id)));
        let tool_use = data.get("source").and_then(|source| source.get("id"));
        let mut request = claude_request(&name, &input, &request_id, tool_use);
        let kind = str_of(request.get("kind")).to_owned();
        let command = str_of(request.get("command")).to_owned();
        if let Some(guard) = self.guard.clone().filter(|_| kind == "command") {
            if let Some(reason) = self.config.policy.babysit_denial(&command, &guard) {
                return self.reply(&session, &id, "deny", Some(&reason));
            }
        }
        let (access, files) = access_kind(&name, &input, &request);
        if let Some((decision, message)) = self.access.answer(&access, &files) {
            return self.reply(&session, &id, decision, message);
        }
        let rule = if kind == "command" {
            format!("command:{command}")
        } else {
            format!("tool:{name}")
        };
        if self.chat_allowed.contains(&rule) {
            return self.reply(&session, &id, "allow", None);
        }
        let mut roots = vec![self.cwd.clone()];
        roots.extend(self.access.roots.clone().unwrap_or_default());
        let files: Vec<String> = request
            .get("files")
            .and_then(Value::as_array)
            .map(|files| files.iter().map(|file| string(Some(file))).collect())
            .unwrap_or_default();
        let in_workspace =
            kind == "edit" && !files.is_empty() && inside_workspace(&roots, &files, &self.cwd);
        let auto = self.permissions.mode() == "auto";
        if in_workspace && auto {
            return self.reply(&session, &id, "allow", None);
        }
        let risk = if kind == "command" {
            self.config.policy.risk(&command, &self.cwd, &roots)
        } else {
            None
        };
        if auto {
            match &risk {
                Some(None) => return self.reply(&session, &id, "allow", None),
                Some(Some(risk)) => {
                    request.insert("reason".into(), json!(capitalised(risk)));
                }
                None => {}
            }
        }
        let allow_for_chat = !(kind == "command" && self.config.policy.writes_remote(&command));
        request.insert("allowForChat".into(), json!(allow_for_chat));
        let token = PermissionToken { session, id, rule };
        match self
            .permissions
            .add(request, token, in_workspace, matches!(risk, Some(None)))
        {
            Added::Allow(token) => self.reply(&token.session, &token.id, "allow", None),
            Added::Ask(event) => self.emit(event),
        }
    }

    pub(super) fn permission_settled(&mut self, resolution: Resolution<PermissionToken>) {
        let token = resolution.token;
        if resolution.decision == "allow-for-chat" {
            self.chat_allowed.insert(token.rule.clone());
        }
        let message = (resolution.decision == "cancelled").then_some(STOPPED);
        self.reply(&token.session, &token.id, &resolution.decision, message);
        self.emit(resolution.event);
    }

    pub(super) fn respond_to_permission(&mut self, request_id: &str, decision: &str) -> bool {
        match self.permissions.resolve(request_id, decision) {
            Some(resolution) => {
                self.permission_settled(resolution);
                true
            }
            None => false,
        }
    }

    fn cancel_form(&self, session: &str, form: &str, message: &str) {
        self.fire(
            "DELETE",
            format!("/api/session/{session}/form/{form}"),
            None,
            vec![("message".into(), message.into())],
        );
    }

    /// `askForm(form)`: text and multiple-choice fields become a question card; anything else is turned down.
    pub(super) fn ask_form(&mut self, form: Option<&Value>) {
        let Some(form) = form else { return };
        if !truthy(form.get("id")) || !truthy(form.get("sessionID")) {
            return;
        }
        let session = string(form.get("sessionID"));
        let form_id = string(form.get("id"));
        if !self.turn_active || self.cancel_requested || self.closed {
            return self.cancel_form(&session, &form_id, STOPPED);
        }
        let fields: Vec<Value> = form
            .get("fields")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let supported = fields.iter().all(|field| {
            matches!(
                field.get("type").and_then(Value::as_str),
                Some("string") | Some("multiselect")
            ) && !truthy(field.get("hidden"))
                && !truthy(field.get("when"))
        });
        if fields.is_empty() || !supported || self.escalation.is_some() {
            return self.cancel_form(&session, &form_id, UNSHOWN);
        }
        let request_id = format!("{}:{}", self.process_count, form_id);
        let questions: Vec<Value> = fields.iter().map(question_of).collect();
        let mut request = Map::new();
        request.insert("requestId".into(), json!(request_id));
        request.insert("questions".into(), Value::Array(questions));
        let token = FormToken {
            session,
            form: form_id,
            fields,
        };
        let event = self.questions.add(request, token);
        self.emit(event);
    }

    pub(super) fn question_settled(&mut self, resolution: Resolution<FormToken>) {
        let token = resolution.token;
        if resolution.decision == "answered" {
            self.fire(
                "POST",
                format!("/api/session/{}/form/{}/reply", token.session, token.form),
                Some(json!({ "answer": form_answer(&token.fields, &resolution.answers) })),
                Vec::new(),
            );
        } else {
            let message = match resolution.decision.as_str() {
                "cancelled" => STOPPED,
                "unshown" => UNSHOWN,
                _ => DISMISSED,
            };
            self.cancel_form(&token.session, &token.form, message);
        }
        self.emit(resolution.event);
    }

    pub(super) fn answer_question(&mut self, request_id: &str, answers: &Value) -> bool {
        match self.questions.answer(request_id, answers) {
            Some(resolution) => {
                self.question_settled(resolution);
                true
            }
            None => false,
        }
    }
}

fn question_of(field: &Value) -> Value {
    let options: Vec<Value> = field
        .get("options")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .filter(|option| truthy(option.get("label")))
        .map(|option| {
            let mut entry = Map::new();
            entry.insert("label".into(), json!(string(option.get("label"))));
            if truthy(option.get("description")) {
                entry.insert(
                    "description".into(),
                    json!(string(option.get("description"))),
                );
            }
            Value::Object(entry)
        })
        .collect();
    let header = if truthy(field.get("description")) {
        given(field.get("title"))
            .map(|title| string(Some(title)))
            .unwrap_or_default()
    } else {
        String::new()
    };
    let question = [field.get("description"), field.get("title")]
        .into_iter()
        .find(|value| truthy(*value))
        .map_or_else(|| "Question".to_owned(), string);
    let allow_other = field.get("custom") == Some(&Value::Bool(true)) || options.is_empty();
    json!({
        "id": string(field.get("key")),
        "header": header,
        "question": question,
        "options": options,
        "multiSelect": field.get("type").and_then(Value::as_str) == Some("multiselect"),
        "allowOther": allow_other,
        "secret": false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn forms_answer_like_node() {
        let fields = vec![
            json!({ "key": "pick", "type": "string", "options": [{ "label": "Yes", "value": "y" }] }),
            json!({ "key": "many", "type": "multiselect", "options": [{ "label": "A", "value": 1 }] }),
            json!({ "key": "none", "type": "string" }),
        ];
        let answers = json!({ "pick": ["Yes"], "many": ["A", "other"] });
        assert_eq!(
            form_answer(&fields, answers.as_object().unwrap()),
            json!({ "pick": "y", "many": [1, "other"], "none": "" })
        );
        assert_eq!(capitalised("pushes to a remote"), "Pushes to a remote.");
        assert_eq!(
            question_of(&json!({ "key": 1, "title": "T", "description": "D", "type": "string" })),
            json!({ "id": "1", "header": "T", "question": "D", "options": [], "multiSelect": false, "allowOther": true, "secret": false })
        );
    }
}
