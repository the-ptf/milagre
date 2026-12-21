//! The choices made on a pending question, kept while another Chat is open (`question-composer.ts`'s
//! `saveQuestionSelection`, `questionSelection` and `clearResolvedQuestionSelections`): the tab and the picked
//! options, not the typed text. A lone single-choice question sends on its pick and keeps nothing; at most 32 are
//! kept, the oldest dropped first.

use std::collections::{BTreeMap, BTreeSet};

use crate::app::State;

use super::question;

const KEPT: usize = 32;

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Selection {
    pub page: usize,
    pub picked: BTreeMap<String, BTreeSet<String>>,
}

impl Selection {
    fn empty(&self) -> bool {
        self.page == 0 && self.picked.values().all(BTreeSet::is_empty)
    }
}

type Key = (String, String);

#[derive(Debug, Default)]
pub struct Remembered {
    order: Vec<Key>,
    entries: BTreeMap<Key, Selection>,
}

impl Remembered {
    pub fn get(&self, chat: &str, request: &str) -> Option<&Selection> {
        self.entries.get(&(chat.to_owned(), request.to_owned()))
    }

    pub fn save(&mut self, chat: &str, request: &str, selection: Option<Selection>) {
        let key = (chat.to_owned(), request.to_owned());
        self.order.retain(|kept| *kept != key);
        self.entries.remove(&key);
        let Some(selection) = selection.filter(|selection| !selection.empty()) else { return };
        if self.order.len() >= KEPT {
            let oldest = self.order.remove(0);
            self.entries.remove(&oldest);
        }
        self.order.push(key.clone());
        self.entries.insert(key, selection);
    }

    fn resolved(&self, asked: impl Fn(&str, &str) -> bool) -> Vec<Key> {
        self.order.iter().filter(|(chat, request)| !asked(chat, request)).cloned().collect()
    }

    fn drop_keys(&mut self, keys: &[Key]) {
        self.order.retain(|key| !keys.contains(key));
        for key in keys {
            self.entries.remove(key);
        }
    }

    pub fn is_empty(&self) -> bool {
        self.order.is_empty()
    }
}

/// Keeps what the open question has picked and its tab.
pub fn remember(s: &mut State) {
    let Some(request) = question::asking(s).map(|(request, _)| request.clone()) else { return };
    let lone_single = request.questions.len() == 1 && !request.questions[0].multi_select;
    let chat = s.model.chat.key.clone();
    let selection = (!lone_single).then(|| Selection {
        page: s.chat_column.question_tab,
        picked: request
            .questions
            .iter()
            .filter_map(|question| {
                let picks = s.chat_column.picks.get(&question::draft_key(&request.request_id, &question.id))?;
                Some((question.id.clone(), picks.clone()))
            })
            .collect(),
    });
    s.chat_column.remembered.save(&chat, &request.request_id, selection);
}

/// Puts a remembered selection back on the Chat just opened.
pub fn restore(s: &mut State) {
    let Some(request) = question::asking(s).map(|(request, _)| request.clone()) else { return };
    let Some(kept) = s.chat_column.remembered.get(&s.model.chat.key, &request.request_id).cloned() else { return };
    s.chat_column.question_tab = kept.page;
    for (question, picks) in kept.picked {
        s.chat_column.picks.insert(question::draft_key(&request.request_id, &question), picks);
    }
}

/// Forgets a selection whose question is no longer pending on its Chat's run.
pub fn sweep(s: &mut State) {
    if s.chat_column.remembered.is_empty() {
        return;
    }
    let runs = &s.sidebar.data.runs;
    let (open, open_run) = (&s.model.chat.key, s.model.chat.thread.run.as_ref());
    let gone = s.chat_column.remembered.resolved(|chat, request| {
        let run = if chat == open { open_run } else { runs.get(chat) };
        run.is_some_and(|run| run.questions.iter().any(|question| question.request_id.as_ref() == request))
    });
    if !gone.is_empty() {
        s.chat_column.remembered.drop_keys(&gone);
    }
}
