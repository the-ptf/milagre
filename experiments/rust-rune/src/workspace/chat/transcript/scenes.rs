//! The Chat column's snapshot scenes: an open activity fold, each pill panel and the find bar.

use rune::TextEdit;

use crate::app::State;
use crate::workspace::chat::pills::Panel;

fn own(s: &mut State) {
    s.chat_column.chat = s.model.chat.key.clone();
}

pub fn fold_open(s: &mut State) {
    own(s);
    s.chat_column.open_folds.insert("chat/fold/live.f".into());
}

fn panel(s: &mut State, panel: Panel) {
    own(s);
    s.chat_column.pills.open = Some(panel);
}

pub fn tasks(s: &mut State) {
    panel(s, Panel::Tasks);
}

pub fn agents(s: &mut State) {
    panel(s, Panel::Agents);
}

pub fn undo(s: &mut State) {
    panel(s, Panel::Undo);
}

pub fn find(s: &mut State) {
    own(s);
    let find = &mut s.chat_column.find;
    find.open = true;
    find.query = TextEdit::new("the");
}
