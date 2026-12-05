//! The profiles Milagre owns for Antigravity (`prepareAntigravityProfile`, antigravity-account.cjs) and Grok
//! (`prepareGrokProfile`, grok-profile.cjs). Grok's profile links only the user's `auth.json` and holds a
//! PreToolUse hook that answers `ask` for every call except reads, so Milagre's mode decides it.
use serde_json::{json, Value};
use std::{
    fs::{self, DirBuilder},
    io,
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    path::{Path, PathBuf},
};

const SKILL_FOLDERS: [&str; 2] = ["config/skills", "antigravity-cli/skills"];
const READS: [&str; 5] = ["read_file", "list_dir", "grep", "glob", "search_tool"];

fn private_dir(dir: &Path) -> io::Result<()> {
    DirBuilder::new().recursive(true).mode(0o700).create(dir)
}

/// The Antigravity home: its `antigravity-acp` folder, and the user's `~/.gemini` skill folders linked in when
/// they exist and the profile has none.
pub fn prepare_antigravity_profile(dir: &Path, home: &Path) -> io::Result<()> {
    private_dir(&dir.join("antigravity-acp"))?;
    for folder in SKILL_FOLDERS {
        let source = home.join(".gemini").join(folder);
        let target = dir.join(folder);
        if !source.exists() || fs::symlink_metadata(&target).is_ok() {
            continue;
        }
        if let Some(parent) = target.parent() {
            private_dir(parent)?;
        }
        std::os::unix::fs::symlink(&source, &target)?;
    }
    Ok(())
}

fn write_if_changed(file: &Path, text: &str) -> io::Result<()> {
    if fs::read_to_string(file).is_ok_and(|current| current == text) {
        return Ok(());
    }
    let mut temporary = file.as_os_str().to_owned();
    temporary.push(format!(".{}.tmp", std::process::id()));
    let temporary = PathBuf::from(temporary);
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true).mode(0o600);
    io::Write::write_all(&mut options.open(&temporary)?, text.as_bytes())?;
    fs::rename(&temporary, file)
}

/// The Grok home: `auth.json` linked to `user_home/auth.json`, and `hooks/milagre.json` running `gate` before
/// every tool call.
pub fn prepare_grok_profile(profile: &Path, user_home: &Path, gate: &str) -> io::Result<()> {
    private_dir(&profile.join("hooks"))?;
    let target = user_home.join("auth.json");
    let link = profile.join("auth.json");
    if fs::read_link(&link).ok().as_deref() != Some(target.as_path()) {
        let _ = fs::remove_file(&link);
        std::os::unix::fs::symlink(&target, &link)?;
    }
    let hook = json!({"type": "command", "command": gate, "timeout": 10});
    let hooks = json!({"hooks": {"PreToolUse": [{"hooks": [hook]}]}});
    let text = serde_json::to_string_pretty(&hooks).map_err(io::Error::other)?;
    write_if_changed(&profile.join("hooks/milagre.json"), &format!("{text}\n"))
}

fn js_string(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(text) => text.clone(),
        Value::Array(items) => items.iter().map(js_string).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".to_owned(),
        other => other.to_string(),
    }
}

/// The hook's answer to Grok's PreToolUse input: `allow` for a read, otherwise `ask`.
pub fn grok_gate(input: &str) -> Value {
    let tool = serde_json::from_str::<Value>(input)
        .ok()
        .and_then(|input| input.get("toolName").map(js_string))
        .unwrap_or_default();
    if READS.contains(&tool.as_str()) {
        json!({"decision": "allow"})
    } else {
        json!({"decision": "ask", "reason": "Milagre decides this call."})
    }
}
