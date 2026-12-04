use rune::{Key, KeyEvent, Mods, Runtime, TextEdit};

use super::{Quote, matches};
use crate::app::State;
use crate::platform::commands::Command;
use crate::workspace::chat::transcript::tests::{press, runtime_with};

fn find(rt: &mut Runtime<State>, query: &str) {
    rt.update(|s, tx| s.run_command(Command::FindInChat, tx));
    rt.frame(0.016);
    rt.key(KeyEvent::from(Key::Text(query.into())));
    rt.frame(0.016);
    assert_eq!(rt.state.chat_column.find.query.text, query, "the field takes the typing");
}

fn reads(rt: &Runtime<State>, copy: &str) -> bool {
    format!("{:?}", rt.accessibility_tree()).contains(copy)
}

fn enter(rt: &mut Runtime<State>, shift: bool) {
    rt.key(KeyEvent { key: Key::Enter, mods: Mods { shift, ..Mods::default() } });
    rt.frame(0.016);
}

#[test]
fn find_in_chat_opens_the_bar_and_closes_it_again() {
    let (mut rt, _) = runtime_with(|_| {});
    assert!(rt.presented("find/bar").is_none());
    rt.update(|s, tx| s.run_command(Command::FindInChat, tx));
    rt.frame(0.016);
    assert!(rt.presented("find/bar").is_some());
    assert!(rt.presented("find/field").is_some());
    rt.update(|s, tx| s.run_command(Command::FindInChat, tx));
    rt.frame(0.016);
    rt.frame(1.0);
    assert!(rt.presented("find/bar").is_none());
}

#[test]
fn the_count_follows_the_query() {
    let (mut rt, _) = runtime_with(|_| {});
    find(&mut rt, "fallback");
    let found = matches(&rt.state);
    assert!(found.len() >= 2, "{found:?}");
    assert!(reads(&rt, &format!("1 of {}", found.len())));
    rt.update(|s, _| s.chat_column.find.query = TextEdit::new("zebra-quokka"));
    rt.frame(0.016);
    assert!(matches(&rt.state).is_empty());
    assert!(reads(&rt, "No matches"));
}

#[test]
fn return_steps_forward_and_shift_return_back_wrapping() {
    let (mut rt, _) = runtime_with(|_| {});
    find(&mut rt, "fallback");
    let n = matches(&rt.state).len();
    enter(&mut rt, false);
    assert_eq!(rt.state.chat_column.find.current, 1);
    enter(&mut rt, true);
    enter(&mut rt, true);
    assert_eq!(rt.state.chat_column.find.current, n - 1, "back from the first wraps to the last");
    press(&mut rt, "find/next");
    assert_eq!(rt.state.chat_column.find.current, 0);
    press(&mut rt, "find/prev");
    assert_eq!(rt.state.chat_column.find.current, n - 1);
}

#[test]
fn escape_closes_the_bar() {
    let (mut rt, _) = runtime_with(|_| {});
    find(&mut rt, "fallback");
    rt.key(KeyEvent { key: Key::Escape, mods: Mods::default() });
    rt.frame(0.016);
    rt.frame(1.0);
    assert!(!rt.state.chat_column.find.open);
    assert!(rt.presented("find/bar").is_none());
}

#[test]
fn the_close_button_closes_the_bar() {
    let (mut rt, _) = runtime_with(|_| {});
    find(&mut rt, "fallback");
    press(&mut rt, "find/close");
    assert!(rt.presented("find/bar").is_none());
}

#[test]
fn a_selection_offers_quote_and_records_it() {
    let (mut rt, _) = runtime_with(|_| {});
    assert!(rt.presented("quote/button").is_none());
    let selection = Quote { text: "Is the fallback logged?".into(), from: Some("chat/item/3".into()) };
    let set = selection.clone();
    rt.update(move |s, _| s.chat_column.find.selection = Some(set));
    rt.frame(0.016);
    press(&mut rt, "quote/button");
    assert_eq!(rt.state.chat_column.find.quotes, [selection]);
    assert!(rt.presented("quote/button").is_none(), "the button goes with the selection");
}

#[test]
fn quote_selection_records_the_dragged_passage() {
    let (mut rt, _) = runtime_with(|_| {});
    let last = rt.state.model.chat.items.len() - 1;
    let key = format!("chat/item/{last}");
    let at = rt.presented(&key).expect("the last message").0;
    rt.pointer_down(at[0] + 1.0, at[1] + 4.0);
    rt.frame(0.016);
    rt.pointer_move(at[0] + at[2] - 1.0, at[1] + at[3] - 4.0);
    rt.frame(0.016);
    rt.pointer_up(at[0] + at[2] - 1.0, at[1] + at[3] - 4.0);
    rt.frame(0.016);
    let selection = rt.state.chat_column.find.selection.clone().expect("the selection is remembered");
    assert!(!selection.text.is_empty());
    assert_eq!(selection.from.as_deref(), Some(key.as_str()));
    rt.update(|s, tx| s.run_command(Command::QuoteSelection, tx));
    rt.frame(0.016);
    assert_eq!(rt.state.chat_column.find.quotes.len(), 1);
    assert!(rt.state.chat_column.find.selection.is_none());
}

#[test]
fn find_stays_open_across_chats() {
    let (mut rt, _) = runtime_with(|_| {});
    find(&mut rt, "fallback");
    let other = rt.state.model.rows.iter().find(|row| row.key != rt.state.model.chat.key).expect("another Chat").key.clone();
    rt.update(move |s, _| s.open_chat(&other));
    rt.frame(0.016);
    rt.frame(1.0);
    assert!(rt.state.chat_column.find.open);
}
