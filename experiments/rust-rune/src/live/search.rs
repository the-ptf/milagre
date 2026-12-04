//! The palette's message search, as main's `messageSearchSource` asks it: `chats:search [query, { scope?, archived,
//! limit: 100 }]` on the open Project's computer, narrowed to that Project or Link for "This Project". It runs on its
//! own connection so a long search holds back no other read.

use serde_json::{Value, json};

use super::calls::Commands;
use crate::data::{DataFuture, MessageHit, MessageSearch, then};
use crate::logic::identity::scopes::unqualify_key;

/// The search's connection.
pub const SEARCH: &str = "search";
/// How many hits main asks for.
pub const LIMIT: usize = 100;

/// Searches the messages on `computer`, in `scope` (a key as this window knows it) or in every Project there.
pub fn search(calls: &dyn Commands, computer: &str, query: &str, scope: Option<&str>, archived: bool) -> DataFuture<MessageSearch> {
    let mut options = json!({ "archived": archived, "limit": LIMIT });
    if let Some(scope) = scope {
        options["scope"] = json!(unqualify_key(scope));
    }
    then(calls.request(SEARCH, computer, "chats:search", json!([query, options])), |answer| Ok(decode(&answer)))
}

fn text(value: &Value) -> String {
    value.as_str().unwrap_or_default().to_owned()
}

fn chars_at(snippet: &str, unit: u64) -> usize {
    let mut seen = 0;
    snippet
        .chars()
        .take_while(|c| {
            seen += c.len_utf16() as u64;
            seen <= unit
        })
        .count()
}

fn hit(item: &Value) -> Option<MessageHit> {
    let scope = item["projectPath"].as_str()?;
    let chat = &item["chat"];
    let id = chat["id"].as_u64()?;
    let snippet = text(&item["snippet"]);
    let highlight = (chars_at(&snippet, item["highlight"][0].as_u64()?), chars_at(&snippet, item["highlight"][1].as_u64()?));
    Some(MessageHit {
        chat: format!("{scope}#{id}"),
        project: text(&item["projectName"]),
        title: text(&chat["title"]),
        archived: chat["archived"].as_bool().unwrap_or_default(),
        last_at: chat["lastAt"].as_f64().map(|at| at as i64),
        message: item["message"]["id"].as_u64()?,
        snippet,
        highlight,
        term: text(&item["term"]),
    })
}

/// `ChatSearchResult` → its hits, and one line per Project it couldn't read (`failedLines`).
pub fn decode(answer: &Value) -> MessageSearch {
    let list = |key: &str| answer[key].as_array().into_iter().flatten();
    MessageSearch {
        hits: list("matches").filter_map(hit).collect(),
        failed: list("failed").map(|item| format!("Couldn't search {}: {}", text(&item["projectName"]), text(&item["error"]))).collect(),
    }
}
