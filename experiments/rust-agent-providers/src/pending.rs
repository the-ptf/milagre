//! `PendingPermissions` and `PendingQuestions` from `permissions.cjs` and `questions.cjs`, without callbacks: each
//! call returns what to answer the provider (the token the session kept) and the event to emit, in Node's order.
use serde_json::{json, Map, Value};

/// One answer the session owes the provider, and the event Node emits with it.
#[derive(Debug, PartialEq)]
pub struct Resolution<T> {
    pub token: T,
    /// `allow`, `allow-for-chat`, `deny` or `cancelled`; for questions `answered`, `dismissed` or `cancelled`.
    pub decision: String,
    /// Question answers kept (question id -> trimmed non-empty values), empty otherwise.
    pub answers: Map<String, Value>,
    /// `permission-resolved` / `question-resolved`, emitted after the provider was answered.
    pub event: Value,
}

struct Permission<T> {
    request_id: String,
    token: T,
    allow_for_chat: bool,
    auto_allows: bool,
}

/// What [`PendingPermissions::add`] did.
#[derive(Debug, PartialEq)]
pub enum Added<T> {
    /// Full mode: answer `allow` at once, emit nothing.
    Allow(T),
    /// Emit this `permission-request` and wait for the user.
    Ask(Value),
}

pub struct PendingPermissions<T> {
    mode: String,
    open: Vec<Permission<T>>,
}

impl<T> Default for PendingPermissions<T> {
    fn default() -> Self {
        PendingPermissions {
            mode: "ask".into(),
            open: Vec::new(),
        }
    }
}

impl<T> PendingPermissions<T> {
    pub fn mode(&self) -> &str {
        &self.mode
    }

    pub fn is_empty(&self) -> bool {
        self.open.is_empty()
    }

    pub fn contains(&self, request_id: &str) -> bool {
        self.open.iter().any(|open| open.request_id == request_id)
    }

    /// `add(request, answer, { inWorkspace, safeCommand })`. `request` is the card (`{ requestId, kind, … }`).
    pub fn add(
        &mut self,
        request: Map<String, Value>,
        token: T,
        in_workspace: bool,
        safe_command: bool,
    ) -> Added<T> {
        if self.mode == "full" {
            return Added::Allow(token);
        }
        let kind = request.get("kind").and_then(Value::as_str);
        let request_id = text_of(request.get("requestId"));
        let entry = Permission {
            request_id,
            token,
            allow_for_chat: truthy(request.get("allowForChat")),
            auto_allows: (kind == Some("edit") && in_workspace)
                || (kind == Some("command") && safe_command),
        };
        match self
            .open
            .iter_mut()
            .find(|open| open.request_id == entry.request_id)
        {
            Some(open) => *open = entry,
            None => self.open.push(entry),
        }
        let mut event = Map::new();
        event.insert("type".into(), json!("permission-request"));
        event.extend(request);
        Added::Ask(Value::Object(event))
    }

    /// `setMode(mode)`: the requests the new mode allows, resolved `allow`.
    pub fn set_mode(&mut self, mode: &str) -> Vec<Resolution<T>> {
        self.mode = mode.to_owned();
        let allowed: Vec<String> = self
            .open
            .iter()
            .filter(|open| mode == "full" || (mode == "auto" && open.auto_allows))
            .map(|open| open.request_id.clone())
            .collect();
        allowed
            .iter()
            .filter_map(|request_id| self.resolve(request_id, "allow"))
            .collect()
    }

    /// `resolve(requestId, decision)`; `None` is Node's `false`. Allow-for-chat falls back to allow where the
    /// request didn't offer it.
    pub fn resolve(&mut self, request_id: &str, decision: &str) -> Option<Resolution<T>> {
        let index = self
            .open
            .iter()
            .position(|open| open.request_id == request_id)?;
        let open = self.open.remove(index);
        let given = if decision == "allow-for-chat" && !open.allow_for_chat {
            "allow"
        } else {
            decision
        };
        Some(Resolution {
            token: open.token,
            decision: given.to_owned(),
            answers: Map::new(),
            event: json!({ "type": "permission-resolved", "requestId": request_id, "decision": given }),
        })
    }

    /// `forget(requestId)`: the provider withdrew it; nothing to answer.
    pub fn forget(&mut self, request_id: &str) -> Option<(T, Value)> {
        let index = self
            .open
            .iter()
            .position(|open| open.request_id == request_id)?;
        let open = self.open.remove(index);
        Some((
            open.token,
            json!({ "type": "permission-resolved", "requestId": request_id, "decision": "cancelled" }),
        ))
    }

    pub fn cancel_all(&mut self) -> Vec<Resolution<T>> {
        let ids: Vec<String> = self
            .open
            .iter()
            .map(|open| open.request_id.clone())
            .collect();
        ids.iter()
            .filter_map(|request_id| self.resolve(request_id, "cancelled"))
            .collect()
    }
}

struct Question<T> {
    request_id: String,
    token: T,
    ids: Vec<String>,
}

pub struct PendingQuestions<T> {
    open: Vec<Question<T>>,
}

impl<T> Default for PendingQuestions<T> {
    fn default() -> Self {
        PendingQuestions { open: Vec::new() }
    }
}

impl<T> PendingQuestions<T> {
    pub fn is_empty(&self) -> bool {
        self.open.is_empty()
    }

    /// `add(request, settle)`: returns the `question-request` event.
    pub fn add(&mut self, request: Map<String, Value>, token: T) -> Value {
        let request_id = text_of(request.get("requestId"));
        let ids = request
            .get("questions")
            .and_then(Value::as_array)
            .map(|questions| {
                questions
                    .iter()
                    .map(|question| text_of(question.get("id")))
                    .collect()
            })
            .unwrap_or_default();
        let entry = Question {
            request_id,
            token,
            ids,
        };
        match self
            .open
            .iter_mut()
            .find(|open| open.request_id == entry.request_id)
        {
            Some(open) => *open = entry,
            None => self.open.push(entry),
        }
        let mut event = Map::new();
        event.insert("type".into(), json!("question-request"));
        event.extend(request);
        Value::Object(event)
    }

    /// `answer(requestId, answers)`: `answered` with the non-empty answers to its own questions, else `dismissed`.
    pub fn answer(&mut self, request_id: &str, answers: &Value) -> Option<Resolution<T>> {
        let open = self
            .open
            .iter()
            .find(|open| open.request_id == request_id)?;
        let mut given = Map::new();
        for (id, values) in answers.as_object().into_iter().flatten() {
            let kept: Vec<Value> = values
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(|value| Value::String(value.to_owned()))
                .collect();
            if open.ids.contains(id) && !kept.is_empty() {
                given.insert(id.clone(), Value::Array(kept));
            }
        }
        if given.is_empty() {
            self.settle(request_id, "dismissed", Map::new())
        } else {
            self.settle(request_id, "answered", given)
        }
    }

    pub fn cancel(&mut self, request_id: &str) -> Option<Resolution<T>> {
        self.settle(request_id, "cancelled", Map::new())
    }

    pub fn settle(
        &mut self,
        request_id: &str,
        outcome: &str,
        answers: Map<String, Value>,
    ) -> Option<Resolution<T>> {
        let index = self
            .open
            .iter()
            .position(|open| open.request_id == request_id)?;
        let open = self.open.remove(index);
        Some(Resolution {
            token: open.token,
            decision: outcome.to_owned(),
            answers,
            event: json!({ "type": "question-resolved", "requestId": request_id, "outcome": outcome }),
        })
    }

    pub fn forget(&mut self, request_id: &str) -> Option<(T, Value)> {
        let index = self
            .open
            .iter()
            .position(|open| open.request_id == request_id)?;
        let open = self.open.remove(index);
        Some((
            open.token,
            json!({ "type": "question-resolved", "requestId": request_id, "outcome": "cancelled" }),
        ))
    }

    pub fn dismiss_all(&mut self) -> Vec<Resolution<T>> {
        self.settle_all("dismissed")
    }

    pub fn cancel_all(&mut self) -> Vec<Resolution<T>> {
        self.settle_all("cancelled")
    }

    fn settle_all(&mut self, outcome: &str) -> Vec<Resolution<T>> {
        let ids: Vec<String> = self
            .open
            .iter()
            .map(|open| open.request_id.clone())
            .collect();
        ids.iter()
            .filter_map(|request_id| self.settle(request_id, outcome, Map::new()))
            .collect()
    }
}

/// JS `String(value)` for the ids providers send (strings and numbers).
pub fn text_of(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Null) | None => String::new(),
        Some(other) => other.to_string(),
    }
}

fn truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(flag)) => *flag,
        Some(Value::Number(number)) => number.as_f64().is_some_and(|number| number != 0.0),
        Some(Value::String(text)) => !text.is_empty(),
        Some(_) => true,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn card(id: &str, kind: &str, allow_for_chat: bool) -> Map<String, Value> {
        json!({ "requestId": id, "kind": kind, "allowForChat": allow_for_chat })
            .as_object()
            .cloned()
            .unwrap()
    }

    #[test]
    fn permissions_follow_node() {
        let mut pending = PendingPermissions::default();
        assert!(matches!(
            pending.add(card("1", "edit", false), 1, true, false),
            Added::Ask(_)
        ));
        assert!(matches!(
            pending.add(card("2", "command", true), 2, false, false),
            Added::Ask(_)
        ));
        let auto = pending.set_mode("auto");
        assert_eq!(auto.len(), 1);
        assert_eq!((auto[0].token, auto[0].decision.as_str()), (1, "allow"));
        let given = pending.resolve("2", "allow-for-chat").unwrap();
        assert_eq!(given.decision, "allow-for-chat");
        assert!(pending.resolve("2", "deny").is_none());
        assert!(matches!(
            pending.add(card("3", "other", true), 3, false, false),
            Added::Ask(_)
        ));
        assert_eq!(pending.cancel_all()[0].decision, "cancelled");
        pending.set_mode("full");
        assert_eq!(
            pending.add(card("4", "other", false), 4, false, false),
            Added::Allow(4)
        );
    }

    #[test]
    fn questions_keep_only_their_own_answers() {
        let mut pending = PendingQuestions::default();
        let request = json!({ "requestId": "q", "questions": [{ "id": "a" }, { "id": "b" }] });
        let event = pending.add(request.as_object().cloned().unwrap(), ());
        assert_eq!(event["type"], "question-request");
        let resolution = pending
            .answer("q", &json!({ "a": [" yes ", ""], "c": ["x"], "b": ["  "] }))
            .unwrap();
        assert_eq!(resolution.decision, "answered");
        assert_eq!(Value::Object(resolution.answers), json!({ "a": ["yes"] }));
        pending.add(request.as_object().cloned().unwrap(), ());
        assert_eq!(
            pending.answer("q", &Value::Null).unwrap().decision,
            "dismissed"
        );
    }
}
