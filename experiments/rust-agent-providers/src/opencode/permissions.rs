//! What the OpenCode session asks the user about: `claudeRequest`, `claudeAccessRequest`, `insideWorkspace` and
//! `WorkspaceAccess` from `permissions.cjs`, and the escalation turn of `escalation-guard.cjs`. The command
//! classifiers Node runs (`commandRisk`, `babysitDenial`) come in as [`Policy`] hooks.
use super::js::{self, given, string};
use super::steps::{self, mcp_name};
use crate::messages::cap_text;
use serde_json::{json, Map, Value};
use std::{
    path::{Path, PathBuf},
    sync::Arc,
};

/// `babysitDenial(command, guard)`: why a babysit Run may not run `command` under `guard` (`{ level,
/// resolveThreads }`), or `None`.
pub type BabysitCheck = Arc<dyn Fn(&str, &Value) -> Option<String> + Send + Sync>;
/// `commandRisk(command, { cwd, roots })`: what makes `command` risky in auto mode, or `None` when it is safe.
pub type RiskCheck = Arc<dyn Fn(&str, &str, &[String]) -> Option<String> + Send + Sync>;

/// The owner's command classifiers. Without one the session fails safe: no Always allow for commands, auto mode asks
/// about every command, and a babysit Run's commands are denied.
#[derive(Clone, Default)]
pub struct Policy {
    pub babysit: Option<BabysitCheck>,
    pub risk: Option<RiskCheck>,
}

pub const UNCHECKED_BABYSIT: &str =
    "Milagre can't check commands for a babysit Run here, so this one is blocked.";

impl Policy {
    /// `writesRemote(command)`.
    pub fn writes_remote(&self, command: &str) -> bool {
        match &self.babysit {
            Some(check) => {
                check(command, &json!({ "level": 1, "resolveThreads": false })).is_some()
            }
            None => true,
        }
    }

    pub fn babysit_denial(&self, command: &str, guard: &Value) -> Option<String> {
        match &self.babysit {
            Some(check) => check(command, guard),
            None => Some(UNCHECKED_BABYSIT.to_owned()),
        }
    }

    /// `Some(None)` safe, `Some(Some(risk))` risky, `None` unknown.
    pub fn risk(&self, command: &str, cwd: &str, roots: &[String]) -> Option<Option<String>> {
        self.risk.as_ref().map(|check| check(command, cwd, roots))
    }
}

/// `claudeRequest(toolName, input, { requestId, toolUseID })`.
pub fn claude_request(
    name: &str,
    input: &Value,
    request_id: &str,
    tool_use: Option<&Value>,
) -> Map<String, Value> {
    let step = tool_use.filter(|id| js::truthy(Some(id))).cloned();
    let base = |kind: &str, title: String| {
        let mut map = Map::new();
        map.insert("requestId".into(), json!(request_id));
        map.insert("tool".into(), json!(name));
        map.insert("allowForChat".into(), json!(false));
        if let Some(step) = step.clone() {
            map.insert("stepId".into(), step);
        }
        map.insert("kind".into(), json!(kind));
        map.insert("title".into(), json!(title));
        map
    };
    if name == "Bash" {
        let mut request = base("command", "Run this command?".into());
        let command = given(input.get("command"))
            .map(|command| string(Some(command)))
            .unwrap_or_default();
        request.insert("command".into(), json!(command));
        return request;
    }
    if matches!(name, "Edit" | "MultiEdit" | "Write" | "NotebookEdit") {
        let file = given(input.get("file_path"))
            .or_else(|| given(input.get("notebook_path")))
            .map(|file| string(Some(file)))
            .unwrap_or_default();
        let verb = if name == "Write" { "Write" } else { "Edit" };
        let shown = Some(js::basename(&file))
            .filter(|base| !base.is_empty())
            .unwrap_or("a file");
        let mut request = base("edit", format!("{verb} {shown}?"));
        request.insert(
            "files".into(),
            if file.is_empty() {
                json!([])
            } else {
                json!([file])
            },
        );
        request.insert("diff".into(), json!(steps::claude_edit_diff(name, input)));
        return request;
    }
    let shown = match mcp_name(name) {
        Some((server, tool)) => format!("{tool} from {server}"),
        None => name.to_owned(),
    };
    let mut request = base("other", format!("Use {shown}?"));
    request.insert("detail".into(), json!(cap_text(&js::pretty_plain(input))));
    request
}

/// `claudeAccessRequest(toolName, input, request)`: a read's files, else the request's own kind and files.
pub fn access_kind(
    name: &str,
    input: &Value,
    request: &Map<String, Value>,
) -> (String, Vec<String>) {
    if matches!(name, "Read" | "Grep" | "Glob") {
        let file = given(input.get("file_path")).or_else(|| input.get("path"));
        if let Some(file) = file.and_then(Value::as_str).filter(|file| !file.is_empty()) {
            return ("read".into(), vec![file.to_owned()]);
        }
    }
    let kind = js::str_of(request.get("kind")).to_owned();
    let files = request
        .get("files")
        .and_then(Value::as_array)
        .map(|files| files.iter().map(|file| string(Some(file))).collect())
        .unwrap_or_default();
    (kind, files)
}

fn real(path: &str) -> std::io::Result<PathBuf> {
    std::fs::canonicalize(path)
}

/// `realpath`, falling back through missing parents as `insideWorkspace` does.
fn resolve_real(value: &Path) -> std::io::Result<PathBuf> {
    match std::fs::canonicalize(value) {
        Ok(path) => Ok(path),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            let parent = value.parent().ok_or(error)?;
            if parent == value {
                return Err(std::io::ErrorKind::NotFound.into());
            }
            let name = value.file_name().map(PathBuf::from).unwrap_or_default();
            Ok(resolve_real(parent)?.join(name))
        }
        Err(error) => Err(error),
    }
}

/// `insideWorkspace(roots, files, cwd)`.
pub fn inside_workspace(roots: &[String], files: &[String], cwd: &str) -> bool {
    let check = || -> std::io::Result<bool> {
        let canonical = roots
            .iter()
            .map(|root| real(root))
            .collect::<std::io::Result<Vec<_>>>()?;
        if files.is_empty() {
            return Ok(false);
        }
        for file in files {
            let resolved = resolve_real(Path::new(&js::resolve(cwd, file)))?;
            let resolved = resolved.to_string_lossy().into_owned();
            let inside = canonical.iter().any(|root| {
                let relative = js::relative(&root.to_string_lossy(), &resolved);
                !relative.is_empty() && relative != ".." && !relative.starts_with("../")
            });
            if !inside {
                return Ok(false);
            }
        }
        Ok(true)
    };
    check().unwrap_or(false)
}

const PENDING_WORKTREE_MESSAGE: &str = "This Project has no Worktree in this Chat yet, and its main checkout is read-only. Call the milagre link_worktree_create tool with the Project's name, then make the change in the Worktree it returns.";

/// `WorkspaceAccess` for roots fixed when the session starts.
#[derive(Clone, Debug, Default)]
pub struct Access {
    pub cwd: String,
    pub roots: Option<Vec<String>>,
    pub read_only: Vec<String>,
    pub skills: Option<String>,
}

impl Access {
    /// `answer({ kind, files }, mode)`: `(decision, message)` when the roots decide.
    pub fn answer(
        &self,
        kind: &str,
        files: &[String],
    ) -> Option<(&'static str, Option<&'static str>)> {
        if files.is_empty() {
            return None;
        }
        let inside = |roots: &[String]| {
            roots
                .iter()
                .any(|root| inside_workspace(std::slice::from_ref(root), files, &self.cwd))
        };
        if kind == "read"
            && self
                .skills
                .as_ref()
                .is_some_and(|skills| inside(std::slice::from_ref(skills)))
        {
            return Some(("allow", None));
        }
        if inside(&self.read_only) {
            return match kind {
                "edit" => Some(("deny", Some(PENDING_WORKTREE_MESSAGE))),
                "read" => Some(("allow", None)),
                _ => None,
            };
        }
        None
    }
}

const ESCALATION_TOOL_CALLS: usize = 6;
const ESCALATION_TOOL_GRACE: usize = 2;
const ONLY_READS: &str = "This turn only tells the human about a waiting Subchat: you can read, and use chat_respond on the requests you were woken for. Everything else waits for the human's next message.";
const REPLY_NOW: &str = "You have used this turn's tool calls: reply to the human now, with what you know and your recommendation.";

/// `EscalationTurn`: a turn that only tells the human about a waiting Subchat.
#[derive(Debug)]
pub struct Escalation {
    guard: Value,
    calls: usize,
}

impl Escalation {
    pub fn new(guard: Value) -> Self {
        Escalation { guard, calls: 0 }
    }

    /// `called()`: `true` when the turn has to stop.
    pub fn called(&mut self) -> bool {
        self.calls += 1;
        self.calls == ESCALATION_TOOL_CALLS + ESCALATION_TOOL_GRACE + 1
    }

    /// `denial(claudeCall(name, input, tools))`; the session has no linked Milagre tools, so none of them reads.
    pub fn denial(&self, name: &str, input: &Value) -> Option<&'static str> {
        if self.calls > ESCALATION_TOOL_CALLS {
            return Some(REPLY_NOW);
        }
        let milagre = name.strip_prefix("mcp__milagre__");
        let read_only =
            milagre.is_none() && matches!(name, "Read" | "Grep" | "Glob" | "LS" | "ToolSearch");
        if read_only {
            return None;
        }
        let batched = self
            .guard
            .get("requests")
            .and_then(Value::as_array)
            .is_some_and(|requests| {
                requests.iter().any(|request| {
                    request.get("chatId") == input.get("chatId")
                        && request.get("requestId") == input.get("requestId")
                })
            });
        if milagre == Some("chat_respond") && batched {
            None
        } else {
            Some(ONLY_READS)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requests_follow_node() {
        let request = claude_request(
            "Bash",
            &json!({ "command": "ls" }),
            "1:p",
            Some(&json!("call_1")),
        );
        assert_eq!(
            Value::Object(request),
            json!({ "requestId": "1:p", "tool": "Bash", "allowForChat": false, "stepId": "call_1", "kind": "command", "title": "Run this command?", "command": "ls" })
        );
        let edit = claude_request(
            "Edit",
            &json!({ "file_path": "/w/a.ts", "old_string": "a", "new_string": "b" }),
            "1:e",
            None,
        );
        assert_eq!(edit["title"], "Edit a.ts?");
        assert_eq!(edit["diff"], "-a\n+b");
        let other = claude_request("mcp__linear__save", &json!({}), "1:o", None);
        assert_eq!(other["title"], "Use save from linear?");
        assert_eq!(other["detail"], "{}");
    }

    #[test]
    fn workspace_and_escalation() {
        let root = tempfile::tempdir().unwrap();
        let cwd = root.path().to_string_lossy().into_owned();
        assert!(inside_workspace(
            std::slice::from_ref(&cwd),
            &["new/file.ts".into()],
            &cwd
        ));
        assert!(!inside_workspace(
            std::slice::from_ref(&cwd),
            &["../x".into()],
            &cwd
        ));
        let mut escalation =
            Escalation::new(json!({ "requests": [{ "chatId": "c", "requestId": "r" }] }));
        assert_eq!(escalation.denial("Read", &json!({})), None);
        assert_eq!(
            escalation.denial(
                "mcp__milagre__chat_respond",
                &json!({ "chatId": "c", "requestId": "r" })
            ),
            None
        );
        assert_eq!(escalation.denial("Bash", &json!({})), Some(ONLY_READS));
        assert!((0..8).all(|_| !escalation.called()));
        assert!(escalation.called());
    }
}
