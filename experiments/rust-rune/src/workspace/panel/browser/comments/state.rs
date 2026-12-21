//! Each Chat's page comments as `lib/page-comments.ts` keeps them: the drafts, the comments the host holds, the one
//! open and whether the pointer is pinning.

use std::collections::{HashMap, HashSet};

use super::scripts::{Pin, PinState};
use crate::logic::page_comments::{Pending, Saved, page_key};

/// A Chat's comments (`ChatComments`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Chat {
    pub show_resolved: bool,
    pub commenting: bool,
    pub pending: Vec<Pending>,
    pub sent: Vec<Saved>,
    pub open: Option<String>,
}

/// The comments of every Chat that has any.
#[derive(Debug, Default)]
pub struct Store {
    chats: HashMap<String, Chat>,
    /// Counts every change, so a frame that sees the same number has nothing to redo.
    pub version: u64,
}

fn new_id() -> String {
    crate::platform::webview::cdp::random_hex(4)
}

impl Store {
    pub fn chat(&self, key: &str) -> Chat {
        self.chats.get(key).cloned().unwrap_or_default()
    }

    pub fn get(&self, key: &str) -> Option<&Chat> {
        self.chats.get(key)
    }

    fn change(&mut self, key: &str, apply: impl FnOnce(&mut Chat)) {
        let chat = self.chats.entry(key.to_owned()).or_default();
        let before = chat.clone();
        apply(chat);
        if *chat != before {
            self.version += 1;
        }
    }

    pub fn set_show_resolved(&mut self, key: &str, shown: bool) {
        self.change(key, |chat| chat.show_resolved = shown);
    }

    /// `openPageComment`: a draft with no text goes unless it is the one opening.
    pub fn open(&mut self, key: &str, open: Option<String>) {
        self.change(key, |chat| {
            chat.pending.retain(|pin| Some(&pin.id) == open.as_ref() || !pin.text.trim().is_empty());
            chat.open = open;
        });
    }

    pub fn set_commenting(&mut self, key: &str, commenting: bool) {
        if !commenting {
            self.open(key, None);
        }
        self.change(key, |chat| chat.commenting = commenting);
    }

    pub fn edit(&mut self, key: &str, id: &str, text: &str) {
        self.change(key, |chat| {
            if let Some(pin) = chat.pending.iter_mut().find(|pin| pin.id == id) {
                pin.text = text.to_owned();
            }
        });
    }

    pub fn add_pending(&mut self, key: &str, comment: Pending) {
        self.change(key, |chat| chat.pending.push(comment));
    }

    pub fn remove_pending(&mut self, key: &str, ids: &HashSet<String>) {
        self.change(key, |chat| chat.pending.retain(|comment| !ids.contains(&comment.id)));
    }

    /// `completePendingComments`: the drafts a batch took go; one edited while it sent stays under a new id.
    pub fn complete_pending(&mut self, key: &str, batch: &[Pending]) {
        self.change(key, |chat| {
            let sent: HashMap<&str, &str> = batch.iter().map(|pin| (pin.id.as_str(), pin.text.as_str())).collect();
            chat.pending = std::mem::take(&mut chat.pending)
                .into_iter()
                .filter_map(|mut pin| match sent.get(pin.id.as_str()) {
                    None => Some(pin),
                    Some(text) if *text == pin.text => None,
                    Some(_) => {
                        pin.id = new_id();
                        Some(pin)
                    }
                })
                .collect();
        });
    }

    pub fn set_sent(&mut self, key: &str, sent: Vec<Saved>) {
        self.change(key, |chat| chat.sent = sent);
    }

    pub fn add_sent(&mut self, key: &str, added: Vec<Saved>) {
        self.change(key, |chat| {
            for comment in added {
                if !chat.sent.iter().any(|known| known.id == comment.id) {
                    chat.sent.push(comment);
                }
            }
        });
    }

    pub fn new_id(&self) -> String {
        new_id()
    }
}

/// `pagePins`: the pins on the page at `url`, the sent ones numbered among all of the Chat's, the drafts among the
/// page's.
pub fn pins(chat: &Chat, url: &str) -> Vec<Pin> {
    let key = page_key(url);
    let mut out: Vec<Pin> = chat
        .sent
        .iter()
        .enumerate()
        .filter(|(_, comment)| page_key(&comment.url) == key && (chat.show_resolved || comment.resolved.is_none()))
        .map(|(index, comment)| Pin {
            id: comment.id.clone(),
            n: index + 1,
            selector: comment.selector.clone(),
            point: comment.point,
            text: comment.text.clone(),
            state: if comment.resolved.is_some() { PinState::Resolved } else { PinState::Open },
            note: comment.resolved.as_ref().map(|resolved| resolved.note.clone()),
        })
        .collect();
    let mut next = 0;
    out.extend(chat.pending.iter().filter(|comment| page_key(&comment.url) == key).map(|comment| {
        next += 1;
        Pin {
            id: comment.id.clone(),
            n: next,
            selector: comment.element.selector.clone(),
            point: comment.element.point,
            text: comment.text.clone(),
            state: PinState::Pending,
            note: None,
        }
    }));
    out
}
