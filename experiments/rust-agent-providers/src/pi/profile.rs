//! Pi's Milagre-owned profile (`pi-profile.cjs`, `pi-extension.cjs`): the extension that sends tool calls to Milagre,
//! the profile's environment and the user's sign-ins it links.
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs, io,
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    path::{Path, PathBuf},
};

/// The marker in the title of the `select` the extension sends for a tool call.
pub const TOOL_CALL_MARKER: &str = "milagre:tool_call";
/// The tools the extension lets run without asking.
pub const READ_ONLY_TOOLS: [&str; 5] = ["read", "grep", "find", "ls", "tool_search"];
const LINKED: [&str; 2] = ["auth.json", "models-store.json"];
const HIDDEN_ENV: [&str; 1] = ["ANTHROPIC_OAUTH_TOKEN"];
/// The variables the host never passes to an agent (`host-env.cjs`).
pub const HOST_ONLY: [&str; 7] = [
    "ELECTRON_RUN_AS_NODE",
    "ELECTRON_NO_ATTACH_CONSOLE",
    "MILAGRE_BUNDLED_BIN_DIR",
    "PWD",
    "OLDPWD",
    "SHLVL",
    "_",
];

/// The extension's source, as `pi-extension.cjs` writes it.
pub fn extension_source() -> String {
    let read_only = serde_json::to_string(&READ_ONLY_TOOLS).unwrap_or_default();
    let marker = serde_json::to_string(TOOL_CALL_MARKER).unwrap_or_default();
    format!(
        r#"const READ_ONLY = new Set({read_only});

export default function milagre(pi) {{
  let servers = [];
  try {{
    servers = JSON.parse(process.env.MILAGRE_PI_MCP || "[]");
  }} catch {{}}
  for (const server of servers) {{
    try {{
      pi.registerMcpServer(server.name, server.config);
    }} catch (error) {{
      console.error("Milagre couldn't add the MCP server " + server.name + ": " + (error && error.message));
    }}
  }}
  pi.on("tool_call", async (event, ctx) => {{
    if (READ_ONLY.has(event.toolName)) return;
    const title = JSON.stringify({{ type: {marker}, toolCallId: event.toolCallId, toolName: event.toolName, input: event.input }});
    const answer = await ctx.ui.select(title, ["allow", "deny"]);
    if (answer === "allow") return;
    const reason = typeof answer === "string" && answer.startsWith("deny:") ? answer.slice(5) : "";
    return {{ block: true, reason: reason || "The user denied this in Milagre." }};
  }});
}}
"#
    )
}

/// `writeIfChanged`: through a temporary file, private, only when the text differs.
pub fn write_if_changed(file: &Path, text: &str) -> io::Result<()> {
    if fs::read_to_string(file).ok().as_deref() == Some(text) {
        return Ok(());
    }
    if let Some(parent) = file.parent() {
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(parent)?;
    }
    let mut temporary = file.as_os_str().to_owned();
    temporary.push(format!(".{}.tmp", std::process::id()));
    let temporary = PathBuf::from(temporary);
    {
        use std::io::Write;
        let mut out = fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&temporary)?;
        out.write_all(text.as_bytes())?;
    }
    fs::rename(&temporary, file)
}

/// `writePiExtension(profile)`: writes the extension into the profile and returns its path.
pub fn write_extension(profile: &Path) -> io::Result<PathBuf> {
    let file = profile.join("milagre-extension.mjs");
    write_if_changed(&file, &extension_source())?;
    Ok(file)
}

/// `toolCallRequest`: the tool call a `select` from Milagre's extension asks about.
pub fn tool_call_request(request: &Value) -> Option<Value> {
    if request.get("method").and_then(Value::as_str) != Some("select") {
        return None;
    }
    let title = request.get("title").and_then(Value::as_str)?;
    if !title.starts_with('{') {
        return None;
    }
    let call: Value = serde_json::from_str(title).ok()?;
    (call.get("type").and_then(Value::as_str) == Some(TOOL_CALL_MARKER)
        && call.get("toolName").is_some_and(Value::is_string))
    .then_some(call)
}

/// `piEnvironment(env, profile)`: Pi's environment for the profile, offline, without telemetry or a Claude
/// subscription token.
pub fn pi_environment(env: &BTreeMap<String, String>, profile: &Path) -> BTreeMap<String, String> {
    let mut next = env.clone();
    next.insert(
        "PI_CODING_AGENT_DIR".into(),
        profile.to_string_lossy().into_owned(),
    );
    next.insert("PI_OFFLINE".into(), "1".into());
    next.insert("PI_TELEMETRY".into(), "0".into());
    for name in HIDDEN_ENV {
        next.remove(name);
    }
    next
}

/// `browserOwnerToken(chatId)`.
pub fn browser_owner_token(chat: &str) -> String {
    let digest = Sha256::digest(chat.as_bytes());
    digest
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>()[..16]
        .to_owned()
}

/// `withBrowserOwner(chatId, env)`: the Chat's browser owner token and agent-browser session.
pub fn with_browser_owner(chat: &str, env: &mut BTreeMap<String, String>) {
    let token = browser_owner_token(chat);
    let session = env
        .get("AGENT_BROWSER_SESSION")
        .filter(|session| !session.is_empty())
        .cloned()
        .unwrap_or_else(|| format!("milagre-{token}"));
    env.insert("MILAGRE_BROWSER_OWNER".into(), token);
    env.insert("AGENT_BROWSER_SESSION".into(), session);
}

/// `withoutHostVariables`.
pub fn without_host_variables(env: &BTreeMap<String, String>) -> BTreeMap<String, String> {
    env.iter()
        .filter(|(key, _)| !HOST_ONLY.contains(&key.as_str()))
        .map(|(key, value)| (key.clone(), value.clone()))
        .collect()
}

/// `linkUserPi(profile, userDir)`: points the profile's sign-ins and catalogs at the user's own Pi files.
pub fn link_user_pi(profile: &Path, user_dir: &Path) -> io::Result<()> {
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(profile)?;
    for name in LINKED {
        let target = user_dir.join(name);
        let link = profile.join(name);
        if !fs::metadata(&target).is_ok_and(|meta| meta.is_file()) {
            continue;
        }
        if fs::read_link(&link).ok().as_deref() == Some(target.as_path()) {
            continue;
        }
        match fs::remove_file(&link) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(error),
            _ => {}
        }
        std::os::unix::fs::symlink(&target, &link)?;
    }
    Ok(())
}

/// A JSON file, or `None` when missing or unreadable (`readJson`).
pub fn read_json(file: &Path) -> Option<Value> {
    serde_json::from_str(&fs::read_to_string(file).ok()?).ok()
}

/// The note on where the agent works (`workspaceNote`).
pub fn workspace_note(cwd: &str, roots: &[String]) -> String {
    let others: Vec<&str> = roots
        .iter()
        .map(String::as_str)
        .filter(|root| *root != cwd)
        .collect();
    let mut note = format!("Your working directory is {cwd}.");
    if !others.is_empty() {
        note.push_str(&format!(" You may also work in: {}.", others.join(", ")));
    }
    note
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_milagre_tool_calls_count() {
        let title = json!({ "type": TOOL_CALL_MARKER, "toolCallId": "c", "toolName": "bash", "input": { "command": "ls" } }).to_string();
        assert!(tool_call_request(&json!({ "method": "select", "title": title })).is_some());
        assert!(tool_call_request(&json!({ "method": "confirm", "title": title })).is_none());
        assert!(tool_call_request(&json!({ "method": "select", "title": "Allow?" })).is_none());
        assert!(
            tool_call_request(&json!({ "method": "select", "title": "{\"type\":\"other\"}" }))
                .is_none()
        );
    }

    #[test]
    fn environment_runs_offline_from_the_profile() {
        let env = BTreeMap::from([
            ("PATH".to_owned(), "/bin".to_owned()),
            ("ANTHROPIC_OAUTH_TOKEN".to_owned(), "sk-ant-oat".to_owned()),
        ]);
        let next = pi_environment(&env, Path::new("/profile"));
        assert_eq!(
            next.keys().collect::<Vec<_>>(),
            ["PATH", "PI_CODING_AGENT_DIR", "PI_OFFLINE", "PI_TELEMETRY"]
        );
        assert_eq!(browser_owner_token("chat-1").len(), 16);
    }
}
