use std::sync::Arc;

use serde_json::json;

use super::{lean_state, snapshot};
use crate::data::SkillScope;
use crate::live::follow::{Landed, land};
use crate::live::reads;
use crate::live::store::Reducer;
use crate::live::topics::Follow;

fn reducer() -> Reducer {
    let mut reducer = Reducer::default().with_clock(Arc::new(|| 42));
    reducer.apply_snapshot(&snapshot(10, lean_state(&[(1, "Parser fix")])), 10).unwrap();
    reducer
}

#[test]
fn a_push_the_store_does_not_fold_moves_its_topic_without_rebuilding_the_window() {
    let mut reducer = reducer();
    let version = reducer.version();
    let effect = reducer.apply_event(11, "routines:changed", json!({})).unwrap();
    assert!(effect.ignored);
    assert!(effect.follow.is_empty());
    assert_eq!(reducer.version(), version);
    assert_eq!(reducer.topics.version("routines:changed"), 1);
    reducer.apply_event(12, "routines:changed", json!({})).unwrap();
    assert_eq!(reducer.topics.version("routines:changed"), 2);
}

#[test]
fn a_push_keeps_its_last_payload_for_the_page_that_reads_it() {
    let mut reducer = reducer();
    assert_eq!(reducer.topics.last("agent:cli-progress"), None);
    let download = json!({ "provider": "codex", "phase": "download", "received": 1, "total": 2 });
    reducer.apply_event(11, "agent:cli-progress", download.clone()).unwrap();
    assert_eq!(reducer.topics.version("agent:cli-progress"), 1);
    assert_eq!(reducer.topics.last("agent:cli-progress"), Some(download));
}

#[test]
fn side_question_pushes_are_kept_per_chat_here_and_from_a_paired_computer() {
    let mut reducer = reducer();
    let mine = json!({ "chatId": "/work/app#7", "btw": { "requestId": "r1", "status": "running" } });
    reducer.apply_event(11, "chat:btw-event", mine.clone()).unwrap();
    let other = json!({ "chatId": "/work/app#8", "btw": null });
    reducer.apply_event(12, "chat:btw-event", other).unwrap();
    assert_eq!(reducer.topics.version("chat:btw-event"), 2);
    assert_eq!(reducer.topics.version("chat:btw-event|/work/app#7"), 1);
    assert_eq!(reducer.topics.last("chat:btw-event|/work/app#7"), Some(mine));
    let remote = json!({ "chatId": "atlas|/srv/api#3", "btw": null });
    let event = json!({ "computerId": "atlas", "channel": "chat:btw-event", "payload": remote.clone() });
    reducer.apply_event(13, "computers:event", event).unwrap();
    assert_eq!(reducer.topics.version("chat:btw-event|atlas|/srv/api#3"), 1);
    assert_eq!(reducer.topics.last("chat:btw-event|atlas|/srv/api#3"), Some(remote));
}

#[test]
fn usage_computers_and_pull_request_pushes_are_read_again_as_main_follows_them() {
    let mut reducer = reducer();
    assert_eq!(reducer.apply_event(11, "usage:changed", json!({})).unwrap().follow, vec![Follow::Usage]);
    assert_eq!(reducer.apply_event(12, "computers:changed", json!({ "computers": [] })).unwrap().follow, vec![Follow::Computers]);
    let pulls = reducer.apply_event(13, "pull-requests:changed", json!({ "projectPath": "/work/app" })).unwrap();
    assert_eq!(pulls.follow, vec![Follow::PullRequests("/work/app".into())]);
}

#[test]
fn a_paired_computers_pushes_read_its_scope_turns_and_prs_and_move_other_topics() {
    let mut reducer = reducer();
    let state = json!({ "computerId": "box", "channel": "project:state", "payload": { "path": "box|/srv/api" } });
    assert_eq!(
        reducer.apply_event(11, "computers:event", state).unwrap().follow,
        vec![Follow::RemoteState { computer: "box".into(), scope: "box|/srv/api".into() }]
    );
    let turn = json!({ "computerId": "box", "channel": "agent:event", "payload": {} });
    assert_eq!(reducer.apply_event(12, "computers:event", turn).unwrap().follow, vec![Follow::RemoteRuns("box".into())]);
    let pulls = json!({ "computerId": "box", "channel": "pull-requests:changed", "payload": { "projectPath": "box|/srv/api" } });
    assert_eq!(reducer.apply_event(13, "computers:event", pulls).unwrap().follow, vec![Follow::PullRequests("box|/srv/api".into())]);
    let designs = json!({ "computerId": "box", "channel": "design-library:changed", "payload": {} });
    assert!(reducer.apply_event(14, "computers:event", designs).unwrap().follow.is_empty());
    assert_eq!(reducer.topics.version("design-library:changed"), 1);
}

#[test]
fn a_paired_computers_usage_push_reads_its_usage_again() {
    let mut reducer = reducer();
    let usage = json!({ "computerId": "box", "channel": "usage:changed", "payload": {} });
    assert_eq!(
        reducer.apply_event(11, "computers:event", usage).unwrap().follow,
        vec![Follow::Cached {
            key: reads::remote_key("usage:cached", "box"),
            computer: "box".into(),
            method: "usage:cached".into(),
            args: "[]".into()
        }]
    );
}

#[test]
fn a_followed_read_lands_in_the_store_and_wakes_the_window() {
    let mut reducer = reducer();
    let version = reducer.version();
    land(&mut reducer, Landed::Cached("project:files|/work/app".into(), json!(["src/main.rs"])));
    assert!(reducer.version() > version);
    assert_eq!(reducer.cached["project:files|/work/app"].1, json!(["src/main.rs"]));
}

#[test]
fn skills_are_ready_once_their_read_lands() {
    let mut reducer = reducer();
    let key = reads::skills_key("/work/app");
    assert!(!reducer.cached.contains_key(&key), "loading until the host answers");
    land(&mut reducer, Landed::Cached(key.clone(), json!([{ "name": "ship" }])));
    assert_eq!(reads::skills(&reducer.cached[&key].1)[0].name.as_ref(), "ship");
}

#[test]
fn composer_files_and_skills_decode_from_the_hosts_answers() {
    assert_eq!(reads::files_request("/work/app"), json!(["/work/app", ""]));
    let files = reads::files(&json!(["src/main.rs", 4, "README.md"]));
    assert_eq!(files.iter().map(AsRef::as_ref).collect::<Vec<&str>>(), ["src/main.rs", "README.md"]);
    let skills = reads::skills(&json!([
        { "name": "review", "description": "Review a PR", "scope": "user", "provider": "claude" },
        { "name": "ship", "scope": "bundled" },
        { "name": "local" },
        { "description": "no name" },
    ]));
    assert_eq!(skills.len(), 3);
    assert_eq!(skills[0].scope, SkillScope::User);
    assert_eq!(skills[1].scope, SkillScope::Bundled);
    assert_eq!(skills[2].scope, SkillScope::Workspace);
    assert_eq!(skills[0].description.as_ref(), "Review a PR");
}

#[test]
fn clone_and_create_go_out_as_mains_onboarding_calls() {
    use crate::data::NewProject;
    let clone = NewProject::Clone { url: "https://github.com/o/r".into(), parent: None };
    assert_eq!((clone.method(), reads::new_project_args(&clone)), ("onboarding:clone", json!(["https://github.com/o/r", null])));
    let into = NewProject::Clone { url: "git@x:o/r".into(), parent: Some("/Users/me/src".into()) };
    assert_eq!(reads::new_project_args(&into), json!(["git@x:o/r", "/Users/me/src"]));
    let create = NewProject::Create { name: "weekend-app".into() };
    assert_eq!((create.method(), reads::new_project_args(&create)), ("onboarding:create", json!(["weekend-app"])));
}

#[test]
fn undo_points_keep_tasks_that_changed_files_as_undoable_tasks_does() {
    let points = reads::checkpoints(&json!([
        { "id": "a", "kind": "task", "messageId": 7, "prompt": "Fix it", "createdAt": 1, "completedAt": 5, "changed": 3 },
        { "id": "b", "kind": "task", "changed": 0 },
        { "id": "c", "kind": "restore", "changed": 2 },
        { "id": "d", "kind": "task", "createdAt": 9 },
    ]));
    assert_eq!(points.iter().map(|point| point.id.as_ref()).collect::<Vec<&str>>(), ["a", "d"]);
    assert_eq!((points[0].message_id, points[0].at, points[0].changed), (7, 5, 3));
    assert_eq!(points[1].at, 9);
}

#[test]
fn the_hosts_browser_panel_asks_are_kept_in_order_with_a_paired_computers_closes_named_here() {
    use crate::data::panel::PanelAsk;
    let mut reducer = reducer();
    reducer.apply_event(11, "browser-panel:open", json!({ "chatId": "/work/app:7", "url": "https://example.com/" })).unwrap();
    reducer.apply_event(12, "browser-panel:open", json!({ "chatId": "/work/app:7", "url": "javascript:alert(1)" })).unwrap();
    let close = json!({ "computerId": "box", "channel": "browser-panel:close-chat-pages", "payload": { "chatId": "/srv/api:3" } });
    reducer.apply_event(13, "computers:event", close).unwrap();
    let asks = reducer.topics.asks.after(0);
    assert_eq!(
        asks,
        [
            (1, PanelAsk::Open { chat: "/work/app:7".into(), url: "https://example.com/".into() }),
            (2, PanelAsk::CloseChat { chat: "box|/srv/api:3".into() }),
        ]
    );
    assert_eq!(reducer.topics.asks.after(1).len(), 1);
}

#[test]
fn models_that_land_again_move_their_topic_only_when_the_lists_changed() {
    let mut reducer = reducer();
    let opus =
        |name: &str| vec![("claude".into(), vec![crate::data::ReportedModel { id: name.into(), name: name.into(), ..Default::default() }])];
    land(&mut reducer, Landed::Models(opus("Opus 5.5")));
    assert_eq!(reducer.topics.version(crate::data::MODELS), 1);
    land(&mut reducer, Landed::Models(opus("Opus 5.5")));
    assert_eq!(reducer.topics.version(crate::data::MODELS), 1, "the 30-second refresh read the same lists");
    land(&mut reducer, Landed::Models(opus("Opus 6")));
    assert_eq!(reducer.topics.version(crate::data::MODELS), 2);
    assert_eq!(&*reducer.models[0].1[0].name, "Opus 6");
}
