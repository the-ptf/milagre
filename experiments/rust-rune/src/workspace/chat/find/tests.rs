use rune::{Key, KeyEvent, Mods, Runtime, TextEdit};

use super::{Quote, count_label, matches, window_key};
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

fn cmd(key: &str, shift: bool) -> KeyEvent {
    KeyEvent { key: Key::Text(key.into()), mods: Mods { cmd: true, shift, ..Mods::default() } }
}

#[test]
fn find_in_chat_opens_the_bar_and_again_selects_its_text() {
    let (mut rt, _) = runtime_with(|_| {});
    assert!(rt.presented("find/bar").is_none());
    find(&mut rt, "fallback");
    assert!(rt.presented("find/bar").is_some());
    assert!(reads(&rt, "Find in chat"));
    rt.update(|s, tx| s.run_command(Command::FindInChat, tx));
    rt.frame(0.016);
    assert!(rt.state.chat_column.find.open, "⌘F again keeps the bar");
    rt.key(KeyEvent::from(Key::Text("x".into())));
    rt.frame(0.016);
    assert_eq!(rt.state.chat_column.find.query.text, "x", "the query was selected, so typing replaces it");
}

#[test]
fn opening_find_reads_the_whole_history() {
    let (mut rt, _) = runtime_with(|_| {});
    assert!(rt.state.model.chat.thread.has_more);
    rt.update(|s, tx| s.run_command(Command::FindInChat, tx));
    assert!(!rt.state.model.chat.thread.has_more, "every earlier page is loaded");
    assert_eq!(rt.state.model.chat.thread.messages.len(), crate::data::transcript_fixture::len());
}

#[test]
fn the_count_reads_as_the_desktop() {
    assert_eq!(count_label("", 0, 3), "");
    assert_eq!(count_label("fall", 0, 0), "No results");
    assert_eq!(count_label("fall", 1, 3), "2 of 3");
    assert_eq!(count_label("fall", 9, 3), "3 of 3");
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
    assert!(reads(&rt, "No results"));
    let before = rt.state.chat_column.find.current;
    press(&mut rt, "find/next");
    assert_eq!(rt.state.chat_column.find.current, before, "the buttons do nothing without matches");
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
    rt.update(|s, tx| assert!(window_key(s, &cmd("g", false), tx)));
    assert_eq!(rt.state.chat_column.find.current, 0, "⌘G steps forward");
    rt.update(|s, tx| assert!(window_key(s, &cmd("g", true), tx)));
    assert_eq!(rt.state.chat_column.find.current, n - 1, "⇧⌘G steps back");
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
    rt.update(|s, tx| s.run_command(Command::FindInChat, tx));
    rt.frame(0.016);
    assert_eq!(rt.state.chat_column.find.query.text, "", "it opens empty again");
    rt.update(|s, tx| assert!(window_key(s, &KeyEvent { key: Key::Escape, mods: Mods::default() }, tx)));
    assert!(!rt.state.chat_column.find.open, "Escape closes it wherever focus is");
}

#[test]
fn the_close_button_closes_the_bar() {
    let (mut rt, _) = runtime_with(|_| {});
    find(&mut rt, "fallback");
    press(&mut rt, "find/close");
    assert!(rt.presented("find/bar").is_none());
}

#[test]
fn closing_find_hands_focus_back_to_the_prompt() {
    let (mut rt, _) = runtime_with(|_| {});
    rt.update(|_, tx| tx.focus(crate::workspace::chat::composer::INPUT, false));
    rt.frame(0.016);
    find(&mut rt, "fallback");
    assert!(!rt.state.composer.edit.focused, "the field has focus while the bar is open");
    rt.key(KeyEvent { key: Key::Escape, mods: Mods::default() });
    rt.frame(0.016);
    assert!(rt.state.composer.edit.focused, "Escape gives the prompt its focus back");
    find(&mut rt, "fallback");
    press(&mut rt, "find/close");
    assert!(rt.state.composer.edit.focused, "the close button does too");
}

#[test]
fn a_selection_offers_quote_and_records_it() {
    let (mut rt, _) = runtime_with(|_| {});
    assert!(rt.presented("quote/button").is_none());
    let user = rt
        .state
        .model
        .chat
        .items
        .iter()
        .position(|item| matches!(item, crate::workspace::model::TranscriptItem::User(_)))
        .expect("a user row");
    let selection = Quote { text: "Is the fallback logged?".into(), from: Some(format!("chat/item/{user}")), end: None };
    rt.update(move |s, _| s.chat_column.find.selection = Some(selection));
    rt.frame(0.016);
    assert!(reads(&rt, "Quote selected text"));
    press(&mut rt, "quote/button");
    let quotes = &rt.state.composer.quotes;
    assert_eq!(quotes.len(), 1);
    assert_eq!(quotes[0].text, "Is the fallback logged?");
    assert_eq!(quotes[0].source.as_deref(), Some("Your message"));
    assert_eq!(rt.state.composer.prompt(), "[Quote #1] ", "the quote waits in the draft as its token");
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
    assert_eq!(rt.state.composer.quotes.len(), 1);
    assert!(rt.state.chat_column.find.selection.is_none());
}

#[test]
fn escape_drops_the_quote_button() {
    let (mut rt, _) = runtime_with(|_| {});
    rt.update(|s, _| s.chat_column.find.selection = Some(Quote { text: "logged".into(), from: None, end: None }));
    rt.frame(0.016);
    assert!(rt.presented("quote/button").is_some());
    rt.update(|s, tx| assert!(window_key(s, &KeyEvent { key: Key::Escape, mods: Mods::default() }, tx)));
    assert!(rt.state.chat_column.find.selection.is_none());
    rt.frame(0.016);
    rt.frame(1.0);
    assert!(rt.presented("quote/button").is_none());
}

#[test]
fn find_closes_when_another_chat_opens() {
    let (mut rt, _) = runtime_with(|_| {});
    find(&mut rt, "fallback");
    let other = rt.state.model.rows.iter().find(|row| row.key != rt.state.model.chat.key).expect("another Chat").key.clone();
    rt.update(move |s, _| s.open_chat(&other));
    rt.frame(0.016);
    rt.frame(1.0);
    assert!(!rt.state.chat_column.find.open);
    assert!(rt.presented("find/bar").is_none());
}
