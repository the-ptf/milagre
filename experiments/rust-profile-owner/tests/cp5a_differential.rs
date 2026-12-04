//! CP5a: native turn records, Chat titles, turn defaults and checkpoints against this repo's Node daemon on the same
//! throwaway Git Project, then Node reopening the checkpoints the Rust owner wrote.
#![cfg(feature = "chat-fixture")]

use milagre_owner_store::{chat_host::MockProvider, Isolation};
use milagre_profile_owner::{
    accounts::Identities, policy::owner_policy, start_with_title_model, Options, TitleModel,
};
use serde_json::{json, Value};
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    os::unix::net::UnixStream,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::Arc,
};

struct Probe;
impl Identities for Probe {
    fn installed(&self, provider: &str) -> bool {
        matches!(provider, "claude" | "codex")
    }
    fn inspect(&self, _provider: &str, _id: &str) -> Value {
        json!({"state": "ready", "email": "x@example.test"})
    }
}

/// cp5a-differential.cjs `fakeTitle`.
struct Titles;
impl TitleModel for Titles {
    fn reply(
        &self,
        provider: &str,
        _model: Option<&Value>,
        system: &str,
        prompt: &str,
    ) -> Option<String> {
        if prompt.contains("INVALID") {
            return Some("no title here".into());
        }
        let squashed = prompt.split_whitespace().collect::<Vec<_>>().join(" ");
        let squashed = if prompt.ends_with(char::is_whitespace) {
            format!("{squashed} ")
        } else {
            squashed
        };
        let units: Vec<u16> = squashed.encode_utf16().collect();
        let tail = String::from_utf16_lossy(&units[units.len().saturating_sub(30)..]);
        Some(json!({ "title": format!("{provider} {}: {}", system.encode_utf16().count(), tail.trim()) }).to_string())
    }
}

fn script() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/cp5a-differential.cjs")
}

fn node(args: &[&Path]) -> String {
    let output = Command::new("node")
        .arg(script())
        .args(args)
        .env_remove("ELECTRON_RUN_AS_NODE")
        .env_remove("MILAGRE_DATA_DIR")
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "node {:?}: {}{}",
        args,
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout).unwrap()
}

fn copy_tree(from: &Path, to: &Path) {
    assert!(Command::new("cp")
        .arg("-Rp")
        .arg(from)
        .arg(to)
        .status()
        .unwrap()
        .success());
}

fn stop(socket: &Path) {
    let mut stream = UnixStream::connect(socket).unwrap();
    writeln!(
        stream,
        "{}",
        json!({"v":1,"id":1,"method":"daemon:stop","args":[]})
    )
    .unwrap();
    let mut reader = BufReader::new(stream);
    loop {
        let mut line = String::new();
        assert!(reader.read_line(&mut line).unwrap() > 0);
        let value: Value = serde_json::from_str(&line).unwrap();
        if value.get("id") == Some(&json!(1)) {
            assert_eq!(value["result"], json!({"stopping": true}));
            return;
        }
    }
}

fn started(provider: &MockProvider, results: impl Fn(usize) -> Value) {
    let mut state = provider.state.lock().unwrap();
    state.start_results = (1..=20).map(results).collect();
}

fn turns(provider: &MockProvider) -> Value {
    let state = provider.state.lock().unwrap();
    Value::Array(
        state
            .turns
            .iter()
            .map(|turn| {
                json!({
                    "prompt": turn["prompt"],
                    "model": turn["model"],
                    "compactWindow": turn.get("compactWindow").cloned().unwrap_or(Value::Null),
                    "replies": turn.get("replies").cloned().unwrap_or(Value::Null),
                })
            })
            .collect(),
    )
}

#[test]
fn checkpoints_titles_and_turn_records_match_node_and_node_reopens_them() {
    let temp = tempfile::tempdir().unwrap();
    let base = fs::canonicalize(temp.path()).unwrap();
    let root = base.join("copy");
    Isolation::create(&root, &owner_policy()).unwrap();
    node(&[Path::new("setup"), &root]);
    fs::create_dir(base.join("git-home")).unwrap();
    std::env::set_var("HOME", base.join("git-home"));
    std::env::set_var("GIT_CONFIG_NOSYSTEM", "1");
    let seed = base.join("seed");
    copy_tree(&root, &seed);

    let node_out = base.join("node.json");
    node(&[Path::new("node"), &root, &node_out]);

    fs::remove_dir_all(&root).unwrap();
    copy_tree(&seed, &root);
    let claude = MockProvider::new("claude");
    let codex = MockProvider::new("codex");
    started(
        &claude,
        |n| json!({"turnId": format!("turn-c{n}"), "steered": false, "promptId": format!("prompt-c{n}")}),
    );
    started(
        &codex,
        |n| json!({"turnId": format!("turn-x{n}"), "steered": false}),
    );
    let owner = start_with_title_model(
        &Options {
            data_dir: root.join("profile"),
            app_version: "cp5a-differential".into(),
            chats_home: Some(root.join("chats")),
            worktree_root: Some(root.join("worktrees")),
            cwd: None,
        },
        vec![Box::new(claude.clone()), Box::new(codex.clone())],
        Arc::new(Probe),
        Arc::new(Titles),
    )
    .unwrap();
    let rust_out = base.join("rust.json");
    let mut child = Command::new("node")
        .arg(script())
        .arg("client")
        .arg(&root)
        .arg(&rust_out)
        .env_remove("ELECTRON_RUN_AS_NODE")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    let mut ended = std::collections::HashMap::new();
    for line in BufReader::new(child.stdout.take().unwrap()).lines() {
        let line = line.unwrap();
        if let Some(emitted) = line.strip_prefix("EMIT ") {
            let emitted: Value = serde_json::from_str(emitted).unwrap();
            let provider = if emitted["provider"] == "codex" {
                &codex
            } else {
                &claude
            };
            let chat = emitted["chatId"].as_str().unwrap();
            // As the Node side waits for a live session: a turn starts once its start capture finished.
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
            while provider.current(chat).is_none()
                || provider.current(chat) == ended.get(chat).copied()
            {
                assert!(
                    std::time::Instant::now() < deadline,
                    "no running agent turn for {chat}"
                );
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
            provider.emit(chat, emitted["event"].clone());
            if emitted["event"]["type"].as_str().is_some_and(|kind| {
                matches!(kind, "turn-completed" | "turn-failed" | "turn-cancelled")
            }) {
                ended.insert(chat.to_string(), provider.current(chat).unwrap());
            }
            writeln!(input, "OK").unwrap();
        } else if line == "DONE" {
            break;
        }
    }
    drop(input);
    assert!(child.wait().unwrap().success());
    stop(owner.server.socket_path());
    owner.finish().unwrap();

    let mut recorded: Value = serde_json::from_slice(&fs::read(&rust_out).unwrap()).unwrap();
    recorded["turns"] = json!({ "claude": turns(&claude), "codex": turns(&codex) });
    fs::write(&rust_out, serde_json::to_vec_pretty(&recorded).unwrap()).unwrap();
    let counts = node(&[Path::new("compare"), &node_out, &rust_out]);
    eprintln!("cp5a differential: {counts}");

    let reopened = base.join("rollback.json");
    node(&[Path::new("rollback"), &root, &reopened]);
    let reopened: Value = serde_json::from_slice(&fs::read(&reopened).unwrap()).unwrap();
    let cases = recorded["cases"].as_array().unwrap();
    let last_list = cases
        .iter()
        .rev()
        .find(|case| case["method"] == "checkpoint:list")
        .unwrap();
    let last_preview = cases.last().unwrap();
    let last_state = cases
        .iter()
        .rev()
        .find_map(|case| case.get("state"))
        .unwrap();
    let sessions = &last_state["sessions"];
    assert!(sessions["3"]["generatedTitle"]
        .as_str()
        .is_some_and(|title| title.starts_with("claude ")));
    assert!(
        sessions["4"].get("generatedTitle").is_none()
            && sessions["4"].get("titlePending").is_none()
    );
    assert!(sessions["6"]["generatedTitle"].is_string());
    let natives: Vec<&Value> = last_state["messages"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|message| message.get("native"))
        .collect();
    assert!(natives.contains(&&json!({"provider": "claude", "prompt": "prompt-c1"})));
    assert!(natives.contains(&&json!({"provider": "codex", "turn": "turn-x1"})));
    assert!(last_state["messages"]
        .as_array()
        .unwrap()
        .iter()
        .any(|message| message["context"]["kind"] == "checkpoint-restore"));
    let restored: Vec<i64> = cases
        .iter()
        .filter(|case| case["method"] == "checkpoint:restore")
        .filter_map(|case| case["result"]["restored"].as_i64())
        .collect();
    assert_eq!(restored, [3, 0, 3, 5]);
    assert_eq!(last_list["result"].as_array().unwrap().len(), 7);
    assert_eq!(reopened["list"], last_list["result"]);
    assert_eq!(
        reopened["preview"]["files"],
        last_preview["result"]["files"]
    );
    assert_eq!(reopened["state"]["sessions"], last_state["sessions"]);
    assert_eq!(reopened["state"]["messages"], last_state["messages"]);
}
