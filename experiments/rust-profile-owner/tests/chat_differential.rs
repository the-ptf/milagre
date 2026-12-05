//! CP4b: the Chat lifecycle and account commands against this repo's Node daemon on the same throwaway profile,
//! then Node reopening what the Rust owner wrote.
#![cfg(feature = "chat-fixture")]

use milagre_owner_store::{chat_host::MockProvider, Isolation};
use milagre_profile_owner::{
    accounts::Identities, policy::owner_policy, reconcile, shift_clock, start_with_fixture, Options,
};
use serde_json::{json, Value};
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    os::unix::net::UnixStream,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Duration,
};

struct Probe;
impl Identities for Probe {
    fn installed(&self, provider: &str) -> bool {
        provider == "claude"
    }
    fn inspect(&self, _provider: &str, id: &str) -> Value {
        let state = if id.starts_with("bbbb") {
            "signed-out"
        } else {
            "ready"
        };
        json!({"state": state, "email": format!("{id}@example.test")})
    }
}

fn script() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/chat-differential.cjs")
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
    let status = Command::new("cp")
        .arg("-Rp")
        .arg(from)
        .arg(to)
        .status()
        .unwrap();
    assert!(status.success());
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

#[test]
fn lifecycle_and_accounts_match_node_and_node_reopens_the_profile() {
    let temp = tempfile::tempdir().unwrap();
    let base = fs::canonicalize(temp.path()).unwrap();
    let root = base.join("copy");
    Isolation::create(&root, &owner_policy()).unwrap();
    node(&[Path::new("setup"), &root]);
    let seed = base.join("seed");
    copy_tree(&root, &seed);

    let node_out = base.join("node.json");
    node(&[Path::new("node"), &root, &node_out]);

    fs::remove_dir_all(&root).unwrap();
    copy_tree(&seed, &root);
    let claude = MockProvider::new("claude");
    let owner = start_with_fixture(
        &Options {
            data_dir: root.join("profile"),
            app_version: "cp4b-differential".into(),
            chats_home: Some(root.join("chats")),
            worktree_root: Some(root.join("worktrees")),
            cwd: None,
        },
        vec![Box::new(claude.clone())],
        Arc::new(Probe),
    )
    .unwrap();
    let done = Arc::new(AtomicBool::new(false));
    let canceller = {
        let claude = claude.clone();
        let done = done.clone();
        std::thread::spawn(move || {
            let mut seen = 0;
            while !done.load(Ordering::Relaxed) {
                let chats: Vec<String> = claude.state.lock().unwrap().interrupts[seen..].to_vec();
                seen += chats.len();
                for chat in chats {
                    claude.emit(&chat, json!({"type": "turn-cancelled"}));
                }
                std::thread::sleep(Duration::from_millis(10));
            }
        })
    };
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
            let chat = emitted["chatId"].as_str().unwrap();
            let deadline = std::time::Instant::now() + Duration::from_secs(10);
            while claude.current(chat).is_none() || claude.current(chat) == ended.get(chat).copied()
            {
                if std::time::Instant::now() > deadline {
                    let started: Vec<Value> = claude
                        .state
                        .lock()
                        .unwrap()
                        .turns
                        .iter()
                        .map(|t| json!([t["chatId"], t["prompt"]]))
                        .collect();
                    panic!("no running turn for {chat}: {started:?}");
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            if matches!(
                emitted["event"]["type"].as_str(),
                Some("turn-completed" | "turn-failed" | "turn-cancelled")
            ) {
                ended.insert(chat.to_string(), claude.current(chat).unwrap());
            }
            claude.emit(chat, emitted["event"].clone());
            writeln!(input, "OK").unwrap();
        } else if let Some(ms) = line.strip_prefix("CLOCK ") {
            shift_clock(ms.parse().unwrap());
            writeln!(input, "OK").unwrap();
        } else if line == "DONE" {
            break;
        }
    }
    drop(input);
    assert!(child.wait().unwrap().success());
    shift_clock(0);
    done.store(true, Ordering::Relaxed);
    canceller.join().unwrap();
    let closed = claude.state.lock().unwrap().closed.clone();
    assert!(
        closed.iter().any(|chat| chat.ends_with("#1")),
        "reload closed no agent session: {closed:?}"
    );
    assert!(
        closed.iter().any(|chat| chat.ends_with("#2")),
        "stopping the subagent's session closed nothing: {closed:?}"
    );
    stop(owner.server.socket_path());
    owner.finish().unwrap();

    let counts = node(&[Path::new("compare"), &node_out, &rust_out]);
    eprintln!("chat differential: {counts}");

    let reopened = base.join("rollback.json");
    let written: Value =
        serde_json::from_slice(&fs::read(root.join("profile/accounts/accounts.json")).unwrap())
            .unwrap();
    node(&[Path::new("rollback"), &root, &reopened]);
    let reopened: Value = serde_json::from_slice(&fs::read(&reopened).unwrap()).unwrap();
    let rust: Value = serde_json::from_slice(&fs::read(&rust_out).unwrap()).unwrap();
    let last = rust
        .as_array()
        .unwrap()
        .iter()
        .rev()
        .find_map(|case| case.get("state"))
        .unwrap();
    let last = reconcile::mark_disconnected_subagents(last.clone(), |_| false);
    assert_eq!(reopened["accounts"], written);
    assert_eq!(reopened["state"]["sessions"], last["sessions"]);
    assert_eq!(reopened["state"]["messages"], last["messages"]);
}
