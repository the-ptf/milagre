use super::*;
use crate::logic::usage::time::epoch_ms;

fn schedule(cron: &str) -> Trigger {
    Trigger::Schedule { cron: cron.into(), timezone: "UTC".into() }
}

#[test]
fn trigger_text_reads_the_shapes_the_form_makes() {
    for (cron, text) in [
        ("*/15 * * * *", "every 15 min"),
        ("0 */2 * * *", "every 2 h"),
        ("30 8 * * 1-5", "weekdays 08:30"),
        ("30 8 * * *", "daily 08:30"),
        ("0,30 * * * *", "every 30 min"),
        ("15,45 * * * *", "every 30 min from :15"),
        ("0 2,8,14,20 * * *", "every 6 h from 02:00"),
        ("0 16 * * 5", "Fridays 16:00"),
        ("30 8 * * 6,0", "weekends 08:30"),
        ("0 9 * * 1,3", "Mon, Wed 09:00"),
        ("0 10 11 11 *", "Nov 11 10:00"),
        ("5 4 1 * *", "cron \"5 4 1 * *\""),
    ] {
        assert_eq!(trigger_text(&schedule(cron)), text, "{cron}");
    }
}

#[test]
fn trigger_text_names_the_other_triggers() {
    let linear = |event, team: Option<&str>, label: Option<&str>, state: Option<&str>| Trigger::Linear {
        workspace: "w".into(),
        event,
        team: team.map(Into::into),
        label: label.map(Into::into),
        state: state.map(Into::into),
    };
    assert_eq!(
        trigger_text(&linear(LinearEvent::LabelAdded, Some("MIL"), Some("agent"), None)),
        "Linear \u{b7} label agent added \u{b7} team MIL"
    );
    assert_eq!(trigger_text(&linear(LinearEvent::Assigned, None, None, None)), "Linear \u{b7} assigned to me");
    assert_eq!(trigger_text(&linear(LinearEvent::State, None, None, Some("In Review"))), "Linear \u{b7} moved to In Review");
    assert_eq!(trigger_text(&Trigger::Webhook { hook_id: "h".into(), signed: false }), "Webhook");
    assert_eq!(trigger_text(&Trigger::PullRequest { number: 1013 }), "PR #1013");
}

#[test]
fn schedule_words_and_zone() {
    assert_eq!(schedule_words("*/15 * * * *"), "Every 15 min");
    assert_eq!(schedule_words("0 */1 * * *"), "Every hour");
    assert_eq!(schedule_words("0 */2 * * *"), "Every 2 hours");
    assert_eq!(schedule_words("30 8 * * 1,3"), "Mon, Wed at 08:30");
    assert_eq!(schedule_words("30 8 * * 1-5"), "Weekdays at 08:30");
    assert_eq!(schedule_words("1 2 3 4 5"), "Cron 1 2 3 4 5");
    let sp = Trigger::Schedule { cron: "30 8 * * 1-5".into(), timezone: "America/Sao_Paulo".into() };
    assert_eq!(trigger_chip_text(&sp, Some("UTC")), "Weekdays at 08:30 (Sao Paulo)");
    assert_eq!(trigger_chip_text(&sp, Some("America/Sao_Paulo")), "Weekdays at 08:30");
    assert_eq!(trigger_chip_text(&Trigger::Webhook { hook_id: String::new(), signed: true }, None), "Webhook");
}

#[test]
fn times_read_on_the_zone_clock() {
    let now = epoch_ms(2026, 11, 11, 12, 5, 0);
    let at = |d, h, m| epoch_ms(2026, 11, d, h, m, 0);
    assert_eq!(run_when(at(11, 10, 15), now, &ZONE), "Today 10:15");
    assert_eq!(run_when(at(10, 9, 0), now, &ZONE), "Yesterday 09:00");
    assert_eq!(run_when(at(5, 9, 0), now, &ZONE), "Nov 5 09:00");
    assert_eq!(run_when(epoch_ms(2025, 12, 30, 8, 0, 0), now, &ZONE), "Dec 30, 2025 08:00");
    assert_eq!(next_run_when(at(11, 16, 0), now, &ZONE), (true, "16:00".into()));
    assert_eq!(next_run_when(at(13, 16, 0), now, &ZONE), (false, "Fri 16:00".into()));
    assert_eq!(next_run_when(at(20, 10, 0), now, &ZONE), (false, "Nov 20 10:00".into()));
    assert_eq!(run_when(epoch_ms(2026, 11, 11, 1, 0, 0), now, &FixedZone(-180)), "Yesterday 22:00");
}

fn run(id: &str, at: Millis, status: RunStatus) -> Run {
    Run::new(id, at, status)
}

#[test]
fn quiet_stretches_fold_and_acted_runs_break_them() {
    let runs = vec![
        run("a", 600, RunStatus::Quiet),
        run("b", 500, RunStatus::Quiet),
        run("c", 400, RunStatus::Acted),
        run("d", 300, RunStatus::SkippedBusy),
        Run { rejected: true, ..run("e", 200, RunStatus::Failed) },
    ];
    let entries = fold_runs(&runs);
    assert_eq!(entries.len(), 3);
    let RunEntry::Fold(first) = &entries[0] else { panic!("fold") };
    assert_eq!((first.counts.quiet, first.runs.len(), first.last), (2, 2, 600));
    let RunEntry::Fold(last) = &entries[2] else { panic!("fold") };
    assert_eq!((last.counts.skipped, last.counts.refused), (1, 1));
    assert_eq!(fold_text(last), "1 skipped, its Chat was busy \u{b7} 1 refused");
}

#[test]
fn fold_text_leads_with_the_latest_quiet_summary() {
    let mut quiet = run("a", 0, RunStatus::Quiet);
    quiet.summary = Some("CI green".into());
    let entries = fold_runs(&[quiet.clone(), run("b", 0, RunStatus::Quiet)]);
    let RunEntry::Fold(fold) = &entries[0] else { panic!("fold") };
    assert_eq!(fold_text(fold), "2 quiet \u{b7} CI green");
    assert_eq!(fold_times(fold, &ZONE), "00:00");
}

#[test]
fn days_group_runs_and_old_days_are_summaries() {
    let now = epoch_ms(2026, 11, 11, 12, 5, 0);
    let runs = vec![
        run("a", epoch_ms(2026, 11, 11, 9, 0, 0), RunStatus::Acted),
        run("b", epoch_ms(2026, 11, 10, 23, 0, 0), RunStatus::Quiet),
        run("c", epoch_ms(2026, 11, 7, 9, 0, 0), RunStatus::Quiet),
        run("d", epoch_ms(2026, 11, 7, 8, 0, 0), RunStatus::Missed),
    ];
    let days = run_days(&runs, now, &ZONE);
    assert_eq!(
        days.iter().map(|d| (d.label.as_str(), d.recent)).collect::<Vec<_>>(),
        [("Today", true), ("Yesterday", true), ("Sat, Nov 7", false)]
    );
    assert_eq!(day_summary(&days[2].runs), "1 quiet \u{b7} 1 missed");
}

#[test]
fn filters_count_and_unread_asks_the_caller() {
    let mut failed = run("f", 3, RunStatus::Failed);
    failed.error = Some("boom".into());
    let runs = vec![
        run("a", 4, RunStatus::Acted),
        failed,
        Run { rejected: true, ..run("r", 2, RunStatus::Failed) },
        run("q", 1, RunStatus::Quiet),
    ];
    let unread = |run: &Run| run.id == "q";
    let counts = run_filter_counts(&runs, &unread);
    assert_eq!(counts.map(|(_, n)| n), [4, 1, 1, 1]);
    assert_eq!(filter_runs(&runs, RunFilter::Failed, &unread)[0].id, "f");
}

#[test]
fn durations_and_the_run_chat_meta() {
    assert_eq!(run_duration(38_000), "38 s");
    assert_eq!(run_duration(4 * 60_000), "4 min");
    assert_eq!(run_duration(65 * 60_000), "1 h 5 min");
    assert_eq!(run_duration(2 * 3_600_000), "2 h");
    let mut r = run("a", epoch_ms(2026, 11, 11, 11, 47, 0), RunStatus::Acted);
    r.ended_at = Some(r.started_at + 38_000);
    assert_eq!(run_chat_meta(&r, Some("main"), &ZONE), "Run at 11:47 \u{b7} acted in 38 s \u{b7} main");
    r.status = RunStatus::Running;
    assert_eq!(run_chat_meta(&r, None, &ZONE), "Run at 11:47 \u{b7} running");
}

#[test]
fn routine_end_times_and_status() {
    let now = epoch_ms(2026, 11, 11, 12, 5, 0);
    let mut routine = Routine::new("r", "Triage", schedule("*/10 * * * *"), Target::Chat { chat_id: "c".into() });
    routine.max_runs = Some(20);
    routine.run_count = 17;
    assert_eq!(routine_end(&routine, now).as_deref(), Some("3 of 20 Runs left"));
    routine.max_runs = None;
    routine.expires_at = Some(now + 2 * DAY_MS + 60_000);
    assert_eq!(routine_end(&routine, now).as_deref(), Some("ends in 2 days"));
    routine.next_run_at = Some(epoch_ms(2026, 11, 11, 12, 10, 0));
    assert_eq!(routine_status(&routine, now, &ZONE), "Next 12:10");
    routine.enabled = false;
    assert_eq!(routine_status(&routine, now, &ZONE), "Paused");
    assert_eq!(routine_times(&routine, now, &ZONE), "Ends in 2 days");
}

#[test]
fn meta_names_the_trigger_where_and_model() {
    let now = epoch_ms(2026, 11, 11, 12, 5, 0);
    let mut routine = Routine::new(
        "r",
        "Triage",
        Trigger::Linear { workspace: "w".into(), event: LinearEvent::Assigned, team: None, label: None, state: None },
        Target::NewChat { project_path: "/code/payments-api".into(), workspace: Workspace::Worktree },
    );
    routine.model = Some("claude-opus-5-5".into());
    routine.provider = Some(crate::data::Provider::Claude);
    routine.permission_mode = Some("full".into());
    assert_eq!(
        routine_meta(&routine, &|_| None, now),
        "Linear \u{b7} assigned to me \u{b7} new Worktree in payments-api \u{b7} Opus 5.5 \u{b7} Full"
    );
    assert_eq!(routine_where_text(&routine.target, &|_| None), "New Worktree in payments-api");
    assert_eq!(delete_question(&routine), "Delete Triage? Its Runs stop, and its Run Chats you haven't kept are archived.");
}

#[test]
fn fallback_and_attempts() {
    let mut routine =
        Routine::new("r", "x", schedule("0 * * * *"), Target::NewChat { project_path: "/p".into(), workspace: Workspace::Project });
    assert!(routine_retries(&routine));
    assert_eq!(fallback_text(&routine), "Retry on another provider");
    routine.fallback =
        Some(Fallback { provider: crate::data::Provider::Claude, model: "claude-opus-5-5".into(), effort: Some("high".into()) });
    assert_eq!(fallback_text(&routine), "Retry on Opus 5.5 \u{b7} high");
    assert_eq!(
        attempt_text(Some("gpt-6.1-sol"), None, Some("\nSelected model is at capacity.\nmore")),
        "First try on gpt-6.1-sol failed: Selected model is at capacity."
    );
    let mut r = run("a", 0, RunStatus::Acted);
    r.fallback = Some(RunFallback { model: Some("claude-opus-5-5".into()), effort: Some("high".into()) });
    assert_eq!(retry_note(&r), "retried on claude-opus-5-5 \u{b7} high");
}

use crate::data::routines::model::RunFallback;

#[test]
fn run_now_and_edit_rules() {
    let babysit = Routine::new("b", "Babysit", Trigger::PullRequest { number: 1 }, Target::Chat { chat_id: "c".into() });
    assert!(!can_run_now(&babysit) && !can_edit(&babysit));
    let webhook = Routine::new(
        "w",
        "Hook",
        Trigger::Webhook { hook_id: "h".into(), signed: false },
        Target::NewChat { project_path: "/p".into(), workspace: Workspace::Worktree },
    );
    assert!(!can_run_now(&webhook) && can_edit(&webhook));
}
