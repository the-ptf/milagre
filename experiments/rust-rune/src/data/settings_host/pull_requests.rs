//! The fixture's answers to the Pull requests page (`pull-requests:list`, `pull-requests:checks`) and the review
//! agent's settings (`pr-reviews:settings:read`): made-up PRs in the repositories of this computer's fieldnotes and
//! harbor's orbit, read per computer and filtered by state as the host does.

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

impl Handler for Host {
    fn call(&mut self, computer: &str, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        Some(Ok(match method {
            "pull-requests:list" => self.list(computer, args),
            "pull-requests:checks" => checks(args),
            "pr-reviews:settings:read" => json!({ "enabled": false }),
            _ => return None,
        }))
    }
}
