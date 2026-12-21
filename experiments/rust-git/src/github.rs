//! What `gh` knows about the checked-out branch (git-actions.cjs `findPr` and `ghDefaultRepo`), for the readers a host
//! lets ask it.
use crate::{trim, GitReader};
use serde_json::{json, Map, Value};
use std::{
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::process::Command;

const TIMEOUT: Duration = Duration::from_secs(60);
const LOGIN: &str = "Run `gh auth login` in a terminal.";

struct Answer {
    code: Option<i32>,
    stdout: String,
    stderr: String,
}

impl GitReader {
    /// Lets `git:changes` ask the GitHub CLI for the branch's pull request, as the app does.
    /// `program` is a name found on PATH or an absolute path.
    pub fn with_github(mut self, program: impl Into<PathBuf>) -> Self {
        self.github = Some(program.into());
        self
    }

    /// `{ ghReady, ghMessage, pr }`, with `ghCode` when gh isn't installed.
    pub(crate) async fn pull_request(&self, program: &Path, cwd: &Path) -> Map<String, Value> {
        let answer = match gh(program, cwd, &["pr", "view", "--json", "url,state"]).await {
            Ok(answer) => answer,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                let mut missing = found(false, json!(missing_message()), Value::Null);
                missing.insert("ghCode".into(), json!("GH_MISSING"));
                let pr = missing.shift_remove("pr").unwrap_or_default();
                missing.insert("pr".into(), pr);
                return missing;
            }
            Err(error) => return found(false, json!(error.to_string()), Value::Null),
        };
        if answer.code == Some(0) {
            let view: Value = serde_json::from_str(&answer.stdout).unwrap_or_default();
            let url = view["url"].as_str().filter(|url| !url.is_empty());
            let open = view["state"]
                .as_str()
                .is_some_and(|state| state.eq_ignore_ascii_case("open"));
            let pr = url.filter(|_| open).map_or(
                Value::Null,
                |url| json!({"number": number(url), "url": url, "state": "OPEN"}),
            );
            return found(true, Value::Null, pr);
        }
        let said = answer.stderr.to_lowercase();
        let signed_out = ["gh auth login", "not logged in", "authentication required"];
        if answer.code == Some(4) || signed_out.iter().any(|text| said.contains(text)) {
            return found(false, json!(LOGIN), Value::Null);
        }
        let none = ["no ", "no open "].iter().any(|start| {
            ["pull request found", "pull requests found"]
                .iter()
                .any(|end| said.contains(&format!("{start}{end}")))
        });
        if none {
            return found(true, Value::Null, Value::Null);
        }
        let text = capped(if answer.stderr.is_empty() {
            &answer.stdout
        } else {
            &answer.stderr
        });
        let text = if text.is_empty() {
            "gh couldn't look up this branch's PR.".into()
        } else {
            text
        };
        found(false, json!(text), Value::Null)
    }

    /// The repository gh opens pull requests against when there are several remotes.
    pub(crate) async fn default_repository(&self, program: &Path, cwd: &Path) -> Option<String> {
        let answer = gh(program, cwd, &["repo", "set-default", "--view"])
            .await
            .ok()?;
        let repository = trim(trim(&answer.stdout).split('\n').next()?).to_owned();
        let (owner, name) = repository.split_once('/')?;
        let word = |part: &str| {
            !part.is_empty()
                && part
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
        };
        (answer.code == Some(0) && word(owner) && word(name)).then_some(repository)
    }
}

/// git-codes.mjs `ghMissing`.
fn missing_message() -> String {
    let install = if cfg!(target_os = "macos") {
        "`brew install gh`"
    } else if cfg!(windows) {
        "`winget install --id GitHub.cli`"
    } else {
        "cli.github.com"
    };
    format!("Install the GitHub CLI ({install}) to open PRs.")
}

fn found(ready: bool, message: Value, pr: Value) -> Map<String, Value> {
    Map::from_iter([
        ("ghReady".into(), json!(ready)),
        ("ghMessage".into(), message),
        ("pr".into(), pr),
    ])
}

fn number(url: &str) -> Value {
    url.split("/pull/")
        .skip(1)
        .find_map(|rest| {
            let end = rest
                .find(|c: char| !c.is_ascii_digit())
                .unwrap_or(rest.len());
            rest[..end].parse::<u64>().ok()
        })
        .map_or(Value::Null, |number| json!(number))
}

fn capped(text: &str) -> String {
    let units: Vec<u16> = trim(text).encode_utf16().collect();
    match units.len().checked_sub(600) {
        Some(cut) if cut > 0 => format!("…\n{}", String::from_utf16_lossy(&units[cut..])),
        _ => trim(text).to_owned(),
    }
}

async fn gh(program: &Path, cwd: &Path, args: &[&str]) -> std::io::Result<Answer> {
    static LANES: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(4);
    let _slot = LANES.acquire().await;
    let mut command = Command::new(program);
    command
        .args(args)
        .current_dir(cwd)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .stdin(Stdio::null())
        .kill_on_drop(true);
    if std::env::var_os("GIT_SSH_COMMAND").is_none_or(|command| command.is_empty()) {
        command.env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes");
    }
    let ran = tokio::time::timeout(TIMEOUT, command.output()).await;
    let output = ran.unwrap_or_else(|_| {
        Err(std::io::Error::new(
            std::io::ErrorKind::TimedOut,
            "gh couldn't look up this branch's PR.",
        ))
    })?;
    Ok(Answer {
        code: output.status.code(),
        stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
    })
}
