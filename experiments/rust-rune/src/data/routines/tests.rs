//! The fixture flows and what `routines:flow-act` does to a Run.

use super::act::{self, Act};
use super::flow::*;
use super::flow_fixture as fixture;
use crate::data::fixture::FixtureData;
use crate::logic::routines::flow_look as look;
use crate::logic::routines::ops::*;
use crate::logic::routines::words::ZONE;

#[test]
fn the_fixture_flow_checks_clean_and_its_runs_read_right() {
    assert!(flow_problems(&fixture::pilot(), TriggerKind::Linear).is_empty());
    let (def, runs) = fixture::review_flow();
    assert_eq!(def.steps.len(), 5);
    assert!(def.draft.is_some());
    let texts: Vec<String> = runs.iter().map(|run| flow_run_text(run.flow.as_ref().unwrap(), run.error.as_deref())).collect();
    assert_eq!(
        texts,
        [
            "Running Classify",
            "Waiting for you at Ask before implementing",
            "Waiting for you at Open pull request",
            "Stopped at Implement",
            "Test run done",
            "Done",
            "Ended, approval expired",
        ]
    );
    assert_eq!(fixture::waiting_count(&runs), 2);
}

#[test]
fn a_test_run_takes_the_path_its_samples_pick_and_skips_actions() {
    let flow = act::simulate(&fixture::pilot(), 3, 0);
    assert!(flow.dry_run);
    assert_eq!(flow.status, FlowStatus::Done);
    assert_eq!(flow.state["if-large"].taken, Some(Branch::Otherwise));
    assert!(!flow.state.contains_key("ask"));
    assert_eq!(flow.state["pr"].status, StepStatus::Skipped);
}

#[test]
fn acts_move_a_run_on() {
    let (_, mut runs) = fixture::review_flow();
    let mut pr_run = runs.remove(2);
    assert!(act::apply(&mut pr_run, Act::Pause, 10).is_ok());
    assert_eq!(pr_run.flow.as_ref().unwrap().status, FlowStatus::Paused);
    act::apply(&mut pr_run, Act::Resume, 11).unwrap();
    assert_eq!(pr_run.flow.as_ref().unwrap().status, FlowStatus::Waiting);
    act::apply(&mut pr_run, Act::Approve, 12).unwrap();
    let flow = pr_run.flow.as_ref().unwrap();
    assert!(matches!(flow.state["pr"].receipt, Some(Receipt::PullRequest { number: 862, .. })));
    assert_eq!(flow.state["review"].status, StepStatus::Running);
    assert_eq!(flow.status, FlowStatus::Running);

    let mut stopped = runs.remove(2);
    assert_eq!(stopped.flow.as_ref().unwrap().status, FlowStatus::Failed);
    act::apply(&mut stopped, Act::Retry { note: Some("use the cache".into()) }, 20).unwrap();
    let flow = stopped.flow.as_ref().unwrap();
    assert_eq!(flow.status, FlowStatus::Running);
    assert_eq!(flow.state["implement"].note.as_deref(), Some("use the cache"));
    assert_eq!(flow.state["implement"].tries.len(), 2);

    let mut waiting = runs.remove(1);
    act::apply(&mut waiting, Act::Reject { reason: Some("too big".into()) }, 30).unwrap();
    assert_eq!(waiting.flow.as_ref().unwrap().status, FlowStatus::Ended);
    assert_eq!(waiting.error.as_deref(), Some("approval rejected: too big"));
    assert_eq!(look::flow_status_look(waiting.flow.as_ref().unwrap(), false).0, "Ended");
}

#[test]
fn run_names_count_from_the_routines_total_and_a_test_run_has_none() {
    let routines = super::fixture::routines(&FixtureData::default());
    let review = routines.iter().find(|routine| routine.id == "rt-review").unwrap();
    let names: Vec<String> = review.runs.iter().map(|run| look::run_name(review, run)).collect();
    assert_eq!(names, ["Run 16", "Run 15", "Run 14", "Run 13", "Test run", "Run 12", "Run 11"]);
    assert_eq!(look::run_headline(&review.runs[2], &ZONE), "FLD-482 Retry webhook deliveries");
    assert_eq!(look::trigger_run_text(review, &review.runs[2], &ZONE), "agent added to FLD-482 at 09:15");
    assert_eq!(look::took_text(41_000), "41 s");
    assert_eq!(look::took_text(5 * 60_000), "5 min");
}
