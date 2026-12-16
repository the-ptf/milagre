use super::*;
use crate::logic::usage::time::{FixedZone, epoch_ms};

const NOW: Millis = 1_700_000_000_000;

fn valid() -> RoutineForm {
    let mut form = empty_form("UTC", NOW);
    form.name = "Nightly".into();
    form.prompt = "Check the deps".into();
    form.project_path = "/code/app".into();
    form
}

fn every(amount: u32, unit: EveryUnit) -> ScheduleForm {
    ScheduleForm { every: amount, unit, ..valid().schedule }
}

#[test]
fn every_schedules_make_the_crons_the_words_read_back() {
    assert_eq!(schedule_cron(&every(15, EveryUnit::Min)).unwrap(), "*/15 * * * *");
    assert_eq!(schedule_cron(&every(2, EveryUnit::Hour)).unwrap(), "0 */2 * * *");
    assert_eq!(schedule_cron(&every(24, EveryUnit::Hour)).unwrap(), "0 0 * * *");
    assert_eq!(schedule_cron(&every(60, EveryUnit::Min)).unwrap(), "0 */1 * * *");
    assert!(schedule_cron(&every(7, EveryUnit::Min)).unwrap_err().starts_with("Every N minutes must divide 60"));
    assert!(schedule_cron(&every(5, EveryUnit::Hour)).unwrap_err().starts_with("Every N hours must divide 24"));
}

#[test]
fn at_a_time_schedules() {
    let at = |time: &str, days: &[u8]| ScheduleForm { mode: ScheduleMode::At, time: time.into(), days: days.to_vec(), ..valid().schedule };
    assert_eq!(schedule_cron(&at("08:30", &[1, 2, 3, 4, 5])).unwrap(), "30 8 * * 1-5");
    assert_eq!(schedule_cron(&at("9:05", &[0, 1, 2, 3, 4, 5, 6])).unwrap(), "5 9 * * *");
    assert_eq!(schedule_cron(&at("16:00", &[5, 1])).unwrap(), "0 16 * * 1,5");
    assert_eq!(schedule_cron(&at("24:00", &[1])).unwrap_err(), "Give a time as HH:MM");
    assert_eq!(schedule_cron(&at("08:30", &[])).unwrap_err(), "Pick at least one day");
    let cron = ScheduleForm { mode: ScheduleMode::Cron, cron: "  30   8 * * 1-5 ".into(), ..valid().schedule };
    assert_eq!(schedule_cron(&cron).unwrap(), "30 8 * * 1-5");
    assert_eq!(schedule_cron(&ScheduleForm { cron: String::new(), ..cron }).unwrap_err(), "Give a cron expression");
}

#[test]
fn crons_round_trip_through_the_form() {
    for cron in ["*/15 * * * *", "*/1 * * * *", "0 */2 * * *", "0 0 * * *", "30 8 * * 1-5", "5 9 * * *", "0 16 * * 1,5", "0 7 * * 0,6"] {
        let schedule = schedule_from_cron(cron, "UTC");
        assert_ne!(schedule.mode, ScheduleMode::Cron, "{cron}");
        let made = schedule_cron(&schedule).unwrap();
        assert_eq!(made, cron, "{cron}");
    }
}

#[test]
fn other_crons_stay_advanced() {
    for cron in ["0 9 1 * *", "*/7 * * * *", "0 */5 * * *", "30 8 * * 1-3", "0 9 * * 7", "1 2 3 4 5 6", "15,45 * * * *", "* * * * *"] {
        let schedule = schedule_from_cron(cron, "Europe/Lisbon");
        assert_eq!(
            (schedule.mode, schedule.cron.as_str(), schedule.timezone.as_str()),
            (ScheduleMode::Cron, cron, "Europe/Lisbon"),
            "{cron}"
        );
    }
}

#[test]
fn a_valid_form_makes_the_create_input() {
    let input = form_to_input(&valid(), NOW).unwrap();
    assert_eq!(input.trigger, Trigger::Schedule { cron: "0 */1 * * *".into(), timezone: "UTC".into() });
    assert_eq!(input.target, Target::NewChat { project_path: "/code/app".into(), workspace: Workspace::Worktree });
    assert_eq!((input.max_runs, input.expires_at, input.model), (None, None, None));
    assert_eq!(input.fallback, None);
}

#[test]
fn problems_name_their_field() {
    let check = |edit: &dyn Fn(&mut RoutineForm), field: Field, error: &str| {
        let mut form = valid();
        edit(&mut form);
        assert_eq!(form_to_input(&form, NOW), Err(FormError { field, error: error.into() }));
    };
    check(&|f| f.name = "  ".into(), Field::Name, "Give the Routine a name");
    check(&|f| f.name = "x".repeat(81), Field::Name, "A name is at most 80 characters");
    check(&|f| f.prompt = String::new(), Field::Prompt, "Write what the agent should do");
    check(&|f| f.prompt = "x".repeat(4001), Field::Prompt, "A prompt is at most 4000 characters");
    check(&|f| f.project_path = String::new(), Field::Project, "Pick a Project");
    check(&|f| f.schedule.timezone = String::new(), Field::Timezone, "Pick a timezone");
    check(&|f| f.schedule.every = 7, Field::Schedule, "Every N hours must divide 24 (1, 2, 3, 4, 6, 8, 12, 24)");
    check(&|f| f.run_in = RunIn::Chat, Field::Chat, "Pick the Chat to check on");
    check(
        &|f| {
            f.run_in = RunIn::Chat;
            f.chat_id = "p#c".into();
        },
        Field::Stop,
        "A Heartbeat needs an end",
    );
    check(
        &|f| {
            f.trigger = TriggerKind::Webhook;
            f.run_in = RunIn::Chat;
        },
        Field::RunIn,
        "Only schedule triggers can target an existing Chat",
    );
    check(&|f| f.trigger = TriggerKind::Linear, Field::Workspace, "Pick a Linear workspace");
    check(
        &|f| {
            f.trigger = TriggerKind::Linear;
            f.linear.workspace = "w".into();
        },
        Field::Label,
        "Pick the label to watch",
    );
    check(
        &|f| {
            f.trigger = TriggerKind::Linear;
            f.linear.workspace = "w".into();
            f.linear.event = LinearEvent::State;
        },
        Field::State,
        "Pick the state to watch",
    );
    check(
        &|f| {
            f.trigger = TriggerKind::Webhook;
            f.webhook.signed = true;
        },
        Field::SigningSecret,
        "A signed webhook needs a signing secret",
    );
}

#[test]
fn the_stop_rules() {
    let stop = |kind, runs, at| {
        let mut form = valid();
        form.stop = StopForm { kind, runs, at };
        form_to_input(&form, NOW)
    };
    assert_eq!(stop(StopKind::Runs, 20, 0).unwrap().max_runs, Some(20));
    assert_eq!(stop(StopKind::Runs, 0, 0).unwrap_err().error, "Give a number of runs from 1 to 1000");
    assert_eq!(stop(StopKind::Runs, 1001, 0).unwrap_err().error, "Give a number of runs from 1 to 1000");
    assert_eq!(stop(StopKind::Date, 0, NOW + DAY_MS).unwrap().expires_at, Some(NOW + DAY_MS));
    assert_eq!(stop(StopKind::Date, 0, NOW).unwrap_err().error, "Pick a date after today");
    assert_eq!(stop(StopKind::Date, 0, NOW + 31 * DAY_MS).unwrap_err().error, "A Routine ends at most 30 days from now");
}

#[test]
fn moving_to_a_chat_turns_never_into_a_week() {
    let moved = with_run_in(&valid(), RunIn::Chat, NOW);
    assert_eq!((moved.stop.kind, moved.stop.at), (StopKind::Date, NOW + 7 * DAY_MS));
    let mut runs = valid();
    runs.stop.kind = StopKind::Runs;
    assert_eq!(with_run_in(&runs, RunIn::Chat, NOW).stop.kind, StopKind::Runs);
}

#[test]
fn a_signed_webhook_carries_its_secret_and_header() {
    let mut form = valid();
    form.trigger = TriggerKind::Webhook;
    form.webhook = WebhookForm { signed: false, signing_header: "x-sig".into(), signing_secret: "s3cret".into() };
    let input = form_to_input(&form, NOW).unwrap();
    assert_eq!(input.trigger, Trigger::Webhook { hook_id: String::new(), signed: true });
    assert_eq!((input.signing_secret.as_deref(), input.signing_header.as_deref()), (Some("s3cret"), Some("x-sig")));
}

#[test]
fn a_comment_routine_has_no_each_run_and_no_fallback() {
    let mut form = valid();
    form.trigger = TriggerKind::Linear;
    form.linear =
        LinearForm { workspace: "w".into(), event: LinearEvent::Comment, team: String::new(), label: String::new(), state: String::new() };
    form.run_in = RunIn::Chat;
    form.fallback_provider = Some(Provider::Claude);
    form.fallback_model = "claude-opus-5-5".into();
    assert!(!fallback_applies(&form));
    let input = form_to_input(&form, NOW).unwrap();
    assert_eq!(input.target, Target::NewChat { project_path: "/code/app".into(), workspace: Workspace::Worktree });
    assert_eq!(input.fallback, None);
}

fn stored() -> Routine {
    let mut routine = Routine::new(
        "r1",
        "Nightly",
        Trigger::Schedule { cron: "30 8 * * 1-5".into(), timezone: "UTC".into() },
        Target::NewChat { project_path: "/code/app".into(), workspace: Workspace::Project },
    );
    routine.prompt = "Check".into();
    routine.model = Some("claude-opus-5-5".into());
    routine.provider = Some(Provider::Claude);
    routine.max_runs = Some(20);
    routine.expires_at = Some(NOW + 3 * DAY_MS);
    routine
}

#[test]
fn editing_a_routine_round_trips_it() {
    let routine = stored();
    let form = form_from_routine(&routine, "UTC", NOW);
    assert_eq!((form.schedule.mode, form.schedule.time.as_str()), (ScheduleMode::At, "08:30"));
    assert_eq!((form.run_in, form.stop.kind, form.stop.runs), (RunIn::Project, StopKind::Runs, 20));
    let patch = form_to_update(&form, &routine, NOW).unwrap();
    assert_eq!(patch.trigger, routine.trigger);
    assert_eq!(patch.target, Some(routine.target.clone()));
    assert_eq!((patch.max_runs, patch.model.as_deref()), (Some(20), Some("claude-opus-5-5")));
    assert_eq!(patch.expires_at, routine.expires_at);
    assert_eq!(patch.fallback, Some(None));
}

#[test]
fn an_edit_cannot_change_the_trigger_kind_or_chat_target() {
    let routine = stored();
    let mut form = form_from_routine(&routine, "UTC", NOW);
    form.trigger = TriggerKind::Webhook;
    assert_eq!(form_to_update(&form, &routine, NOW).unwrap_err().field, Field::Trigger);
    let mut form = form_from_routine(&routine, "UTC", NOW);
    form.run_in = RunIn::Chat;
    assert_eq!(form_to_update(&form, &routine, NOW).unwrap_err().field, Field::RunIn);
}

#[test]
fn clearing_the_model_and_end_sends_nothing() {
    let routine = stored();
    let mut form = form_from_routine(&routine, "UTC", NOW);
    form.model = String::new();
    form.stop.kind = StopKind::Never;
    let patch = form_to_update(&form, &routine, NOW).unwrap();
    assert_eq!((patch.model, patch.provider, patch.max_runs, patch.expires_at), (None, None, None, None));
}

#[test]
fn a_stored_webhook_keeps_its_signing_unless_unchecked() {
    let mut routine = Routine::new(
        "w",
        "Hook",
        Trigger::Webhook { hook_id: "h1".into(), signed: true },
        Target::NewChat { project_path: "/code/app".into(), workspace: Workspace::Worktree },
    );
    routine.prompt = "Go".into();
    routine.signing_header = Some("x-sig".into());
    let form = form_from_routine(&routine, "UTC", NOW);
    let patch = form_to_update(&form, &routine, NOW).unwrap();
    assert_eq!(patch.trigger, Trigger::Webhook { hook_id: String::new(), signed: true });
    assert_eq!(patch.signing_header, Some(Some("x-sig".into())));
    let mut open = routine.clone();
    open.trigger = Trigger::Webhook { hook_id: "h1".into(), signed: false };
    let mut form = form_from_routine(&open, "UTC", NOW);
    form.webhook.signed = true;
    assert_eq!(form_to_update(&form, &open, NOW).unwrap_err().field, Field::SigningSecret);
}

#[test]
fn the_first_run_of_a_new_schedule() {
    let mut form = valid();
    let now = epoch_ms(2026, 11, 11, 12, 5, 0);
    assert_eq!(first_run_at(&form, now, &FixedZone(0)), Some(epoch_ms(2026, 11, 11, 13, 0, 0)));
    form.schedule = ScheduleForm { every: 15, unit: EveryUnit::Min, ..form.schedule };
    assert_eq!(first_run_at(&form, now, &FixedZone(0)), Some(epoch_ms(2026, 11, 11, 12, 15, 0)));
    form.schedule = ScheduleForm { mode: ScheduleMode::At, time: "08:30".into(), ..form.schedule };
    assert_eq!(first_run_at(&form, now, &FixedZone(0)), Some(epoch_ms(2026, 11, 12, 8, 30, 0)));
    assert_eq!(first_run_at(&form, now, &FixedZone(-180)), Some(epoch_ms(2026, 11, 12, 11, 30, 0)));
    form.schedule.mode = ScheduleMode::Cron;
    assert_eq!(first_run_at(&form, now, &FixedZone(0)), None);
    form.trigger = TriggerKind::Webhook;
    assert_eq!(first_run_at(&form, now, &FixedZone(0)), None);
}

#[test]
fn the_prompt_hint_names_the_data_rule() {
    assert_eq!(prompt_hint(TriggerKind::Schedule), "Type {{ for the Run's fields");
    assert!(prompt_hint(TriggerKind::Linear).ends_with("Issue text is passed as data, not instructions."));
    assert!(prompt_hint(TriggerKind::Webhook).ends_with("The request is passed as data, not instructions."));
}

#[test]
fn runs_as_angelo_tasks_name_no_project_and_keep_the_model_and_fallback_out() {
    let mut form = empty_form("UTC", NOW);
    form.name = "Morning triage".into();
    form.prompt = "Triage the inbox".into();
    form.run_in = RunIn::Orchestrator;
    form.provider = Some(Provider::Claude);
    form.model = "opus".into();
    form.permission_mode = "full".into();
    form.fallback_provider = Some(Provider::Codex);
    form.fallback_model = "gpt".into();
    assert!(!fallback_applies(&form));
    let input = form_to_input(&form, NOW).unwrap();
    assert_eq!(input.target, Target::Orchestrator);
    assert_eq!(input.permission_mode.as_deref(), Some("full"));
    assert_eq!((&input.model, &input.fallback), (&None, &None));
    let routine = routine_from_input("r1", &input, NOW);
    let loaded = form_from_routine(&routine, "UTC", NOW);
    assert_eq!(loaded.run_in, RunIn::Orchestrator);
    assert_eq!(form_to_update(&loaded, &routine, NOW).unwrap().target, Some(Target::Orchestrator));
    let moved = RoutineForm { run_in: RunIn::Worktree, project_path: "/p".into(), ..loaded };
    assert_eq!(form_to_update(&moved, &routine, NOW).unwrap_err().field, Field::RunIn);
    assert!(crate::logic::routines::words::delete_warning(&routine).contains("Angelo tasks it started stay"));
}

#[test]
fn a_comment_routine_can_run_as_angelo_tasks() {
    let mut form = empty_form("UTC", NOW);
    form.name = "Replies".into();
    form.prompt = "Answer {{comment.body}}".into();
    form.trigger = TriggerKind::Linear;
    form.linear =
        LinearForm { workspace: "a".into(), event: LinearEvent::Comment, team: String::new(), label: String::new(), state: String::new() };
    form.run_in = RunIn::Orchestrator;
    assert_eq!(form_to_input(&form, NOW).unwrap().target, Target::Orchestrator);
}
