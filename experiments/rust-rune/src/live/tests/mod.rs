use serde_json::{Value, json};

use crate::data::ChatMessage;

mod boot;
mod browser;
mod choice;
mod device;
mod fake;
mod fleet;
mod held;
mod map;
mod patch;
mod review;
mod routines;
mod runs;
mod search;
mod settings_file;
mod store;
mod terminals;
mod topics;
mod uploads;
mod windows;
mod writes;

pub const PATH: &str = "/work/app";

pub fn message_json(id: u64, chat: u64, role: &str, body: &str) -> Value {
    json!({ "id": id, "session_id": chat, "role": role, "body": body })
}

pub fn message(id: u64, chat: u64, role: &str) -> ChatMessage {
    crate::live::map::message(&message_json(id, chat, role, &format!("m{id}")), "test").unwrap()
}

pub fn chat_json(id: u64, title: &str) -> Value {
    json!({ "id": id, "worktree_id": 1, "agent_name": "claude", "title": title, "provider": "claude" })
}

pub fn lean_state(chats: &[(u64, &str)]) -> Value {
    let sessions: serde_json::Map<String, Value> = chats.iter().map(|(id, title)| (id.to_string(), chat_json(*id, title))).collect();
    json!({
        "next_id": 10,
        "messagesInChats": true,
        "worktrees": { "1": { "id": 1, "project_id": 1, "path": PATH, "name": "app" } },
        "sessions": sessions,
    })
}

pub fn snapshot(event_seq: u64, state: Value) -> Value {
    json!({
        "eventSeq": event_seq,
        "projects": [{ "path": PATH, "name": "app", "state": state }],
        "runs": { "runs": {}, "seq": 0 },
    })
}
