use serde_json::json;

use super::logic::*;
use crate::angelo::tasks::Column;
use crate::logic::copy::source::shared;
use crate::logic::prs::list::{Checks, ChecksState, ListProject, Mergeable, PrRow, PrState, ReviewDecision};
use crate::logic::usage::time::{FixedZone, epoch_ms};

const UTC: FixedZone = FixedZone(0);
const NOW: i64 = 1_794_391_200_000;

fn source() -> String {
    shared("orchestrator-today.mjs").expect("packages/shared/src/orchestrator-today.mjs")
}

#[test]
fn every_word_a_row_says_is_in_the_shared_logic() {
    let source = source();
    let words = [
        "just now",
        "Next at ",
        " tomorrow",
        "Next on ",
        "Run this command?",
        "Answer its question",
        "Review",
        "Answer",
        "Allow",
        "Ready to start",
        "Start now",
        "Angelo isn't sure where it goes",
        "Waiting for you",
        "Open",
        "Merge",
        "has conflicts",
        "changes requested",
        "checks failing",
        "checks passed",
        "approved",
        "Urgent",
        "High",
        "Give to Angelo",
        " · Linear",
        " · GitHub",
        "from ",
        "Starting",
        "Watching #",
        " until it merges",
        "Waiting for review",
        "Checks passed",
        "Approved",
        "Merged ",
        "waiting",
        "asked",
        "Work on Linear issue ",
        "fix GitHub issue #",
    ];
    for word in words {
        assert!(source.contains(word), "{word}");
    }
    assert!(source.contains(&format!("const SHOWN_COMMAND = {SHOWN_COMMAND};")));
    assert!(source.contains(&format!("const RUN_COMMAND = \"{RUN_COMMAND}\";")));
    assert!(source.contains("1: \"Urgent\", 2: \"High\""));
}

#[test]
fn the_pages_own_words_are_in_the_views_source() {
    let source = std::fs::read_to_string(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps/desktop/app/src/components/orchestrator/OrchestratorToday.tsx"),
    );
    let Ok(source) = source else { return };
    for word in [
        "Needs you",
        "Your queue",
        "Angelo is on it",
        "Done today",
        "All Projects",
        "Today",
        "Loading…",
        "Refreshing…",
        "Some items unavailable",
    ] {
        assert!(source.contains(word), "{word}");
    }
    assert!(source.contains("const ALL = \"all\""));
}

#[test]
fn ago_counts_minutes_hours_and_days() {
    let at = NOW;
    assert_eq!(today_ago(at, at + 59_000), "just now");
    assert_eq!(today_ago(at, at + 12 * 60_000), "12 min");
    assert_eq!(today_ago(at, at + 3 * 3_600_000 + 5), "3 h");
    assert_eq!(today_ago(at, at + 2 * 86_400_000), "2 d");
}

#[test]
fn the_next_run_reads_today_tomorrow_or_the_day() {
    let at = |day: i64, hour: i64| epoch_ms(2026, 11, day, hour, 0, 0);
    let now = at(11, 10);
    assert_eq!(next_run_text(at(11, 16), now, &UTC), "Next at 16:00");
    assert_eq!(next_run_text(at(12, 9), now, &UTC), "Next at 09:00 tomorrow");
    assert_eq!(next_run_text(at(13, 16), now, &UTC), "Next on Fri 16:00");
    assert_eq!(next_run_text(at(25, 9), now, &UTC), "Next on Nov 25 09:00");
}

fn task(id: &str, column: Column) -> Task {
    Task {
        id: id.into(),
        title: format!("Task {id}"),
        project: Some("/p/app".into()),
        column,
        kind: Kind::Other,
        ask: None,
        question: None,
        detail: String::new(),
        since: Some(NOW - 5 * 60_000),
        done_at: None,
    }
}

fn pr(number: u32, change: impl FnOnce(&mut PrRow)) -> PrRow {
    let mut row = PrRow {
        url: format!("https://github.com/o/r/pull/{number}"),
        number,
        title: "feat(ui): add the thing".into(),
        state: PrState::Open,
        authored: true,
        mergeable: Some(Mergeable::Mergeable),
        review_decision: Some(ReviewDecision::Approved),
        updated_at: "2026-11-11T09:00:00Z".into(),
        head_oid: "abc".into(),
        projects: vec![ListProject { path: "/p/app".into(), name: "app".into(), cwd: "/p/app".into(), computer: "local".into() }],
        ..PrRow::default()
    };
    change(&mut row);
    row
}

fn rows(tasks: &[Task], pull_requests: &[PrRow]) -> Sections {
    sections(tasks, &Sources { pull_requests, ..Sources::default() }, None, NOW, &UTC)
}

#[test]
fn a_held_task_needs_the_owner_with_start_now() {
    let (column, kind) = place(true, Column::Running, Kind::Other);
    assert_eq!((column, kind), (Column::Needs, Kind::Held));
    let mut held = task("t1", column);
    held.kind = kind;
    let today = rows(&[held], &[]);
    let need = &today.needs[0];
    assert_eq!(need.title, "Task t1");
    assert_eq!(need.meta, "Ready to start · 5 min");
    assert_eq!(need.action, Some(Action::Start { task_id: "t1".into() }));
    assert_eq!(need.action.as_ref().map(Action::label), Some("Start now"));
}

#[test]
fn an_approval_that_shows_the_whole_command_offers_allow() {
    use crate::data::{PermissionKind, PermissionRequest};
    let request = |command: &str, title: &str| {
        crate::angelo::queue::Ask::Approval(PermissionRequest {
            request_id: "r1".into(),
            kind: PermissionKind::Command,
            tool: "Bash".into(),
            title: title.into(),
            command: Some(command.into()),
            ..PermissionRequest::default()
        })
    };
    let short = today_ask(Some(&request("npm test", RUN_COMMAND)), Some("chat-1")).unwrap();
    assert_eq!(short, Ask::Approval { chat_id: "chat-1".into(), request_id: "r1".into(), text: "Allow npm test?".into(), whole: true });
    let long = "x".repeat(120);
    let cut = today_ask(Some(&request(&long, RUN_COMMAND)), Some("c")).unwrap();
    assert_eq!(cut.text(), format!("Allow {}…?", "x".repeat(SHOWN_COMMAND)));
    assert!(matches!(cut, Ask::Approval { whole: false, .. }));
    let hidden = today_ask(Some(&request("ls\u{202e}", RUN_COMMAND)), Some("c")).unwrap();
    assert!(matches!(hidden, Ask::Approval { whole: false, .. }));
    let other = today_ask(Some(&request("npm test", "Edit files?")), Some("c")).unwrap();
    assert_eq!(other.text(), "Edit files?");
    assert!(today_ask(Some(&request("x", RUN_COMMAND)), None).is_none());
}

#[test]
fn needs_list_tasks_then_pull_requests_oldest_first() {
    let mut late = task("late", Column::Needs);
    late.since = Some(NOW - 60_000);
    let mut early = task("early", Column::Needs);
    early.since = Some(NOW - 3 * 3_600_000);
    early.kind = Kind::PickProject;
    let conflicts = pr(7, |pr| {
        pr.mergeable = Some(Mergeable::Conflicting);
        pr.updated_at = "2026-11-11T08:00:00Z".into();
    });
    let ready = pr(8, |pr| pr.checks = Checks { state: ChecksState::Pass, ..Checks::default() });
    let today = rows(&[late, early, task("running", Column::Running)], &[ready, conflicts]);
    let keys: Vec<&str> = today.needs.iter().map(|item| item.key.as_str()).collect();
    assert_eq!(keys, ["task:early", "task:late", "pr:https://github.com/o/r/pull/7", "pr:https://github.com/o/r/pull/8"]);
    assert_eq!(today.needs[0].title, "Pick a Project for “Task early”");
    assert_eq!(today.needs[0].meta, "Angelo isn't sure where it goes");
    assert_eq!(today.needs[2].meta, "#7 · has conflicts");
    assert_eq!(today.needs[2].title, "Add the thing");
    assert_eq!(today.needs[3].meta, "#8 · checks passed");
    assert!(matches!(today.needs[3].action, Some(Action::Merge { number: 8, .. })));
    assert_eq!(today.working.len(), 1);
}

#[test]
fn a_pull_request_without_a_head_opens_instead_of_merging() {
    let ready = pr(9, |pr| pr.head_oid.clear());
    let today = rows(&[], &[ready]);
    assert!(matches!(today.needs[0].action, Some(Action::OpenPr { label: "Open", .. })));
    assert_eq!(today.needs[0].meta, "#9 · approved");
}

#[test]
fn a_watched_pull_request_moves_from_needs_to_angelo_is_on_it() {
    let checking = pr(10, |pr| pr.checks = Checks { state: ChecksState::Running, running: 2, ..Checks::default() });
    let watch = Routine {
        id: "w".into(),
        trigger_kind: "pull-request".into(),
        trigger_url: checking.url.clone(),
        trigger_number: 10,
        angelo: true,
        enabled: true,
        ..Routine::default()
    };
    let sources = Sources { pull_requests: &[checking], routines: &[watch], ..Sources::default() };
    let today = sections(&[], &sources, None, NOW, &UTC);
    assert!(today.needs.is_empty());
    assert_eq!(today.working[0].title, "Watching #10 until it merges");
    assert_eq!(today.working[0].meta, "2 checks left");
}

#[test]
fn the_next_scheduled_routine_shows_idle() {
    let routine = |id: &str, at: i64| Routine {
        id: id.into(),
        name: id.into(),
        trigger_kind: "schedule".into(),
        orchestrator: true,
        enabled: true,
        next_run_at: Some(at),
        ..Routine::default()
    };
    let routines = [routine("later", NOW + 2 * 86_400_000), routine("soon", NOW + 3_600_000)];
    let today = sections(&[], &Sources { routines: &routines, ..Sources::default() }, None, NOW, &UTC);
    assert_eq!(today.working.len(), 1);
    assert_eq!(today.working[0].title, "soon");
    assert_eq!(today.working[0].meta, "Next at 11:00");
    assert!(today.working[0].idle);
}

#[test]
fn the_queue_lists_issues_by_priority_then_reviews_and_drops_what_angelo_was_given() {
    let linear = [
        Linear { key: "A-1".into(), title: "Plain".into(), url: "https://l/A-1".into(), priority: 0 },
        Linear { key: "A-2".into(), title: "Urgent one".into(), url: "https://l/A-2".into(), priority: 1 },
        Linear { key: "A-3".into(), title: "Given".into(), url: "https://l/A-3".into(), priority: 2 },
        Linear { key: "A-4".into(), title: "Longer link".into(), url: "https://l/A-4".into(), priority: 3 },
    ];
    let github =
        [Github { project_path: "/p/app".into(), project_name: "app".into(), number: 4, title: "Crash".into(), url: "https://g/4".into() }];
    let review = pr(11, |pr| {
        pr.authored = false;
        pr.review_requested = true;
        pr.author = Some("sam".into());
    });
    let requests = ["Work on https://l/A-3 now".to_string(), "see https://l/A-40 too".to_string()];
    let sources = Sources { pull_requests: &[review], linear: &linear, github: &github, requests: &requests, ..Sources::default() };
    let today = sections(&[], &sources, None, NOW, &UTC);
    let titles: Vec<&str> = today.queue.iter().map(|item| item.title.as_str()).collect();
    assert_eq!(titles, ["Urgent one", "Longer link", "Plain", "Crash", "Add the thing"]);
    assert_eq!(today.queue[0].tag, Some("Urgent"));
    assert_eq!(today.queue[0].meta, "A-2 · Linear");
    assert_eq!(today.queue[3].meta, "#4 · GitHub");
    assert_eq!(today.queue[2].title, "Plain");
    assert_eq!(today.queue[4].meta, "#11 · from sam");
    let Some(Action::Give { prompt, .. }) = &today.queue[0].action else { panic!("give") };
    assert_eq!(prompt, "Work on Linear issue A-2: Urgent one\nhttps://l/A-2");
    let Some(Action::Give { prompt, .. }) = &today.queue[3].action else { panic!("give") };
    assert_eq!(prompt, "In app, fix GitHub issue #4: Crash\nhttps://g/4");
}

#[test]
fn done_today_lists_finished_tasks_and_merged_pull_requests_newest_first() {
    let mut finished = task("f", Column::Done);
    finished.done_at = Some(NOW - 3_600_000);
    let mut yesterday = task("y", Column::Done);
    yesterday.done_at = Some(NOW - 30 * 3_600_000);
    let merged = pr(12, |pr| {
        pr.state = PrState::Merged;
        pr.title = "fix: stop the flicker".into();
        pr.merged_at = "2026-11-11T09:30:00Z".into();
    });
    let today = rows(&[finished, yesterday], &[merged]);
    let titles: Vec<&str> = today.done.iter().map(|item| item.title.as_str()).collect();
    assert_eq!(titles, ["Merged stop the flicker, #12", "Task f"]);
}

#[test]
fn a_project_keeps_only_its_rows() {
    let mut other = task("o", Column::Needs);
    other.project = Some("/p/other".into());
    let sources = Sources::default();
    let both = sections(&[task("a", Column::Needs), other.clone()], &sources, None, NOW, &UTC);
    assert_eq!(both.needs.len(), 2);
    let one = sections(&[task("a", Column::Needs), other], &sources, Some("/p/app"), NOW, &UTC);
    assert_eq!(one.needs.len(), 1);
    assert_eq!(one.needs[0].task_id.as_deref(), Some("a"));
}

#[test]
fn linear_answers_drop_closed_issues_and_read_not_connected_as_none() {
    let answer = json!({
        "workspace": "one", "workspaces": [{ "id": "one" }, { "id": "two" }],
        "issues": [
            { "key": "K-1", "title": "Open", "url": "u1", "priority": 1, "state": { "type": "started" } },
            { "key": "K-2", "title": "Done", "url": "u2", "state": { "type": "completed" } },
            { "key": "K-3", "title": "Gone", "url": "u3", "state": { "type": "canceled" } },
        ],
    });
    let (issues, ids, workspace) = linear_answer(&answer).unwrap();
    assert_eq!(issues.iter().map(|issue| issue.key.as_str()).collect::<Vec<_>>(), ["K-1"]);
    assert_eq!((ids, workspace), (vec!["one".to_string(), "two".to_string()], "one".to_string()));
    let (none, ..) = linear_answer(&json!({ "notConnected": true })).unwrap();
    assert!(none.is_empty());
    assert!(linear_answer(&json!({ "error": "x" })).is_none());
}

#[test]
fn github_answers_keep_open_issues_and_name_the_project_by_its_folder() {
    let answer = json!({ "issues": [
        { "number": 1, "title": "Open", "url": "u1", "state": "open" },
        { "number": 2, "title": "No state", "url": "u2" },
        { "number": 3, "title": "Closed", "url": "u3", "state": "closed" },
    ] });
    let issues = github_answer(&answer, "/work/app", None);
    assert_eq!(issues.iter().map(|issue| issue.number).collect::<Vec<_>>(), [1, 2]);
    assert_eq!(issues[0].project_name, "app");
    assert!(github_answer(&json!({}), "/work/app", None).is_empty());
}

fn shared_mjs() -> String {
    source()
}

#[test]
fn the_empty_words_and_bars_match_the_shared_logic() {
    let source = shared_mjs();
    for words in [
        EMPTY_NEEDS,
        EMPTY_QUEUE,
        EMPTY_WORKING,
        EMPTY_DONE,
        UNAVAILABLE,
        CLEAR_TITLE,
        CLEAR_DETAIL,
        "My PRs merged today",
        "Open Linear issues",
    ] {
        assert!(source.contains(words), "{words}");
    }
}

#[test]
fn a_row_opens_a_task_then_github_when_asked_then_a_pull_request_then_the_browser() {
    let d = |task: Option<&str>, url: Option<&str>, pr, github| destination(task, url, pr, github);
    assert_eq!(d(Some("t"), Some("https://github.com/o/r/pull/1"), true, true), Some(Destination::Task("t".into())));
    assert_eq!(
        d(None, Some("https://github.com/o/r/pull/1"), true, true),
        Some(Destination::External("https://github.com/o/r/pull/1".into()))
    );
    assert_eq!(
        d(None, Some("https://github.com/o/r/pull/1"), true, false),
        Some(Destination::PullRequest("https://github.com/o/r/pull/1".into()))
    );
    assert_eq!(
        d(None, Some("https://linear.app/x/issue/A-1"), false, true),
        Some(Destination::Browser("https://linear.app/x/issue/A-1".into()))
    );
    assert_eq!(d(None, Some("javascript:alert(1)"), false, false), None);
    assert_eq!(d(None, None, false, false), None);
}

#[test]
fn the_bars_scale_to_the_larger_count_and_leave_out_linear_under_a_project() {
    let done = |is_pr| Done {
        key: String::new(),
        project: None,
        project_name: None,
        is_pr,
        title: String::new(),
        task_id: None,
        url: None,
        at: 0,
    };
    let list = [done(true), done(true), done(false)];
    let bars = activity(&list, Some(4), false, false, false);
    assert_eq!(bars.iter().map(|bar| bar.count).collect::<Vec<_>>(), [Some(2), Some(4)]);
    assert_eq!(bars[0].percent, 50.0);
    assert_eq!(activity(&list, None, false, false, false).len(), 1);
    assert_eq!(activity(&list, Some(1), true, false, false)[0].count, None);
}

#[test]
fn a_day_with_nothing_anywhere_and_nothing_pending_is_clear() {
    let none = Sections::default();
    assert!(is_clear(&none, Flags::default(), Flags::default()));
    assert!(!is_clear(&none, Flags { done: true, ..Flags::default() }, Flags::default()));
    assert!(!is_clear(&none, Flags::default(), section_flags(true, false, false, false, false)));
    assert_eq!(section_flags(true, false, false, false, true), Flags { needs: true, queue: true, working: true, done: false });
}
