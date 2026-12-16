//! The notices every adapter shows, as `packages/core/src/agents/events.cjs` words them, and the small helpers
//! around them (`capText`, `usageLimit`, `failedWith`).
use regex::Regex;
use serde_json::{json, Map, Value};
use std::sync::OnceLock;

pub const RESUME_FAILED_MESSAGE: &str = "Couldn't resume this chat's earlier agent session; it may have been deleted. Send your message again to continue in a fresh session.";
pub const DENIED_MESSAGE: &str = "Denied in Milagre";
pub const CANCELLED_MESSAGE: &str = "The turn was cancelled in Milagre.";
pub const DISMISSED_MESSAGE: &str = "The user closed the question without picking an answer. If they sent a message instead, follow it; otherwise carry on without the answer, or ask in your reply if you can't.";
pub const UNSHOWN_MESSAGE: &str =
    "Milagre couldn't show this question. Ask it in your reply instead.";
const SETTINGS_ACCOUNTS: &str = "Milagre Settings \u{2192} Accounts";
pub const OLLAMA_DOWN_MESSAGE: &str = "Ollama isn't running on this computer. Open the Ollama app or run `ollama serve`, then send your message again.";
pub const PI_SIGNED_OUT_MESSAGE: &str = "Pi has no model to run. Start Ollama, or connect a provider with `pi auth login <provider>` in a terminal (or set its API key, like OPENROUTER_API_KEY), then send your message again.";
const MAX_TEXT: usize = 20_000;

/// `cliName` from `@milagre/shared/providers`.
pub fn cli_name(provider: &str) -> &'static str {
    match provider {
        "codex" => "Codex",
        "antigravity" => "Antigravity",
        "kiro" => "Kiro CLI",
        "grok" => "Grok Build",
        "opencode" => "OpenCode",
        "pi" => "Pi",
        _ => "Claude Code",
    }
}

fn install_command(provider: &str) -> Option<&'static str> {
    if cfg!(windows) {
        return match provider {
            "claude" => Some("irm https://claude.ai/install.ps1 | iex"),
            "codex" => Some("irm https://chatgpt.com/codex/install.ps1 | iex"),
            "grok" => Some("irm https://x.ai/cli/install.ps1 | iex"),
            "opencode" => Some("npm install -g @opencode/cli"),
            "pi" => Some("npm install -g @earendil-works/pi-coding-agent"),
            _ => None,
        };
    }
    match provider {
        "claude" => Some("curl -fsSL https://claude.ai/install.sh | bash"),
        "codex" => Some("curl -fsSL https://chatgpt.com/codex/install.sh | sh"),
        "grok" => Some("curl -fsSL https://x.ai/cli/install.sh | bash"),
        "opencode" => Some("curl -fsSL https://opencode.ai/v2/install | bash"),
        "kiro" if cfg!(target_os = "macos") => Some("brew install --cask kiro-cli"),
        "pi" => Some("npm install -g @earendil-works/pi-coding-agent"),
        _ => None,
    }
}

fn login_command(provider: &str) -> &'static str {
    match provider {
        "codex" => "codex login",
        "kiro" => "kiro-cli login",
        "grok" => "grok login",
        "opencode" => "opencode auth login",
        _ => "claude auth login",
    }
}

fn log_prefix() -> &'static Regex {
    static PREFIX: OnceLock<Regex> = OnceLock::new();
    PREFIX.get_or_init(|| {
        Regex::new(r"^(?:[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z?\s+)?(?:TRACE|DEBUG|INFO|WARN|ERROR)(?:\s+|$)(?:[A-Za-z0-9_.-]+(?:::[A-Za-z0-9_.-]+)*:(?:\s+|$))?")
            .expect("the log prefix pattern compiles")
    })
}

fn ansi() -> &'static Regex {
    static ANSI: OnceLock<Regex> = OnceLock::new();
    ANSI.get_or_init(|| Regex::new("\x1b\\[[0-9;]*m").expect("the colour escape pattern compiles"))
}

/// `readLastLine`: the last non-blank line of provider output without colour escapes or a log prefix, at most 300
/// characters, and whether it carried a log prefix.
pub fn read_last_line(text: &str) -> (String, bool) {
    let plain = ansi().replace_all(text, "");
    let raw = plain
        .split('\n')
        .map(str::trim)
        .rfind(|line| !line.is_empty())
        .unwrap_or("");
    let logged = log_prefix().is_match(raw);
    let line = if logged {
        log_prefix().replace(raw, "").into_owned()
    } else {
        raw.to_owned()
    };
    let line = if line.encode_utf16().count() > 300 {
        format!("{}…", utf16_prefix(&line, 299))
    } else {
        line
    };
    (line, logged)
}

/// The longest prefix of `text` within `units` UTF-16 code units, never splitting a character.
pub fn utf16_prefix(text: &str, units: usize) -> &str {
    let mut used = 0;
    for (index, character) in text.char_indices() {
        used += character.len_utf16();
        if used > units {
            return &text[..index];
        }
    }
    text
}

fn without_period(text: &str) -> &str {
    text.strip_suffix('.').unwrap_or(text)
}

pub fn missing_cli_message(provider: &str) -> String {
    let name = cli_name(provider);
    if provider == "antigravity" {
        return format!("Milagre couldn't find {name}. Install it from {SETTINGS_ACCOUNTS}, then send your message again.");
    }
    match install_command(provider) {
        Some(command) => format!("Milagre couldn't find {name}. Install it with `{command}`, then send your message again."),
        None => format!("Milagre couldn't find {name}. Install it from kiro.dev/cli, then send your message again."),
    }
}

pub fn login_message(provider: &str) -> String {
    let name = cli_name(provider);
    match provider {
        "pi" => PI_SIGNED_OUT_MESSAGE.to_owned(),
        "antigravity" => format!("{name} isn't signed in. Sign in to Antigravity from {SETTINGS_ACCOUNTS}, then send your message again."),
        _ => format!(
            "{name} isn't logged in. Run `{}` in a terminal, then send your message again.",
            login_command(provider)
        ),
    }
}

/// `crashMessage(name, detail, { signal })`.
pub fn crash_message(provider: &str, detail: &str, signal: Option<&str>) -> String {
    let (line, _) = read_last_line(detail);
    let name = cli_name(provider);
    let reason = match signal {
        Some(signal) if line.is_empty() => format!("{name} exited with signal {signal}"),
        _ => line,
    };
    if reason.is_empty() {
        format!("{name} stopped unexpectedly. Send your message again to continue this chat.")
    } else {
        format!(
            "{name} stopped unexpectedly: {}. Send your message again to continue this chat.",
            without_period(&reason)
        )
    }
}

/// `failedWith(message, extra)`: `{ type: "turn-failed", message, notice: true, ...extra }`.
pub fn failed_with(message: impl Into<String>, extra: Option<Map<String, Value>>) -> Value {
    let mut event = Map::new();
    event.insert("type".into(), json!("turn-failed"));
    event.insert("message".into(), Value::String(message.into()));
    event.insert("notice".into(), Value::Bool(true));
    for (key, value) in extra.into_iter().flatten() {
        event.insert(key, value);
    }
    Value::Object(event)
}

/// `usageLimit(provider, { window, resetsAt })`.
pub fn usage_limit(provider: &str, window: Option<&str>, resets_at: Option<&str>) -> Value {
    let mut limit = Map::new();
    limit.insert("provider".into(), json!(provider));
    if let Some(window) = window.filter(|window| !window.is_empty()) {
        limit.insert("window".into(), json!(window));
    }
    if let Some(resets_at) = resets_at.filter(|resets_at| !resets_at.is_empty()) {
        limit.insert("resetsAt".into(), json!(resets_at));
    }
    Value::Object(limit)
}

/// `capText`: at most 20,000 UTF-16 units, then a truncation line.
pub fn cap_text(text: &str) -> String {
    if text.encode_utf16().count() > MAX_TEXT {
        format!("{}\n… truncated", utf16_prefix(text, MAX_TEXT))
    } else {
        text.to_owned()
    }
}

/// Milliseconds since the Unix epoch, as `Date.now()`.
pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn last_line_drops_colour_and_log_prefixes() {
        let detail = "starting\n\x1b[31m2026-01-02T03:04:05.123Z ERROR agent::rpc: socket closed.\x1b[0m\n\n";
        assert_eq!(read_last_line(detail), ("socket closed.".to_owned(), true));
        assert_eq!(
            crash_message("kiro", detail, None),
            "Kiro CLI stopped unexpectedly: socket closed. Send your message again to continue this chat."
        );
        assert_eq!(
            crash_message("grok", "", Some("SIGKILL")),
            "Grok Build stopped unexpectedly: Grok Build exited with signal SIGKILL. Send your message again to continue this chat."
        );
        let long = "x".repeat(400);
        assert_eq!(read_last_line(&long).0.chars().count(), 300);
    }

    #[test]
    fn notices_match_node() {
        assert_eq!(
            missing_cli_message("antigravity"),
            "Milagre couldn't find Antigravity. Install it from Milagre Settings \u{2192} Accounts, then send your message again."
        );
        assert_eq!(
            login_message("opencode"),
            "OpenCode isn't logged in. Run `opencode auth login` in a terminal, then send your message again."
        );
        assert_eq!(
            failed_with("no", None),
            json!({ "type": "turn-failed", "message": "no", "notice": true })
        );
        assert_eq!(
            usage_limit("kiro", None, Some("")),
            json!({ "provider": "kiro" })
        );
    }
}
