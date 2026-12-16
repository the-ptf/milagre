//! CP5d: the approval cards a Chat's agent raises in its own Chat and the steering and Worktree tools behind them,
//! through command:run against this repo's Node daemon on the CP5c Projects.
#![cfg(feature = "chat-fixture")]

use milagre_owner_store::{chat_host::MockProvider, Isolation};
use milagre_profile_owner::{
    accounts::Identities, policy::owner_policy, start_with_fixture, Options,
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

fn script() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/cp5d-differential.cjs")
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

#[test]
fn approval_cards_and_steering_answer_as_node_does() {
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
    claude.state.lock().unwrap().refuse_answers = true;
    codex.state.lock().unwrap().refuse_answers = true;
    claude.state.lock().unwrap().start_results = (1..=5)
        .map(|n| json!({"turnId": format!("turn-{n}"), "steered": false}))
        .collect();
    codex.state.lock().unwrap().start_results =
        vec![json!({"turnId": "turn-3", "steered": false})].into();
    let owner = start_with_fixture(
        &Options {
            data_dir: root.join("profile"),
            app_version: "cp5d-differential".into(),
            chats_home: Some(root.join("chats")),
            worktree_root: Some(root.join("worktrees")),
            cwd: None,
        },
        vec![Box::new(claude.clone()), Box::new(codex.clone())],
        Arc::new(Probe),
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
    for line in BufReader::new(child.stdout.take().unwrap()).lines() {
        let line = line.unwrap();
        if let Some(emitted) = line.strip_prefix("EMIT ") {
            let emitted: Value = serde_json::from_str(emitted).unwrap();
            let provider = if emitted["provider"] == "codex" {
                &codex
            } else {
                &claude
            };
            provider.emit(
                emitted["chatId"].as_str().unwrap(),
                emitted["event"].clone(),
            );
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
    recorded["interrupts"] = json!(
        claude.state.lock().unwrap().interrupts.len()
            + codex.state.lock().unwrap().interrupts.len()
    );
    fs::write(&rust_out, serde_json::to_vec_pretty(&recorded).unwrap()).unwrap();
    if let Some(keep) = std::env::var_os("CP5D_KEEP") {
        let keep = PathBuf::from(keep);
        fs::create_dir_all(&keep).unwrap();
        fs::copy(&node_out, keep.join("node.json")).unwrap();
        fs::copy(&rust_out, keep.join("rust.json")).unwrap();
    }
    let counts = node(&[Path::new("compare"), &node_out, &rust_out]);
    eprintln!("cp5d differential: {counts}");
    let served = recorded["cases"]
        .as_array()
        .unwrap()
        .iter()
        .find(|case| {
            case["result"]["served"]
                .as_array()
                .is_some_and(|list| !list.is_empty())
        })
        .unwrap();
    let contract: Value = serde_json::from_str(include_str!("../src/agent_tools.json")).unwrap();
    assert_eq!(served["result"]["served"], contract["tools"]);
}
