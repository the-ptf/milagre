//! What the management tools report about a Chat: local-mcp-host.cjs progress and pending, chat activity, queues.
use super::{picked, present};
use crate::handler::lifecycle::background_work;
use milagre_owner_store::jsjson;
use serde_json::{json, Map, Value};

pub(super) fn count(run: Option<&Value>, key: &str) -> usize {
    run.and_then(|run| run[key].as_array()).map_or(0, Vec::len)
}

pub(super) fn active_advisors(session: &Value) -> impl Iterator<Item = &Value> {
    session["subagents"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|agent| {
            agent["source"] == "milagre-advisor"
                && matches!(
                    agent["status"].as_str(),
                    Some("initializing" | "running" | "waiting")
                )
        })
}

/// shared/chat-activity.mjs chatActivity: the activity and how much background work goes on.
pub(super) fn chat_activity(session: &Value, run: Option<&Value>) -> (&'static str, usize) {
    let work = background_work(session) + active_advisors(session).count();
    let asks = active_advisors(session).any(|agent| {
        agent["approvals"]
            .as_array()
            .is_some_and(|list| !list.is_empty())
    });
    let running = run.is_some() || asks;
    let waiting = count(run, "approvals") > 0 || count(run, "questions") > 0 || asks;
    let activity = if running && waiting {
        "waiting"
    } else if running {
        "working"
    } else if session["summary"]["lastOutcome"] == "failed" {
        "failed"
    } else if work > 0 {
        "background"
    } else {
        "idle"
    };
    (activity, work)
}

pub(super) fn title_of(session: &Value) -> Value {
    ["title", "generatedTitle"]
        .into_iter()
        .find(|key| jsjson::truthy(session.get(*key)))
        .map_or_else(|| json!("Chat"), |key| session[key].clone())
}

/// local-mcp-host.cjs progress.
pub(super) fn progress(chat: &str, session: &Value, run: Option<&Value>) -> Map<String, Value> {
    let (activity, background) = chat_activity(session, run);
    let mut out = Map::new();
    out.insert("chatId".into(), json!(chat));
    if let Some(id) = present(session.get("id")) {
        out.insert("id".into(), id.clone());
    }
    if let Some(worktree) = present(session.get("worktree_id")) {
        out.insert("worktreeId".into(), worktree.clone());
    }
    out.insert("title".into(), title_of(session));
    out.insert(
        "archived".into(),
        json!(jsjson::truthy(session.get("archived"))),
    );
    if let Some(provider) = present(session.get("provider")) {
        out.insert("provider".into(), provider.clone());
    }
    if run.is_some() {
        out.insert("status".into(), json!("running"));
    } else if let Some(status) = present(session.get("status")) {
        out.insert("status".into(), status.clone());
    }
    out.insert("activity".into(), json!(activity));
    out.insert("backgroundWork".into(), json!(background));
    out.insert("approvals".into(), json!(count(run, "approvals")));
    out.insert("questions".into(), json!(count(run, "questions")));
    out.insert(
        "queued".into(),
        json!(session["queued"].as_array().map_or(0, Vec::len)),
    );
    out
}

/// local-mcp-host.cjs pending.
pub(super) fn pending(run: Option<&Value>) -> Map<String, Value> {
    let approvals: Vec<Value> = run
        .and_then(|run| run["approvals"].as_array())
        .into_iter()
        .flatten()
        .map(|approval| {
            let mut item = picked(approval, &["requestId", "kind", "tool", "title"]);
            for key in ["description", "command", "cwd"] {
                if jsjson::truthy(approval.get(key)) {
                    item.insert(key.into(), approval[key].clone());
                }
            }
            if approval["files"]
                .as_array()
                .is_some_and(|files| !files.is_empty())
            {
                item.insert("files".into(), approval["files"].clone());
            }
            if jsjson::truthy(approval.get("reason")) {
                item.insert("reason".into(), approval["reason"].clone());
            }
            Value::Object(item)
        })
        .collect();
    let mut out = Map::new();
    out.insert("approvals".into(), Value::Array(approvals));
    out.insert(
        "questions".into(),
        run.and_then(|run| present(run.get("questions")))
            .filter(|questions| !questions.is_null())
            .cloned()
            .unwrap_or_else(|| json!([])),
    );
    out
}

/// shared/queued-messages.mjs queueStatus.
pub(super) fn queue_status(count: usize, held: bool, running: bool) -> &'static str {
    match (held, running, count) {
        (true, _, _) => "on hold since the last turn stopped",
        (false, true, 1) => "sends when this turn ends",
        (false, true, _) => "each sends in its own turn, in order, after this one",
        (false, false, _) => "starting next",
    }
}

/// shared/subchat-escalation.mjs ancestorChats.
pub(super) fn ancestors(sessions: &Value, id: i64) -> Vec<Value> {
    let mut seen = vec![json!(id)];
    let mut chain = Vec::new();
    let mut parent = present(sessions[id.to_string()].get("parent")).cloned();
    while let Some(current) = parent {
        if seen.contains(&current) {
            break;
        }
        seen.push(current.clone());
        chain.push(current.clone());
        let key = jsjson::property_key(Some(&current));
        parent = present(sessions.get(&key).and_then(|session| session.get("parent"))).cloned();
    }
    chain
}
