use std::sync::Arc;

use serde_json::{Value, json};

use super::{PATH, lean_state, message_json, snapshot};
use crate::data::{MessagePage, StateRead, StateStamp};
use crate::live::map;
use crate::live::store::{LiveStore, Reducer, Remote, SyncError, WAKE_HIDDEN};
use crate::live::windows::Window;

fn reducer() -> Reducer {
    let mut reducer = Reducer::default().with_clock(Arc::new(|| 42));
    reducer.apply_snapshot(&snapshot(10, lean_state(&[(1, "Parser fix")])), 10).unwrap();
    reducer
}

fn title(reducer: &Reducer, chat: u64) -> Option<String> {
    reducer.state_of(PATH)?.state.sessions.get(&chat)?.title.as_deref().map(str::to_owned)
}

fn numbered(version: u64, base: Option<u64>, patch: Value) -> Value {
    json!({ "path": PATH, "patch": patch, "base": base, "version": version, "epoch": "e1" })
}

fn read_body(state: Value, version: u64) -> Value {
    json!({ "state": state, "version": version, "epoch": "e1" })
}

fn agent(chat: u64, event: Value, seq: u64) -> Value {
    json!({ "chatId": format!("{PATH}#{chat}"), "event": event, "seq": seq })
}

#[test]
fn events_wait_for_a_snapshot() {
    let mut reducer = Reducer::default();
    assert_eq!(reducer.apply_event(1, "project:state", json!({})), Err(SyncError::NotApplied));
    assert!(reducer.apply_snapshot(&snapshot(3, lean_state(&[])), 4).is_err());
}

#[test]
fn a_snapshot_holds_its_projects_and_runs() {
    let reducer = reducer();
    assert_eq!(title(&reducer, 1).as_deref(), Some("Parser fix"));
    assert_eq!(reducer.last_seq(), 10);
    assert!(reducer.state().is_ok());
    assert_eq!(reducer.local_projects().len(), 1);
}

#[test]
fn stale_and_out_of_order_events_are_refused_without_latching() {
    let mut reducer = reducer();
    assert_eq!(reducer.apply_event(10, "x", json!({})), Err(SyncError::StaleEvent { wire_seq: 10, watermark: 10 }));
    reducer.apply_event(12, "x", json!({})).unwrap();
    assert_eq!(reducer.apply_event(11, "x", json!({})), Err(SyncError::OutOfOrder { wire_seq: 11, last: 12 }));
    assert!(reducer.state().is_ok());
}

#[test]
fn other_channels_are_counted_and_ignored() {
    let mut reducer = reducer();
    let before = reducer.version();
    let effect = reducer.apply_event(11, "worktree:diff", json!({})).unwrap();
    assert!(effect.ignored);
    assert_eq!(reducer.unknown_channels["worktree:diff"], 1);
    assert_eq!(reducer.version(), before);
    for (seq, n) in (12..60).zip(0..) {
        reducer.apply_event(seq, &format!("c{n}"), json!({})).unwrap();
    }
    assert!(reducer.unknown_channels.len() <= 33);
    assert!(reducer.unknown_channels.contains_key("(other)"));
}

#[test]
fn a_whole_state_replaces_the_scopes() {
    let mut reducer = reducer();
    let effect =
        reducer.apply_event(11, "project:state", json!({ "path": PATH, "state": lean_state(&[(1, "Renamed"), (2, "New")]) })).unwrap();
    assert_eq!(effect.states, vec![PATH.to_owned()]);
    assert_eq!(title(&reducer, 1).as_deref(), Some("Renamed"));
    assert_eq!(title(&reducer, 2).as_deref(), Some("New"));
}

#[test]
fn numbered_states_read_once_then_patch() {
    let mut reducer = reducer();
    let effect = reducer.apply_event(11, "project:state", numbered(5, Some(4), json!({ "v": {} }))).unwrap();
    assert_eq!(effect.reads, vec![PATH.to_owned()]);
    assert_eq!(title(&reducer, 1).as_deref(), Some("Parser fix"));
    let effect = reducer.finish_read(PATH, Ok(read_body(lean_state(&[(1, "Read")]), 5))).unwrap();
    assert_eq!(effect.states, vec![PATH.to_owned()]);
    assert_eq!(title(&reducer, 1).as_deref(), Some("Read"));
    assert_eq!(reducer.state_of(PATH).unwrap().stamp.version, Some(5));
    let patch = json!({ "o": { "sessions": { "o": { "1": { "o": { "title": { "v": "Patched" } } } } } } });
    let effect = reducer.apply_event(12, "project:state", numbered(6, Some(5), patch)).unwrap();
    assert!(effect.reads.is_empty());
    assert_eq!(title(&reducer, 1).as_deref(), Some("Patched"));
    assert_eq!(reducer.held().version(PATH), Some(6));
}

#[test]
fn a_lean_read_reads_the_scopes_windows_again() {
    let mut reducer = reducer();
    reducer.set_window(&format!("{PATH}#1"), Window::new(MessagePage::default(), Vec::new()));
    reducer.apply_event(11, "project:state", numbered(5, None, json!({ "v": {} }))).unwrap();
    let effect = reducer.finish_read(PATH, Ok(read_body(lean_state(&[(1, "a")]), 5))).unwrap();
    assert_eq!(effect.windows, vec![(format!("{PATH}#1"), PATH.to_owned(), 1)]);
}

#[test]
fn message_changes_patch_the_open_window() {
    let mut reducer = reducer();
    let key = format!("{PATH}#1");
    let (page, sizes) =
        crate::live::map::message_page(&json!({ "messages": [message_json(1, 1, "user", "hi")], "hasMore": false, "total": 1 })).unwrap();
    reducer.set_window(&key, Window::new(page, sizes));
    reducer.apply_event(11, "project:state", numbered(5, None, json!({ "v": {} }))).unwrap();
    reducer.finish_read(PATH, Ok(read_body(lean_state(&[(1, "a")]), 5))).unwrap();
    let mut event = numbered(6, Some(5), json!({ "o": {} }));
    event["messages"] = json!({ "changed": [{ "message": message_json(2, 1, "assistant", "yo"), "after": 1 }], "removed": [] });
    reducer.apply_event(12, "project:state", event).unwrap();
    let window = reducer.window(&key).unwrap();
    assert_eq!(window.messages.iter().map(|m| m.id).collect::<Vec<_>>(), vec![1, 2]);
    let mut gap = numbered(7, Some(6), json!({ "o": {} }));
    gap["messages"] = json!({ "changed": [{ "message": message_json(9, 1, "assistant", "?"), "after": 8 }], "removed": [] });
    let effect = reducer.apply_event(13, "project:state", gap).unwrap();
    assert_eq!(effect.windows, vec![(key, PATH.to_owned(), 1)]);
}

#[test]
fn agent_events_fold_into_runs_and_wait_behind_a_read() {
    let mut reducer = reducer();
    let effect = reducer.apply_event(11, "agent:event", agent(1, json!({ "type": "message-sent", "model": "m" }), 1)).unwrap();
    assert_eq!(effect.runs, vec![format!("{PATH}#1")]);
    assert_eq!(reducer.runs_of("local").runs.len(), 1);
    reducer.apply_event(12, "project:state", numbered(5, None, json!({ "v": {} }))).unwrap();
    reducer.apply_event(13, "agent:event", agent(1, json!({ "type": "text-delta", "text": "hi" }), 2)).unwrap();
    assert_eq!(reducer.runs_of("local").runs[&format!("{PATH}#1")].text.as_ref(), "");
    let effect = reducer.finish_read(PATH, Ok(read_body(lean_state(&[(1, "a")]), 5))).unwrap();
    assert_eq!(effect.runs, vec![format!("{PATH}#1")]);
    assert_eq!(reducer.runs_of("local").runs[&format!("{PATH}#1")].text.as_ref(), "hi");
    reducer.apply_event(14, "agent:event", agent(1, json!({ "type": "turn-completed" }), 3)).unwrap();
    assert!(reducer.runs_of("local").runs.is_empty());
}

#[test]
fn the_sidebar_reads_again_for_a_chat_or_a_run_mark_but_not_for_text() {
    let mut reducer = reducer();
    let mut before = reducer.lists;
    let mut moved = |reducer: &Reducer| std::mem::replace(&mut before, reducer.lists) != reducer.lists;
    reducer.apply_event(11, "agent:event", agent(1, json!({ "type": "message-sent", "model": "m" }), 1)).unwrap();
    assert!(moved(&reducer), "a run started");
    reducer.apply_event(12, "agent:event", agent(1, json!({ "type": "text-delta", "text": "hi" }), 2)).unwrap();
    assert!(!moved(&reducer), "streaming text leaves the list alone");
    reducer.apply_event(13, "agent:event", agent(1, json!({ "type": "turn-completed" }), 3)).unwrap();
    assert!(moved(&reducer), "the run ended");
    reducer.apply_event(14, "project:state", json!({ "path": PATH, "state": lean_state(&[(1, "Parser fix"), (2, "New")]) })).unwrap();
    assert!(moved(&reducer), "a new Chat");
}

#[test]
fn listed_projects_the_daemon_has_not_opened_are_read_once_each() {
    let mut reducer = reducer();
    let project = |path: &str, hidden| crate::data::Project { hidden, ..crate::data::Project::new(path, "p") };
    reducer.recent = vec![project(PATH, false), project("/work/shop", false), project("/work/hidden", true)];
    assert_eq!(reducer.read_unopened(), ["/work/shop"]);
    assert!(reducer.read_unopened().is_empty(), "its read is on its way");
    let mut body = read_body(lean_state(&[(4, "Checkout")]), 1);
    body["path"] = json!("/work/shop");
    body["name"] = json!("Shop");
    body["git"] = json!(false);
    reducer.finish_read("/work/shop", Ok(body)).unwrap();
    let shop = reducer.local_projects().into_iter().find(|project| project.path.as_ref() == "/work/shop").expect("the Project");
    assert_eq!((shop.name.as_ref(), shop.git), ("Shop", false));
    assert!(reducer.state_of("/work/shop").is_some());
    reducer.recent.push(project("/work/gone", false));
    assert_eq!(reducer.read_unopened(), ["/work/gone"]);
    reducer.finish_read("/work/gone", Err("no such folder".into())).unwrap();
    assert_eq!(reducer.read_unopened(), ["/work/gone"], "a failed one is tried with the next list");
}

#[test]
fn a_bad_payload_latches_until_the_next_snapshot() {
    let mut reducer = reducer();
    let error = reducer.apply_event(11, "agent:event", json!({ "chatId": 3 })).unwrap_err();
    assert!(matches!(error, SyncError::InvalidEvent { .. }));
    assert_eq!(reducer.state(), Err(error.clone()));
    assert_eq!(reducer.apply_event(12, "x", json!({})), Err(error));
    assert_eq!(title(&reducer, 1).as_deref(), Some("Parser fix"));
    reducer.apply_snapshot(&snapshot(20, lean_state(&[(1, "Again")])), 20).unwrap();
    assert!(reducer.state().is_ok());
    assert_eq!(title(&reducer, 1).as_deref(), Some("Again"));
}

#[test]
fn a_state_too_large_to_stream_latches() {
    let mut reducer = reducer();
    let error = reducer.apply_event(11, "project:state", json!({ "path": PATH, "stateTooLarge": true })).unwrap_err();
    assert!(matches!(error, SyncError::InvalidEvent { .. }));
}

#[test]
fn closing_latches_and_keeps_what_is_shown() {
    let mut reducer = reducer();
    assert_eq!(reducer.close("gone".into()), SyncError::Closed("gone".into()));
    assert_eq!(reducer.apply_event(11, "x", json!({})), Err(SyncError::Closed("gone".into())));
    assert_eq!(title(&reducer, 1).as_deref(), Some("Parser fix"));
}

#[test]
fn link_scopes_are_left_out() {
    let mut reducer = reducer();
    let link = "milagre-link:123e4567-e89b-12d3-a456-426614174000";
    reducer.apply_event(11, "project:state", json!({ "path": link, "state": lean_state(&[(1, "a")]) })).unwrap();
    assert!(reducer.state_of(link).is_none());
}

#[test]
fn a_state_for_an_unknown_scope_adds_its_project() {
    let mut reducer = reducer();
    reducer.apply_event(11, "project:state", json!({ "path": "/work/other", "state": lean_state(&[(3, "Other")]) })).unwrap();
    assert!(reducer.local_projects().iter().any(|project| project.path.as_ref() == "/work/other" && project.name.as_ref() == "other"));
}

#[test]
fn the_window_boots_once_the_snapshot_and_the_recent_projects_are_in() {
    let mut reducer = Reducer::default();
    assert!(reducer.booting());
    reducer.recent_read = true;
    assert!(reducer.booting(), "the recent list alone isn't enough");
    reducer.apply_snapshot(&snapshot(10, lean_state(&[(1, "Parser fix")])), 10).unwrap();
    assert!(!reducer.booting());
    let mut waiting = Reducer::default();
    waiting.notice = Some("Open Milagre first".into());
    assert!(!waiting.booting(), "a notice ends the splash so the window can say it");
}

#[test]
fn a_snapshot_moves_the_lists_the_sidebar_reads() {
    let mut reducer = Reducer::default();
    let before = reducer.lists;
    reducer.apply_snapshot(&snapshot(10, lean_state(&[])), 10).unwrap();
    assert!(reducer.lists > before);
}

#[test]
fn a_failed_window_read_is_kept_until_it_is_read_again() {
    let mut reducer = reducer();
    let key = format!("{PATH}#1");
    reducer.fail_window(&key, "too slow".into());
    assert_eq!(reducer.window_failure(&key), Some("too slow"));
    reducer.set_window(&key, Window::default());
    assert_eq!(reducer.window_failure(&key), None);
    reducer.fail_window(&key, "too slow".into());
    assert_eq!(reducer.window_failure(&key), None, "messages already held stay");
}

#[test]
fn a_burst_of_changes_wakes_the_window_once_then_once_more() {
    let store = LiveStore::new(reducer());
    let (tx, rx) = std::sync::mpsc::channel();
    store.set_waker(std::sync::Arc::new(move || {
        let _ = tx.send(());
    }));
    for _ in 0..200 {
        store.update(Reducer::touch);
    }
    let wait = std::time::Duration::from_secs(10);
    assert!(rx.recv_timeout(wait).is_ok() && rx.recv_timeout(wait).is_ok());
    assert!(rx.try_recv().is_err(), "the burst is two wakes: the first change and everything after it");
}

#[test]
fn a_window_nobody_sees_wakes_once_a_second() {
    let store = LiveStore::new(reducer());
    let (tx, rx) = std::sync::mpsc::channel();
    store.set_waker(std::sync::Arc::new(move || {
        let _ = tx.send(std::time::Instant::now());
    }));
    store.set_visible(false);
    for _ in 0..200 {
        store.update(Reducer::touch);
    }
    let wait = std::time::Duration::from_secs(10);
    let (first, second) = (rx.recv_timeout(wait).unwrap(), rx.recv_timeout(wait).unwrap());
    assert!(second - first > WAKE_HIDDEN / 2, "a covered window follows a busy daemon slowly");
}

#[test]
fn a_refresh_keeps_the_states_it_did_not_read_for_projects_still_listed() {
    let project = |path: &str| crate::data::Project { computer: "studio".into(), ..crate::data::Project::new(path, "p") };
    let scope = |path: &str| crate::data::ScopeKey::project("studio", path).0.to_string();
    let read = |version| StateRead { stamp: StateStamp { version: Some(version), epoch: None }, ..StateRead::default() };
    let mut remote = Remote { projects: vec![project("/a"), project("/b")], ..Remote::default() };
    remote.states.insert(scope("/b"), read(5));
    remote.keep_states([(scope("/a"), read(1)), (scope("/b"), read(2)), (scope("/gone"), read(3))].into());
    let versions: Vec<_> = remote.states.iter().map(|(scope, read)| (scope.clone(), read.stamp.version)).collect();
    assert_eq!(versions, vec![(scope("/a"), Some(1)), (scope("/b"), Some(5))]);
}

#[test]
fn a_paired_computers_status_shows_as_soon_as_it_is_pushed() {
    let list = |state| map::computers(&json!({ "thisMac": "here", "computers": [{ "id": "studio", "name": "Studio", "state": state }] }));
    let mut reducer = reducer();
    reducer.computers_pushed(list("online"));
    assert!(reducer.computers.computers.is_empty(), "a push never lists computers this window hasn't read");
    reducer.computers = list("online");
    let lists = reducer.lists;
    reducer.computers_pushed(list("online"));
    assert_eq!(reducer.lists, lists);
    reducer.computers_pushed(list("offline"));
    assert_eq!((reducer.computers.clone(), reducer.lists), (list("offline"), lists + 1));
    assert_ne!(list("offline"), list("online"));
}
