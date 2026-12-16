use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{Value, json};

use super::fake::Fake;
use crate::data::{
    Action, ChatAction, ChatId, ChatPatch, Delivery, HostWrite, Isolation, LinkEnd, NewChatRequest, OutgoingImage, OutgoingMessage,
    PermissionMode, PrActionSend, ScopeKey, SentAnswer, WorktreeId, now,
};
use crate::live::calls::WRITES;
use crate::live::driver::block_on;
use crate::live::writes::{self, Archives, Calls, Context, DELETE_UNDO, Schedule, Style};

struct At {
    running: bool,
}

impl Context for At {
    fn worktree(&self, _scope: &str, chat: ChatId) -> Option<WorktreeId> {
        (chat != 404).then_some(3)
    }

    fn checkout(&self, _scope: &str) -> Option<WorktreeId> {
        Some(1)
    }

    fn worktree_at(&self, computer: &str, folder: &str) -> Option<(String, WorktreeId)> {
        (computer == "studio" && folder == "/work/checkouts/feature").then(|| ("studio|/work/app".into(), 6))
    }

    fn style(&self) -> Style {
        Style { concise: false }
    }

    fn running(&self, _chat_key: &str) -> bool {
        self.running
    }

    fn model(&self, _scope: &str, _chat: ChatId) -> (Arc<str>, Arc<str>) {
        ("codex".into(), "".into())
    }

    fn permission(&self) -> PermissionMode {
        PermissionMode::Auto
    }
}

const AT: At = At { running: false };

fn calls(fake: &Arc<Fake>) -> Calls {
    fake.clone()
}

fn message(body: &str) -> OutgoingMessage {
    OutgoingMessage {
        body: body.into(),
        files: Vec::new(),
        images: Vec::new(),
        provider: "claude".into(),
        model: "claude-opus".into(),
        effort: None,
        fast_mode: false,
        ultracode: false,
        permission: PermissionMode::Ask,
        delivery: Delivery::Now,
    }
}

fn request(args: &Value) -> &Value {
    &args[0]
}

#[test]
fn a_message_goes_out_as_mains_chat_send_request() {
    let fake = Fake::new();
    let mut sent = message("Fix the test");
    sent.files = vec!["/work/app/notes.md".into()];
    sent.images = vec![
        OutgoingImage { index: 1, name: "shot.png".into(), path: Some("/tmp/shot.png".into()), bytes: 10, data: None },
        OutgoingImage { index: 2, name: "pasted.png".into(), path: None, bytes: 10, data: None },
    ];
    sent.effort = Some("high".into());
    sent.delivery = Delivery::Queue;
    let action = Action::Send { scope: ScopeKey::project("local", "/work/app"), chat: 7, message: sent };
    now(writes::composer(&calls(&fake), &AT, action)).unwrap();
    let (lane, computer, method, args) = fake.sent().remove(0);
    assert_eq!((lane.as_str(), computer.as_str(), method.as_str()), (WRITES, "local", "chat:send"));
    let body = request(&args);
    assert_eq!(body["projectPath"], "/work/app");
    assert_eq!((body["sessionId"].as_u64(), body["worktreeId"].as_u64()), (Some(7), Some(3)));
    assert_eq!(body["prompt"], "Fix the test\n\nAttached files:\n/work/app/notes.md");
    assert_eq!(body["images"], json!([{ "id": "image-1", "name": "shot.png", "path": "/tmp/shot.png" }]));
    assert_eq!((body["delivery"].as_str(), body["effort"].as_str()), (Some("queue"), Some("high")));
    assert_eq!(body["replies"].as_str(), Some("normal"));
    assert!(body.get("tldrEnabled").is_none(), "main's chat:send no longer takes it");
    assert_eq!((body["permissionMode"].as_str(), body["provider"].as_str()), (Some("ask"), Some("claude")));
    assert_eq!(body["clientMessageId"].as_str().map(str::len), Some(36));
}

#[test]
fn a_link_chat_goes_out_as_mains_link_send_request() {
    let fake = Fake::new();
    let link = "0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b";
    let scope = ScopeKey(format!("milagre-link:{link}").into());
    now(writes::composer(&calls(&fake), &AT, Action::Send { scope, chat: 4, message: message("Ask the API side") })).unwrap();
    let (_, computer, method, args) = fake.sent().remove(0);
    assert_eq!((computer.as_str(), method.as_str()), ("local", "link:send"));
    let body = request(&args);
    assert_eq!((body["linkId"].as_str(), body["sessionId"].as_u64()), (Some(link), Some(4)));
    assert!(body.get("projectPath").is_none() && body.get("worktreeId").is_none());
    assert_eq!(body["body"], "Ask the API side");
}

#[test]
fn a_paired_computers_chat_is_sent_through_it_with_compact_and_pr_actions_on_top() {
    let fake = Fake::new();
    let scope = ScopeKey::project("box", "/srv/api");
    now(writes::composer(&calls(&fake), &AT, Action::Compact { scope: scope.clone(), chat: 2, message: message("/compact") })).unwrap();
    let pr = PrActionSend { action: "fix-checks".into(), pr: 12, url: "https://github.com/o/r/pull/12".into(), prompt: "Fix CI".into() };
    now(writes::composer(&calls(&fake), &AT, Action::PrAction { scope, chat: 2, message: message("Fix checks"), pr })).unwrap();
    let sent = fake.sent();
    assert!(sent.iter().all(|(_, computer, method, _)| computer == "box" && method == "chat:send"), "{sent:?}");
    assert_eq!(request(&sent[0].3)["compact"], true);
    assert_eq!(request(&sent[0].3)["projectPath"], "box|/srv/api");
    assert_eq!(request(&sent[1].3)["prompt"], "Fix CI");
    assert_eq!(request(&sent[1].3)["prAction"], json!({ "action": "fix-checks", "pr": 12, "url": "https://github.com/o/r/pull/12" }));
}

#[test]
fn a_chat_that_is_not_loaded_is_not_sent() {
    let fake = Fake::new();
    let action = Action::Send { scope: ScopeKey::project("local", "/work/app"), chat: 404, message: message("hi") };
    assert!(now(writes::composer(&calls(&fake), &AT, action)).is_err());
    assert!(fake.sent().is_empty());
}

#[test]
fn stops_queue_moves_and_restore_use_mains_methods() {
    let fake = Fake::new();
    let scope = ScopeKey::project("local", "/work/app");
    let c = calls(&fake);
    now(writes::composer(&c, &AT, Action::Interrupt { scope: scope.clone(), chat: 7 })).unwrap();
    now(writes::composer(&c, &AT, Action::SendQueuedNow { scope: scope.clone(), chat: 7, id: "q1".into() })).unwrap();
    now(writes::composer(&c, &AT, Action::RemoveQueued { scope: scope.clone(), chat: 7, id: "q2".into() })).unwrap();
    now(writes::composer(&c, &AT, Action::Restore { scope, chat: 7 })).unwrap();
    assert_eq!(fake.methods(), ["agent:interrupt", "chat:queue-send", "chat:queue-remove", "chat:patch"]);
    assert_eq!(fake.args("agent:interrupt"), json!(["/work/app#7"]));
    assert_eq!(fake.args("chat:queue-send"), json!(["/work/app#7", "q1"]));
    assert_eq!(fake.args("chat:patch"), json!(["/work/app", 7, { "archived": false }]));
}

#[test]
fn a_new_chat_in_this_checkout_names_no_chat_and_answers_the_one_the_host_made() {
    let fake = Fake::new();
    fake.answer("chat:send", json!({ "sessionId": 11 }));
    let request = NewChatRequest {
        computer: "local".into(),
        project: "/work/app".into(),
        isolation: Isolation::Local,
        message: message("Start"),
        github_issue: None,
        checkout: None,
    };
    let key = now(writes::start_chat(&calls(&fake), &AT, request)).unwrap();
    assert_eq!(key.as_deref(), Some("/work/app#11"));
    let body = fake.args("chat:send");
    assert_eq!((body[0]["sessionId"].clone(), body[0]["worktreeId"].as_u64()), (Value::Null, Some(1)));
    let fake = Fake::new();
    fake.answer("chat:send", json!({ "sessionId": 12 }));
    let request = NewChatRequest { checkout: Some(7), message: message("Start"), ..request_in("/work/app") };
    now(writes::start_chat(&calls(&fake), &AT, request)).unwrap();
    assert_eq!(fake.args("chat:send")[0]["worktreeId"].as_u64(), Some(7), "the checkout the branch chip picked");
}

fn request_in(project: &str) -> NewChatRequest {
    NewChatRequest {
        computer: "local".into(),
        project: project.into(),
        isolation: Isolation::Local,
        message: message(""),
        github_issue: None,
        checkout: None,
    }
}

#[test]
fn a_new_chat_in_a_new_worktree_creates_it_first_then_sends_to_the_chat_it_made() {
    let fake = Fake::new();
    let sessions = json!({ "4": { "id": 4, "worktree_id": 1 }, "9": { "id": 9, "worktree_id": 6 } });
    fake.answer("worktree:create", json!({ "worktreeId": 6, "project": { "state": { "sessions": sessions } } }));
    let request = NewChatRequest {
        computer: "box".into(),
        project: "/srv/api".into(),
        isolation: Isolation::Worktree,
        message: message("Add login"),
        github_issue: None,
        checkout: None,
    };
    let key = block_on(writes::start_chat(&calls(&fake), &AT, request)).unwrap();
    assert_eq!(key.as_deref(), Some("box|/srv/api#9"));
    assert_eq!(fake.methods(), ["worktree:create", "chat:send"]);
    assert_eq!(fake.args("worktree:create"), json!([{ "projectPath": "box|/srv/api", "useProjectBase": true, "prompt": "Add login" }]));
    let body = fake.args("chat:send");
    assert_eq!((body[0]["sessionId"].as_u64(), body[0]["worktreeId"].as_u64()), (Some(9), Some(6)));
}

#[test]
fn a_github_issue_starts_its_chat_in_a_new_worktree_named_after_it() {
    let fake = Fake::new();
    let sessions = json!({ "9": { "id": 9, "worktree_id": 6 } });
    fake.answer("worktree:create", json!({ "worktreeId": 6, "project": { "state": { "sessions": sessions } } }));
    let issue = crate::data::GithubIssueStart { repo: "alex/fieldnotes".into(), number: 224, note: Some(" only the search box ".into()) };
    let request = NewChatRequest {
        computer: "local".into(),
        project: "/work/app".into(),
        isolation: Isolation::Local,
        message: message("Work on GitHub issue alex/fieldnotes#224"),
        github_issue: Some(issue),
        checkout: None,
    };
    let key = block_on(writes::start_chat(&calls(&fake), &AT, request)).unwrap();
    assert_eq!(key.as_deref(), Some("/work/app#9"));
    assert_eq!(fake.methods(), ["worktree:create", "chat:send"], "an issue always gets its own Worktree");
    assert_eq!(fake.args("worktree:create")[0]["githubIssue"], json!({ "repo": "alex/fieldnotes", "number": 224 }));
    assert_eq!(
        fake.args("chat:send")[0]["githubIssue"],
        json!({ "repo": "alex/fieldnotes", "number": 224, "note": "only the search box" })
    );
}

#[test]
fn a_failed_send_says_what_failed_in_mains_words() {
    let fake = Fake::new();
    fake.refuse("chat:send", "Error invoking remote method 'chat:send': Error: The agent is busy.");
    let sent = Action::Send { scope: ScopeKey::project("local", "/work/app"), chat: 7, message: message("Hi") };
    let error = now(writes::composer(&calls(&fake), &AT, sent)).unwrap_err();
    assert_eq!(error.to_string(), "Could not send the message: The agent is busy.");
    fake.refuse("worktree:create", "No base branch.");
    let request = NewChatRequest {
        computer: "local".into(),
        project: "/work/app".into(),
        isolation: Isolation::Worktree,
        message: message("Go"),
        github_issue: None,
        checkout: None,
    };
    let error = block_on(writes::start_chat(&calls(&fake), &AT, request)).unwrap_err();
    assert_eq!(error.to_string(), "Could not create the worktree: No base branch.");
}

#[test]
fn approvals_questions_and_subagents_answer_as_main_does() {
    let fake = Fake::new();
    fake.answer("subagent:stop", json!({ "requiresSessionStop": true }));
    fake.answer("chat:fork", json!({ "sessionId": 12 }));
    let c = calls(&fake);
    let chat = "/work/app#7".to_owned();
    let permission = ChatAction::RespondPermission { chat: chat.clone(), request_id: "r1".into(), answer: SentAnswer::AllowForChat };
    now(writes::chat(&c, permission)).unwrap();
    let answers = Some(vec![("q1".into(), vec!["Yes".into()])]);
    now(writes::chat(&c, ChatAction::AnswerQuestion { chat: chat.clone(), request_id: "r2".into(), answers })).unwrap();
    now(writes::chat(&c, ChatAction::AnswerQuestion { chat: chat.clone(), request_id: "r3".into(), answers: None })).unwrap();
    let stopped = now(writes::chat(&c, ChatAction::StopSubagent { chat: chat.clone(), id: "s1".into(), session: false })).unwrap();
    assert!(stopped.requires_session_stop);
    let forked = now(writes::chat(&c, ChatAction::ForkChat { chat: chat.clone(), message: 40 })).unwrap();
    assert_eq!(forked.chat_key.as_deref(), Some("/work/app#12"));
    now(writes::chat(&c, ChatAction::ArchiveSubagent { chat, id: "s1".into() })).unwrap();
    let sent = fake.sent();
    assert_eq!(sent[0].3, json!([{ "chatId": "/work/app#7", "requestId": "r1", "decision": "allow-for-chat" }]));
    assert_eq!(sent[1].3, json!([{ "chatId": "/work/app#7", "requestId": "r2", "answers": { "q1": ["Yes"] } }]));
    assert_eq!(sent[2].3, json!([{ "chatId": "/work/app#7", "requestId": "r3", "answers": null }]));
    assert_eq!(sent[3].3, json!(["/work/app#7", "s1", false]));
    assert_eq!(sent[4].3, json!(["/work/app", 7, { "messageId": 40 }]));
    assert_eq!(sent[5].3, json!(["/work/app", 7, "s1", true]));
}

#[test]
fn a_checkpoint_restores_every_file_without_a_conflict() {
    let fake = Fake::new();
    let files = json!([{ "key": "a", "conflict": false }, { "key": "b", "conflict": true }]);
    fake.answer("checkpoint:preview", json!({ "token": "t1", "files": files }));
    block_on(writes::chat(&calls(&fake), ChatAction::RestoreCheckpoint { chat: "box|/srv/api#3".into(), checkpoint: "c9".into() }))
        .unwrap();
    assert_eq!(fake.methods(), ["checkpoint:preview", "checkpoint:restore"]);
    assert!(fake.sent().iter().all(|(_, computer, _, _)| computer == "box"));
    assert_eq!(fake.args("checkpoint:preview"), json!([{ "chatId": "box|/srv/api#3", "id": "c9" }]));
    let restore = json!([{ "chatId": "box|/srv/api#3", "token": "t1", "decisions": { "a": "restore", "b": "keep" }, "approved": true }]);
    assert_eq!(fake.args("checkpoint:restore"), restore);
}

#[test]
fn sidebar_writes_reach_the_host_and_this_devices_own_stay_here() {
    let fake = Fake::new();
    let c = calls(&fake);
    let archives = Archives::new(Arc::new(|_, _| {}));
    let host = |write| now(writes::host(&c, &AT, &archives, write)).unwrap();
    host(HostWrite::PatchChat { chat: "/work/app#7".into(), patch: ChatPatch::DoneAt(Some(5)) });
    host(HostWrite::PatchChat { chat: "/work/app#7".into(), patch: ChatPatch::Detach });
    host(HostWrite::SetProjectHidden { scope: "/work/app".into(), hidden: true });
    host(HostWrite::AddLink { a: LinkEnd::project("p1"), b: LinkEnd::worktree("p2", "/w/x") });
    host(HostWrite::Pin { chat: "/work/app#7".into(), order: Some(1.0) });
    host(HostWrite::SetFamilyOpen { chat: "/work/app#7".into(), open: true });
    host(HostWrite::AskChat { chat: "/work/app#7".into(), body: "Look".into(), prompt: "Look at the link".into() });
    assert_eq!(fake.methods(), ["chat:patch", "chat:detach", "project:set-hidden", "canvas:link-add", "chat:send"]);
    assert_eq!(fake.args("chat:patch"), json!(["/work/app", 7, { "done": true }]));
    assert_eq!(fake.args("chat:detach"), json!(["/work/app", 7]));
    assert_eq!(fake.args("canvas:link-add"), json!([{ "projectId": "p1" }, { "projectId": "p2", "worktreePath": "/w/x" }]));
    let asked = fake.args("chat:send");
    assert_eq!((asked[0]["body"].as_str(), asked[0]["prompt"].as_str()), (Some("Look"), Some("Look at the link")));
    assert_eq!((asked[0]["provider"].as_str(), asked[0]["permissionMode"].as_str()), (Some("codex"), Some("auto")));
    assert!(asked[0].get("model").is_none());
}

#[test]
fn retry_saving_asks_the_projects_own_computer() {
    let fake = Fake::new();
    let c = calls(&fake);
    let archives = Archives::new(Arc::new(|_, _| {}));
    now(writes::host(&c, &AT, &archives, HostWrite::RetrySave { scope: "box|/srv/api".into() })).unwrap();
    let sent = fake.sent();
    assert_eq!(sent.len(), 1);
    assert_eq!((sent[0].1.as_str(), sent[0].2.as_str()), ("box", "scope:retry-save"));
    assert_eq!(sent[0].3, json!(["box|/srv/api"]));
}

type Waiting = Arc<Mutex<Vec<(Duration, Box<dyn FnOnce() + Send>)>>>;

fn held() -> (Schedule, Waiting) {
    let waiting: Waiting = Arc::default();
    let into = waiting.clone();
    (Arc::new(move |delay, task| into.lock().unwrap().push((delay, task))), waiting)
}

#[test]
fn a_deleted_chat_stops_hides_and_is_deleted_once_its_undo_passes() {
    let fake = Fake::new();
    let (schedule, waiting) = held();
    let archives = Archives::new(schedule);
    let busy = At { running: true };
    now(writes::host(&calls(&fake), &busy, &archives, HostWrite::ArchiveChat { chat: "/work/app#7".into() })).unwrap();
    assert_eq!(fake.methods(), ["agent:interrupt", "chat:patch"]);
    assert_eq!(fake.args("chat:patch"), json!(["/work/app", 7, { "archived": true, "unread": false }]));
    assert!(archives.waiting("/work/app#7"));
    let (delay, task) = waiting.lock().unwrap().remove(0);
    assert_eq!(delay, DELETE_UNDO);
    task();
    assert_eq!(fake.args("chat:delete"), json!(["/work/app", 7]));
    assert!(!archives.waiting("/work/app#7"));
}

#[test]
fn undo_inside_the_window_shows_the_chat_again_and_nothing_is_deleted() {
    let fake = Fake::new();
    let (schedule, waiting) = held();
    let archives = Archives::new(schedule);
    let c = calls(&fake);
    now(writes::host(&c, &AT, &archives, HostWrite::ArchiveChat { chat: "/work/app#7".into() })).unwrap();
    now(writes::host(&c, &AT, &archives, HostWrite::UnarchiveChat { chat: "/work/app#7".into() })).unwrap();
    let (_, task) = waiting.lock().unwrap().remove(0);
    task();
    assert_eq!(fake.methods(), ["chat:patch", "chat:patch"]);
    assert_eq!(fake.args("chat:patch"), json!(["/work/app", 7, { "archived": false }]));
}

#[test]
fn a_new_chat_in_an_existing_worktree_uses_its_project_and_worktree_id() {
    let fake = Fake::new();
    fake.answer("chat:send", json!({ "sessionId": 11 }));
    let request = NewChatRequest {
        computer: "studio".into(),
        project: "/work/checkouts/feature".into(),
        isolation: Isolation::Local,
        message: message("Start"),
        github_issue: None,
        checkout: None,
    };
    let key = now(writes::start_chat(&calls(&fake), &AT, request)).unwrap();
    assert_eq!(key.as_deref(), Some("studio|/work/app#11"));
    let body = fake.args("chat:send");
    assert_eq!(body[0]["projectPath"], "studio|/work/app");
    assert_eq!(body[0]["worktreeId"], 6);
    assert!(body[0]["sessionId"].is_null());
}
