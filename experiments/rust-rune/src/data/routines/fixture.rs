//! The fixture Routines: what `routines:list` answers on the fixture's computers. A Heartbeat checking back on a Chat,
//! schedules in every shape the form makes, a Linear and a signed webhook trigger, a paused and a failing one, two flows,
//! a babysit Heartbeat and a Routine on a paired computer. The Nightly Routine's latest Runs are the fixture data's hidden
//! Run Chats, so a Run opens its real Chat beside the page and the unread dot follows the Chat.

use super::flow_fixture;
use super::model::*;
use crate::data::fixture::{FixtureData, HARBOR, NOW};
use crate::data::{Millis, Provider};
use crate::logic::usage::time::epoch_ms;

const ADE: &str = "/fixture/milagre-ade";
const FIELDNOTES: &str = "/fixture/fieldnotes";
const ORBIT: &str = "/fixture/harbor/orbit";

/// The id the fixture data's Run Chats name as their Routine.
pub const NIGHTLY: &str = "routine-nightly-deps";
/// The Run Chat's title.
pub const NIGHTLY_RUN_TITLE: &str = "Nightly dependency check";

fn at(day: u32, hour: i64, minute: i64) -> Millis {
    epoch_ms(2026, 11, i64::from(day), hour, minute, 0)
}

fn ended(mut run: Run, seconds: i64) -> Run {
    run.ended_at = Some(run.started_at + seconds * 1000);
    run
}

fn quiet(id: &str, when: Millis, summary: &str) -> Run {
    Run { summary: Some(summary.into()), ..Run::new(id, when, RunStatus::Quiet) }
}

fn acted(id: &str, when: Millis, title: &str, chat: Option<&str>, seconds: i64) -> Run {
    ended(Run { title: Some(title.into()), chat_id: chat.map(Into::into), ..Run::new(id, when, RunStatus::Acted) }, seconds)
}

fn schedule(cron: &str) -> Trigger {
    Trigger::Schedule { cron: cron.into(), timezone: "UTC".into() }
}

fn new_chat(path: &str, workspace: Workspace) -> Target {
    Target::NewChat { project_path: path.into(), workspace }
}

/// A Chat of the fixture data: its key and its Run id, when it is a Routine's Run.
struct FoundChat {
    key: String,
    run_id: Option<String>,
    started: Millis,
}

fn chats(data: &FixtureData, path: &str, title: &str) -> Vec<FoundChat> {
    let Some(scope) = data.scopes.iter().find(|scope| &*scope.project.path == path) else { return Vec::new() };
    let mut found: Vec<FoundChat> = scope
        .state
        .sessions
        .values()
        .filter(|chat| chat.display_title(&[]) == title)
        .map(|chat| FoundChat {
            key: scope.scope().chat_key(chat.id),
            run_id: chat.routine.as_ref().map(|routine| routine.run_id.to_string()),
            started: chat.summary.as_ref().and_then(|summary| summary.first_at).unwrap_or(NOW),
        })
        .collect();
    found.sort_by_key(|chat| std::cmp::Reverse(chat.started));
    found
}

fn chat_key(data: &FixtureData, path: &str, title: &str) -> String {
    chats(data, path, title).into_iter().next().map_or_else(|| format!("{path}#0"), |chat| chat.key)
}

/// The Routines every computer answers with, this computer's first.
pub fn routines(data: &FixtureData) -> Vec<Routine> {
    let shown = chat_key(data, ADE, "Fix Linux onboarding intro hang");
    let babysit_chat = chat_key(data, ADE, "Babysit PR #1013");
    let mut list = vec![chimes(&shown), babysit(&babysit_chat), nightly(data), triage(), sentry(), changelog()];
    let mut flow = Routine::new("rt-flow", "Release train", schedule("0 10 * * 1"), new_chat(ADE, Workspace::Worktree));
    flow.prompt = "flow".into();
    flow.enabled = false;
    flow.flow = Some(FlowInfo::new(0, 0));
    list.push(flow);
    list.push(review());
    list.push(orbit_backup());
    list
}

fn chimes(chat: &str) -> Routine {
    let mut chimes =
        Routine::new("hb-chimes", "Check the CI on the onboarding fix", schedule("*/10 * * * *"), Target::Chat { chat_id: chat.into() });
    chimes.prompt = "Look at the PR checks. If they are green say (pass) CI green, otherwise fix what failed.".into();
    chimes.max_runs = Some(20);
    chimes.run_count = 17;
    chimes.next_run_at = Some(at(11, 10, 0));
    chimes.last_run_at = Some(at(11, 9, 50));
    chimes.runs = vec![
        quiet("hb-chimes-9", at(11, 9, 50), "CI green"),
        quiet("hb-chimes-8", at(11, 9, 40), "CI green"),
        quiet("hb-chimes-7", at(11, 9, 30), "CI running"),
        acted("hb-chimes-6", at(11, 9, 20), "Fixed the lint failure", Some(chat), 94),
        quiet("hb-chimes-5", at(11, 9, 10), "CI running"),
        Run::new("hb-chimes-4", at(10, 23, 50), RunStatus::SkippedBusy),
    ];
    chimes
}

fn babysit(chat: &str) -> Routine {
    let mut babysit =
        Routine::new("hb-pr-1013", "Babysit PR #1013", Trigger::PullRequest { number: 1013 }, Target::Chat { chat_id: chat.into() });
    babysit.prompt = "Follow the PR.".into();
    babysit.expires_at = Some(NOW + 3 * DAY_MS);
    babysit.last_run_at = Some(at(11, 9, 10));
    babysit.runs = vec![acted("hb-pr-1", at(11, 9, 10), "Replied to a review comment", Some(chat), 41)];
    babysit
}

fn nightly(data: &FixtureData) -> Routine {
    let mut nightly = Routine::new(NIGHTLY, NIGHTLY_RUN_TITLE, schedule("30 8 * * 1-5"), new_chat(FIELDNOTES, Workspace::Worktree));
    nightly.prompt =
        "Check {{project.name}} for outdated dependencies and open a PR for the safe bumps. End with (pass) when nothing is outdated."
            .into();
    nightly.provider = Some(Provider::Claude);
    nightly.model = Some("claude-opus-5-5".into());
    nightly.permission_mode = Some("auto".into());
    nightly.fallback = Some(Fallback { provider: Provider::Codex, model: "gpt-6.1-sol".into(), effort: Some("high".into()) });
    nightly.next_run_at = Some(at(12, 8, 30));
    nightly.last_run_at = Some(at(11, 8, 30));
    nightly.run_count = 41;
    let found = chats(data, FIELDNOTES, NIGHTLY_RUN_TITLE);
    let run_of = |ix: usize| found.get(ix).map(|chat| (chat.run_id.clone().unwrap_or_default(), chat.key.clone()));
    let mut runs = Vec::new();
    if let Some((id, key)) = run_of(0) {
        runs.push(Run { chat_id: Some(key), ..Run::new(id, at(11, 8, 30), RunStatus::Running) });
    }
    if let Some((id, key)) = run_of(1) {
        let mut retried = acted(&id, at(10, 8, 30), "Bumped 3 dependencies", Some(&key), 38);
        retried.fallback = Some(RunFallback { model: Some("gpt-6.1-sol".into()), effort: Some("high".into()) });
        retried.attempts = vec![Attempt {
            model: Some("claude-opus-5-5".into()),
            effort: Some("high".into()),
            error: Some("Selected model is at capacity.\nTry again later.".into()),
            ended_at: at(10, 8, 31),
            chat_id: None,
        }];
        runs.push(retried);
    }
    let mut failed = Run::new("rt-nightly-8", at(9, 8, 30), RunStatus::Failed);
    failed.error = Some("npm ERR! code ERESOLVE\nnpm ERR! Could not resolve dependency".into());
    failed.ended_at = Some(failed.started_at + 21_000);
    runs.extend([
        failed,
        quiet("rt-nightly-6", at(6, 8, 30), "Nothing outdated"),
        acted("rt-nightly-5", at(5, 8, 30), "Bumped the date library", None, 52),
        quiet("rt-nightly-4", at(4, 8, 30), "Nothing outdated"),
        Run::new("rt-nightly-3", at(3, 8, 30), RunStatus::Missed),
        quiet("rt-nightly-2", at(2, 8, 30), "Nothing outdated"),
    ]);
    nightly.runs = runs;
    nightly
}

fn triage() -> Routine {
    let mut triage = Routine::new(
        "rt-triage",
        "Triage new issues",
        Trigger::Linear { workspace: "acme".into(), event: LinearEvent::Assigned, team: Some("FLD".into()), label: None, state: None },
        new_chat(FIELDNOTES, Workspace::Worktree),
    );
    triage.prompt = "Read {{issue.key}} {{issue.title}} and start on it.\n\n{{issue.description}}".into();
    triage.provider = Some(Provider::Claude);
    triage.model = Some("claude-sonnet-5-5".into());
    triage.permission_mode = Some("full".into());
    let issue = |key: &str, title: &str| Some(Issue { key: key.into(), title: Some(title.into()) });
    triage.runs = vec![
        ended(Run { issue: issue("FLD-482", "Retry sync on reconnect"), ..Run::new("rt-triage-3", at(11, 9, 14), RunStatus::Acted) }, 212),
        ended(
            Run { issue: issue("FLD-477", "Tooltip clips in the sidebar"), ..Run::new("rt-triage-2", at(10, 15, 2), RunStatus::Acted) },
            160,
        ),
    ];
    triage
}

fn sentry() -> Routine {
    let mut sentry = Routine::new(
        "rt-sentry",
        "Error alert responder",
        Trigger::Webhook { hook_id: "hk_4f9a".into(), signed: true },
        new_chat(ADE, Workspace::Project),
    );
    sentry.prompt = "An error alert came in:\n{{body}}\nFind the cause.".into();
    sentry.signing_header = Some("x-hook-signature".into());
    sentry.last_error = Some("Last delivery failed its signature check".into());
    sentry.runs =
        vec![Run { rejected: true, error: Some("Invalid signature".into()), ..Run::new("rt-sentry-1", at(11, 7, 2), RunStatus::Failed) }];
    sentry
}

fn changelog() -> Routine {
    let mut changelog = Routine::new("rt-changelog", "Friday changelog", schedule("0 16 * * 5"), new_chat(ADE, Workspace::Worktree));
    changelog.prompt = "Write the changelog for the week.".into();
    changelog.enabled = false;
    changelog.paused_reason = Some("Paused itself after 3 failed Runs".into());
    changelog.max_runs = Some(10);
    changelog.run_count = 4;
    changelog
}

fn review() -> Routine {
    let mut review = Routine::new(
        "rt-review",
        "Review queue",
        Trigger::Linear {
            workspace: "acme".into(),
            event: LinearEvent::LabelAdded,
            team: Some("FLD".into()),
            label: Some("agent".into()),
            state: None,
        },
        new_chat(FIELDNOTES, Workspace::Worktree),
    );
    review.prompt = "flow".into();
    let (def, runs) = flow_fixture::review_flow();
    review.flow = Some(FlowInfo { revision: 3, waiting: flow_fixture::waiting_count(&runs), def });
    review.run_count = 16;
    review.last_run_at = runs.first().map(|run| run.started_at);
    review.runs = runs;
    review
}

fn orbit_backup() -> Routine {
    let mut backup = Routine::new("rt-backup", "Nightly backup", schedule("0 3 * * *"), new_chat(ORBIT, Workspace::Project));
    backup.computer = HARBOR.into();
    backup.prompt = "Back up the databases.".into();
    backup.next_run_at = Some(at(12, 3, 0));
    backup.runs = vec![acted("orbit-1", at(11, 3, 0), "Backed up 4 databases", None, 120)];
    backup
}

/// The Projects `routines:targets` answers with, each with the Chats a Heartbeat can check back on.
pub fn targets(data: &FixtureData) -> Vec<TargetProject> {
    data.scopes
        .iter()
        .filter(|scope| !scope.project.hidden)
        .map(|scope| {
            let mut chats: Vec<(String, String)> = scope
                .state
                .sessions
                .values()
                .filter(|chat| !chat.archived && chat.routine.is_none())
                .filter_map(|chat| chat.title.as_deref().map(|title| (scope.scope().chat_key(chat.id), title.to_string())))
                .collect();
            chats.truncate(12);
            TargetProject {
                path: scope.project.path.to_string(),
                name: scope.project.name.to_string(),
                computer: scope.project.computer.to_string(),
                chats,
            }
        })
        .collect()
}

/// What `routines:linear-options` answers for the fixture's Linear workspace.
pub fn linear_options() -> LinearOptions {
    LinearOptions {
        workspaces: vec![("fieldnotes".into(), "Fieldnotes".into())],
        teams: vec![("FLD".into(), "Fieldnotes".into()), ("WEB".into(), "Website".into())],
        labels: vec!["agent".into(), "bug".into(), "chore".into(), "design".into()],
        states: vec!["Backlog".into(), "Todo".into(), "In Progress".into(), "In Review".into(), "Done".into()],
    }
}
