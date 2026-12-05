//! `agent:models` on the profile owner against Node's account-routing model cache, both over the same stand-in
//! CLIs and launch file: every provider's list, read twice so the kept lists answer the second time.
#![cfg(feature = "real-providers")]

mod support;

use serde_json::{json, Value};
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    os::unix::{fs::PermissionsExt, net::UnixStream},
    path::{Path, PathBuf},
    process::Command,
};
use support::{fake_acp, fake_codex, fake_opencode, fake_pi, repo, Layout, Running};

const VERSION: &str = "cp4c-qualification";

fn node() -> PathBuf {
    let output = Command::new("/usr/bin/which").arg("node").output().unwrap();
    PathBuf::from(String::from_utf8(output.stdout).unwrap().trim())
        .canonicalize()
        .unwrap()
}

fn fake_claude(dir: &Path, logged_in: bool) -> PathBuf {
    let program = dir.join(if logged_in {
        "claude"
    } else {
        "claude-signed-out"
    });
    let fake = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/fake-claude-models.cjs");
    fs::write(
        &program,
        format!(
            "#!/bin/sh\nexport FAKE_LOGGED_IN={}\nexec '{}' '{}' \"$@\"\n",
            u8::from(logged_in),
            node().display(),
            fake.display()
        ),
    )
    .unwrap();
    fs::set_permissions(&program, fs::Permissions::from_mode(0o700)).unwrap();
    program
}

fn call(socket: &Path, method: &str, args: Value) -> Value {
    let mut stream = UnixStream::connect(socket).unwrap();
    writeln!(
        stream,
        "{}",
        json!({"v": 1, "id": 1, "method": method, "args": args})
    )
    .unwrap();
    let mut line = String::new();
    BufReader::new(stream).read_line(&mut line).unwrap();
    serde_json::from_str(&line).unwrap()
}

/// Both sides' answers once temporary folders are the same.
fn normalized(value: &Value, tools: &Path) -> String {
    value
        .to_string()
        .replace(&tools.display().to_string(), "<tools>")
}

fn differential(logged_in: bool, signed_in_antigravity: bool) {
    let temp = tempfile::tempdir().unwrap();
    let base = fs::canonicalize(temp.path()).unwrap();
    let layout = Layout::create(&base.join("copy"));
    let tools = base.join("tools");
    let [home, claude_home, codex_home, pi_profile, gemini, grok] = [
        "home",
        "claude-home",
        "codex-home",
        "pi-profile",
        "gemini",
        "grok-home",
    ]
    .map(|name| tools.join(name));
    for dir in [
        &home,
        &claude_home,
        &codex_home,
        &pi_profile,
        &gemini,
        &grok,
    ] {
        fs::create_dir_all(dir).unwrap();
    }
    if signed_in_antigravity {
        fs::create_dir_all(gemini.join("antigravity-acp")).unwrap();
        fs::write(gemini.join("antigravity-acp/acp_token.json"), "{}").unwrap();
    }
    let entry = |program: PathBuf, account: Option<&Path>| {
        let mut entry =
            json!({"program": program, "home": home, "path": "/usr/bin:/bin", "user": "models"});
        if let Some(account) = account {
            entry["configDirectory"] = json!(account);
        }
        entry
    };
    let launch = tools.join("launch.json");
    fs::write(
        &launch,
        json!({
            "skillsDirectory": repo().join("packages/core/src/bundled-skills"),
            "claude": entry(fake_claude(&tools, logged_in), Some(&claude_home)),
            "codex": entry(fake_codex(&tools, "reply"), Some(&codex_home)),
            "opencode": entry(fake_opencode(&tools), None),
            "pi": entry(fake_pi(&tools), Some(&pi_profile)),
            "antigravity": entry(fake_acp(&tools, "antigravity"), Some(&gemini)),
            "kiro": entry(fake_acp(&tools, "kiro"), None),
            "grok": entry(fake_acp(&tools, "grok"), Some(&grok)),
        })
        .to_string(),
    )
    .unwrap();

    let owner = Running::owner(
        &layout,
        &["--provider-launch", launch.to_str().unwrap()],
        &[],
    );
    let socket = owner.socket.clone();
    let methods = call(&socket, "daemon:status", json!([]));
    assert!(methods.to_string().contains("agent:models"), "{methods}");
    let rust = json!([
        call(&socket, "agent:models", json!([]))["result"],
        call(&socket, "agent:models", json!([null]))["result"],
    ]);
    assert!(owner.stop().success());
    assert!(gemini.join("antigravity-acp").is_dir());
    assert_eq!(
        fs::read_link(grok.join("auth.json")).unwrap(),
        home.join(".grok/auth.json")
    );
    let hooks = fs::read_to_string(grok.join("hooks/milagre.json")).unwrap();
    assert!(hooks.contains("grok-gate"), "{hooks}");

    let output = Command::new(node())
        .env_remove("ELECTRON_RUN_AS_NODE")
        .arg(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/agent-models-node.cjs"))
        .arg(&launch)
        .arg(VERSION)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let node: Value = serde_json::from_slice(&output.stdout).unwrap();

    assert_eq!(normalized(&rust, &tools), normalized(&node, &tools));
    assert_eq!(rust[0]["claude"].is_null(), !logged_in, "{rust:#}");
    for provider in ["codex", "antigravity", "kiro", "grok"] {
        assert!(
            rust[0][provider]
                .as_array()
                .is_some_and(|list| !list.is_empty()),
            "{provider}: {rust:#}"
        );
    }
}

#[test]
fn every_provider_lists_what_node_lists() {
    differential(true, true);
}

#[test]
fn a_signed_out_claude_and_an_unsigned_antigravity_list_what_node_lists() {
    differential(false, false);
}
