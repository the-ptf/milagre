//! What runtime.cjs wraps around ChatHost: native turn records (chat-edit.cjs `started`), `beforeSend`, `beforeTask`,
//! ChatTitles and `addNote`.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use milagre_owner_store::chat_host::{ChatHost, MockProvider, TitleAsk, TitleWork};
use milagre_owner_store::isolation::{Isolation, Policy};
use milagre_owner_store::states::{ProjectStates, Timing};
use serde_json::{json, Value};

struct Copy {
    _base: tempfile::TempDir,
    project: PathBuf,
    host: ChatHost,
    claude: MockProvider,
    codex: MockProvider,
}

impl Copy {
    fn new(sessions: Value, messages: Value) -> Self {
        let base = tempfile::tempdir().unwrap();
        let isolation = Isolation::create(&base.path().join("copies"), &Policy::default()).unwrap();
        let project = isolation.project(Path::new("p")).unwrap();
        std::fs::create_dir_all(project.join(".milagre")).unwrap();
        let state = json!({ "next_id": 10, "worktrees": { "1": { "id": 1, "path": "/tmp/wt", "name": "main" } }, "sessions": sessions, "messages": messages });
        std::fs::write(
            project.join(".milagre/coordination.json"),
            state.to_string(),
        )
        .unwrap();
        let mut host = ChatHost::new(ProjectStates::new(isolation, Timing::default(), 0));
        let claude = MockProvider::new("claude");
        let codex = MockProvider::new("codex");
        host.register(Box::new(claude.clone()));
        host.register(Box::new(codex.clone()));
        host.open_project(&project).unwrap();
        Copy {
            _base: base,
            project,
            host,
            claude,
            codex,
        }
    }

    fn plain() -> Self {
        Copy::new(json!({ "1": { "id": 1, "worktree_id": 1 } }), json!([]))
    }

    fn chat(&self) -> String {
        format!("{}#1", self.project.display())
    }

    fn send(&mut self, provider: &str, body: &str, client: &str) {
        let request = json!({ "projectPath": self.project.display().to_string(), "sessionId": 1, "provider": provider, "model": "m", "body": body, "clientMessageId": client });
        self.host.send(&request).unwrap();
        let errors = self.host.pump();
        assert!(errors.is_empty(), "{errors:?}");
    }

    fn end(&mut self, provider: &MockProvider) {
        provider.emit(&self.chat(), json!({ "type": "turn-completed" }));
        let errors = self.host.pump();
        assert!(errors.is_empty(), "{errors:?}");
    }

    fn messages(&self) -> Vec<Value> {
        self.host
            .states
            .current(&self.project)
            .map(|state| {
                state
                    .message_list()
                    .iter()
                    .map(|m| m.value().clone())
                    .collect()
            })
            .unwrap_or_default()
    }

    fn user(&self, client: &str) -> Value {
        self.messages()
            .into_iter()
            .find(|m| m["clientMessageId"] == client)
            .unwrap()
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
}

#[test]
fn native_records_stay_off_without_the_runtime() {
    let mut copy = Copy::plain();
    copy.claude
        .state
        .lock()
        .unwrap()
        .start_results
        .push_back(json!({ "turnId": "t", "steered": false, "promptId": "prompt-1" }));
    copy.send("claude", "hi", "c1");
    assert_eq!(copy.user("c1").get("native"), None);
}

#[test]
fn a_started_claude_turn_keeps_its_prompt_on_the_message() {
    let mut copy = Copy::plain();
    copy.host.native_turns = true;
    copy.claude
        .state
        .lock()
        .unwrap()
        .start_results
        .push_back(json!({ "turnId": "t", "steered": false, "promptId": "prompt-1" }));
    copy.send("claude", "hi", "c1");
    assert_eq!(
        copy.user("c1")["native"],
        json!({ "provider": "claude", "prompt": "prompt-1" })
    );
    let keys: Vec<String> = copy
        .user("c1")
        .as_object()
        .unwrap()
        .keys()
        .cloned()
        .collect();
    assert_eq!(keys.last().map(String::as_str), Some("native"));
}

#[test]
fn a_started_codex_turn_keeps_its_turn_and_steering_on_the_message() {
    let mut copy = Copy::plain();
    copy.host.native_turns = true;
    copy.codex
        .state
        .lock()
        .unwrap()
        .start_results
        .push_back(json!({ "turnId": "codex-turn", "steered": true }));
    copy.send("codex", "hi", "c1");
    assert_eq!(
        copy.user("c1")["native"],
        json!({ "provider": "codex", "turn": "codex-turn", "steered": true })
    );
}

#[test]
fn a_claude_start_without_a_prompt_id_records_nothing() {
    let mut copy = Copy::plain();
    copy.host.native_turns = true;
    copy.send("claude", "hi", "c1");
    assert_eq!(copy.user("c1").get("native"), None);
}

#[test]
fn before_send_completes_the_request_the_provider_gets() {
    let mut copy = Copy::plain();
    copy.host.set_before_send(Box::new(|request| {
        request.insert("replies".into(), json!("normal"));
        request.insert("tldrEnabled".into(), json!(false));
    }));
    copy.send("claude", "hi", "c1");
    let turns = copy.claude.state.lock().unwrap().turns.clone();
    assert_eq!(turns[0]["replies"], "normal");
    assert_eq!(turns[0]["tldrEnabled"], false);
}

#[test]
fn before_task_hears_each_new_task_with_its_saved_message() {
    let mut copy = Copy::plain();
    let heard = Arc::new(Mutex::new(Vec::new()));
    let sink = heard.clone();
    copy.host.set_before_task(Box::new(move |request| {
        sink.lock().unwrap().push(request.clone())
    }));
    copy.send("claude", "hi", "c1");
    let heard = heard.lock().unwrap().clone();
    assert_eq!(heard.len(), 1);
    assert_eq!(heard[0]["chatId"], json!(copy.chat()));
    assert_eq!(heard[0]["sessionId"], 1);
    assert_eq!(heard[0]["messageId"], copy.user("c1")["id"]);
    assert_eq!(heard[0]["body"], "hi");
}

#[test]
fn a_turn_end_is_heard_before_the_queued_message_it_starts() {
    let mut copy = Copy::plain();
    let heard = Arc::new(Mutex::new(Vec::new()));
    let (began, ended) = (heard.clone(), heard.clone());
    copy.host.set_before_task(Box::new(move |request| {
        began
            .lock()
            .unwrap()
            .push(format!("begin {}", request["body"].as_str().unwrap()))
    }));
    copy.host.set_turn_ended(Box::new(move |chat| {
        ended.lock().unwrap().push(format!("end {chat}"))
    }));
    copy.send("claude", "first", "c1");
    let request = json!({ "projectPath": copy.project.display().to_string(), "sessionId": 1, "provider": "claude", "model": "m", "body": "second", "clientMessageId": "c2", "delivery": "queue" });
    copy.host.send(&request).unwrap();
    assert!(copy.host.pump().is_empty());
    let claude = copy.claude.clone();
    claude.emit(
        &copy.chat(),
        json!({ "type": "session-started", "nativeId": "native-1" }),
    );
    copy.end(&claude);
    assert_eq!(
        *heard.lock().unwrap(),
        [
            "begin first".to_string(),
            format!("end {}", copy.chat()),
            "begin second".to_string()
        ]
    );
}

#[test]
fn a_pending_title_asks_for_one_from_the_first_message() {
    let mut copy = Copy::new(
        json!({ "1": { "id": 1, "worktree_id": 1, "provider": "codex", "titlePending": true } }),
        json!([{ "id": 3, "session_id": 1, "role": "user", "body": "Fix the login bug" }]),
    );
    let project = copy.project.clone();
    assert_eq!(copy.host.titles_pending(&project).unwrap(), vec![1]);
    assert_eq!(
        copy.host.title_work(&project, 1).unwrap(),
        TitleWork::Ask(TitleAsk {
            provider: "codex".into(),
            model: None,
            prompt: "<first_message>\nFix the login bug\n</first_message>".into(),
        })
    );
    copy.host
        .settle_title(&project, 1, Some("Login bug fix"))
        .unwrap();
    let session = copy.session();
    assert_eq!(session.get("titlePending"), None);
    assert_eq!(session["generatedTitle"], "Login bug fix");
    assert_eq!(
        copy.host.title_work(&project, 1).unwrap(),
        TitleWork::Nothing
    );
}

#[test]
fn a_named_chat_settles_without_asking() {
    let mut copy = Copy::new(
        json!({ "1": { "id": 1, "worktree_id": 1, "title": "Mine", "titlePending": true } }),
        json!([{ "id": 3, "session_id": 1, "role": "user", "body": "Fix it" }]),
    );
    let project = copy.project.clone();
    assert_eq!(
        copy.host.title_work(&project, 1).unwrap(),
        TitleWork::Settle
    );
    copy.host.settle_title(&project, 1, Some("Other")).unwrap();
    let session = copy.session();
    assert_eq!(session.get("titlePending"), None);
    assert_eq!(session.get("generatedTitle"), None);
}

#[test]
fn a_long_first_message_is_cut_at_4000_utf16_units() {
    let body = "é".repeat(3000) + &"😀".repeat(1000);
    let mut copy = Copy::new(
        json!({ "1": { "id": 1, "worktree_id": 1, "titlePending": true } }),
        json!([{ "id": 3, "session_id": 1, "role": "user", "body": body }]),
    );
    let project = copy.project.clone();
    let TitleWork::Ask(ask) = copy.host.title_work(&project, 1).unwrap() else {
        panic!("no ask");
    };
    assert_eq!(ask.provider, "claude");
    let inner = ask
        .prompt
        .strip_prefix("<first_message>\n")
        .unwrap()
        .strip_suffix("\n</first_message>")
        .unwrap();
    assert_eq!(inner.encode_utf16().count(), 4000);
}

#[test]
fn a_note_on_an_idle_chat_shows_at_once() {
    let mut copy = Copy::plain();
    let chat = copy.chat();
    copy.host
        .add_note(
            &chat,
            "Undid 1 file",
            json!({ "kind": "checkpoint-restore" }),
        )
        .unwrap();
    let messages = copy.messages();
    assert_eq!(
        messages.last().unwrap(),
        &json!({ "id": 10, "session_id": 1, "body": "Undid 1 file", "context": { "kind": "checkpoint-restore" }, "role": "assistant" })
    );
    let keys: Vec<String> = messages
        .last()
        .unwrap()
        .as_object()
        .unwrap()
        .keys()
        .cloned()
        .collect();
    assert_eq!(keys, ["id", "session_id", "body", "context", "role"]);
}

#[test]
fn a_note_during_a_turn_shows_when_it_ends() {
    let mut copy = Copy::plain();
    let chat = copy.chat();
    copy.send("claude", "hi", "c1");
    copy.host
        .add_note(&chat, "Later", json!({ "kind": "x" }))
        .unwrap();
    assert!(!copy.messages().iter().any(|m| m["body"] == "Later"));
    let claude = copy.claude.clone();
    copy.end(&claude);
    let note = copy
        .messages()
        .into_iter()
        .find(|m| m["body"] == "Later")
        .unwrap();
    assert_eq!(note["role"], "assistant");
}

#[test]
fn a_note_for_a_missing_chat_is_refused() {
    let mut copy = Copy::plain();
    let chat = format!("{}#7", copy.project.display());
    let error = copy
        .host
        .add_note(&chat, "x", json!({}))
        .unwrap_err()
        .to_string();
    assert!(error.contains("no longer exists"), "{error}");
}

#[test]
fn a_named_chat_with_a_nonstring_first_body_still_settles() {
    let mut copy = Copy::new(
        json!({ "1": { "id": 1, "worktree_id": 1, "generatedTitle": "Kept", "titlePending": true } }),
        json!([{ "id": 3, "session_id": 1, "role": "user", "body": 7 }]),
    );
    let project = copy.project.clone();
    assert_eq!(
        copy.host.title_work(&project, 1).unwrap(),
        TitleWork::Settle
    );
}

#[test]
fn a_title_reply_is_read_as_node_reads_it() {
    use milagre_owner_store::chat_host::title_from_reply;
    assert_eq!(
        title_from_reply(r#"{"title":"Fix login"}"#),
        Some("Fix login".into())
    );
    let fence = "`".repeat(3);
    assert_eq!(
        title_from_reply(&format!(
            "Sure:\n{fence}JSON\n{{\"title\": \"  Fenced one \"}}\n{fence}\nbye"
        )),
        Some("Fenced one".into())
    );
    assert_eq!(
        title_from_reply("noise {\"title\":\"Braced\"} tail"),
        Some("Braced".into())
    );
    assert_eq!(title_from_reply(r#"{"title":"two\nlines"}"#), None);
    assert_eq!(title_from_reply(r#"{"title":"   "}"#), None);
    assert_eq!(title_from_reply(r#"{"title":5}"#), None);
    assert_eq!(title_from_reply("not json"), None);
    let long = "é".repeat(60);
    assert_eq!(
        title_from_reply(&format!(r#"{{"title":"{long}"}}"#)),
        Some(long.clone())
    );
    let wide = "😀".repeat(31);
    assert_eq!(title_from_reply(&format!(r#"{{"title":"{wide}"}}"#)), None);
}
