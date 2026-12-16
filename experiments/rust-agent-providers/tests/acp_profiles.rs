//! The Antigravity and Grok profiles against Node's `prepareAntigravityProfile` and `prepareGrokProfile` on the same
//! temporary homes, and Grok's hook decisions against the gate script Node writes.
use milagre_agent_providers::acp::profiles::{
    grok_gate, prepare_antigravity_profile, prepare_grok_profile,
};
use serde_json::{json, Value};
use std::{
    fs,
    io::Write,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

fn core() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../packages/core/src")
}

fn node() -> PathBuf {
    let path = std::env::var_os("PATH").unwrap_or_default();
    std::env::split_paths(&path)
        .map(|dir| dir.join("node"))
        .find(|file| file.is_file())
        .expect("node must be installed to run the profile test")
}

fn run_node(script: &str) {
    let output = Command::new(node())
        .env_remove("ELECTRON_RUN_AS_NODE")
        .arg("-e")
        .arg(script)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
}

/// Every entry under `dir`: its kind, mode and link target, with `base` written as `<base>`.
fn tree(dir: &Path, base: &Path) -> Vec<Value> {
    let mut entries = Vec::new();
    let mut pending = vec![dir.to_path_buf()];
    while let Some(folder) = pending.pop() {
        for entry in fs::read_dir(&folder).unwrap() {
            let path = entry.unwrap().path();
            let meta = fs::symlink_metadata(&path).unwrap();
            let name = path.strip_prefix(dir).unwrap().display().to_string();
            let entry = if meta.file_type().is_symlink() {
                let target = fs::read_link(&path).unwrap().display().to_string();
                json!({"name": name, "link": target.replace(&base.display().to_string(), "<base>")})
            } else {
                if meta.is_dir() {
                    pending.push(path.clone());
                }
                json!({"name": name, "dir": meta.is_dir(), "mode": meta.permissions().mode() & 0o777})
            };
            entries.push(entry);
        }
    }
    entries.sort_by_key(|entry| entry["name"].as_str().unwrap().to_owned());
    entries
}

#[test]
fn antigravity_profiles_match_node() {
    let temp = tempfile::tempdir().unwrap();
    let base = fs::canonicalize(temp.path()).unwrap();
    let home = base.join("home");
    fs::create_dir_all(home.join(".gemini/config/skills")).unwrap();
    let [node_dir, rust_dir] = ["node", "rust"].map(|name| base.join(name));
    for dir in [&node_dir, &rust_dir] {
        fs::create_dir_all(dir.join("antigravity-cli")).unwrap();
        fs::write(dir.join("antigravity-cli/skills"), "mine").unwrap();
    }
    let script = format!(
        "const {{ prepareAntigravityProfile }} = require({account:?});\n\
         prepareAntigravityProfile({dir:?}, {{ home: {home:?} }});\n\
         prepareAntigravityProfile({dir:?}, {{ home: {home:?} }});\n",
        account = core().join("antigravity-account.cjs").display().to_string(),
        dir = node_dir.display().to_string(),
        home = home.display().to_string(),
    );
    run_node(&script);
    prepare_antigravity_profile(&rust_dir, &home).unwrap();
    prepare_antigravity_profile(&rust_dir, &home).unwrap();
    let rust = tree(&rust_dir, &base);
    assert_eq!(rust, tree(&node_dir, &base));
    assert!(rust.iter().any(|entry| entry["name"] == "config/skills"
        && entry["link"] == "<base>/home/.gemini/config/skills"));

    let bare = base.join("bare");
    prepare_antigravity_profile(&bare, &base.join("nobody")).unwrap();
    assert_eq!(
        tree(&bare, &base),
        [json!({"name": "antigravity-acp", "dir": true, "mode": 0o700})]
    );
}

fn hooks(profile: &Path) -> Value {
    let text = fs::read_to_string(profile.join("hooks/milagre.json")).unwrap();
    assert!(text.ends_with("}\n"));
    serde_json::from_str(&text).unwrap()
}

#[test]
fn grok_profiles_match_node_and_the_gate_decides_like_nodes() {
    let temp = tempfile::tempdir().unwrap();
    let base = fs::canonicalize(temp.path()).unwrap();
    let user = base.join("user-grok");
    let [node_profile, rust_profile] = ["node", "rust"].map(|name| base.join(name));
    for profile in [&node_profile, &rust_profile] {
        fs::create_dir_all(profile).unwrap();
        std::os::unix::fs::symlink(base.join("elsewhere/auth.json"), profile.join("auth.json"))
            .unwrap();
    }
    let script = format!(
        "const {{ prepareGrokProfile }} = require({grok:?});\n\
         const env = {{ GROK_HOME: {user:?} }};\n\
         prepareGrokProfile({profile:?}, {{ env, execPath: process.execPath }});\n\
         prepareGrokProfile({profile:?}, {{ env, execPath: process.execPath }});\n",
        grok = core().join("agents/grok-profile.cjs").display().to_string(),
        user = user.display().to_string(),
        profile = node_profile.display().to_string(),
    );
    run_node(&script);
    let gate = "\"/bin/owner\" grok-gate";
    prepare_grok_profile(&rust_profile, &user, gate).unwrap();
    prepare_grok_profile(&rust_profile, &user, gate).unwrap();

    let without_gate = |entries: Vec<Value>| {
        entries
            .into_iter()
            .filter(|entry| entry["name"] != "hooks/milagre-gate.cjs")
            .collect::<Vec<_>>()
    };
    assert_eq!(
        tree(&rust_profile, &base),
        without_gate(tree(&node_profile, &base))
    );
    let mut node_hooks = hooks(&node_profile);
    let node_hook = &mut node_hooks["hooks"]["PreToolUse"][0]["hooks"][0];
    node_hook.as_object_mut().unwrap().remove("env");
    node_hook["command"] = json!(gate);
    assert_eq!(hooks(&rust_profile), node_hooks);

    let inputs = [
        r#"{"toolName":"read_file"}"#,
        r#"{"toolName":"search_tool","input":{}}"#,
        r#"{"toolName":"write_file"}"#,
        r#"{"toolName":"use_tool"}"#,
        r#"{"toolName":["grep"]}"#,
        r#"{"toolName":[["glob"]]}"#,
        r#"{"toolName":["grep","glob"]}"#,
        r#"{"toolName":{"name":"read_file"}}"#,
        r#"{"toolName":null}"#,
        r#"{"toolName":7}"#,
        r#"{}"#,
        "null",
        "[]",
        "not json",
        "",
    ];
    let script = node_profile.join("hooks/milagre-gate.cjs");
    for input in inputs {
        let mut child = Command::new(node())
            .arg(&script)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        child
            .stdin
            .take()
            .unwrap()
            .write_all(input.as_bytes())
            .unwrap();
        let output = child.wait_with_output().unwrap();
        let node: Value = serde_json::from_slice(&output.stdout).unwrap();
        assert_eq!(grok_gate(input), node, "{input}");
    }
    assert_eq!(grok_gate(inputs[0]), json!({"decision": "allow"}));
    assert_eq!(grok_gate(inputs[2])["decision"], "ask");
}
