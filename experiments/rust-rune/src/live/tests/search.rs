use serde_json::json;

use super::fake::Fake;
use crate::data::{MessageHit, Polled, poll_once};
use crate::live::search::{self, SEARCH};

#[test]
fn this_project_s_search_goes_to_its_computer_with_the_key_that_computer_knows() {
    let fake = Fake::new();
    let _ = poll_once(search::search(fake.as_ref(), "box-1", "relay", Some("box-1|/srv/api"), true));
    let _ = poll_once(search::search(fake.as_ref(), "local", "relay", None, false));
    let sent = fake.sent();
    assert_eq!(
        (sent[0].0.as_str(), sent[0].1.as_str(), sent[0].2.as_str()),
        (SEARCH, "box-1", "chats:search"),
        "a search holds back no other read"
    );
    assert_eq!(sent[0].3, json!(["relay", { "archived": true, "limit": 100, "scope": "/srv/api" }]));
    assert_eq!(sent[1].3, json!(["relay", { "archived": false, "limit": 100 }]));
}

#[test]
fn hits_name_their_chat_and_highlight_characters_not_utf16_units() {
    let fake = Fake::new();
    fake.answer(
        "chats:search",
        json!({
            "matches": [{
                "projectPath": "box-1|/srv/api",
                "projectName": "api",
                "chat": { "id": 7, "title": "Relay deploys", "archived": true, "lastAt": 1_700_000_000_000_i64 },
                "message": { "id": 42, "session_id": 7 },
                "score": 3,
                "snippet": "🚀 relay deploys",
                "highlight": [3, 8],
                "term": "relay",
            }],
            "failed": [{ "projectPath": "/gone", "projectName": "gone", "error": "Open the Project first." }],
            "searched": 2,
        }),
    );
    let Polled::Ready(found) = poll_once(search::search(fake.as_ref(), "box-1", "relay", None, false)) else { panic!("pending") };
    let found = found.unwrap();
    assert_eq!(
        found.hits,
        [MessageHit {
            chat: "box-1|/srv/api#7".into(),
            project: "api".into(),
            title: "Relay deploys".into(),
            archived: true,
            last_at: Some(1_700_000_000_000),
            message: 42,
            snippet: "🚀 relay deploys".into(),
            highlight: (2, 7),
            term: "relay".into(),
        }]
    );
    assert_eq!(found.failed, ["Couldn't search gone: Open the Project first."]);
}
