use serde_json::json;

use super::*;

fn status(over: impl FnOnce(&mut Status)) -> Status {
    let mut status = Status {
        routine_id: "r1".into(),
        number: 42,
        repo: "acme/app".into(),
        state: State::Waiting,
        since: 0,
        level: 3,
        take_over: "idle".into(),
        memory: true,
        passes: 3,
        ..Status::default()
    };
    over(&mut status);
    status
}

fn item(kind: &str, text: &str, at: i64) -> Item {
    Item { kind: kind.into(), text: text.into(), sha: None, at }
}

fn shared() -> Option<String> {
    crate::logic::copy::source::shared("angelo-babysit.mjs")
}

#[test]
fn the_tray_can_stop_a_watch_before_consent_and_dismiss_only_an_ended_watch() {
    let action =
        |state, paused: bool, ended: Option<i64>| watch_action(&status(|s| (s.state, s.paused, s.ended_at) = (state, paused, ended)));
    for state in [State::Asking, State::Ready] {
        assert_eq!(action(state, false, None), WatchAction::Stop);
    }
    for state in [State::Working, State::Waiting, State::Held, State::NeedsYou] {
        assert_eq!(action(state, false, None), WatchAction::Pause);
    }
    for state in [State::Paused, State::Working, State::Held, State::NeedsYou, State::Ready, State::Asking] {
        assert_eq!(action(state, true, None), WatchAction::Resume);
    }
    assert_eq!(action(State::Paused, false, None), WatchAction::Resume);
    assert_eq!(action(State::NeedsYou, false, Some(42)), WatchAction::Stop);
    for state in [State::Merged, State::Closed, State::Ended] {
        assert_eq!(action(state, false, None), WatchAction::Dismiss);
    }
}

#[test]
fn the_ready_row_counts_what_angelo_did_on_the_pr() {
    assert_eq!(tally(&[]), None);
    let items = [item("fixed", "null check", 2), item("answered", "@mira about the timeout", 1), item("fixed", "null check", 3)];
    assert_eq!(tally(&items).as_deref(), Some("2 fixes, 1 reply"));
    let ready = status(|s| (s.state, s.items) = (State::Ready, vec![item("fixed", "x", 2)]));
    assert_eq!(row(&ready), Row { badge: Some(Badge::Ready), text: "#42 can merge".into(), tally: Some("1 fix".into()), detail: None });
}

#[test]
fn the_row_puts_what_needs_the_owner_first_and_what_angelo_is_on_while_it_works() {
    let question =
        Question { id: "q".into(), header: String::new(), question: "Retry or raise the timeout?".into(), multi: false, options: vec![] };
    let asking = status(|s| {
        s.state = State::NeedsYou;
        s.attention = Some(Attention::Question { request_id: "a".into(), questions: vec![question] });
    });
    assert_eq!(row(&asking).badge, Some(Badge::NeedsYou));
    assert_eq!(row(&asking).text, "Retry or raise the timeout?");
    let working = status(|s| {
        s.state = State::Working;
        s.working = Some((Some("\nCheck failed: lint\nmore".into()), None));
    });
    assert_eq!(row(&working).detail.as_deref(), Some("Check failed: lint"));
    assert_eq!(row(&status(|_| {})).detail.as_deref(), Some("watching for changes"));
}

#[test]
fn the_open_tray_groups_passes_by_what_they_did_quiet_passes_last() {
    let all = groups(&status(|s| {
        s.items = vec![item("fixed", "a", 2), item("answered", "b", 1)];
        s.quiet = vec![5, 6];
    }));
    let shape: Vec<(&str, usize, usize)> = all.iter().map(|g| (g.kind, g.items.len(), g.times.as_ref().map_or(0, Vec::len))).collect();
    assert_eq!(shape, [("fixed", 1, 0), ("answered", 1, 0), ("quiet", 0, 2)]);
}

#[test]
fn the_foot_says_a_message_here_holds_the_next_pass_except_when_angelo_takes_over_right_away() {
    assert!(foot(&status(|_| {})).starts_with("Watching since "));
    assert!(foot(&status(|_| {})).ends_with(" · 3 passes · sending here holds its next pass"));
    assert!(!foot(&status(|s| s.take_over = "now".into())).contains("holds"));
    assert_eq!(foot(&status(|s| (s.state, s.paused) = (State::NeedsYou, true))), "Paused · 3 passes");
    assert_eq!(foot(&status(|s| (s.state, s.passes) = (State::NeedsYou, 1))), "Waiting on you · 1 pass");
}

#[test]
fn a_status_decodes_as_the_host_answers() {
    let raw = json!({
        "routineId": "r1", "pr": { "number": 42, "url": "u", "repo": "acme/app", "head": "abc" }, "state": "needs-you",
        "paused": false, "runnerChatId": "/p#3", "since": 1000, "endedAt": null, "level": 3, "takeOver": "ask", "memory": true,
        "passes": 2, "quiet": [5], "working": null, "latest": "Fixed lint",
        "attention": { "kind": "question", "requestId": "q1", "questions": [{ "id": "a", "header": "Timeout", "question": "Retry?",
            "options": [{ "label": "Retry", "description": "again" }], "multiSelect": false }] },
        "checks": { "total": 5, "failing": 0, "pending": 0 }, "approved": true,
        "items": [{ "kind": "fixed", "text": "null check", "sha": "abc1234", "at": 2 }], "cwd": "/wt"
    });
    let status = Status::decode(&raw).expect("decodes");
    assert_eq!(status.state, State::NeedsYou);
    assert_eq!(status.checks_total, Some(5));
    assert_eq!(status.items[0].sha.as_deref(), Some("abc1234"));
    assert!(matches!(&status.attention, Some(Attention::Question { questions, .. }) if questions[0].options[0].0 == "Retry"));
    assert_eq!(status.merge_target(), json!({ "routineId": "r1", "repo": "acme/app", "number": 42, "head": "abc" }));
    assert_eq!(Status::decode(&serde_json::Value::Null), None);
}

#[test]
fn the_words_are_main_s() {
    let Some(source) = shared() else { return };
    for copy in [
        "Fixed and pushed",
        "Review threads answered",
        "Left alone",
        "Passes with nothing to do",
        "can merge",
        "stopped watching",
        "closed without merging",
        "is paused",
        "until your turn ends",
        "for you?",
        "Stopped babysitting",
        "working on it",
        "watching for changes",
        "Waiting on you",
        "Watched since",
        "Watching since",
        " · sending here holds its next pass",
        "Angelo is waiting for you",
    ] {
        assert!(source.contains(copy), "{copy}");
    }
}
