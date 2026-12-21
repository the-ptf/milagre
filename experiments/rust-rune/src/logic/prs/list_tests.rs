use serde_json::{Value, json};

use super::*;

fn checks(passed: u32, failed: u32, running: u32, skipped: u32) -> Value {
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

fn item(number: u32, change: Value) -> Value {
    let mut base = json!({
        "url": format!("https://github.com/acme/web/pull/{number}"),
        "repo": "acme/web",
        "number": number,
        "title": format!("Change {number}"),
        "state": "OPEN",
        "isDraft": false,
        "author": { "login": "dana", "avatarUrl": null },
        "headRefName": format!("branch-{number}"),
        "baseRefName": "main",
        "additions": 10,
        "deletions": 2,
        "createdAt": "2026-11-01T00:00:00Z",
        "updatedAt": "2026-11-02T00:00:00Z",
        "mergeable": "MERGEABLE",
        "reviewDecision": null,
        "reviewRequested": false,
        "authored": false,
        "labels": [],
        "checks": checks(3, 0, 0, 0),
        "projects": [{ "path": "/code/web", "name": "web", "cwd": "/code/web" }],
        "chats": [],
    });
    if let (Some(base), Some(change)) = (base.as_object_mut(), change.as_object()) {
        for (key, value) in change {
            base.insert(key.clone(), value.clone());
        }
    }
    base
}

fn rows(items: Vec<Value>) -> Vec<PrRow> {
    PrList::parse(&json!({ "viewer": "dana", "items": items, "errors": [] }), "local").items
}

fn pr(number: u32, change: Value) -> PrRow {
    rows(vec![item(number, change)]).remove(0)
}

fn numbers(list: &[PrRow]) -> Vec<u32> {
    list.iter().map(|row| row.number).collect()
}

#[test]
fn the_search_box_reads_github_style_terms_and_free_words() {
    let query = parse_query(r#"fix label:bug author:Dana repo:web is:draft "login""#);
    assert_eq!(query.words, vec!["fix".to_string(), "\"login\"".to_string()]);
    assert_eq!(
        (query.labels, query.authors, query.repos, query.draft),
        (vec!["bug".into()], vec!["dana".into()], vec!["web".into()], Some(true))
    );
    assert_eq!(parse_query("-is:draft").draft, Some(false));
    assert_eq!(parse_query(r#"label:"needs review""#).labels, vec!["needs review".to_string()]);
}

#[test]
fn a_leading_minus_excludes_labels_authors_and_repos() {
    let query = parse_query("-label:WIP -author:Bot -repo:a/b");
    assert_eq!((query.not_labels, query.not_authors, query.not_repos), (vec!["wip".into()], vec!["bot".into()], vec!["a/b".into()]));
    let items = rows(vec![
        item(1, json!({ "labels": [{ "name": "wip", "color": "d73a4a" }] })),
        item(2, json!({ "author": { "login": "bot" } })),
        item(3, json!({ "repo": "a/b" })),
        item(4, json!({})),
    ]);
    let found = |text: &str| numbers(&filter(&items, &Filters::default(), text));
    assert_eq!(found("-label:wip"), vec![2, 3, 4]);
    assert_eq!(found("-author:bot"), vec![1, 3, 4]);
    assert_eq!(found("-repo:a/b"), vec![1, 2, 4]);
    assert_eq!(found("-repo:b"), vec![1, 2, 4]);
    assert_eq!(found("-label:wip -author:bot -repo:a/b"), vec![4]);
}

#[test]
fn search_matches_title_number_author_labels_and_repo() {
    let items = rows(vec![
        item(1, json!({ "title": "Fix login", "labels": [{ "name": "bug", "color": "d73a4a" }] })),
        item(2, json!({ "author": { "login": "lee" } })),
    ]);
    let found = |text: &str| numbers(&filter(&items, &Filters::default(), text));
    assert_eq!(found("login"), vec![1]);
    assert_eq!(found("#2"), vec![2]);
    assert_eq!(found("label:bug"), vec![1]);
    assert_eq!(found("author:lee"), vec![2]);
    assert!(found("repo:other").is_empty());
}

#[test]
fn filters_narrow_by_involvement_checks_review_drafts_chats_and_project() {
    let items = rows(vec![
        item(1, json!({ "reviewRequested": true })),
        item(2, json!({ "authored": true, "isDraft": true, "chats": [{ "projectPath": "/code/web", "chatId": 4, "title": "Login" }] })),
        item(3, json!({ "checks": checks(2, 1, 0, 0), "reviewDecision": "CHANGES_REQUESTED" })),
        item(4, json!({ "state": "MERGED", "projects": [{ "path": "/code/api", "name": "api", "cwd": "/code/api" }] })),
    ]);
    let found = |filters: Filters| numbers(&filter(&items, &filters, ""));
    let d = Filters::default;
    assert_eq!(found(d()), vec![1, 2, 3]);
    assert_eq!(found(Filters { state: ListState::All, ..d() }), vec![1, 2, 3, 4]);
    assert_eq!(found(Filters { state: ListState::Merged, ..d() }), vec![4]);
    assert_eq!(found(Filters { involvement: "review", ..d() }), vec![1]);
    assert_eq!(found(Filters { involvement: "authored", ..d() }), vec![2]);
    assert_eq!(found(Filters { checks: "failing", ..d() }), vec![3]);
    assert_eq!(found(Filters { review: "changes", ..d() }), vec![3]);
    assert_eq!(found(Filters { draft: "hide", ..d() }), vec![1, 3]);
    assert_eq!(found(Filters { draft: "only", ..d() }), vec![2]);
    assert_eq!(found(Filters { chat: "chat", ..d() }), vec![2]);
    assert_eq!(found(Filters { chat: "none", ..d() }), vec![1, 3]);
    assert_eq!(found(Filters { state: ListState::All, project: Some("/code/api".into()), ..d() }), vec![4]);
    assert_eq!(active_filters(&Filters { state: ListState::All, chat: "chat", label: Some("bug".into()), ..d() }), 2);
}

#[test]
fn groups_put_review_requests_first_then_yours_then_the_rest() {
    let groups = group(rows(vec![
        item(1, json!({})),
        item(2, json!({ "authored": true })),
        item(3, json!({ "reviewRequested": true, "authored": true })),
    ]));
    let shown: Vec<(&str, Vec<u32>)> = groups.iter().map(|(group, rows)| (group.label(), numbers(rows))).collect();
    assert_eq!(shown, vec![("Review requested", vec![3]), ("Yours", vec![2]), ("Others", vec![1])]);
    assert_eq!(group(vec![pr(1, json!({}))]).iter().map(|(group, _)| group.id()).collect::<Vec<_>>(), vec!["other"]);
}

#[test]
fn sorts_by_update_time_size_age_readiness_and_what_blocks_you() {
    let items = rows(vec![
        item(
            1,
            json!({ "updatedAt": "2026-11-03T00:00:00Z", "additions": 500, "createdAt": "2026-10-01T00:00:00Z", "checks": checks(2, 1, 0, 0) }),
        ),
        item(
            2,
            json!({ "updatedAt": "2026-11-05T00:00:00Z", "additions": 1, "createdAt": "2026-11-01T00:00:00Z", "reviewRequested": true }),
        ),
        item(
            3,
            json!({ "updatedAt": "2026-11-04T00:00:00Z", "additions": 50, "createdAt": "2026-10-15T00:00:00Z", "reviewDecision": "APPROVED" }),
        ),
    ]);
    let order = |by: Sort| {
        let mut list = items.clone();
        sort(&mut list, by);
        numbers(&list)
    };
    assert_eq!(order(Sort::Updated), vec![2, 3, 1]);
    assert_eq!(order(Sort::Largest), vec![1, 3, 2]);
    assert_eq!(order(Sort::Smallest), vec![2, 3, 1]);
    assert_eq!(order(Sort::Newest), vec![2, 3, 1]);
    assert_eq!(order(Sort::Oldest), vec![1, 3, 2]);
    assert_eq!(order(Sort::Readiness), vec![2, 3, 1]);
    assert_eq!(order(Sort::Blocked)[0], 2);
}

#[test]
fn checks_read_as_passed_over_counted_or_failures_first() {
    let of = |passed, failed, running, skipped| pr(1, json!({ "checks": checks(passed, failed, running, skipped) })).checks;
    assert_eq!(checks_label(&of(9, 0, 0, 0)), "9/9");
    assert_eq!(checks_label(&of(4, 0, 5, 0)), "4/9");
    assert_eq!(checks_label(&of(7, 2, 0, 0)), "2 failed");
    assert_eq!(checks_label(&of(6, 0, 0, 3)), "6/6");
    assert_eq!(checks_label(&of(0, 0, 0, 0)), "");
    assert_eq!(checks_summary(&of(6, 1, 2, 3)), "1 failed \u{b7} 2 running \u{b7} 6 passed \u{b7} 3 skipped");
}

#[test]
fn the_review_badge_follows_state_draft_and_review_decision() {
    assert_eq!(review_badge(&pr(1, json!({ "state": "MERGED" }))).0, "Merged");
    assert_eq!(review_badge(&pr(1, json!({ "isDraft": true, "reviewDecision": "APPROVED" }))).0, "Draft");
    assert_eq!(review_badge(&pr(1, json!({ "reviewDecision": "CHANGES_REQUESTED" }))).1, Tone::Red);
    assert_eq!(review_badge(&pr(1, json!({}))).0, "No review");
}

#[test]
fn filter_menus_offer_the_authors_labels_and_projects_loaded() {
    let values = filter_values(&rows(vec![
        item(1, json!({ "labels": [{ "name": "ui", "color": "fff" }], "author": { "login": "zed" } })),
        item(2, json!({ "labels": [{ "name": "bug", "color": "fff" }] })),
    ]));
    assert_eq!(values.authors, vec!["dana".to_string(), "zed".to_string()]);
    assert_eq!(values.labels, vec!["bug".to_string(), "ui".to_string()]);
    assert_eq!(values.projects, vec![("/code/web".to_string(), "web".to_string())]);
}

#[test]
fn a_pr_two_computers_see_shows_once_from_an_online_computer_with_both_computers_projects_and_chats() {
    let list = |computer: &str, items: Vec<Value>| PrList::parse(&json!({ "viewer": "dana", "items": items, "errors": [] }), computer);
    let studio =
        list("studio", vec![item(1, json!({ "title": "old copy", "projects": [{ "path": "/s/web", "name": "web", "cwd": "/s/web" }] }))]);
    let local = list(
        "local",
        vec![item(1, json!({ "chats": [{ "projectPath": "/code/web", "chatId": 2, "title": "Login" }] })), item(2, json!({}))],
    );
    let merged = merge(&[("studio", Some(&studio), true), ("local", Some(&local), false), ("mbp", None, false)]);
    assert_eq!(merged.len(), 2);
    let first = merged.iter().find(|row| row.number == 1).expect("PR 1");
    assert_eq!((first.computer.as_str(), first.offline, first.title.as_str()), ("local", false, "Change 1"));
    assert_eq!(first.computers, vec!["local".to_string(), "studio".to_string()]);
    let projects: Vec<(&str, &str)> = first.projects.iter().map(|p| (p.computer.as_str(), p.path.as_str())).collect();
    assert_eq!(projects, vec![("local", "/code/web"), ("studio", "/s/web")]);
    assert_eq!(first.chats.iter().map(|c| (c.computer.as_str(), c.chat_id)).collect::<Vec<_>>(), vec![("local", 2)]);
}

#[test]
fn a_check_runs_for_seconds_or_minutes_and_says_running_while_it_runs() {
    let check = |state: CheckState, start: Option<&str>, end: Option<&str>| Check {
        name: "test".into(),
        workflow: None,
        state,
        url: None,
        started_at: start.map(str::to_owned),
        completed_at: end.map(str::to_owned),
    };
    assert_eq!(check_duration(&check(CheckState::Running, None, None)), "running");
    assert_eq!(check_duration(&check(CheckState::Pass, Some("2026-11-01T10:00:00Z"), Some("2026-11-01T10:00:48Z"))), "48s");
    assert_eq!(check_duration(&check(CheckState::Fail, Some("2026-11-01T10:00:00Z"), Some("2026-11-01T10:02:05Z"))), "2m 05s");
    assert_eq!(check_duration(&check(CheckState::Pass, None, Some("2026-11-01T10:00:00Z"))), "");
    let parsed = Check::parse_list(&json!([{ "name": "lint", "workflow": "CI", "state": "fail", "url": null }, { "state": "pass" }]));
    assert_eq!(parsed.len(), 1);
    assert_eq!((parsed[0].workflow.as_deref(), parsed[0].state), (Some("CI"), CheckState::Fail));
}

#[test]
fn review_for_me_asks_for_findings_and_the_report_when_the_review_agent_is_on() {
    let row = pr(12, json!({ "title": "Fix login" }));
    let ask = review_prompt(&row, false);
    assert!(ask.starts_with("Review pull request https://github.com/acme/web/pull/12 (acme/web#12: Fix login)."));
    assert!(ask.ends_with("Don't push, comment on GitHub, approve or merge."));
    assert!(review_prompt(&row, true).ends_with("Milagre shows them on the PR."));
    assert!(mentions_url(&ask, &row.url));
    assert!(!mentions_url("see https://github.com/acme/web/pull/123", "https://github.com/acme/web/pull/12"));
    assert!(mentions_url("see https://github.com/acme/web/pull/12.", "https://github.com/acme/web/pull/12"));
}

#[test]
fn the_state_badge_is_the_most_urgent_status_of_an_open_pr() {
    let badge = |change: Value| pull_request_badge(&pr(1, change));
    assert_eq!(badge(json!({ "mergeable": "CONFLICTING", "checks": checks(0, 1, 0, 0) })), Some(StateBadge::Conflict));
    assert_eq!(badge(json!({ "checks": checks(1, 1, 0, 0), "reviewDecision": "CHANGES_REQUESTED" })), Some(StateBadge::Failed));
    assert_eq!(badge(json!({ "reviewDecision": "CHANGES_REQUESTED", "checks": checks(0, 0, 1, 0) })), Some(StateBadge::Changes));
    assert_eq!(badge(json!({ "checks": checks(0, 0, 1, 0) })), Some(StateBadge::Running));
    assert_eq!(badge(json!({ "reviewDecision": "APPROVED" })), Some(StateBadge::Ready));
    assert_eq!(badge(json!({})), None);
    assert_eq!(badge(json!({ "state": "MERGED", "mergeable": "CONFLICTING" })), None);
    assert_eq!(StateBadge::Ready.label(), "Approved, checks passed");
}

#[test]
fn the_row_draws_each_status_once() {
    assert_eq!(badge_shows(None), (false, false));
    assert_eq!(badge_shows(Some(StateBadge::Conflict)), (false, false));
    assert_eq!(badge_shows(Some(StateBadge::Failed)), (true, false));
    assert_eq!(badge_shows(Some(StateBadge::Changes)), (false, true));
    assert_eq!(badge_shows(Some(StateBadge::Running)), (true, false));
    assert_eq!(badge_shows(Some(StateBadge::Ready)), (true, true));
}

#[test]
fn the_badge_rules_match_the_typescript_source() {
    let Some(source) = crate::logic::copy::source::shared("pull-request-list.mjs") else { return };
    let pairs = crate::logic::copy::source::string_pairs(&source, "export const PULL_REQUEST_BADGES = {");
    let ported = [
        ("conflict", StateBadge::Conflict),
        ("failed", StateBadge::Failed),
        ("changes", StateBadge::Changes),
        ("running", StateBadge::Running),
        ("ready", StateBadge::Ready),
    ];
    assert_eq!(pairs.len(), ported.len());
    for ((key, label), (id, badge)) in pairs.iter().zip(ported) {
        assert_eq!((key.as_str(), label.as_str()), (id, badge.label()));
    }
    assert!(source.contains("checks: badge === \"failed\" || badge === \"running\" || badge === \"ready\""));
    assert!(source.contains("review: badge === \"changes\" || badge === \"ready\""));
}
