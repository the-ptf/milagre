//! The fixture's answers to Usage's daemon methods (`usage:accounts:read`, `usage:accounts:cached`,
//! `token-usage:read`), in their JSON shapes. This computer has usage for every provider (Claude's reads failing, Codex
//! past the warning line, Antigravity past the critical one); the online paired computer
//! has one Claude account and no token usage yet; others can't be reached. Names and emails are fixture ones.

use anyhow::anyhow;
use serde_json::{Value, json};

use super::Handler;
use crate::data::LOCAL;
use crate::data::fixture::{HARBOR, NOW};
use crate::logic::usage::time::{DAY, FixedZone, HOUR, MINUTE, day_key, format_iso, parse_iso_ms};

#[derive(Debug, Default)]
pub struct Host {
    failing: Vec<String>,
    reads: usize,
}

/// The usage fixture's "now": the fixture clock in tests, the real one in the app, so resets and "Updated" read right
/// whenever the app runs.
pub fn clock() -> i64 {
    if cfg!(test) { NOW } else { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(NOW, |d| d.as_millis() as i64) }
}

fn window(id: &str, label: &str, short: &str, used: f64, resets_in: i64) -> Value {
    json!({ "id": id, "label": label, "shortLabel": short, "usedPercent": used, "resetsAt": format_iso(clock() + resets_in) })
}

fn entry(provider: &str, account: Value, status: &str, windows: Vec<Value>, message: Option<&str>) -> Value {
    let mut entry = json!({
        "account": account,
        "provider": provider,
        "status": status,
        "windows": windows,
        "updatedAt": format_iso(clock() - 4 * MINUTE),
        "checkedAt": format_iso(clock() - MINUTE),
    });
    if let Some(message) = message {
        entry["message"] = json!(message);
    }
    entry
}

fn account(id: &str, label: &str, email: &str, default: bool) -> Value {
    let mut account = json!({ "id": id, "label": label, "email": email, "state": "ready" });
    if default {
        account["default"] = json!(true);
    }
    account
}

fn plan_usage(computer: &str) -> anyhow::Result<Value> {
    let providers = if computer == LOCAL {
        vec![
            entry(
                "claude",
                account("default", "Claude Code", "work@example.com", true),
                "error",
                vec![window("5h", "5-hour limit", "5h", 24.0, 3 * HOUR), window("week", "Weekly limit", "wk", 63.0, 4 * DAY + 5 * HOUR)],
                Some("Couldn't read usage: the Claude Code sign-in expired."),
            ),
            entry(
                "claude",
                account("personal", "Personal", "personal@example.com", false),
                "error",
                vec![window("5h", "5-hour limit", "5h", 12.0, 90 * MINUTE)],
                Some("Claude didn't answer. Showing the last numbers."),
            ),
            entry(
                "codex",
                account("default", "Codex CLI", "work@example.com", true),
                "ok",
                vec![window("5h", "5-hour limit", "5h", 82.0, 2 * HOUR + 10 * MINUTE), window("week", "Weekly limit", "wk", 41.0, 3 * DAY)],
                None,
            ),
            entry(
                "antigravity",
                account("default", "Antigravity", "work@example.com", true),
                "ok",
                vec![window("week", "Weekly limit", "wk", 96.0, 2 * DAY)],
                None,
            ),
            entry(
                "kiro",
                account("default", "kiro-cli", "work@example.com", true),
                "unavailable",
                vec![],
                Some("Kiro doesn't report usage."),
            ),
            entry(
                "grok",
                account("default", "Grok Build", "work@example.com", true),
                "ok",
                vec![window("week", "Weekly limit", "wk", 27.0, 5 * DAY)],
                None,
            ),
        ]
    } else if computer == HARBOR {
        vec![entry(
            "claude",
            account("default", "Claude Code", "work@example.com", true),
            "ok",
            vec![window("5h", "5-hour limit", "5h", 8.0, 4 * HOUR)],
            None,
        )]
    } else {
        return Err(anyhow!("Could not reach {computer}."));
    };
    Ok(json!({ "accountKey": "default", "generatedAt": format_iso(clock()), "providers": providers }))
}

/// `usage:cached`: each provider's default account, which the sidebar's meters show; Settings › Usage lists every
/// account from the same numbers.
pub fn cached(computer: &str) -> crate::data::UsageSnapshot {
    let mut plan = plan_usage(computer).unwrap_or_default();
    if let Some(providers) = plan["providers"].as_array_mut() {
        providers.retain(|entry| entry["account"]["default"] == true);
    }
    crate::data::UsageSnapshot::read(&plan)
}

fn totals(cost: f64, tokens: f64, requests: f64) -> Value {
    let (input, read, write, output) = (tokens * 0.06, tokens * 0.82, tokens * 0.07, tokens * 0.05);
    let costs = [cost * 0.18, cost * 0.22, cost * 0.2, cost * 0.4];
    json!({
        "input": input.round(), "cacheRead": read.round(), "cacheWrite": write.round(), "output": output.round(),
        "reasoning": (output * 0.3).round(), "requests": requests.round(), "costUsd": cost,
        "cost": { "input": costs[0], "cacheRead": costs[1], "cacheWrite": costs[2], "output": costs[3] },
        "cacheSavingsUsd": cost * 1.9, "unpricedTokens": 0,
    })
}

fn day_cost(i: i64) -> f64 {
    let weekday = (i * 7 + 3) % 7;
    if weekday >= 5 || i % 11 == 4 { 0.0 } else { 6.0 + ((i * 37) % 23) as f64 * 1.7 }
}

fn calendar(today: i64) -> Vec<(String, i64, f64)> {
    (0..90)
        .map(|back| {
            let start = today - (89 - back) * DAY;
            (day_key(start, &FixedZone(0)), start, day_cost(back))
        })
        .collect()
}

fn token_usage(computer: &str, request: &Value) -> anyhow::Result<Value> {
    if computer != LOCAL && computer != HARBOR {
        return Err(anyhow!("Could not reach {computer}."));
    }
    let now = clock();
    let today = now - now.rem_euclid(DAY);
    let empty = computer != LOCAL;
    let days = calendar(today);
    let range = request["range"].as_str().unwrap_or("7d").to_string();
    let picked = request.get("days").filter(|days| days.is_object());
    let (since, until) = match picked {
        Some(days) => {
            let from = days["from"].as_str().and_then(|key| parse_iso_ms(&format!("{key}T00:00:00Z"))).unwrap_or(today);
            let to = days["to"].as_str().and_then(|key| parse_iso_ms(&format!("{key}T00:00:00Z"))).unwrap_or(today);
            (from, to + DAY)
        }
        None => {
            let span = match range.as_str() {
                "24h" => DAY,
                "30d" => 30 * DAY,
                "90d" => 90 * DAY,
                _ => 7 * DAY,
            };
            (now - span, now)
        }
    };
    let scale = if empty { 0.0 } else { 1.0 };
    let cost: f64 =
        days.iter().filter(|(_, start, _)| *start + DAY > since && *start < until).map(|(_, _, cost)| cost).sum::<f64>() * scale;
    let tokens = cost * 410_000.0;
    let calendar: Vec<Value> = days
        .iter()
        .map(|(key, start, c)| json!({ "key": key, "start": start, "costUsd": c * scale, "tokens": c * scale * 410_000.0 }))
        .collect();
    let chat = |title: &str, kind: &str, share: f64, provider: &str, back: i64| {
        let mut chat = json!({ "kind": kind, "title": title, "providers": [provider], "totals": totals(cost * share, tokens * share, 40.0 * share), "lastAt": now - back });
        if kind == "chat" {
            chat["sessionId"] = json!((share * 1000.0) as i64);
        }
        chat
    };
    let split = |share: f64| json!({ "claude": { "tokens": tokens * share * 0.62, "costUsd": cost * share * 0.64 }, "codex": { "tokens": tokens * share * 0.38, "costUsd": cost * share * 0.36 } });
    let project = |path: &str, name: &str, share: f64, chats: Vec<Value>, count: usize, milagre: bool| json!({ "path": path, "name": name, "milagre": milagre, "totals": totals(cost * share, tokens * share, 90.0 * share), "providers": split(share), "count": count, "chats": chats });
    let mut projects = vec![
        project(
            "/fixture/milagre-ade",
            "milagre-ade",
            0.52,
            vec![
                chat("Port Settings to Rune", "chat", 0.14, "claude", 2 * HOUR),
                chat("Fix the relay reconnect", "chat", 0.1, "codex", 30 * HOUR),
                chat("Sidebar search row", "archived", 0.08, "claude", 4 * DAY),
                chat("Release notes draft", "chat", 0.07, "claude", 5 * HOUR),
                chat("Desktop smoke timeout", "chat", 0.05, "codex", 2 * DAY),
                chat("Lint the mobile app", "chat", 0.04, "codex", 3 * DAY),
                chat("Review the merge queue", "outside", 0.03, "claude", 6 * DAY),
            ],
            9,
            true,
        ),
        project(
            "/fixture/fieldnotes",
            "fieldnotes",
            0.27,
            vec![
                chat("Workout export to Health", "chat", 0.16, "claude", 8 * HOUR),
                chat("Watch sync retry", "chat", 0.11, "codex", 50 * HOUR),
            ],
            2,
            true,
        ),
        project("/fixture/chats", "Chats", 0.12, vec![chat("Plan the week", "chat", 0.12, "claude", 3 * HOUR)], 1, true),
        project(
            "",
            "Outside Milagre",
            0.09,
            vec![
                json!({ "kind": "folder", "title": "tools", "detail": "~/Code/tools", "providers": ["codex"], "totals": totals(cost * 0.09, tokens * 0.09, 6.0), "lastAt": now - DAY }),
            ],
            1,
            false,
        ),
    ];
    projects[0]["more"] = json!({ "count": 2, "totals": totals(cost * 0.01, tokens * 0.01, 1.0) });
    let models = [
        ("claude", "claude-opus-5-5", 0.48, true),
        ("codex", "gpt-6.1-sol", 0.36, true),
        ("claude", "claude-haiku-5-5", 0.16, true),
        ("codex", "local-preview", 0.0, false),
    ];
    let models: Vec<Value> = models
        .iter()
        .filter(|_| !empty)
        .map(|(provider, model, share, priced)| {
            json!({ "provider": provider, "model": model, "priced": priced, "totals": totals(cost * share, tokens * if *priced { *share } else { 0.01 }, 10.0) })
        })
        .collect();
    let mut report = json!({
        "range": range,
        "timeZone": request["timeZone"].as_str().unwrap_or("UTC"),
        "resolution": if until - since <= DAY { "hour" } else { "day" },
        "since": since,
        "until": until,
        "generatedAt": now,
        "refreshing": false,
        "firstScan": false,
        "pricing": { "status": "ok", "fetchedAt": format_iso(now - 3 * HOUR) },
        "totals": totals(cost, tokens, 1840.0 * scale),
        "series": [],
        "calendar": calendar,
        "providers": if empty { json!([]) } else { json!([
            { "provider": "claude", "totals": totals(cost * 0.64, tokens * 0.62, 1100.0) },
            { "provider": "codex", "totals": totals(cost * 0.36, tokens * 0.38, 740.0) },
        ]) },
        "models": models,
        "projects": if empty { json!([]) } else { json!(projects) },
        "moreProjects": if empty { Value::Null } else { json!({ "count": 3, "totals": totals(cost * 0.004, tokens * 0.004, 4.0) }) },
    });
    if let Some(days) = picked {
        report["days"] = days.clone();
    }
    Ok(report)
}

fn mine(method: &str) -> bool {
    method.starts_with("usage:accounts:") || method == "token-usage:read"
}

impl Handler for Host {
    fn call(&mut self, computer: &str, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        if method == "fixture:fail" {
            let failed = args.get(0).and_then(Value::as_str).filter(|m| mine(m))?;
            self.failing.push(failed.into());
            return Some(Ok(Value::Null));
        }
        if !mine(method) {
            return None;
        }
        if self.failing.iter().any(|failing| failing == method) {
            return Some(Err(anyhow!("The host didn't answer.")));
        }
        self.reads += 1;
        Some(match method {
            "usage:accounts:read" | "usage:accounts:cached" => plan_usage(computer),
            "token-usage:read" => token_usage(computer, args.get(0).unwrap_or(&Value::Null)),
            _ => Err(anyhow!("This computer doesn't know {method}.")),
        })
    }
}
