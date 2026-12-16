use std::collections::{HashMap, HashSet};

use rune::Tx;

use super::list::{Row, ScopeData};
use crate::app::State;
use crate::logic::marks::ChatMark;
use crate::workspace::tabs::workspace;

pub fn worktree_rows(scope: &ScopeData, rows: Vec<Row>) -> Vec<Row> {
    let mut groups: HashMap<u64, Vec<&Row>> = HashMap::new();
    for row in &rows {
        if let Some(id) = scope.state.chat(row.id).and_then(|chat| workspace::worktree_id(scope, chat)) {
            groups.entry(id).or_default().push(row);
        }
    }
    let mut heads = HashMap::new();
    let mut hidden = HashSet::new();
    for group in groups.into_values().filter(|group| group.len() > 1) {
        let member_ids: HashSet<_> = group.iter().map(|row| row.key.as_str()).collect();
        let main = group
            .iter()
            .filter(|row| row.parent.as_deref().is_none_or(|parent| !member_ids.contains(parent)))
            .min_by_key(|row| row.id)
            .unwrap_or_else(|| group.iter().min_by_key(|row| row.id).expect("a group has members"));
        let mut folded = (*main).clone();
        let head = folded.id;
        for tab in group.into_iter().filter(|row| row.id != head) {
            folded.tab_chats.push(tab.key.clone());
            folded.mark = strongest(folded.mark, tab.mark);
            folded.unread |= tab.unread;
            folded.failed |= tab.failed;
            hidden.insert(tab.id);
        }
        folded.parent = None;
        heads.insert(folded.id, folded);
    }
    rows.into_iter().filter(|row| !hidden.contains(&row.id)).map(|row| heads.remove(&row.id).unwrap_or(row)).collect()
}

fn strongest(a: ChatMark, b: ChatMark) -> ChatMark {
    use ChatMark::*;
    let rank = |mark| match mark {
        Question => 0,
        Waiting => 1,
        Delegated => 2,
        Running => 3,
        Interrupted => 4,
        Background => 5,
        Failed => 6,
        Unread => 7,
        Idle => 8,
    };
    if rank(b) < rank(a) { b } else { a }
}

pub fn pick(s: &mut State, row_key: &str, tx: &mut Tx) {
    let saved = s
        .sidebar
        .lists
        .entries
        .iter()
        .filter_map(|entry| entry.row())
        .find(|row| row.key == row_key && !row.tab_chats.is_empty())
        .and_then(|row| {
            let ws = workspace::of_chat(&s.sidebar.data, row_key)?;
            let set = s.tabs.set(&ws.key);
            let tab = set.front()?;
            let key = tab.tab.chat().map_or_else(|| row_key.to_owned(), |id| ws.chat_key(id));
            row.represents(&key).then_some(key)
        });
    s.pick_chat(saved.as_deref().unwrap_or(row_key), tx);
    if let Some(key) = saved {
        s.tabs.followed = Some(key);
    }
}
