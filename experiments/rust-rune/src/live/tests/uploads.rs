use std::sync::Arc;

use serde_json::json;

use super::fake::Fake;
use crate::data::{Action, ChatId, Delivery, OutgoingImage, OutgoingMessage, PermissionMode, ScopeKey, WorktreeId};
use crate::live::driver::block_on;
use crate::live::uploads::{self, CHUNK_CHARS};
use crate::live::writes::{self, Calls, Context, Style};

struct At;

impl Context for At {
    fn worktree(&self, _scope: &str, _chat: ChatId) -> Option<WorktreeId> {
        Some(3)
    }

    fn checkout(&self, _scope: &str) -> Option<WorktreeId> {
        Some(1)
    }

    fn style(&self) -> Style {
        Style::default()
    }

    fn running(&self, _chat_key: &str) -> bool {
        false
    }

    fn model(&self, _scope: &str, _chat: ChatId) -> (Arc<str>, Arc<str>) {
        ("claude".into(), "".into())
    }

    fn permission(&self) -> PermissionMode {
        PermissionMode::Ask
    }
}

fn message(images: Vec<OutgoingImage>, files: Vec<Arc<str>>) -> OutgoingMessage {
    OutgoingMessage {
        body: "Look".into(),
        files,
        images,
        provider: "claude".into(),
        model: "claude-opus".into(),
        effort: None,
        fast_mode: false,
        ultracode: false,
        permission: PermissionMode::Ask,
        delivery: Delivery::Now,
    }
}

fn pasted(data: &[u8]) -> OutgoingImage {
    OutgoingImage { index: 1, name: "Pasted image 1.png".into(), path: None, bytes: data.len(), data: Some(data.into()) }
}

fn send(fake: &Arc<Fake>, scope: &str, message: OutgoingMessage) -> anyhow::Result<()> {
    let calls: Calls = fake.clone();
    let action = Action::Send { scope: ScopeKey(scope.into()), chat: 7, message };
    block_on(writes::composer(&calls, &At, action)).map(|_| ())
}

#[test]
fn a_pasted_picture_is_uploaded_before_the_message_names_it() {
    let fake = Fake::new();
    fake.answer("attachment:upload", json!({ "file": { "id": "u1", "path": "/data/uploads/u1/Pasted image 1.png" } }));
    send(&fake, "/work/app", message(vec![pasted(b"png")], Vec::new())).unwrap();
    assert_eq!(fake.methods(), ["attachment:upload", "chat:send"]);
    assert_eq!(fake.args("attachment:upload"), json!([{ "projectPath": "/work/app", "name": "Pasted image 1.png", "base64": "cG5n" }]));
    let images = &fake.args("chat:send")[0]["images"];
    assert_eq!(images, &json!([{ "id": "image-1", "name": "Pasted image 1.png", "path": "/data/uploads/u1/Pasted image 1.png" }]));
}

#[test]
fn a_paired_computers_chat_gets_this_computers_files_as_uploads() {
    let dir = std::env::temp_dir().join(format!("rune-uploads-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("notes.md");
    std::fs::write(&file, "hello").unwrap();
    let fake = Fake::new();
    fake.answer("attachment:upload", json!({ "file": { "id": "u2", "path": "/srv/uploads/notes.md" } }));
    let path: Arc<str> = file.to_string_lossy().as_ref().into();
    send(&fake, "box|/srv/api", message(Vec::new(), vec![path])).unwrap();
    let _ = std::fs::remove_dir_all(&dir);
    let (_, computer, _, args) = fake.sent().into_iter().next().unwrap();
    assert_eq!((computer.as_str(), args[0]["name"].as_str()), ("box", Some("notes.md")));
    let request = &fake.args("chat:send")[0];
    assert_eq!(request["files"], json!(["/srv/uploads/notes.md"]));
    assert_eq!(request["prompt"], json!("Look\n\nAttached files:\n/srv/uploads/notes.md"));
}

#[test]
fn this_computers_files_go_by_path_without_an_upload() {
    let fake = Fake::new();
    send(&fake, "/work/app", message(Vec::new(), vec!["/work/app/notes.md".into()])).unwrap();
    assert_eq!(fake.methods(), ["chat:send"]);
    assert!(!uploads::needed("/work/app", &message(Vec::new(), vec!["/work/app/notes.md".into()])));
}

#[test]
fn a_big_picture_goes_in_chunks_of_one_transfer() {
    let fake = Fake::new();
    fake.answer("attachment:upload", json!({ "file": { "id": "u3", "path": "/data/uploads/u3/big.png" } }));
    let bytes = vec![7u8; CHUNK_CHARS];
    send(&fake, "/work/app", message(vec![pasted(&bytes)], Vec::new())).unwrap();
    let chunks: Vec<_> = fake.sent().into_iter().filter(|(_, _, method, _)| method == "attachment:upload").map(|sent| sent.3).collect();
    assert_eq!(chunks.len(), 2);
    assert_eq!(chunks[0][0]["transferId"], chunks[1][0]["transferId"]);
    assert_eq!((chunks[0][0]["offset"].as_u64(), chunks[1][0]["offset"].as_u64()), (Some(0), Some(CHUNK_CHARS as u64 / 4 * 3)));
    assert_eq!(chunks[1][0]["totalBytes"].as_u64(), Some(CHUNK_CHARS as u64));
}

#[test]
fn a_refused_upload_sends_nothing_and_says_so() {
    let fake = Fake::new();
    fake.answer("attachment:upload", json!({ "error": { "status": 413, "message": "Upload quota reached." } }));
    let error = send(&fake, "/work/app", message(vec![pasted(b"png")], Vec::new())).unwrap_err();
    assert_eq!(error.to_string(), "Could not upload attachments: Upload quota reached.");
    assert_eq!(fake.methods(), ["attachment:upload"]);
}
