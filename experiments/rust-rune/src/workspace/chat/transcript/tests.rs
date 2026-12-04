use rune::{Env, Runtime};

use crate::app::{State, WINDOW_SIZE};
use crate::workspace::model::TranscriptItem;
use crate::workspace::view;

fn runtime(change: impl FnOnce(&mut State)) -> Runtime<State> {
    let mut state = State::fixture();
    change(&mut state);
    let mut rt = Runtime::new(state, view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.frame(0.0);
    rt.frame(0.016);
    rt
}

#[test]
fn debug_rows() {
    let rt = runtime(|_| {});
    let items = &rt.state.model.chat.items;
    for (i, it) in items.iter().enumerate().rev().take(6) {
        let kind = match it {
            TranscriptItem::User(_) => "user",
            TranscriptItem::Assistant(_) => "assistant",
            TranscriptItem::Activity { .. } => "activity",
            TranscriptItem::Card(_) => "card",
        };
        eprintln!("{i} {kind} {:?}", rt.presented(&format!("chat/item/{i}")).map(|p| p.0));
    }
    eprintln!("scroll {:?}", rt.presented("chat/scroll").map(|p| p.0));
    eprintln!("working {:?}", rt.presented("chat/working").map(|p| p.0));
    eprintln!("pills {:?}", rt.presented("pills").map(|p| p.0));
    eprintln!("composer {:?}", rt.presented("composer").map(|p| p.0));
}
