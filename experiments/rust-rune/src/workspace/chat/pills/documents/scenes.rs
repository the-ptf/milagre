//! `--scene pills-documents*`: the Documents pill and its list on the fixture's open Chat.

use serde_json::json;

use super::{poll, reread};
use crate::app::State;
use crate::workspace::chat::pills::Panel;

const PAGES: [(&str, &str); 2] = [
    ("https://www.notion.so/Journal-sync-plan-0f3a9c1d7e2b4a65", "Read first: the retry rules are in the second table."),
    ("https://atlas.notion.site/Release-checklist-5d1b8e0c2f4a4791", ""),
];

fn attached(s: &mut State) {
    s.composer.running = false;
    s.chat_column.chat = s.model.chat.key.clone();
    poll(s);
    let chat = s.chat_column.pills.documents.chat.clone();
    for (url, note) in PAGES {
        let _ = s.settings_call("local", "chat-documents:attach", json!([{ "chatId": chat, "url": url, "note": note }]));
    }
    reread(s);
}

/// The pill with two Documents, closed.
pub fn pill(s: &mut State) {
    attached(s);
}

/// The list open on them.
pub fn list(s: &mut State) {
    attached(s);
    s.chat_column.pills.open = Some(Panel::Documents);
}

/// A Notion link pasted into the composer, offered.
pub fn offer(s: &mut State) {
    s.composer.running = false;
    s.chat_column.chat = s.model.chat.key.clone();
    poll(s);
    s.documents_saw_paste("see https://www.notion.so/Billing-migration-9a7c3e5b1d2f4086 for the plan");
}
