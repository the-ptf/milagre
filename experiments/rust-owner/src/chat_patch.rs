//! `chat:patch` (chat-lifecycle.cjs `patchChat` and `keepRunChat`): a Chat's title, unread, Done, snooze, archive and
//! kept edits. Pins in current UI are device-local; legacy persisted pins stay wire-compatible, while `kept` only
//! keeps Run Chats.
use crate::{
    agent_runs,
    jsjson::{self, truthy},
    message_store::ProjectState,
    tool_activity::js_trim,
};
use serde_json::{json, Map, Value};

/// An edit that [`Patch::parse`] doesn't take.
#[derive(Debug)]
pub struct Unsupported;

pub struct Patch {
    fields: Map<String, Value>,
    keep: bool,
    pub done: bool,
    pub archived: bool,
    reopen: bool,
    now: i64,
}

/// What one edit changes: the Chat itself first, then the Subchats that go to Done or come back with it.
pub struct Edit {
    pub chat: i64,
    pub below: Vec<i64>,
    done_at: Option<Value>,
}

fn id_of(value: Option<&Value>) -> Option<i64> {
    value
        .and_then(Value::as_f64)
        .filter(|id| id.fract() == 0.0)
        .map(|id| id as i64)
}

/// `isBelow`: whether `ancestor` is above `id` in its Subchat chain; a loop in a broken chain stops where it repeats.
fn is_below(sessions: &Map<String, Value>, id: i64, ancestor: i64) -> bool {
    let parent = |id: i64| id_of(sessions.get(&id.to_string())?.get("parent"));
    let mut seen = vec![id];
    let mut at = parent(id);
    while let Some(current) = at.filter(|id| !seen.contains(id)) {
        if current == ancestor {
            return true;
        }
        seen.push(current);
        at = parent(current);
    }
    false
}

/// The open (not archived) Subchats under `id`, at any depth, whose `done_at` satisfies `matches`.
fn below(
    sessions: &Map<String, Value>,
    id: i64,
    matches: impl Fn(Option<&Value>) -> bool,
) -> Vec<i64> {
    let mut found: Vec<i64> = sessions
        .values()
        .filter(|session| !truthy(session.get("archived")) && matches(session.get("done_at")))
        .filter_map(|session| id_of(session.get("id")))
        .filter(|child| is_below(sessions, *child, id))
        .collect();
    found.sort_unstable();
    found
}

fn patched(session: &Map<String, Value>, fields: &Map<String, Value>) -> Map<String, Value> {
    let mut next = session.clone();
    for (field, value) in fields {
        if value.is_null() || value == false || value.as_str() == Some("") {
            next.shift_remove(field);
        } else {
            next.insert(field.clone(), value.clone());
        }
    }
    next
}

impl Patch {
    /// The edits an owner of one dedicated Project takes: unread, title, done, archived:false, kept:true and the legacy
    /// pinned and pin_order. Anything else is refused.
    pub fn parse(value: &Value, now: i64) -> Result<Self, Unsupported> {
        let input = value
            .as_object()
            .filter(|p| !p.is_empty() && p.len() <= 7)
            .ok_or(Unsupported)?;
        let supported = input.iter().all(|(key, value)| match key.as_str() {
            "unread" | "done" | "pinned" => value.is_boolean(),
            "title" => value
                .as_str()
                .is_some_and(|s| jsjson::utf16_len(s) <= 16_384),
            "archived" => value == false,
            "kept" => value == true,
            "pin_order" => value.as_f64().is_some_and(f64::is_finite),
            _ => false,
        });
        if !supported {
            return Err(Unsupported);
        }
        Ok(Self::taken(value, now))
    }

    /// The edits Node takes from `value`: fields it doesn't know and times that aren't numbers are left out.
    pub fn taken(value: &Value, now: i64) -> Self {
        let empty = Map::new();
        let input = value.as_object().unwrap_or(&empty);
        let mut fields = Map::new();
        for (key, value) in input {
            let taken = match key.as_str() {
                "title" | "unread" | "archived" | "pinned" => !value.is_null(),
                "pin_order" | "snoozed_until" => value.is_number() || value == false,
                _ => false,
            };
            if taken {
                fields.insert(key.clone(), value.clone());
            }
        }
        let done = input.get("done") == Some(&json!(true));
        let reopen = input.get("done") == Some(&json!(false));
        let restored = input.get("archived") == Some(&json!(false));
        let archived = !done && !reopen && truthy(input.get("archived"));
        if done {
            fields.insert("done_at".into(), json!(now));
        } else if reopen || restored {
            fields.insert("done_at".into(), Value::Null);
        }
        if fields.contains_key("done_at") || archived {
            fields.insert("snoozed_until".into(), Value::Null);
        }
        let keep = input.get("kept") == Some(&json!(true))
            || input.get("pinned") == Some(&json!(true))
            || restored
            || input
                .get("title")
                .and_then(Value::as_str)
                .is_some_and(|s| !js_trim(s).is_empty());
        Self {
            fields,
            keep,
            done: done && now != 0,
            archived,
            reopen,
            now,
        }
    }

    /// `withBelow`: a Chat already Done keeps its time, and only the Subchats that went to Done with it come back.
    pub fn edit(&self, sessions: &Map<String, Value>, chat: i64) -> Edit {
        let done_at = sessions
            .get(&chat.to_string())
            .and_then(|session| session.get("done_at"))
            .filter(|at| truthy(Some(at)))
            .cloned();
        let below = match &done_at {
            _ if self.done => below(sessions, chat, |at| !truthy(at)),
            Some(done_at) if self.reopen => below(sessions, chat, |at| at == Some(done_at)),
            _ => Vec::new(),
        };
        Edit {
            chat,
            below,
            done_at: self
                .done
                .then(|| done_at.unwrap_or_else(|| json!(self.now))),
        }
    }

    pub fn apply_below(&self, edit: &Edit, session: &Map<String, Value>) -> Map<String, Value> {
        let mut fields = Map::new();
        fields.insert(
            "done_at".into(),
            edit.done_at.clone().unwrap_or(Value::Null),
        );
        if edit.done_at.is_some() {
            fields.insert("snoozed_until".into(), Value::Null);
            fields.insert("unread".into(), json!(false));
        }
        patched(session, &fields)
    }

    pub fn apply(&self, edit: &Edit, session: &Map<String, Value>) -> Map<String, Value> {
        let mut fields = self.fields.clone();
        if let Some(done_at) = &edit.done_at {
            fields.insert("done_at".into(), done_at.clone());
        }
        let mut next = patched(session, &fields);
        // Same condition as runtime.cjs keepRunChat/withRunChatsHidden. This does
        // not create routine metadata or make non-Run Chats into Run Chats.
        if self.keep
            && next
                .get("routine")
                .and_then(|r| r.get("runId"))
                .is_some_and(Value::is_string)
        {
            if let Some(routine) = next.get_mut("routine").and_then(Value::as_object_mut) {
                if routine.get("hidden") != Some(&json!(false)) {
                    routine.insert("hidden".into(), json!(false));
                }
            }
        }
        next
    }

    /// `state` with this edit made to `chat` and the Subchats that move with it; `None` when nothing changes.
    pub fn update(&self, state: &ProjectState, edit: &Edit) -> Option<ProjectState> {
        let sessions = state.sessions()?;
        let session_of = |id: i64| sessions.get(&id.to_string())?.as_object();
        let chat = (edit.chat, self.apply(edit, session_of(edit.chat)?));
        let below = edit
            .below
            .iter()
            .filter_map(|id| Some((*id, self.apply_below(edit, session_of(*id)?))));
        std::iter::once(chat)
            .chain(below)
            .filter(|(id, next)| {
                session_of(*id).is_some_and(|old| {
                    jsjson::to_string(&Value::Object(next.clone()))
                        != jsjson::to_string(&Value::Object(old.clone()))
                })
            })
            .fold(None, |changed, (id, next)| {
                let state = changed.as_ref().unwrap_or(state);
                Some(agent_runs::with_session(state, id, next))
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::{Command, Stdio};
    #[test]
    fn metadata_results_and_done_callbacks_match_actual_node_handlers() {
        let scope = "/synthetic/dedicated";
        let seed = json!({"next_id":20,"sessions":{"1":{"id":1,"unread":true,"routine":{"runId":"run-a","hidden":true},"summary":{"count":2,"lastAt":7}},"2":{"id":2,"routine":{"runId":"run-b"}},"3":{"id":3,"snoozed_until":99},"4":{"id":4,"parent":3,"unread":true,"snoozed_until":50},"5":{"id":5,"parent":4},"6":{"id":6,"parent":3,"done_at":5},"7":{"id":7,"parent":8},"8":{"id":8,"parent":7},"9":{"id":9,"parent":4,"archived":true}},"messages":[{"id":10,"session_id":1,"body":"retained"}]});
        let patches = vec![
            json!({"title":"New name"}),
            json!({"title":""}),
            json!({"unread":false}),
            json!({"done":true,"unread":false}),
            json!({"done":false}),
            json!({"pinned":true,"pin_order":-1.25}),
            json!({"pinned":false,"pin_order":0}),
            json!({"archived":false}),
            json!({"title":"\u{feff} \n"}),
            json!({"title":"\u{85}"}),
            json!({"kept":true}),
            json!({"done":true}),
            json!({"title":"Unicode 😀"}),
            json!({"unread":true}),
            json!({"done":true}),
            json!({"done":true}),
            json!({"done":false}),
            json!({"done":true,"unread":false}),
            json!({"done":true}),
            json!({"done":false}),
            json!({"archived":false}),
            json!({"done":true}),
            json!({"snoozed_until":5000}),
            json!({"snoozed_until":"soon","model":"foreign","done_at":3,"unread":true}),
            json!({"snoozed_until":false}),
            json!({}),
        ];
        let chats = [
            1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 1, 1, 1, 4, 3, 3, 3, 4, 4, 3, 7, 1, 1, 1, 1,
        ];
        let operations:Vec<Value>=patches.into_iter().enumerate().map(|(i,patch)|json!({"id":chats[i],"now":if i==11{0}else{1000+i as i64},"patch":patch})).collect();
        let mut node = Command::new("node")
            .arg(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/chat-patch-node.cjs"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        serde_json::to_writer(
            node.stdin.as_mut().unwrap(),
            &json!({"scope":scope,"state":seed,"operations":operations}),
        )
        .unwrap();
        node.stdin.take();
        let output = node.wait_with_output().unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let oracle: Value = serde_json::from_slice(&output.stdout).unwrap();
        let mut state = seed;
        let mut done = Vec::new();
        for (i, operation) in operations.iter().enumerate() {
            let patch = Patch::taken(&operation["patch"], operation["now"].as_i64().unwrap());
            let edit = patch.edit(
                state["sessions"].as_object().unwrap(),
                operation["id"].as_i64().unwrap(),
            );
            if patch.done {
                done.push(format!("{scope}#{}", edit.chat));
                done.extend(edit.below.iter().map(|id| format!("{scope}#{id}")));
            }
            let id = edit.chat.to_string();
            let old = state["sessions"][&id].as_object().unwrap();
            state["sessions"][&id] = Value::Object(patch.apply(&edit, old));
            for id in edit.below.iter().map(i64::to_string) {
                let old = state["sessions"][&id].as_object().unwrap();
                state["sessions"][&id] = Value::Object(patch.apply_below(&edit, old));
            }
            assert_eq!(
                jsjson::to_string(&json!({"state":state,"done":done})),
                jsjson::to_string(&oracle["observations"][i]),
                "step{i}"
            );
        }
        assert_eq!(
            state["messages"],
            json!([{"id":10,"session_id":1,"body":"retained"}])
        );
        assert_eq!(state["sessions"]["1"]["summary"]["lastAt"], 7);
    }
    #[test]
    fn unsupported_fields_and_invalid_shapes_refuse_before_application() {
        for value in [
            json!({}),
            json!(null),
            json!({"done_at":123}),
            json!({"archived":true}),
            json!({"kept":false}),
            json!({"title":null}),
            json!({"pin_order":null}),
            json!({"model":"foreign"}),
            json!({"unread":true,"cwd":"/foreign"}),
            json!({"title":"a".repeat(16_385)}),
        ] {
            assert!(Patch::parse(&value, 100).is_err(), "{value}");
        }
    }
}
