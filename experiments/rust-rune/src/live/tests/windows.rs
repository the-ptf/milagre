use super::message;
use crate::data::{MessageChanges, MessagePage};
use crate::live::windows::{Unplaced, Window, Windows, apply_changes, chat_of, prepend};

const SCOPE: &str = "/work/app";

fn window(ids: &[(u64, &str)], has_more: bool, total: usize) -> Window {
    let messages: Vec<_> = ids.iter().map(|(id, role)| message(*id, 1, role)).collect();
    let sizes = vec![10; messages.len()];
    Window::new(MessagePage { messages, has_more, total }, sizes)
}

fn ids(window: &Window) -> Vec<u64> {
    window.messages.iter().map(|message| message.id).collect()
}

fn changed(id: u64, after: Option<u64>) -> MessageChanges {
    MessageChanges { changed: vec![(message(id, 1, "assistant"), after)], removed: Vec::new() }
}

#[test]
fn a_change_after_a_held_message_goes_in_after_it() {
    let current = window(&[(1, "user"), (2, "assistant")], false, 2);
    let next = apply_changes(&current, 1, &changed(3, Some(2)), &[7]).unwrap().unwrap();
    assert_eq!(ids(&next), vec![1, 2, 3]);
    assert_eq!(next.sizes, vec![10, 10, 7]);
    assert_eq!(next.total, 3);
}

#[test]
fn a_held_message_is_replaced_in_place() {
    let current = window(&[(1, "user"), (2, "assistant")], false, 2);
    let mut changes = changed(2, Some(1));
    changes.changed[0].0.body = "edited".into();
    let next = apply_changes(&current, 1, &changes, &[3]).unwrap().unwrap();
    assert_eq!(next.messages[1].body.as_ref(), "edited");
    assert_eq!(next.total, 2);
}

#[test]
fn removals_drop_messages_and_their_sizes() {
    let current = window(&[(1, "user"), (2, "assistant"), (3, "user")], false, 3);
    let changes = MessageChanges { changed: Vec::new(), removed: vec![2] };
    let next = apply_changes(&current, 1, &changes, &[]).unwrap().unwrap();
    assert_eq!(ids(&next), vec![1, 3]);
    assert_eq!(next.sizes.len(), 2);
    assert_eq!(next.total, 2);
}

#[test]
fn a_change_with_no_place_reads_the_window_again() {
    let current = window(&[(5, "user"), (6, "assistant")], false, 2);
    assert_eq!(apply_changes(&current, 1, &changed(9, Some(8)), &[1]), Err(Unplaced { message: 9, after: Some(8) }));
}

#[test]
fn a_change_before_the_window_only_counts() {
    let current = window(&[(5, "user"), (6, "assistant")], true, 6);
    let next = apply_changes(&current, 1, &changed(3, Some(2)), &[1]).unwrap().unwrap();
    assert_eq!(ids(&next), vec![5, 6]);
    assert_eq!(next.total, 7);
}

#[test]
fn another_chats_change_changes_nothing() {
    let current = window(&[(1, "user")], false, 1);
    let other = MessageChanges { changed: vec![(message(2, 9, "user"), Some(1))], removed: Vec::new() };
    assert_eq!(apply_changes(&current, 1, &other, &[1]), Ok(None));
}

#[test]
fn earlier_pages_prepend_only_where_the_window_starts() {
    let current = window(&[(5, "user"), (6, "assistant")], true, 6);
    let earlier = window(&[(3, "user"), (4, "assistant"), (5, "user")], false, 6);
    let next = prepend(&current, 5, earlier.clone()).unwrap();
    assert_eq!(ids(&next), vec![3, 4, 5, 6]);
    assert!(!next.has_more);
    assert_eq!(prepend(&current, 4, earlier), None);
}

#[test]
fn windows_other_than_the_readers_keep_their_last_turns() {
    let mut windows = Windows::with_bounds(8, usize::MAX, 1);
    let key = format!("{SCOPE}#1");
    let long = window(&[(1, "user"), (2, "assistant"), (3, "user"), (4, "assistant")], false, 4);
    windows.read(Some(&key));
    windows.set(&key, long.clone());
    assert_eq!(ids(windows.get(&key).unwrap()), vec![1, 2, 3, 4]);
    windows.read(None);
    let cut = windows.get(&key).unwrap();
    assert_eq!(ids(cut), vec![3, 4]);
    assert!(cut.has_more);
}

#[test]
fn the_least_recently_used_window_goes_first_but_never_the_readers() {
    let mut windows = Windows::with_bounds(2, usize::MAX, 20);
    let keys: Vec<String> = (1..=3).map(|id| format!("{SCOPE}#{id}")).collect();
    windows.read(Some(&keys[0]));
    for key in &keys {
        windows.set(key, window(&[(1, "user")], false, 1));
    }
    assert!(windows.get(&keys[0]).is_some());
    assert!(windows.get(&keys[1]).is_none());
    assert!(windows.get(&keys[2]).is_some());
}

#[test]
fn a_byte_bound_prunes_too() {
    let mut windows = Windows::with_bounds(8, 25, 20);
    windows.set(&format!("{SCOPE}#1"), window(&[(1, "user"), (2, "assistant")], false, 2));
    windows.set(&format!("{SCOPE}#2"), window(&[(1, "user")], false, 1));
    assert_eq!(windows.keys().collect::<Vec<_>>(), vec![format!("{SCOPE}#2")]);
}

#[test]
fn a_scopes_changes_reach_each_of_its_windows() {
    let mut windows = Windows::default();
    windows.set(&format!("{SCOPE}#1"), window(&[(1, "user")], false, 1));
    windows.set("/other#1", window(&[(1, "user")], false, 1));
    let again = windows.apply(SCOPE, &changed(2, Some(1)), &[1]);
    assert!(again.is_empty());
    assert_eq!(ids(windows.get(&format!("{SCOPE}#1")).unwrap()), vec![1, 2]);
    assert_eq!(ids(windows.get("/other#1").unwrap()), vec![1]);
    let again = windows.apply(SCOPE, &changed(9, Some(8)), &[1]);
    assert_eq!(again, vec![(format!("{SCOPE}#1"), 1)]);
}

#[test]
fn chat_keys_belong_to_their_scope() {
    assert_eq!(chat_of(SCOPE, "/work/app#12"), Some(12));
    assert_eq!(chat_of(SCOPE, "/work/apps#12"), None);
    assert_eq!(chat_of(SCOPE, "/work/app#x"), None);
}
