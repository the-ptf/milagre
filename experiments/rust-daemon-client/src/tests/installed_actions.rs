use super::installed_owner::{installed_handshake, installed_pair};
use super::*;
use crate::{SearchOptions, SearchScope};

const MAIN_COMMANDS: &[&str] = &[
    "chats:search",
    "chat:fork",
    "chat:delete",
    "subchat:create",
    "advisor:create",
    "advisor:stop",
    "advisor:retry",
    "subagent:stop",
    "accounts:list",
    "accounts:scope",
    "accounts:assign",
    "secrets:status",
    "secrets:list",
];

#[test]
fn main_desktop_calls_send_the_preload_arguments() {
    let (project, mut peer) = installed_pair();
    let worker = thread::spawn(move || {
        installed_handshake(&mut peer, MAIN_COMMANDS);
        let key = format!("{PROJECT}#4");
        for (method, args) in [
            ("chats:search", json!(["needle", {}])),
            (
                "chats:search",
                json!(["needle", {"scope":PROJECT,"archived":true,"limit":5,"perChat":2}]),
            ),
            ("accounts:list", json!([true])),
            ("accounts:scope", json!([PROJECT, false])),
            ("accounts:assign", json!([PROJECT, "grok", null])),
            ("accounts:assign", json!([PROJECT, "codex", "acct-1"])),
            ("secrets:status", json!([])),
            ("secrets:list", json!([])),
        ] {
            let request = peer.request(method);
            assert_eq!(request["args"], args, "{method}");
            peer.reply(&request, json!({"ok":method}));
        }
        let read = peer.request("project:read");
        peer.reply(&read, json!({"path":PROJECT,"name":"fixture","version":1}));
        for (method, args) in [
            ("chat:fork", json!([PROJECT, 4])),
            ("chat:fork", json!([PROJECT, 4, {"messageId":9}])),
            ("chat:delete", json!([PROJECT, 4])),
            ("subchat:create", json!([key, {"body":"look"}])),
            (
                "subchat:create",
                json!([key, {"body":"look","provider":"pi"}]),
            ),
            (
                "advisor:create",
                json!([key, {"prompt":"why","provider":"codex"}]),
            ),
            ("advisor:stop", json!([key, "adv-1"])),
            ("advisor:retry", json!([key, "adv-1"])),
            ("subagent:stop", json!([key, "sub-1", true])),
        ] {
            let request = peer.request(method);
            assert_eq!(request["args"], args, "{method}");
            peer.reply(&request, json!({"ok":method}));
        }
        peer.closed();
    });
    let (client, _, _) = block_on(project.connect(ClientOptions::default())).unwrap();
    block_on(project.search_messages(&client, "needle", SearchOptions::default())).unwrap();
    block_on(project.search_messages(
        &client,
        "needle",
        SearchOptions {
            scope: SearchScope::ThisProject,
            archived: true,
            limit: Some(5),
            per_chat: Some(2),
        },
    ))
    .unwrap();
    block_on(project.accounts(&client, true)).unwrap();
    block_on(project.account_scope(&client, false)).unwrap();
    block_on(project.assign_account(&client, "grok", None)).unwrap();
    block_on(project.assign_account(&client, "codex", Some("acct-1"))).unwrap();
    block_on(project.secrets_status(&client)).unwrap();
    assert_eq!(
        block_on(project.secrets(&client)).unwrap()["ok"],
        "secrets:list"
    );
    assert_eq!(
        block_on(project.delete_chat(&client, 4)),
        Err(Error::ViewNotOpened)
    );
    block_on(client.load_view(PROJECT)).unwrap();
    block_on(project.fork_chat(&client, 4, None)).unwrap();
    block_on(project.fork_chat(&client, 4, Some(9))).unwrap();
    block_on(project.delete_chat(&client, 4)).unwrap();
    block_on(project.start_subchat(&client, 4, "look", None)).unwrap();
    block_on(project.start_subchat(&client, 4, "look", Some("pi"))).unwrap();
    block_on(project.ask_advisor(&client, 4, "why", Some("codex"))).unwrap();
    block_on(project.stop_advisor(&client, 4, "adv-1")).unwrap();
    block_on(project.retry_advisor(&client, 4, "adv-1")).unwrap();
    assert_eq!(
        block_on(project.stop_subagent(&client, 4, "sub-1", true)).unwrap()["ok"],
        "subagent:stop"
    );
    client.disconnect();
    worker.join().unwrap();
}

#[test]
fn main_desktop_calls_refuse_bad_input_and_other_clients_without_a_request() {
    let (project, mut peer) = installed_pair();
    let worker = thread::spawn(move || {
        installed_handshake(&mut peer, MAIN_COMMANDS);
        let read = peer.request("project:read");
        peer.reply(&read, json!({"path":PROJECT,"name":"fixture","version":1}));
        peer.closed();
    });
    let (client, _, _) = block_on(project.connect(ClientOptions::default())).unwrap();
    block_on(client.load_view(PROJECT)).unwrap();
    assert!(matches!(
        block_on(project.start_subchat(&client, 4, "look", Some("gpt"))),
        Err(Error::InvalidInput {
            field: "provider",
            ..
        })
    ));
    assert!(matches!(
        block_on(project.ask_advisor(&client, 4, "", None)),
        Err(Error::InvalidInput {
            field: "prompt",
            ..
        })
    ));
    assert!(matches!(
        block_on(project.delete_chat(&client, 0)),
        Err(Error::InvalidInput { field: "chat", .. })
    ));
    assert!(matches!(
        block_on(project.assign_account(&client, "nobody", None)),
        Err(Error::InvalidInput {
            field: "provider",
            ..
        })
    ));
    assert!(matches!(
        block_on(project.search_messages(&client, "", SearchOptions::default())),
        Err(Error::InvalidInput { field: "query", .. })
    ));
    let (other, _other_peer) = installed_pair();
    assert_eq!(block_on(other.secrets(&client)), Err(Error::InvalidScope));
    assert_eq!(
        block_on(other.delete_chat(&client, 4)),
        Err(Error::InvalidScope)
    );
    client.disconnect();
    worker.join().unwrap();
}

#[test]
fn main_desktop_calls_need_the_daemon_to_advertise_them() {
    let (project, mut peer) = installed_pair();
    let worker = thread::spawn(move || {
        installed_handshake(&mut peer, &[]);
        peer.closed();
    });
    let (client, _, _) = block_on(project.connect(ClientOptions::default())).unwrap();
    assert_eq!(
        block_on(project.secrets(&client)),
        Err(Error::Capability {
            required: "method:secrets:list".into()
        })
    );
    client.disconnect();
    worker.join().unwrap();
}
