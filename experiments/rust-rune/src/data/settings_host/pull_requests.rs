//! The fixture's answers to the Pull requests page (`pull-requests:list`, `pull-requests:checks`) and the review
//! agent (`pr-reviews:*`): made-up PRs in the repositories of this computer's fieldnotes and harbor's orbit, read
//! per computer and filtered by state as the host does. The review agent is off until `fixture:pr-reviews` turns it
//! on with a report on each computer.

use serde_json::{Value, json};

use super::Handler;
use crate::data::LOCAL;
use crate::data::fixture::{FixtureData, HARBOR, NOW};

/// A Chat the fixture names as having opened a PR: its computer, Project, id and title.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PrChat {
    pub computer: String,
    pub project: String,
    pub id: u64,
    pub title: String,
}

#[derive(Debug, Default)]
pub struct Host {
    /// The Chats PRs name, set once the fixture's Chats have their ids.
    pub chats: Vec<PrChat>,
    /// The review agent's reports, by computer then PR URL, once `fixture:pr-reviews` turned it on.
    reviews: Option<Vec<(String, Value)>>,
}

struct Spec {
    computer: &'static str,
    number: u32,
    title: &'static str,
    state: &'static str,
    draft: bool,
    author: &'static str,
    hours: i64,
    size: (u32, u32),
    review: Option<&'static str>,
    requested: bool,
    labels: &'static [&'static str],
    checks: (u32, u32, u32, u32),
    chat: Option<&'static str>,
}

const BASE: Spec = Spec {
    computer: LOCAL,
    number: 0,
    title: "",
    state: "OPEN",
    draft: false,
    author: "alex",
    hours: 1,
    size: (10, 2),
    review: Some("REVIEW_REQUIRED"),
    requested: false,
    labels: &[],
    checks: (9, 0, 0, 0),
    chat: None,
};

const SPECS: &[Spec] = &[
    Spec {
        number: 214,
        title: "Rest timer Live Activity",
        hours: 1,
        size: (412, 38),
        checks: (4, 0, 5, 0),
        labels: &["ios"],
        chat: Some("Live Activity for rest timer"),
        ..BASE
    },
    Spec {
        number: 212,
        title: "Export heart rate with HealthKit workouts",
        author: "lee-park",
        hours: 3,
        size: (186, 24),
        requested: true,
        labels: &["health"],
        ..BASE
    },
    Spec {
        number: 209,
        title: "Drop the legacy sync queue",
        hours: 26,
        size: (64, 903),
        review: Some("CHANGES_REQUESTED"),
        checks: (7, 2, 0, 0),
        labels: &["bug"],
        ..BASE
    },
    Spec {
        number: 205,
        title: "Dark mode for the journal",
        author: "dana-k",
        draft: true,
        hours: 50,
        size: (230, 12),
        review: None,
        checks: (0, 0, 0, 0),
        ..BASE
    },
    Spec { number: 201, title: "Onboarding copy pass", state: "MERGED", hours: 72, size: (40, 31), review: Some("APPROVED"), ..BASE },
    Spec {
        number: 199,
        title: "Try SQLite WAL for the journal",
        state: "CLOSED",
        author: "dana-k",
        hours: 120,
        size: (88, 4),
        review: None,
        checks: (6, 0, 0, 1),
        ..BASE
    },
    Spec {
        computer: HARBOR,
        number: 88,
        title: "Fleet report plan picker",
        author: "rui-m",
        hours: 2,
        size: (96, 40),
        requested: true,
        review: Some("APPROVED"),
        chat: Some("Orbit ops"),
        ..BASE
    },
    Spec {
        computer: HARBOR,
        number: 85,
        title: "Bump the Go toolchain to 1.25",
        author: "renovate-bot",
        hours: 30,
        size: (6, 6),
        review: Some("APPROVED"),
        checks: (12, 0, 0, 0),
        labels: &["dependencies"],
        ..BASE
    },
    Spec {
        computer: HARBOR,
        number: 80,
        title: "Cache the fleet query",
        state: "MERGED",
        author: "rui-m",
        hours: 96,
        size: (54, 20),
        review: Some("APPROVED"),
        ..BASE
    },
];

fn repo(computer: &str) -> (&'static str, &'static str, &'static str) {
    if computer == HARBOR {
        ("acme/orbit", "/fixture/harbor/orbit", "orbit")
    } else {
        ("alex/fieldnotes", "/fixture/fieldnotes", "fieldnotes")
    }
}

/// The fixture's Chats the PRs name, found by title in their Project.
pub fn chats_in(data: &FixtureData) -> Vec<PrChat> {
    let mut found = Vec::new();
    for spec in SPECS {
        let Some(title) = spec.chat else { continue };
        let (_, path, _) = repo(spec.computer);
        let chat = data.scopes.iter().filter(|scope| &*scope.project.computer == spec.computer && &*scope.project.path == path).find_map(
            |scope| {
                let chat = scope
                    .state
                    .sessions
                    .values()
                    .find(|chat| chat.summary.as_ref().and_then(|s| s.title_line.as_deref()) == Some(title))?;
                Some(PrChat { computer: spec.computer.into(), project: path.into(), id: chat.id, title: title.into() })
            },
        );
        found.extend(chat);
    }
    found
}

fn iso(ms: i64) -> String {
    let days = ms.div_euclid(86_400_000);
    let rest = ms.rem_euclid(86_400_000) / 1000;
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z", rest / 3600, rest / 60 % 60, rest % 60)
}

fn checks_of(spec: &Spec) -> Value {
    let (passed, failed, running, skipped) = spec.checks;
    let state = if failed > 0 {
        "fail"
    } else if running > 0 {
        "running"
    } else if passed > 0 {
        "pass"
    } else {
        "none"
    };
    json!({ "state": state, "passed": passed, "failed": failed, "running": running, "skipped": skipped, "total": passed + failed + running + skipped })
}

impl Host {
    fn item(&self, spec: &Spec) -> Value {
        let (repo, path, name) = repo(spec.computer);
        let updated = NOW - spec.hours * 3_600_000;
        let chats: Vec<Value> = spec
            .chat
            .and_then(|title| self.chats.iter().find(|chat| chat.title == title && chat.computer == spec.computer))
            .map(|chat| json!({ "projectPath": chat.project, "chatId": chat.id, "title": chat.title }))
            .into_iter()
            .collect();
        json!({
            "url": format!("https://github.com/{repo}/pull/{}", spec.number),
            "repo": repo,
            "number": spec.number,
            "title": spec.title,
            "state": spec.state,
            "isDraft": spec.draft,
            "author": { "login": spec.author, "avatarUrl": null },
            "headRefName": format!("{}-{}", spec.author, spec.number),
            "baseRefName": "main",
            "additions": spec.size.0,
            "deletions": spec.size.1,
            "createdAt": iso(updated - 2 * 86_400_000),
            "updatedAt": iso(updated),
            "mergedAt": if spec.state != "MERGED" { Value::Null } else if spec.number == 201 { json!(iso(NOW - 2 * 3_600_000)) } else { json!(iso(updated)) },
            "headRefOid": format!("{:040x}", spec.number),
            "mergeable": if spec.review == Some("CHANGES_REQUESTED") { "CONFLICTING" } else { "MERGEABLE" },
            "reviewDecision": spec.review,
            "reviewRequested": spec.requested,
            "authored": spec.author == "alex",
            "labels": spec.labels.iter().map(|label| json!({ "name": label, "color": "8250df" })).collect::<Vec<_>>(),
            "checks": checks_of(spec),
            "projects": [{ "path": path, "name": name, "cwd": path }],
            "chats": chats,
        })
    }

    fn list(&self, computer: &str, args: &Value) -> Value {
        let state = args.get(0).and_then(|request| request["state"].as_str()).unwrap_or("open").to_uppercase();
        let items: Vec<Value> = SPECS
            .iter()
            .filter(|spec| spec.computer == computer && (state == "ALL" || spec.state == state))
            .map(|spec| self.item(spec))
            .collect();
        let (repo, _, _) = repo(computer);
        json!({ "viewer": "alex", "fetchedAt": NOW, "repos": [repo], "items": items, "errors": [] })
    }
}

fn checks(args: &Value) -> Value {
    let number = args.get(0).and_then(|request| request["number"].as_u64()).unwrap_or(0);
    let Some(spec) = SPECS.iter().find(|spec| u64::from(spec.number) == number) else { return json!([]) };
    let (passed, failed, running, skipped) = spec.checks;
    let names = [
        "build (macos)",
        "build (linux)",
        "test (unit)",
        "test (e2e)",
        "lint",
        "typecheck",
        "fingerprint",
        "bundle size",
        "screenshots",
        "deploy preview",
        "audit",
        "docs",
    ];
    let started = NOW - spec.hours * 3_600_000;
    let mut list = Vec::new();
    let mut at = 0usize;
    for (count, state) in [(failed, "fail"), (running, "running"), (passed, "pass"), (skipped, "skipped")] {
        for _ in 0..count {
            let name = names[at % names.len()];
            let seconds = 30 + (at as i64 * 37) % 200;
            let done = state != "running";
            list.push(json!({
                "name": name,
                "workflow": if name.starts_with("deploy") { "Preview" } else { "CI" },
                "state": state,
                "url": format!("https://github.com/{}/actions/runs/{}", repo(spec.computer).0, 9_000 + at),
                "startedAt": iso(started),
                "completedAt": if done { json!(iso(started + seconds * 1000)) } else { Value::Null },
            }));
            at += 1;
        }
    }
    Value::Array(list)
}

/// Two made-up reports: this computer's on the Live Activity PR, the paired computer's on the plan picker.
fn reviews() -> Vec<(String, Value)> {
    let finding = |id: &str, severity: &str, path: &str, line: Value, title: &str, body: &str, suggestion: Value, status: &str| json!({ "id": id, "path": path, "line": line, "severity": severity, "title": title, "body": body, "suggestion": suggestion, "status": status });
    let local = json!({
        "url": "https://github.com/alex/fieldnotes/pull/214",
        "summary": "The Live Activity starts and ends cleanly, but a paused timer keeps counting down on the lock screen.",
        "reviewedAt": NOW - 40 * 60_000,
        "chatId": null,
        "babysat": false,
        "findings": [
            finding("f1", "high", "ios/RestTimerActivity.swift", json!(88), "Paused timers keep counting down",
                "The content state never carries the pause, so the lock screen keeps its countdown.",
                json!("Send pausedAt in the content state and render a static time while it is set."), "open"),
            finding("f2", "medium", "src/timer/live-activity.ts", json!(41), "Ending the workout leaves the activity up",
                "endActivity runs before the last update lands.", json!("Await the final update, then end."), "sent"),
            finding("f3", "low", "src/timer/format.ts", Value::Null, "Seconds under ten show one digit", "", Value::Null, "dismissed"),
        ],
    });
    let harbor = json!({
        "url": "https://github.com/acme/orbit/pull/88",
        "summary": "Small and safe.",
        "reviewedAt": NOW - 3 * 3_600_000,
        "chatId": null,
        "babysat": false,
        "findings": [finding("h1", "low", "web/plans/picker.tsx", json!(12), "The picker loses focus after a change", "", Value::Null, "open")],
    });
    vec![(LOCAL.to_owned(), local), (HARBOR.to_owned(), harbor)]
}

fn counts(report: &Value) -> Value {
    let mut counts = json!({ "open": 0, "high": 0, "medium": 0, "low": 0, "reviewedAt": report["reviewedAt"] });
    for finding in report["findings"].as_array().into_iter().flatten().filter(|finding| finding["status"] != "dismissed") {
        for key in ["open", finding["severity"].as_str().unwrap_or("low")] {
            counts[key] = json!(counts[key].as_u64().unwrap_or(0) + 1);
        }
    }
    counts
}

impl Host {
    fn report(&mut self, computer: &str, url: &str) -> Option<&mut Value> {
        let reviews = self.reviews.as_mut()?;
        reviews.iter_mut().find(|(at, report)| at == computer && report["url"] == url).map(|(_, report)| report)
    }

    fn set_status(&mut self, computer: &str, request: &Value, ids: Vec<Value>, status: &str) -> anyhow::Result<Value> {
        let url = request["url"].as_str().unwrap_or_default();
        let report = self.report(computer, url).ok_or_else(|| anyhow::anyhow!("No review of that PR."))?;
        for finding in report["findings"].as_array_mut().into_iter().flatten().filter(|finding| ids.contains(&finding["id"])) {
            finding["status"] = json!(status);
        }
        Ok(report.clone())
    }

    fn reviews_call(&mut self, computer: &str, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        let request = &args[0];
        Some(match method {
            "pr-reviews:settings:read" => Ok(json!({ "enabled": self.reviews.is_some() })),
            "pr-reviews:counts" => {
                let held = self.reviews.iter().flatten().filter(|(at, _)| at == computer);
                let map: serde_json::Map<String, Value> =
                    held.map(|(_, report)| (report["url"].as_str().unwrap_or_default().to_owned(), counts(report))).collect();
                Ok(Value::Object(map))
            }
            "pr-reviews:read" => {
                Ok(self.report(computer, request.as_str().unwrap_or_default()).map(|report| report.clone()).unwrap_or(Value::Null))
            }
            "pr-reviews:fix" => self.set_status(computer, request, vec![request["id"].clone()], "sent"),
            "pr-reviews:set-status" => {
                let ids = request["ids"].as_array().cloned().unwrap_or_default();
                let status = request["status"].as_str().unwrap_or("open").to_owned();
                self.set_status(computer, request, ids, &status)
            }
            "fixture:pr-reviews" => {
                self.reviews = Some(reviews());
                Ok(Value::Null)
            }
            _ => return None,
        })
    }
}

impl Handler for Host {
    fn call(&mut self, computer: &str, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        if let Some(answer) = self.reviews_call(computer, method, args) {
            return Some(answer);
        }
        Some(Ok(match method {
            "pull-requests:list" => self.list(computer, args),
            "pull-requests:checks" => checks(args),
            _ => return None,
        }))
    }
}
