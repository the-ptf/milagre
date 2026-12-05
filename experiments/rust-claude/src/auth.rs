//! `claudeLoggedOut` (packages/core/src/agents/status.cjs): asks `claude auth status` whether the
//! CLI is signed out of its first-party account. Any failure (missing binary, timeout, output that
//! is not a status object) counts as signed in, as in Node.

use std::ffi::OsString;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use serde_json::Value;
use tokio::io::AsyncReadExt;

use crate::handlers::BoxFuture;

pub const AUTH_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_STATUS_BYTES: u64 = 64 * 1024;

/// Program and environment of the session's CLI -> whether it is signed out.
pub type LoggedOutProbe = Arc<dyn Fn(PathBuf, Vec<(OsString, OsString)>) -> BoxFuture<bool> + Send + Sync>;

pub fn default_probe() -> LoggedOutProbe {
    Arc::new(|program, env| Box::pin(claude_logged_out(program, env)))
}

pub async fn claude_logged_out(program: PathBuf, env: Vec<(OsString, OsString)>) -> bool {
    let mut command = tokio::process::Command::new(program);
    command
        .args(["auth", "status"])
        .env_clear()
        .envs(env)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    let Ok(mut child) = command.spawn() else {
        return false;
    };
    let Some(stdout) = child.stdout.take() else {
        return false;
    };
    let mut text = Vec::new();
    let read = async {
        let _ = stdout.take(MAX_STATUS_BYTES).read_to_end(&mut text).await;
        let _ = child.wait().await;
    };
    let _ = tokio::time::timeout(AUTH_TIMEOUT, read).await;
    signed_out(&String::from_utf8_lossy(&text))
}

fn signed_out(text: &str) -> bool {
    let Some(start) = text.find('{') else {
        return false;
    };
    let Ok(status) = serde_json::from_str::<Value>(&text[start..]) else {
        return false;
    };
    status["loggedIn"] == false && status["apiProvider"] == "firstParty"
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_first_party_signed_out_status_counts() {
        assert!(signed_out(r#"{"loggedIn":false,"apiProvider":"firstParty"}"#));
        assert!(signed_out("warning\n{\"loggedIn\": false, \"apiProvider\": \"firstParty\"}\n"));
        assert!(!signed_out(r#"{"loggedIn":true,"apiProvider":"firstParty"}"#));
        assert!(!signed_out(r#"{"loggedIn":false,"apiProvider":"bedrock"}"#));
        assert!(!signed_out("not logged in"));
        assert!(!signed_out("{broken"));
    }

    #[tokio::test]
    async fn a_missing_cli_counts_as_signed_in() {
        assert!(!claude_logged_out("/fake/claude".into(), Vec::new()).await);
    }
}
