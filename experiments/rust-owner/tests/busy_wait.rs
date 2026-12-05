//! chat-db.cjs waits up to 2 s for a busy chats.db: a save and a read succeed once another process's brief lock ends.

use std::path::Path;
use std::sync::mpsc;
use std::time::Duration;

use milagre_owner_store::isolation::{Isolation, Policy};
use milagre_owner_store::write::{ProjectStateWriter, SaveOptions};
use milagre_owner_store::{MessageRepository, OwnedProject, ProjectStore};
use rusqlite::Connection;
use serde_json::{json, Value};

fn state(count: i64) -> Value {
    let messages: Vec<Value> = (1..=count)
        .map(|id| json!({ "id": id, "session_id": 1, "role": "user", "body": format!("ask {id}") }))
        .collect();
    json!({
        "next_id": 10,
        "worktrees": { "1": { "id": 1, "path": "/tmp/wt" } },
        "sessions": { "1": { "id": 1, "title": "Busy" } },
        "messages": messages,
    })
}

fn hold_lock(file: &Path, hold: Duration) -> std::thread::JoinHandle<()> {
    let file = file.to_path_buf();
    let (locked, wait) = mpsc::channel();
    let holder = std::thread::spawn(move || {
        let connection = Connection::open(&file).unwrap();
        connection.execute_batch("BEGIN EXCLUSIVE").unwrap();
        locked.send(()).unwrap();
        std::thread::sleep(hold);
        connection.execute_batch("COMMIT").unwrap();
    });
    wait.recv().unwrap();
    holder
}

#[test]
fn a_save_and_a_read_wait_out_another_connections_brief_lock() {
    let base = tempfile::tempdir().unwrap();
    let isolation = Isolation::create(&base.path().join("copies"), &Policy::default()).unwrap();
    let project = isolation.project(Path::new("p")).unwrap();
    std::fs::create_dir_all(&project).unwrap();
    let mut owner = OwnedProject::open(&isolation, &project, None).unwrap();
    owner
        .save_project_state(&state(1), &SaveOptions::default())
        .unwrap();

    let holder = hold_lock(
        &project.join(".milagre/chats.db"),
        Duration::from_millis(300),
    );
    owner
        .save_project_state(&state(2), &SaveOptions::default())
        .unwrap();
    let ids: Vec<Value> = ProjectStore::new(&project)
        .chats()
        .read_messages()
        .unwrap()
        .unwrap()
        .iter()
        .map(|message| message["id"].clone())
        .collect();
    holder.join().unwrap();
    assert_eq!(ids, vec![json!(1), json!(2)]);
}
