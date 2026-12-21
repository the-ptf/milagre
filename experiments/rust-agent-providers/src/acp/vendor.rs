//! What AcpSession needs to know about each agent: `antigravity-acp.cjs`, `kiro-acp.cjs` and `grok-acp.cjs`.
use super::models::{
    antigravity_agent_options, antigravity_families, resolve_antigravity_model, strip_model_prefix,
};
use regex::Regex;
use serde_json::{json, Value};
use std::sync::OnceLock;

/// One of the three ACP agents.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Vendor {
    Antigravity,
    Kiro,
    Grok,
}

/// `AMBIENT_ENV` from `antigravity-install.cjs`: what Antigravity must not inherit.
pub const ANTIGRAVITY_SCRUBBED_ENV: [&str; 17] = [
    "GEMINI_API_KEY",
    "GOOGLE_API_KEY",
    "GOOGLE_APPLICATION_CREDENTIALS",
    "GOOGLE_CLOUD_PROJECT",
    "GOOGLE_CLOUD_LOCATION",
    "GOOGLE_CLOUD_QUOTA_PROJECT",
    "GOOGLE_GENAI_USE_VERTEXAI",
    "GCLOUD_PROJECT",
    "CLOUDSDK_CORE_PROJECT",
    "AGY_ACP_CCPA_PROJECT",
    "AGY_ACP_ENABLE_OAUTH",
    "GEMINI_HOME",
    "AGY_ACP_FORCE_FILE_STORAGE",
    "ANTIGRAVITY_HARNESS_PATH",
    "BROWSER",
    "PYTHONUNBUFFERED",
    "ELECTRON_RUN_AS_NODE",
];

/// `KIRO_ACP_ARGS`.
pub const KIRO_ARGS: [&str; 3] = ["acp", "--agent-engine", "v3"];
/// `GROK_ACP_ARGS`: Grok stays at its ask mode; Milagre's mode decides what reaches a card.
pub const GROK_ARGS: [&str; 4] = ["--permission-mode", "default", "agent", "stdio"];
const GROK_EFFORTS: [&str; 5] = ["minimal", "low", "medium", "high", "xhigh"];
const SUBSCRIPTION_MESSAGE: &str = "Antigravity needs an eligible subscription for this Google account. Choose another account in Settings, then send your message again.";

/// The platform Node's `process.platform` names, for the launch details that differ by it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Platform {
    Darwin,
    Linux,
    Win32,
}

impl Platform {
    /// This computer's platform.
    pub fn current() -> Self {
        if cfg!(windows) {
            Platform::Win32
        } else if cfg!(target_os = "linux") {
            Platform::Linux
        } else {
            Platform::Darwin
        }
    }
}

/// What a session spawns: `config.spawn({ command, args, harness, env, tmpdir })`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Launch {
    pub command: String,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
}

/// An error the agent answered with (Node's `error.rpcError` and `error.message`).
#[derive(Clone, Debug, PartialEq)]
pub struct AgentError<'a> {
    pub code: i64,
    pub message: &'a str,
    pub data: Option<&'a Value>,
}

fn regex(cell: &'static OnceLock<Regex>, pattern: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(pattern).expect("a vendor pattern compiles"))
}

fn error_text(error: &AgentError) -> String {
    let data = match error.data {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(text)) => text.clone(),
        Some(Value::Bool(false)) => String::new(),
        Some(Value::Number(number)) if number.as_f64() == Some(0.0) => String::new(),
        Some(other) => other.to_string(),
    };
    format!("{} {data}", error.message)
}

fn trimmed_lines(stderr: &str) -> Vec<&str> {
    stderr
        .split('\n')
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect()
}

fn set(env: &mut Vec<(String, String)>, key: &str, value: String) {
    env.retain(|(name, _)| name != key);
    env.push((key.to_owned(), value));
}

impl Vendor {
    /// The provider id.
    pub fn provider(self) -> &'static str {
        match self {
            Vendor::Antigravity => "antigravity",
            Vendor::Kiro => "kiro",
            Vendor::Grok => "grok",
        }
    }

    /// `config.name`.
    pub fn name(self) -> &'static str {
        match self {
            Vendor::Antigravity => "Antigravity",
            Vendor::Kiro => "Kiro",
            Vendor::Grok => "Grok",
        }
    }

    /// `config.modes[mode]`.
    pub fn mode(self, mode: &str) -> Option<&'static str> {
        match (self, mode) {
            (Vendor::Antigravity, "ask") => Some("default"),
            (Vendor::Antigravity, "auto") => Some("auto_edit"),
            (Vendor::Antigravity, "full") => Some("yolo"),
            (Vendor::Kiro, "ask" | "auto" | "full") => Some("on"),
            _ => None,
        }
    }

    /// `config.modeOption ?? "mode"`.
    pub fn mode_option(self) -> &'static str {
        match self {
            Vendor::Kiro => "autopilot",
            _ => "mode",
        }
    }

    /// `config.effortOption`.
    pub fn effort_option(self) -> Option<&'static str> {
        match self {
            Vendor::Antigravity => None,
            Vendor::Kiro => Some("effortLevel"),
            Vendor::Grok => Some("reasoning_effort"),
        }
    }

    /// `config.steer`: a message for a running turn joins it, and a question takes a typed answer.
    pub fn steers(self) -> bool {
        self == Vendor::Antigravity
    }

    /// `config.cancelNotice`: the reply text the agent answers a cancel with.
    pub fn cancel_notice(self) -> Option<&'static str> {
        (self == Vendor::Antigravity).then_some("The request was cancelled by the client.")
    }

    /// `config.riskFilter`: Auto lets a command the risk classifier finds safe run.
    pub fn risk_filter(self) -> bool {
        self != Vendor::Antigravity
    }

    /// Whether the session runs in a temp directory of its own (`config.tempRoot`).
    pub fn uses_temp_root(self) -> bool {
        self == Vendor::Antigravity
    }

    /// `config.spawn`.
    pub fn spawn(
        self,
        command: &str,
        args: Option<&[String]>,
        harness: Option<&str>,
        env: &[(String, String)],
        tmpdir: Option<&str>,
        platform: Platform,
    ) -> Launch {
        let owned = |list: &[&str]| list.iter().map(|arg| (*arg).to_owned()).collect::<Vec<_>>();
        match self {
            Vendor::Antigravity => Launch {
                command: command.to_owned(),
                args: args.map(<[String]>::to_vec).unwrap_or_else(|| {
                    if platform == Platform::Linux {
                        owned(&["--uid="])
                    } else {
                        Vec::new()
                    }
                }),
                env: antigravity_env(env, Some(command), harness, tmpdir, platform),
            },
            Vendor::Kiro | Vendor::Grok => Launch {
                command: command.to_owned(),
                args: args.map(<[String]>::to_vec).unwrap_or_else(|| {
                    owned(if self == Vendor::Kiro {
                        &KIRO_ARGS
                    } else {
                        &GROK_ARGS
                    })
                }),
                env: env.to_vec(),
            },
        }
    }

    /// `config.crashDetail(stderr)`: the line of the agent's log that says why it stopped.
    pub fn crash_detail(self, stderr: &str) -> String {
        let lines = trimmed_lines(stderr);
        match self {
            Vendor::Antigravity => {
                static ABSL: OnceLock<Regex> = OnceLock::new();
                static ERROR: OnceLock<Regex> = OnceLock::new();
                let absl = regex(
                    &ABSL,
                    r"^([IWEF])[0-9]{4} [0-9:.]+\s+[0-9]+ [A-Za-z0-9_.-]+:[0-9]+\]\s?",
                );
                let error = regex(&ERROR, r"^[A-Za-z0-9_.]*(?:Error|Exception|Exit)\b:?");
                for line in lines.iter().rev() {
                    match absl.captures(line).map(|found| found[1].to_owned()) {
                        Some(level) if level == "E" || level == "F" => {
                            return absl.replace(line, "").into_owned()
                        }
                        Some(_) => {}
                        None if error.is_match(line) => return (*line).to_owned(),
                        None => {}
                    }
                }
                String::new()
            }
            Vendor::Kiro | Vendor::Grok => {
                static ERROR: OnceLock<Regex> = OnceLock::new();
                static LOG: OnceLock<Regex> = OnceLock::new();
                static PREFIX: OnceLock<Regex> = OnceLock::new();
                let error = regex(&ERROR, r"(?i)\bERROR\b|^error:");
                let picked = lines
                    .iter()
                    .rev()
                    .find(|line| error.is_match(line))
                    .or(lines.last())
                    .copied()
                    .unwrap_or_default();
                let picked = if self == Vendor::Kiro {
                    regex(
                        &LOG,
                        r"^\S+\s+(?:ERROR|WARN|INFO|DEBUG|TRACE)\s+[A-Za-z0-9_:.-]+:\s*",
                    )
                    .replace(picked, "")
                    .into_owned()
                } else {
                    picked.to_owned()
                };
                regex(&PREFIX, r"(?i)^error:\s*")
                    .replace(&picked, "")
                    .into_owned()
            }
        }
    }

    /// `config.isUsageLimit(error)`: Kiro's spent month of credits.
    pub fn is_usage_limit(self, error: &AgentError) -> bool {
        self == Vendor::Kiro
            && error
                .data
                .is_some_and(|data| data["errorType"] == "UsageLimitReachedError")
    }

    /// `config.isSubscriptionError(error)`: Antigravity's ineligible account.
    pub fn is_subscription_error(self, error: &AgentError) -> bool {
        self == Vendor::Antigravity && error_text(error).contains("SUBSCRIPTION_REQUIRED")
    }

    /// `config.subscriptionMessage`.
    pub fn subscription_message(self) -> &'static str {
        SUBSCRIPTION_MESSAGE
    }

    /// `config.isLoginError(error)`.
    pub fn is_login_error(self, error: &AgentError) -> bool {
        static ANTIGRAVITY: OnceLock<Regex> = OnceLock::new();
        static KIRO: OnceLock<Regex> = OnceLock::new();
        static GROK: OnceLock<Regex> = OnceLock::new();
        let text = error_text(error);
        match self {
            Vendor::Antigravity => {
                (error.code == -32000 && !text.contains("SUBSCRIPTION_REQUIRED"))
                    || regex(
                        &ANTIGRAVITY,
                        r"(?i)sign[ -]?in|authenticat|API key is missing|not logged in|unauthenticated|login required",
                    )
                    .is_match(&text)
            }
            Vendor::Kiro => {
                !self.is_usage_limit(error)
                    && (error.code == -32000
                        || regex(
                            &KIRO,
                            r"(?i)not logged in|kiro-cli login|authenticat|sign[ -]?in|token (?:has )?expired|unauthori[sz]ed",
                        )
                        .is_match(&text))
            }
            Vendor::Grok => {
                error.code == -32000
                    || regex(
                        &GROK,
                        r"(?i)not logged in|not signed in|grok login|authenticat|sign[ -]?in|token (?:has )?expired|unauthori[sz]ed",
                    )
                    .is_match(&text)
            }
        }
    }

    /// `config.resolveModel({ model, effort, offered })`: the agent's own model id.
    pub fn resolve_model(
        self,
        model: Option<&str>,
        effort: Option<&str>,
        offered: &Value,
    ) -> Option<String> {
        match self {
            Vendor::Antigravity => {
                let options = match offered.as_array() {
                    Some(list) if !list.is_empty() => offered.clone(),
                    _ => antigravity_agent_options(),
                };
                resolve_antigravity_model(&antigravity_families(&options, None), model, effort)
                    .or_else(|| {
                        let fallback = antigravity_families(&antigravity_agent_options(), None);
                        resolve_antigravity_model(&fallback, model, effort)
                    })
                    .or_else(|| model.map(str::to_owned))
            }
            Vendor::Kiro => strip_model_prefix(model, "kiro:"),
            Vendor::Grok => strip_model_prefix(model, "grok:"),
        }
    }

    /// `config.resolveEffort({ model, effort, offered })`: the effort option's value, if any.
    pub fn resolve_effort(
        self,
        model: Option<&str>,
        effort: Option<&str>,
        offered: &Value,
    ) -> Option<String> {
        let effort = effort.filter(|effort| !effort.is_empty())?;
        match self {
            Vendor::Antigravity => None,
            Vendor::Kiro => {
                let option = offered
                    .as_array()
                    .into_iter()
                    .flatten()
                    .find(|item| model.is_some_and(|model| item["value"] == model))?;
                let levels = option["_meta"]["kiro"]["effortLevels"].as_array()?;
                levels
                    .iter()
                    .any(|level| level == effort)
                    .then(|| effort.to_owned())
            }
            Vendor::Grok => GROK_EFFORTS.contains(&effort).then(|| effort.to_owned()),
        }
    }

    /// `config.normalizeCall(call, tools)` with no linked tools (Grok only): the hook's note off the title, and Grok's
    /// `use_tool` as an ACP MCP call.
    pub fn normalize_call(self, call: &Value) -> Value {
        if self != Vendor::Grok {
            return call.clone();
        }
        static HOOK_NOTE: OnceLock<Regex> = OnceLock::new();
        let mut normalized = match call {
            Value::Object(fields) => fields.clone(),
            _ => serde_json::Map::new(),
        };
        if let Some(title) = call["title"].as_str() {
            let stripped =
                regex(&HOOK_NOTE, r"\s+\x{2014}\s+hook '[^']*' asks:[\s\S]*$").replace(title, "");
            normalized.insert("title".into(), json!(stripped));
        }
        let meta = &call["_meta"];
        let Some(name) = call["rawInput"]["tool_name"].as_str() else {
            return Value::Object(normalized);
        };
        if meta["x.ai/tool"]["name"] != "use_tool" {
            return Value::Object(normalized);
        }
        let Some(split) = name.find("__").filter(|split| *split > 0) else {
            return Value::Object(normalized);
        };
        let (server, tool) = (&name[..split], &name[split + 2..]);
        let input = match &call["rawInput"]["tool_input"] {
            Value::Null => json!({}),
            other => other.clone(),
        };
        let mut own_meta = meta.as_object().cloned().unwrap_or_default();
        own_meta.insert("mcp".into(), json!({ "server": server, "tool": tool }));
        normalized.insert("title".into(), json!(tool));
        normalized.insert("kind".into(), json!("other"));
        normalized.insert("rawInput".into(), json!({ "arguments": input }));
        normalized.insert("_meta".into(), Value::Object(own_meta));
        Value::Object(normalized)
    }
}

/// `antigravityEnv({ env, command, harness, tmpdir, platform })`.
pub fn antigravity_env(
    env: &[(String, String)],
    command: Option<&str>,
    harness: Option<&str>,
    tmpdir: Option<&str>,
    platform: Platform,
) -> Vec<(String, String)> {
    let home = env
        .iter()
        .find(|(name, _)| name == "GEMINI_HOME")
        .map(|(_, value)| value.clone())
        .filter(|home| !home.is_empty());
    let mut next: Vec<(String, String)> = env
        .iter()
        .filter(|(name, _)| !ANTIGRAVITY_SCRUBBED_ENV.contains(&name.as_str()))
        .cloned()
        .collect();
    if let Some(home) = home {
        set(&mut next, "GEMINI_HOME", home);
    }
    set(&mut next, "AGY_ACP_FORCE_FILE_STORAGE", "1".into());
    set(&mut next, "PYTHONUNBUFFERED", "1".into());
    if let Some(tmpdir) = tmpdir.filter(|tmpdir| !tmpdir.is_empty()) {
        set(&mut next, "TMPDIR", tmpdir.to_owned());
        if platform == Platform::Win32 {
            set(&mut next, "TEMP", tmpdir.to_owned());
            set(&mut next, "TMP", tmpdir.to_owned());
        }
    }
    let filled = |text: Option<&str>| text.is_some_and(|text| !text.is_empty());
    if filled(harness) || filled(command) {
        let path = match harness {
            Some(harness) => harness.to_owned(),
            None => {
                let name = if platform == Platform::Win32 {
                    "localharness_external.exe"
                } else {
                    "localharness_external"
                };
                posix_normalize(&format!(
                    "{}/{name}",
                    posix_dirname(command.unwrap_or_default())
                ))
            }
        };
        set(&mut next, "ANTIGRAVITY_HARNESS_PATH", path);
    }
    next
}

/// Node's `path.posix.dirname`.
fn posix_dirname(path: &str) -> String {
    let trimmed = path.trim_end_matches('/');
    if trimmed.is_empty() {
        return if path.starts_with('/') { "/" } else { "." }.to_owned();
    }
    match trimmed.rfind('/') {
        None => ".".to_owned(),
        Some(at) => match trimmed[..at].trim_end_matches('/') {
            "" => "/".to_owned(),
            parent => parent.to_owned(),
        },
    }
}

/// Node's `path.posix.normalize` for a path that doesn't end in a slash.
fn posix_normalize(path: &str) -> String {
    let absolute = path.starts_with('/');
    let mut parts: Vec<&str> = Vec::new();
    for part in path.split('/') {
        match part {
            "" | "." => {}
            ".." if parts.last().is_some_and(|last| *last != "..") => {
                parts.pop();
            }
            ".." if absolute => {}
            part => parts.push(part),
        }
    }
    let joined = parts.join("/");
    match (absolute, joined.is_empty()) {
        (true, _) => format!("/{joined}"),
        (false, true) => ".".to_owned(),
        (false, false) => joined,
    }
}
