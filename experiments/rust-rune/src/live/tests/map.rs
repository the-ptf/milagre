use serde_json::json;

use super::{PATH, chat_json, lean_state, message_json};
use crate::data::{ChatContext, ComputerState, PermissionMode, ProjectKind, Role};
use crate::live::map;

#[test]
fn a_lean_state_decodes_its_chats_and_worktrees() {
    let state = map::scope_state(&lean_state(&[(1, "Parser fix"), (2, "Docs")]), "state").unwrap();
    assert!(state.messages_in_chats);
    assert_eq!(state.next_id, 10);
    assert_eq!(state.sessions.len(), 2);
    assert_eq!(state.sessions[&1].title.as_deref(), Some("Parser fix"));
    assert_eq!(state.worktrees[&1].path.as_ref(), PATH);
}

#[test]
fn a_key_that_does_not_match_its_id_is_refused() {
    let mut state = lean_state(&[(1, "a")]);
    state["sessions"]["2"] = state["sessions"]["1"].clone();
    assert!(map::scope_state(&state, "state").is_err());
}

#[test]
fn unknown_enum_values_are_lenient() {
    assert_eq!(map::permission_mode("full"), Some(PermissionMode::Full));
    assert_eq!(map::permission_mode("nonsense"), None);
    let mut chat = chat_json(1, "a");
    chat["status"] = json!("from-the-future");
    chat["permissionMode"] = json!("from-the-future");
    chat["provider"] = json!("a-new-provider");
    assert!(map::chat(&chat, "chat").is_ok());
}

#[test]
fn messages_decode_with_sizes_and_unknown_contexts() {
    let page = json!({
        "messages": [
            message_json(1, 4, "user", "hi"),
            { "id": 2, "session_id": 4, "role": "assistant", "body": "yo", "context": { "kind": "new-kind", "x": 1 } },
        ],
        "hasMore": true,
        "total": 9,
    });
    let (page, sizes) = map::message_page(&page).unwrap();
    assert_eq!(page.messages.len(), 2);
    assert!(page.has_more);
    assert_eq!(page.total, 9);
    assert_eq!(page.messages[1].role, Role::Assistant);
    assert!(matches!(&page.messages[1].context, Some(ChatContext::Other { kind, .. }) if kind.as_ref() == "new-kind"));
    assert_eq!(sizes[0], map::message_size(&message_json(1, 4, "user", "hi")));
}

#[test]
fn a_page_without_has_more_is_refused() {
    assert!(map::message_page(&json!({ "messages": [], "total": 0 })).is_err());
}

#[test]
fn message_changes_carry_their_anchor() {
    let changes = json!({ "changed": [{ "message": message_json(5, 1, "user", "a"), "after": 4 }], "removed": [2, 3] });
    let (changes, sizes) = map::message_changes(&changes).unwrap();
    assert_eq!(changes.changed[0].0.id, 5);
    assert_eq!(changes.changed[0].1, Some(4));
    assert_eq!(changes.removed, vec![2, 3]);
    assert_eq!(sizes.len(), 1);
}

#[test]
fn recent_projects_name_their_computer_and_keep_bare_paths() {
    let body = json!([{ "path": "box-1|/srv/app", "name": "app", "hidden": true }, { "path": "/srv/chats", "kind": "chats-home" }]);
    let projects = map::recent_projects(&body, "box-1");
    assert_eq!(projects[0].path.as_ref(), "/srv/app");
    assert_eq!(projects[0].computer.as_ref(), "box-1");
    assert!(projects[0].hidden);
    assert_eq!(projects[1].name.as_ref(), "/srv/chats");
    assert_eq!(projects[1].kind, ProjectKind::from_wire(Some("chats-home")));
}

#[test]
fn computers_default_this_computer_and_read_states() {
    let list = json!({ "thisMac": "Studio", "computers": [{ "id": "box-1", "name": "Box", "state": "online" }, { "name": "no id" }] });
    let computers = map::computers(&list);
    assert_eq!(computers.this_mac.as_ref(), "Studio");
    assert_eq!(computers.computers.len(), 1);
    assert_eq!(computers.computers[0].state, ComputerState::Online);
    assert_eq!(map::computers(&json!({})).this_mac.as_ref(), "This computer");
}

#[test]
fn runs_need_their_seq() {
    assert!(map::chat_runs(&json!({ "runs": {} })).is_err());
    let runs = map::chat_runs(&json!({ "runs": { "/a#1": { "text": "", "model": "m" } }, "seq": 7 })).unwrap();
    assert_eq!(runs.seq, 7);
    assert!(runs.runs.contains_key("/a#1"));
}
