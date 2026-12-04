//! The Browser panel's pages, published to the host as main's `createBrowserPanelPages` does, so agents, the phone
//! and paired computers can reach them:
//!
//! - `browser:panel-pages [request]`: this computer's Chats' pages with the panel's DevTools endpoint, or
//!   `{ pages: [] }` when none.
//! - `computers:browser-pages [{ port, prefix, pages: [{ id, chatKey, title, url }] }]`: pages of other computers'
//!   Chats, which the host offers to those computers. A failure there doesn't stop the local publication.
//! - `computers:browser-proxy [computerId]` → `{ port }`: the local SOCKS port reaching a paired computer, for the
//!   session a remote Chat's pages load in.
//!
//! The last publication goes out again whenever the window reconnects (main's `runtime:connection` republish).

use std::sync::{Mutex, PoisonError};

use serde_json::{Value, json};

use super::calls::{Commands, WRITES};
use crate::data::{DataFuture, LOCAL, then};
use crate::logic::identity::scopes::computer_of_key;

static LAST: Mutex<Option<Value>> = Mutex::new(None);

/// The two requests a publication (`cdp::publication`) goes out as: `browser:panel-pages`, then
/// `computers:browser-pages`.
pub fn requests(publication: &Value) -> [(&'static str, Value); 2] {
    let pages = publication["pages"].as_array().map(Vec::as_slice).unwrap_or_default();
    let (local, remote): (Vec<&Value>, Vec<&Value>) =
        pages.iter().partition(|page| computer_of_key(page["chatId"].as_str().unwrap_or_default()) == LOCAL);
    let panel = if local.is_empty() {
        json!({ "pages": [] })
    } else {
        let mut request = publication.clone();
        request["pages"] = Value::Array(local.into_iter().cloned().collect());
        request
    };
    let mut others = json!({
        "pages": remote
            .iter()
            .map(|page| json!({ "id": page["id"], "chatKey": page["chatId"], "title": page["title"], "url": page["url"] }))
            .collect::<Vec<Value>>(),
    });
    for field in ["port", "prefix"] {
        if let Some(value) = publication.get(field) {
            others[field] = value.clone();
        }
    }
    [("browser:panel-pages", json!([panel])), ("computers:browser-pages", json!([others]))]
}

/// Sends `publication` to the host and keeps it for the next reconnect.
pub fn publish(calls: &dyn Commands, publication: &Value) {
    *LAST.lock().unwrap_or_else(PoisonError::into_inner) = Some(publication.clone());
    send(calls, publication);
}

fn send(calls: &dyn Commands, publication: &Value) {
    for (method, args) in requests(publication) {
        drop(calls.send(WRITES, LOCAL, method, args));
    }
}

/// The requests of the last publication, to send again after the window reconnected.
pub fn last() -> Option<[(&'static str, Value); 2]> {
    LAST.lock().unwrap_or_else(PoisonError::into_inner).as_ref().map(requests)
}

/// The local port that reaches `computer`'s pages.
pub fn proxy(calls: &dyn Commands, computer: &str) -> DataFuture<u16> {
    let answer = calls.request(WRITES, LOCAL, "computers:browser-proxy", json!([computer]));
    let computer = computer.to_owned();
    then(answer, move |answer| {
        answer["port"]
            .as_u64()
            .and_then(|port| u16::try_from(port).ok())
            .ok_or_else(|| anyhow::anyhow!("Milagre's host opened no route to {computer}"))
    })
}
