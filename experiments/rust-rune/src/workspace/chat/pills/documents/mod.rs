//! The Documents pill (`DocumentsTrack.tsx`, `DocumentsOffer.tsx`, `useDocuments.ts`): Notion pages attached to the
//! open Chat. The pill shows only while the Chat has Documents (or its panel is open) and opens the list above the
//! row. Pasting a Notion link into the composer offers to attach it. Every change goes to the Chat's computer as
//! `chat-documents:list`, `:attach`, `:detach` and `:set-note`; `chat-documents:changed` pushes read the list again.

mod list;
mod offer;
pub mod scenes;
pub use list::WIDTH;
#[cfg(test)]
mod tests;

use std::collections::BTreeMap;

use rune::{El, TextEdit, Tx};
use serde_json::{Value, json};

use super::{Panel, Parts, flip, status_pill, toggle};
use crate::app::State;
use crate::icons;
use crate::logic::activity::send_retry::ipc_error_message;
use crate::logic::documents::{Listing, notion_document_url, notion_url_in};
use crate::logic::identity::scopes::computer_of_key;
use crate::theme::Look;
use crate::ui::chip::PillTone;

/// The pill and the popover's field.
pub const PILL: &str = "pills/documents";
pub const URL_FIELD: &str = "pills/documents/url";
pub const PANEL: &str = "pills/documents/panel";
const CHANGED: &str = "chat-documents:changed";
const READ: &str = "pills/documents/read";
const RUN: &str = "pills/documents/run";
const OFFER_CALL: &str = "pills/documents/offer-attach";

/// A pasted Notion link the composer offered to attach.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Offer {
    pub url: String,
    pub busy: bool,
    pub error: Option<String>,
}

/// A Document's note as the host last had it, and what is being typed.
#[derive(Default)]
pub struct Note {
    saved: String,
    pub edit: TextEdit,
}

/// The open Chat's Documents.
#[derive(Default)]
pub struct DocumentsState {
    /// The Chat the list belongs to.
    pub chat: String,
    pub listing: Option<Listing>,
    pub error: Option<String>,
    pub busy: bool,
    seen: u64,
    /// The list closed with no Document left to show a pill for: the prompt takes focus back (`onClosed`).
    pub refocus: bool,
    pub url: TextEdit,
    pub note: TextEdit,
    /// The Notion connector chosen when there are several.
    pub connector: usize,
    pub notes: BTreeMap<String, Note>,
    pub offer: Option<Offer>,
}

fn open_chat(s: &State) -> Option<String> {
    let c = &s.composer;
    c.chat.as_ref().filter(|_| c.new_chat.is_none()).map(|chat| chat.key.clone())
}

/// Whether the Chat takes no changes: an archived one is history.
pub fn read_only(s: &State) -> bool {
    s.model.info.record.as_ref().is_some_and(|chat| crate::workspace::chat::composer::Block::of(chat).is_some())
}

/// Follows the open Chat: reads its Documents when it changed, and again after each `chat-documents:changed` push.
pub fn poll(s: &mut State) -> bool {
    let Some(key) = open_chat(s) else { return false };
    let topic = s.source.topic(CHANGED);
    let held = &s.chat_column.pills.documents;
    if held.chat == key && held.seen == topic {
        return false;
    }
    let docs = &mut s.chat_column.pills.documents;
    if docs.chat != key {
        let previous = std::mem::take(&mut docs.chat);
        *docs = DocumentsState { chat: key.clone(), seen: topic, ..DocumentsState::default() };
        if !previous.is_empty() && s.chat_column.pills.open == Some(Panel::Documents) {
            s.chat_column.pills.open = None;
        }
        read(s, key);
        return true;
    }
    if docs.seen != topic {
        docs.seen = topic;
        read(s, key);
        return true;
    }
    false
}

/// Reads the open Chat's Documents again.
pub fn reread(s: &mut State) {
    if let Some(key) = open_chat(s) {
        read(s, key);
    }
}

fn request(key: &str, extra: Value) -> Value {
    let mut request = json!({ "chatId": key });
    if let (Some(map), Some(extra)) = (request.as_object_mut(), extra.as_object()) {
        map.extend(extra.clone());
    }
    json!([request])
}

fn land(s: &mut State, key: &str, answer: anyhow::Result<Value>, then: impl FnOnce(&mut DocumentsState)) {
    let docs = &mut s.chat_column.pills.documents;
    if docs.chat != key {
        return;
    }
    match answer {
        Ok(raw) => {
            let listing = Listing::decode(&raw);
            docs.notes.retain(|url, _| listing.documents.iter().any(|document| &document.url == url));
            for document in &listing.documents {
                let saved = document.note.clone().unwrap_or_default();
                let note = docs.notes.entry(document.url.clone()).or_default();
                if note.saved != saved {
                    note.edit = TextEdit::new(saved.clone());
                    note.saved = saved;
                }
            }
            docs.connector = docs.connector.min(listing.connectors.len().saturating_sub(1));
            docs.listing = Some(listing);
            docs.error = None;
            then(docs);
        }
        Err(error) => docs.error = Some(ipc_error_message(&error.to_string()).to_owned()),
    }
}

fn read(s: &mut State, key: String) {
    let computer = computer_of_key(&key).to_owned();
    let wanted = key.clone();
    s.settings_request(READ, &computer, "chat-documents:list", request(&key, json!({})), move |s, answer| {
        land(s, &wanted, answer, |_| {});
    });
}

impl State {
    /// One change to the Chat's Documents, answered with the new list. Controls wait while it runs.
    fn documents_run(&mut self, method: &'static str, extra: Value, done: impl FnOnce(&mut DocumentsState) + 'static) {
        let Some(key) = open_chat(self) else { return };
        let docs = &mut self.chat_column.pills.documents;
        docs.busy = true;
        docs.error = None;
        let computer = computer_of_key(&key).to_owned();
        let wanted = key.clone();
        self.settings_request(RUN, &computer, method, request(&key, extra), move |s, answer| {
            let docs = &mut s.chat_column.pills.documents;
            if docs.chat != wanted {
                return;
            }
            docs.busy = false;
            land(s, &wanted, answer, done);
        });
    }

    /// Attach: the typed link, with its note and the chosen connector when there are several.
    pub fn documents_attach(&mut self) {
        let docs = &self.chat_column.pills.documents;
        let Some(listing) = docs.listing.as_ref() else { return };
        let typed = docs.url.text.trim().to_owned();
        let Some(url) = notion_document_url(&typed) else { return };
        if docs.busy || read_only(self) || listing.attach_blocker(&typed).is_some() {
            return;
        }
        let mut extra = json!({ "url": url });
        let note = docs.note.text.trim().to_owned();
        if !note.is_empty() {
            extra["note"] = json!(note);
        }
        if listing.connectors.len() > 1
            && let Some(connector) = listing.connectors.get(docs.connector)
        {
            extra["connectorId"] = json!(connector.id);
        }
        self.documents_run("chat-documents:attach", extra, |docs| {
            docs.url = TextEdit::default();
            docs.note = TextEdit::default();
        });
    }

    pub fn documents_detach(&mut self, url: &str) {
        self.documents_run("chat-documents:detach", json!({ "url": url }), |_| {});
    }

    /// A row's note, saved when it left the field changed.
    pub fn documents_set_note(&mut self, url: &str) {
        let docs = &self.chat_column.pills.documents;
        let Some(note) = docs.notes.get(url) else { return };
        let typed = note.edit.text.trim().to_owned();
        if typed == note.saved.trim() || docs.busy || read_only(self) {
            return;
        }
        self.documents_run("chat-documents:set-note", json!({ "url": url, "note": typed }), |_| {});
    }

    /// A paste into the composer: a Notion link in it is offered as a Document.
    pub fn documents_saw_paste(&mut self, pasted: &str) {
        if open_chat(self).is_none() || read_only(self) {
            return;
        }
        if let Some(url) = notion_url_in(pasted) {
            self.chat_column.pills.documents.offer = Some(Offer { url, busy: false, error: None });
        }
    }

    pub fn documents_offer_attach(&mut self) {
        let Some(key) = open_chat(self) else { return };
        let Some(offer) = self.chat_column.pills.documents.offer.as_mut().filter(|offer| !offer.busy) else { return };
        offer.busy = true;
        offer.error = None;
        let url = offer.url.clone();
        let computer = computer_of_key(&key).to_owned();
        self.settings_request(OFFER_CALL, &computer, "chat-documents:attach", request(&key, json!({ "url": url })), move |s, answer| {
            let docs = &mut s.chat_column.pills.documents;
            if docs.chat != key {
                return;
            }
            match answer {
                Ok(_) => {
                    docs.offer = None;
                    read(s, key);
                }
                Err(error) => {
                    if let Some(offer) = docs.offer.as_mut() {
                        offer.busy = false;
                        offer.error = Some(ipc_error_message(&error.to_string()).to_owned());
                    }
                }
            }
        });
    }

    pub fn documents_offer_dismiss(&mut self) {
        self.chat_column.pills.documents.offer = None;
    }

    /// "Attach Document": opens the list on the link field, with `url` typed in when there is one.
    pub fn documents_open(&mut self, url: Option<&str>, tx: &mut Tx) {
        if open_chat(self).is_none() {
            return;
        }
        if self.chat_column.pills.open != Some(Panel::Documents) {
            flip(self, Panel::Documents);
        }
        if let Some(url) = url {
            self.chat_column.pills.documents.url = TextEdit::new(url);
        }
        tx.focus_when_shown(URL_FIELD, false);
    }

    /// Open Connectors: Settings on the Connectors page.
    pub fn documents_open_connectors(&mut self) {
        self.open_settings(Some(crate::settings::nav::Section::Mcp));
    }
}

/// Whether the Documents pill is drawn.
pub fn pill_shown(s: &State) -> bool {
    shown(s)
}

fn shown(s: &State) -> bool {
    let docs = &s.chat_column.pills.documents;
    s.chat_column.pills.open == Some(Panel::Documents) || docs.listing.as_ref().is_some_and(|listing| listing.count() > 0)
}

/// The paste offer and the pill, for the row's right side: the pill only while the Chat has Documents or its list is
/// open.
pub fn row_parts(s: &State, look: Look) -> Vec<El> {
    if open_chat(s).is_none() {
        return Vec::new();
    }
    let mut parts = Vec::new();
    parts.extend(offer::view(s, look));
    if shown(s) {
        parts.push(pill(s, look));
    }
    parts
}

fn pill(s: &State, look: Look) -> El {
    let count = s.chat_column.pills.documents.listing.as_ref().map_or(0, Listing::count);
    let open = s.chat_column.pills.open == Some(Panel::Documents);
    let label = format!("Documents {count}");
    status_pill(look, PILL, PillTone::Ink, Parts { icon: Some(&icons::FILE_01), ..Parts::default() }, &label)
        .label(format!("Documents, {count} attached"))
        .help("Documents the agent should know about")
        .expanded(open)
        .on_press_tx(|s: &mut State, tx: &mut Tx| {
            toggle(Panel::Documents)(s, tx);
            if s.chat_column.pills.open == Some(Panel::Documents) {
                tx.focus_when_shown(URL_FIELD, false);
            }
        })
}

/// The open list's panel.
pub fn panel(s: &State, look: Look) -> El {
    list::panel(s, look)
}
