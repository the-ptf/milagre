//! Usage-limit continuations (chat-host.cjs's limit methods): the limited turn is recorded, scheduled at its reset,
//! sent once the reset passed, and dropped when anything newer happened.

use std::path::{Path, PathBuf};

use milagre_owner_store::chat_host::{
    ChatHost, LimitMode, MockProvider, DAY_MS, RESET_ALLOWANCE_MS, RESET_PROMPT,
};
use milagre_owner_store::isolation::{Isolation, Policy};
use milagre_owner_store::ownership::iso;
use milagre_owner_store::states::{ProjectStates, Timing};
use serde_json::{json, Value};

const NOW: i64 = 1_800_000_000_000;
const HOUR: i64 = 60 * 60 * 1000;

struct Copy {
    _base: tempfile::TempDir,
    project: PathBuf,
    host: ChatHost,
    claude: MockProvider,
}

impl Copy {
    fn new() -> Self {
        let base = tempfile::tempdir().unwrap();
        let isolation = Isolation::create(&base.path().join("copies"), &Policy::default()).unwrap();
        let project = isolation.project(Path::new("p")).unwrap();
        std::fs::create_dir_all(project.join(".milagre")).unwrap();
        let state = json!({ "next_id": 10, "worktrees": { "1": { "id": 1, "path": "/tmp/wt", "name": "main" } }, "sessions": { "1": { "id": 1, "worktree_id": 1 } }, "messages": [] });
        std::fs::write(
            project.join(".milagre/coordination.json"),
            state.to_string(),
        )
        .unwrap();
        let mut host = ChatHost::new(ProjectStates::new(isolation, Timing::default(), NOW));
        let claude = MockProvider::new("claude");
        host.register(Box::new(claude.clone()));
        host.open_project(&project).unwrap();
        Copy {
            _base: base,
            project,
            host,
            claude,
        }
    }

    fn chat(&self) -> String {
        format!("{}#1", self.project.display())
    }

    fn send(&mut self, body: &str, client: &str) {
        let request = json!({ "projectPath": self.project.display().to_string(), "sessionId": 1, "provider": "claude", "model": "m", "permissionMode": "default", "body": body, "clientMessageId": client });
        self.host.send(&request).unwrap();
        self.pump();
    }

    fn emit(&mut self, event: Value) {
        self.claude.emit(&self.chat(), event);
        self.pump();
    }

    fn pump(&mut self) {
        let errors = self.host.pump();
        assert!(errors.is_empty(), "{errors:?}");
    }

    fn limit(&mut self, account: &str) {
        self.emit(json!({ "type": "turn-failed", "message": "Usage limit reached", "limit": { "provider": "claude", "accountId": account, "resetsAt": iso(NOW + HOUR) } }));
    }

    fn session(&self) -> Value {
        self.host
            .states
            .current(&self.project)
            .unwrap()
            .sessions()
            .unwrap()["1"]
            .clone()
    }

    fn messages(&self) -> Vec<Value> {
        self.host
            .states
            .current(&self.project)
            .unwrap()
            .message_list()
            .iter()
            .map(|m| m.value().clone())
            .collect()
    }

    fn schedule(&mut self, mode: LimitMode, account: &str) -> bool {
        let token = self.host.limit_resume_token(&self.chat());
        self.host
            .schedule_limit_resume(&self.project, 1, mode, &json!(account), &token)
            .unwrap()
    }

    fn run(&mut self, account: &str) -> bool {
        let token = self.host.limit_resume_token(&self.chat());
        let send = self.session()["limitResume"]["sendId"]
            .as_str()
            .unwrap_or_default()
            .to_string();
        let sent = self
            .host
            .run_limit_resume(&self.project, 1, &json!(account), &token, &send)
            .unwrap();
        self.pump();
        sent
    }

    fn prompts(&self) -> Vec<Value> {
        self.claude
            .state
            .lock()
            .unwrap()
            .turns
            .iter()
            .map(|turn| turn["prompt"].clone())
            .collect()
    }
}

#[test]
fn a_limited_turn_is_recorded_scheduled_and_continued_after_its_reset() {
    let mut copy = Copy::new();
    copy.send("Write the report", "c1");
    copy.limit("acc");
    let messages = copy.messages();
    let input = messages.iter().find(|m| m["role"] == "user").unwrap()["id"].clone();
    let source = messages.last().unwrap();
    assert_eq!(source["context"]["kind"], "limit");
    assert_eq!(
        copy.session()["limitTurn"],
        json!({ "provider": "claude", "accountId": "acc", "at": iso(NOW + HOUR), "sourceMessageId": source["id"], "inputMessageId": input, "stoppedAt": NOW, "automatic": true, "turn": { "provider": "claude", "model": "m", "permissionMode": "default", "prompt": "Write the report" } })
    );

    assert!(!copy.schedule(LimitMode::Automatic, "other"));
    assert!(copy.schedule(LimitMode::Automatic, "acc"));
    assert!(
        !copy.schedule(LimitMode::Automatic, "acc"),
        "one continuation per limited turn"
    );
    let pending = copy.session()["limitResume"].clone();
    assert_eq!(pending["mode"], "automatic");
    assert_eq!(
        pending["expiresAt"],
        json!(NOW + HOUR + RESET_ALLOWANCE_MS + DAY_MS)
    );

    copy.host.states.advance(NOW + HOUR);
    assert!(!copy.run("acc"), "the reset's allowance hasn't passed");
    copy.host.states.advance(NOW + HOUR + RESET_ALLOWANCE_MS);
    assert!(copy.run("acc"));
    assert_eq!(
        copy.prompts(),
        [json!("Write the report"), json!("Write the report")]
    );
    let sent = copy.messages().last().unwrap().clone();
    assert_eq!(sent["body"], "Continued after the usage limit reset");
    assert_eq!(sent["context"], json!({ "kind": "limit-reset" }));
    assert_eq!(sent["clientMessageId"], pending["sendId"]);
    let session = copy.session();
    assert!(session.get("limitResume").is_none() && session.get("limitTurn").is_none());
}

#[test]
fn a_chat_with_its_agent_session_continues_with_the_reset_prompt() {
    let mut copy = Copy::new();
    copy.send("Write the report", "c1");
    copy.emit(json!({ "type": "session-started", "nativeId": "native-1" }));
    copy.limit("acc");
    assert!(copy.session()["limitTurn"]["turn"].get("prompt").is_none());
    assert!(copy.schedule(LimitMode::Manual, "acc"));
    copy.host.states.advance(NOW + HOUR + RESET_ALLOWANCE_MS);
    assert!(copy.run("acc"));
    assert_eq!(copy.prompts().last().unwrap(), &json!(RESET_PROMPT));
}

#[test]
fn a_newer_message_invalidates_a_continuation_not_yet_sent() {
    let mut copy = Copy::new();
    copy.send("Write the report", "c1");
    copy.limit("acc");
    assert!(copy.schedule(LimitMode::Automatic, "acc"));
    let token = copy.host.limit_resume_token(&copy.chat());
    copy.send("Never mind", "c2");
    assert!(!copy.host.limit_token_valid(&token));
    assert!(copy.session().get("limitResume").is_none());
}

#[test]
fn a_continuation_for_another_account_is_cancelled_and_stops_resuming() {
    let mut copy = Copy::new();
    copy.send("Write the report", "c1");
    copy.limit("acc");
    assert!(copy.schedule(LimitMode::Automatic, "acc"));
    copy.host.states.advance(NOW + HOUR + RESET_ALLOWANCE_MS);
    assert!(!copy.run("switched"));
    let session = copy.session();
    assert!(session.get("limitResume").is_none());
    assert_eq!(session["limitTurn"]["automatic"], false);
    assert!(!copy.schedule(LimitMode::Manual, "acc"), "its reset passed");
    assert_eq!(copy.prompts().len(), 1);
}

#[test]
fn a_continuation_cancelled_by_its_send_id_invalidates_its_token() {
    let mut copy = Copy::new();
    copy.send("Write the report", "c1");
    copy.limit("acc");
    assert!(copy.schedule(LimitMode::Manual, "acc"));
    let token = copy.host.limit_resume_token(&copy.chat());
    assert!(!copy
        .host
        .cancel_limit_resume(&copy.project, 1, Some("wrong"))
        .unwrap());
    assert!(copy.host.limit_token_valid(&token));
    let send = copy.session()["limitResume"]["sendId"]
        .as_str()
        .unwrap()
        .to_string();
    assert!(copy
        .host
        .cancel_limit_resume(&copy.project, 1, Some(&send))
        .unwrap());
    assert!(!copy.host.limit_token_valid(&token));
}
