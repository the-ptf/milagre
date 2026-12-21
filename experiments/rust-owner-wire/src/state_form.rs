//! The form a client takes Project and Link states in (`daemon:state-patches [form]`): what Node's server.cjs
//! `leanState`, `leanResult`, `messageChanges` and `agentEventAsTaken` make of a state, a reply and an event.
use serde_json::{json, Map, Value};
use std::collections::HashMap;

/// `TRANSCRIPT_TAIL` (packages/shared/src/subagent-transcript.mjs).
const TRANSCRIPT_TAIL: usize = 4;

/// What a client that asked for numbered states takes whole.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Form {
    pub messages: bool,
    pub transcripts: bool,
    pub archived: bool,
}

impl Form {
    /// server.cjs `formOf`: everything the client doesn't refuse.
    pub fn of(options: Option<&Value>) -> Self {
        let takes =
            |key: &str| options.and_then(|options| options.get(key)) != Some(&Value::Bool(false));
        Self {
            messages: takes("messages"),
            transcripts: takes("transcripts"),
            archived: takes("archivedSubagents"),
        }
    }

    fn whole_subagents(self) -> bool {
        self.transcripts && self.archived
    }

    fn subagent(self, agent: &Value) -> Value {
        let Some(fields) = agent.as_object() else {
            return agent.clone();
        };
        let mut taken = fields.clone();
        if !self.archived && truthy(fields.get("archived")) {
            for key in [
                "prompt",
                "latestActivity",
                "communications",
                "transcript",
                "transcriptLength",
            ] {
                taken.shift_remove(key);
            }
            taken.insert("transcript".into(), json!([]));
            taken.insert("detailsOnDemand".into(), json!(true));
        }
        if !self.transcripts {
            if let Some(entries) = taken
                .get("transcript")
                .and_then(Value::as_array)
                .filter(|entries| entries.len() > TRANSCRIPT_TAIL)
            {
                let length = entries.len();
                let tail = entries[length - TRANSCRIPT_TAIL..].to_vec();
                taken.insert("transcript".into(), Value::Array(tail));
                taken.insert("transcriptLength".into(), json!(length));
            }
        }
        Value::Object(taken)
    }

    fn sessions(self, sessions: &Value) -> Value {
        let Some(sessions) = sessions.as_object().filter(|_| !self.whole_subagents()) else {
            return sessions.clone();
        };
        let lean = |session: &Value| {
            let Some(fields) = session.as_object() else {
                return session.clone();
            };
            fields
                .iter()
                .map(|(key, value)| {
                    let value = match value.as_array().filter(|_| key == "subagents") {
                        Some(agents) => agents.iter().map(|agent| self.subagent(agent)).collect(),
                        None => value.clone(),
                    };
                    (key.clone(), value)
                })
                .collect()
        };
        sessions
            .iter()
            .map(|(id, session)| (id.clone(), lean(session)))
            .collect()
    }

    /// `state` as this client takes it.
    pub fn state(self, state: &Value) -> Value {
        let Some(fields) = state.as_object() else {
            return state.clone();
        };
        let mut lean = Map::with_capacity(fields.len() + 1);
        for (key, value) in fields {
            let value = match key.as_str() {
                "messages" if !self.messages => json!([]),
                "sessions" => self.sessions(value),
                _ => value.clone(),
            };
            lean.insert(key.clone(), value);
        }
        if !self.messages {
            lean.entry("messages").or_insert_with(|| json!([]));
            lean.insert("messagesInChats".into(), json!(true));
        }
        Value::Object(lean)
    }

    /// `result` with every state it carries as this client takes it.
    pub(crate) fn result(self, mut result: Value) -> Value {
        let lean = |item: &mut Value| {
            if let Some(state) = item.get_mut("state").filter(|state| state.is_object()) {
                *state = self.state(state);
            }
        };
        if !result.is_object() {
            return result;
        }
        lean(&mut result);
        if let Some(project) = result.get_mut("project") {
            lean(project);
        }
        for key in ["projects", "links", "states"] {
            if let Some(items) = result.get_mut(key).and_then(Value::as_array_mut) {
                items.iter_mut().for_each(lean);
            }
        }
        result
    }

    /// An `agent:event`'s changed subagent as this client takes it.
    pub(crate) fn agent_event(self, payload: &mut Value) {
        if self.whole_subagents() || payload["event"]["type"] != "subagent-update" {
            return;
        }
        if let Some(agent) = payload["event"].get_mut("agent") {
            *agent = self.subagent(agent);
        }
    }
}

/// The messages `next` has that `previous` hadn't, each with the message before it in its Chat, and the ids gone.
pub fn message_changes(previous: &Value, next: &Value) -> Value {
    fn messages(state: &Value) -> &[Value] {
        state["messages"].as_array().map_or(&[], Vec::as_slice)
    }
    let (previous, next) = (messages(previous), messages(next));
    let id = |message: &Value| message["id"].to_string();
    let before: HashMap<String, &Value> = previous.iter().map(|m| (id(m), m)).collect();
    let mut last: HashMap<String, &Value> = HashMap::new();
    let mut changed = Vec::new();
    let mut kept = std::collections::HashSet::with_capacity(next.len());
    for message in next {
        let key = id(message);
        let after = last.insert(message["session_id"].to_string(), &message["id"]);
        if before.get(&key) != Some(&message) {
            changed.push(json!({"message": message, "after": after}));
        }
        kept.insert(key);
    }
    let removed: Vec<&Value> = previous
        .iter()
        .filter(|message| !kept.contains(&id(message)))
        .map(|message| &message["id"])
        .collect();
    json!({"changed": changed, "removed": removed})
}

fn truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(value)) => *value,
        Some(Value::Number(number)) => number.as_f64() != Some(0.0),
        Some(Value::String(text)) => !text.is_empty(),
        Some(_) => true,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LEAN: Form = Form {
        messages: false,
        transcripts: false,
        archived: false,
    };

    #[test]
    fn a_client_takes_everything_it_does_not_refuse() {
        assert_eq!(
            Form::of(None),
            Form {
                messages: true,
                transcripts: true,
                archived: true
            }
        );
        let refused = json!({"messages": false, "transcripts": false, "archivedSubagents": false});
        assert_eq!(Form::of(Some(&refused)), LEAN);
    }

    #[test]
    fn a_lean_state_leaves_messages_transcripts_and_archived_details_out() {
        let entries: Vec<_> = (0..6).map(|id| json!({"id": id})).collect();
        let state = json!({"messages": [{"id": 1}], "sessions": {"2": {"id": 2, "subagents": [
            {"id": "a", "transcript": entries},
            {"id": "b", "archived": true, "prompt": "p", "transcript": entries, "title": "t"},
        ]}}, "next_id": 3});
        assert_eq!(
            LEAN.state(&state),
            json!({"messages": [], "sessions": {"2": {"id": 2, "subagents": [
                {"id": "a", "transcript": entries[2..], "transcriptLength": 6},
                {"id": "b", "archived": true, "title": "t", "transcript": [], "detailsOnDemand": true},
            ]}}, "next_id": 3, "messagesInChats": true})
        );
    }

    #[test]
    fn message_changes_name_the_message_before_each_one() {
        let one = json!({"id": 1, "session_id": 1, "body": "a"});
        let other = json!({"id": 2, "session_id": 2, "body": "b"});
        let edited = json!({"id": 1, "session_id": 1, "body": "changed"});
        let new = json!({"id": 3, "session_id": 1, "body": "c"});
        assert_eq!(
            message_changes(
                &json!({"messages": [one, other]}),
                &json!({"messages": [edited, new]})
            ),
            json!({"changed": [{"message": edited, "after": null}, {"message": new, "after": 1}], "removed": [2]})
        );
    }
}
