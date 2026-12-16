//! The messages one opening of the palette searches, read once from the sidebar's Projects: the fallback rows
//! under the commands (the open Project's Chats) and message mode (`chats:search-all`, here or everywhere).

use std::collections::HashMap;

use super::Filters;
use super::commands::{Action, Glyph, Item};
use super::search::{Searchable, message_items, search_messages};
use crate::app::State;
use crate::data::{PageRequest, Polled, poll_once};
use crate::logic::identity::scopes::is_link_scope_key;

/// How many hits message mode lists (`limit: 100`).
pub const HIT_LIMIT: usize = 100;
const READ: PageRequest = PageRequest { before: None, turns: 10_000, limit: 100_000 };

/// `MESSAGE_SEARCH_COPY`.
pub mod copy {
    pub const HERE: &str = "This Project";
    pub const HERE_LINK: &str = "This Link";
    pub const ALL: &str = "All Projects";
    pub const ARCHIVED: &str = "Include archived";
    pub const ARCHIVED_BADGE: &str = "Archived";
    pub const PLACEHOLDER: &str = "Search messages…";
    pub const TOO_SHORT: &str = "Type two or more letters to search messages.";

    pub fn none(query: &str) -> String {
        format!("No messages match “{query}”")
    }
}

/// A Chat as a hit names it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ChatInfo {
    pub title: String,
    pub project: String,
    pub age: String,
    pub archived: bool,
    pub scope: String,
}

/// The searchable messages and the Chats they belong to.
#[derive(Clone, Debug, Default)]
pub struct Corpus {
    pub messages: Vec<Searchable>,
    pub chats: HashMap<String, ChatInfo>,
    /// The open Chat's Project or Link.
    pub current: Option<String>,
}

impl Corpus {
    /// Reads every Chat of the sidebar's Projects. A source that can't answer at once leaves its Chats out.
    pub fn read(s: &State) -> Corpus {
        let mut corpus = Corpus {
            current: s.open.as_deref().and_then(|key| key.rsplit_once('#')).map(|(scope, _)| scope.to_string()),
            ..Corpus::default()
        };
        for data in &s.sidebar.data.scopes {
            let scope = data.project.scope();
            for chat in data.state.sessions.values() {
                let key = format!("{}#{}", scope.0, chat.id);
                let row = s.sidebar.row(&key);
                let title = row
                    .map(|row| row.title.clone())
                    .or_else(|| chat.title.as_deref().or(chat.generated_title.as_deref()).map(str::to_string))
                    .unwrap_or_else(|| "New Chat".into());
                corpus.chats.insert(
                    key.clone(),
                    ChatInfo {
                        title,
                        project: data.project.name.to_string(),
                        age: row.map(|row| row.age.clone()).unwrap_or_default(),
                        archived: chat.archived,
                        scope: scope.0.to_string(),
                    },
                );
                if let Polled::Ready(Ok(page)) = poll_once(s.source.chat_messages(scope.clone(), chat.id, READ)) {
                    corpus.messages.extend(
                        page.messages.into_iter().filter(|message| !message.body.trim().is_empty()).map(|message| Searchable {
                            id: message.id,
                            chat: key.clone(),
                            body: message.body.to_string(),
                        }),
                    );
                }
            }
        }
        corpus
    }

    /// "This Project" or "This Link".
    pub fn here_label(&self) -> &'static str {
        if self.current.as_deref().is_some_and(is_link_scope_key) { copy::HERE_LINK } else { copy::HERE }
    }

    fn within(&self, keep: impl Fn(&ChatInfo) -> bool) -> Vec<Searchable> {
        self.messages.iter().filter(|message| self.chats.get(&message.chat).is_some_and(&keep)).cloned().collect()
    }

    /// The fallback rows when no command matches: messages of the open Project's Chats.
    pub fn fallback(&self, query: &str) -> Vec<Item> {
        let current = self.current.as_deref();
        let messages = self.within(|chat| !chat.archived && Some(chat.scope.as_str()) == current);
        message_items(&search_messages(&messages, query, 200), |key| self.chats.get(key).map(|chat| chat.title.clone()))
    }

    /// Message mode's rows: each names its Chat (and its Project when the search covers every one), its age, and
    /// marks an archived Chat.
    pub fn hits(&self, query: &str, filters: Filters) -> Vec<Item> {
        if query.trim().chars().count() < 2 {
            return Vec::new();
        }
        let current = self.current.as_deref();
        let messages = self.within(|chat| (filters.archived || !chat.archived) && (!filters.here || Some(chat.scope.as_str()) == current));
        search_messages(&messages, query, HIT_LIMIT)
            .into_iter()
            .filter_map(|hit| {
                let chat = self.chats.get(&hit.chat)?;
                let project = if filters.here { "" } else { chat.project.as_str() };
                let detail =
                    [chat.title.as_str(), project, chat.age.as_str()].into_iter().filter(|part| !part.is_empty()).collect::<Vec<_>>();
                let mut item = Item::new(
                    format!("hit:{}#{}", chat.scope, hit.id),
                    hit.snippet.clone(),
                    "Messages",
                    Glyph::Message,
                    Action::Message(hit.chat.clone(), hit.term.clone()),
                )
                .detail(detail.join(" · "));
                item.highlight = Some(hit.highlight);
                item.badge = chat.archived.then(|| copy::ARCHIVED_BADGE.to_string());
                Some(item)
            })
            .collect()
    }
}
