use rune::{App, Env, Runtime};
use serde_json::json;

use super::View;
use super::tasks::{Column, ColumnInput, Kind, Mark, PullRequest, board_column, board_counts, outcome_detail, pull_request_state};
use crate::app::{State, WINDOW_SIZE, spec};
use crate::data::fixture::{FixtureSource, NOW};
use crate::data::{LOCAL, PrState};

fn runtime(fixture: &FixtureSource) -> Runtime<State> {
    let source = fixture.clone();
    let mut rt = App::new(spec()).headless_runtime(WINDOW_SIZE, Env::new(true, 2.0));
    rt.update(move |s, _| {
        *s = State::on_fixture(source);
        s.angelo.clock = Some(NOW);
    });
    rt.frame(0.0);
    rt.update(|s, _| s.show_angelo());
    rt.frame(1.0);
    rt
}

fn press(rt: &mut Runtime<State>, key: &str, at: f64) {
    let key = match key {
        "angelo/assistant" => "angelo/pill/assistant".to_string(),
        other => other.replacen("angelo/view/", "angelo/pill/view/", 1),
    };
    if key.starts_with("angelo/pill/") {
        rt.update(|s, _| s.surfaces.open("angelo/pill"));
        rt.frame(at - 0.5);
    }
    assert!(rt.accessibility_action(&key, rune::accesskit::Action::Click, None), "{key} takes a click");
    rt.frame(at);
}

fn board(rt: &mut Runtime<State>) {
    rt.update(|s, _| {
        s.settings_request("test/board", LOCAL, "orchestrator:settings:save", json!([{ "boardHidden": false }]), |s, _| s.angelo_read());
    });
    rt.frame(2.0);
    press(rt, "angelo/view/board", 3.0);
}

fn card(rt: &Runtime<State>, id: &str) -> super::tasks::Card {
    rt.state.angelo_all_cards().into_iter().find(|card| card.id == id).unwrap_or_else(|| panic!("no {id} card"))
}

fn tree(rt: &Runtime<State>) -> String {
    format!("{:?}", rt.accessibility_tree())
}

#[test]
fn a_task_lands_where_main_puts_it() {
    let input = |outcome| ColumnInput { outcome, ..ColumnInput::default() };
    assert_eq!(board_column(ColumnInput { placed: Some(Column::Review), needs_you: true, ..input("reply") }), Column::Review);
    assert_eq!(board_column(ColumnInput { needs_you: true, active: true, ..input("reply") }), Column::Needs);
    assert_eq!(board_column(ColumnInput { active: true, done: true, ..input("reply") }), Column::Running);
    assert_eq!(board_column(ColumnInput { done: true, ..input("merged") }), Column::Done);
    assert_eq!(board_column(ColumnInput { finished: true, ..input("reply") }), Column::Done);
    assert_eq!(board_column(input("reply")), Column::Running);
    assert_eq!(board_column(ColumnInput { pull_request: Some(PullRequest::Open), ..input("merged") }), Column::Review);
    assert_eq!(board_column(ColumnInput { pull_request: Some(PullRequest::Open), ..input("pull-request") }), Column::Done);
    assert_eq!(board_column(ColumnInput { pull_request: Some(PullRequest::Closed), ..input("pull-request") }), Column::Needs);
    assert_eq!(board_column(ColumnInput { pull_request: Some(PullRequest::Merged), ..input("merged") }), Column::Done);
    assert_eq!(board_column(ColumnInput { finished: true, ..input("pull-request") }), Column::Needs);
    assert_eq!(board_column(input("pull-request")), Column::Running);
}

#[test]
fn an_open_pr_wins_and_recorded_prs_count_as_open_until_read() {
    assert_eq!(pull_request_state(&[PrState::Merged, PrState::Open], 2), Some(PullRequest::Open));
    assert_eq!(pull_request_state(&[PrState::Closed, PrState::Merged], 2), Some(PullRequest::Merged));
    assert_eq!(pull_request_state(&[PrState::Closed], 1), Some(PullRequest::Closed));
    assert_eq!(pull_request_state(&[], 1), Some(PullRequest::Open));
    assert_eq!(pull_request_state(&[], 0), None);
    assert_eq!(outcome_detail("reply", None), None);
    assert_eq!(outcome_detail("merged", Some(PullRequest::Open)), Some("Waiting for the PR to merge."));
    assert_eq!(outcome_detail("pull-request", Some(PullRequest::Open)), None);
    assert_eq!(outcome_detail("pull-request", None), Some("Required outcome missing: no PR verified. Open the Chat to finish it."));
    assert_eq!(
        outcome_detail("merged", Some(PullRequest::Closed)),
        Some("The PR was closed without merging. Reopen it or create a replacement.")
    );
}

#[test]
fn the_fixture_tasks_fill_every_column_with_main_kinds_marks_and_details() {
    let fixture = FixtureSource::new();
    let rt = runtime(&fixture);
    let waiting = card(&rt, "t-wait");
    assert_eq!((waiting.column, waiting.kind, waiting.detail.as_str()), (Column::Running, Kind::Deciding, "Starts in 8 s"));
    assert_eq!(waiting.mark, Mark::Spinner);
    let ask = card(&rt, "t-ask");
    assert_eq!((ask.column, ask.kind, ask.mark.clone()), (Column::Needs, Kind::Answer, Mark::Waiting));
    assert_eq!(ask.detail, "CSV or JSON for the workout export?");
    assert_eq!((card(&rt, "t-project").kind, card(&rt, "t-project").column), (Kind::PickProject, Column::Needs));
    let failed = card(&rt, "t-failed");
    assert_eq!(
        (failed.kind, failed.mark.clone(), failed.detail.as_str()),
        (Kind::Failed, Mark::Failed, "No computer can take this task right now.")
    );
    let review = rt.state.angelo_all_cards().into_iter().find(|card| card.column == Column::Review).expect("a task in review");
    assert_eq!(review.detail, "Waiting for the PR to merge.");
    assert!(matches!(&review.mark, Mark::Pr(pr) if pr.label == "Pull request #1004 open"), "{:?}", review.mark);
    let done = rt.state.angelo_all_cards().into_iter().find(|card| card.column == Column::Done).expect("a Done task");
    assert!(done.countdown.is_some(), "a Done task counts down to its archive");
    let cards = rt.state.angelo_all_cards();
    let (running, needs) = board_counts(&cards);
    assert_eq!((running, needs), (2, 5));
    assert!(cards.windows(2).all(|pair| pair[0].created_at >= pair[1].created_at), "newest first");
}

#[test]
fn the_board_tab_shows_only_once_the_board_is_turned_on() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.update(|s, _| s.surfaces.open("angelo/pill"));
    rt.frame(1.5);
    assert!(rt.find("angelo/pill/view/chat").is_some() && rt.find("angelo/pill/view/routines").is_some());
    assert!(rt.find("angelo/pill/view/board").is_none(), "main hides the Board row by default");
    rt.update(|s, _| s.surfaces.close());
    rt.update(|s, _| s.angelo.view = View::Board);
    rt.frame(2.0);
    assert!(rt.find("angelo/board").is_none() && rt.find("angelo/body").is_some(), "a hidden board falls back to the Chat");
    rt.update(|s, _| s.angelo.view = View::Chat);
    board(&mut rt);
    assert_eq!(rt.state.angelo.shown_view(), View::Board);
    for column in Column::ALL {
        assert!(rt.find(&format!("angelo/board/{}", column.id())).is_some(), "{} column", column.name());
    }
    assert!(rt.find("angelo/side").is_none() && rt.find("angelo/side-toggle").is_none(), "the board has no side panel");
    assert!(rt.find("angelo/card/t-ask").is_some() && rt.find("angelo/card/t-wait").is_some());
    let needs = rt.presented("angelo/board/needs").expect("Needs drawn").0;
    let ask = rt.presented("angelo/card/t-ask").expect("asking card drawn").0;
    assert!(ask[0] >= needs[0] && ask[0] + ask[2] <= needs[0] + needs[2] + 0.5, "the asking card sits in Needs you");
    assert!(tree(&rt).contains("Tasks"));
}

#[test]
fn the_project_filter_keeps_one_projects_tasks() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    board(&mut rt);
    press(&mut rt, "angelo/board/project-value", 4.0);
    assert!(rt.find("angelo/board/project/0").is_some(), "All Projects first");
    let path = rt.state.angelo.projects.iter().find(|(path, _)| path.ends_with("fieldnotes")).map(|(path, _)| path.clone());
    let index = rt
        .state
        .angelo
        .projects
        .iter()
        .filter(|(path, _)| rt.state.angelo.snapshot.tasks.iter().any(|task| task.project.as_deref() == Some(path)))
        .position(|(p, _)| Some(p) == path.as_ref())
        .expect("fieldnotes has a task");
    press(&mut rt, &format!("angelo/board/project/{}", index + 1), 5.0);
    assert_eq!(rt.state.angelo.board_project, path);
    assert!(rt.find("angelo/card/t-ask").is_some(), "the fieldnotes task stays");
    assert!(rt.find("angelo/card/t-wait").is_none(), "another Project's task goes");
}

#[test]
fn moving_a_chat_card_sends_the_move_and_lands_at_once() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    board(&mut rt);
    press(&mut rt, "angelo/card/t-74/more", 4.0);
    press(&mut rt, "angelo/card-menu/review", 5.0);
    let moved = fixture.settings_host().calls_of("orchestrator:task:move");
    assert_eq!(moved.last().map(|call| call.args.clone()), Some(json!(["t-74", "review"])));
    assert_eq!(card(&rt, "t-74").column, Column::Review);
    rt.update(|s, _| s.angelo_drop("t-41", Column::Done));
    rt.frame(6.0);
    assert_eq!(card(&rt, "t-41").column, Column::Done, "Done marks the Chat Done");
    assert!(card(&rt, "t-41").countdown.is_some());
    let before = fixture.settings_host().calls_of("orchestrator:task:move").len();
    rt.update(|s, _| s.angelo_drop("t-ask", Column::Done));
    rt.frame(7.0);
    assert_eq!(fixture.settings_host().calls_of("orchestrator:task:move").len(), before, "a task still asking doesn't move");
}

#[test]
fn a_refused_move_says_why_in_a_toast() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.update(|s, _| s.angelo_move("t-ask", Column::Review));
    rt.frame(2.0);
    let toast = rt.state.sidebar.book.history.toast().map(|toast| toast.text.clone());
    assert_eq!(toast.as_deref(), Some("Couldn't move the task: This task has no Chat to move yet."));
}

#[test]
fn keep_on_the_board_hides_the_chat_from_the_sidebar() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    assert!(card(&rt, "t-74").in_sidebar);
    rt.update(|s, _| s.angelo_show_in_sidebar("t-74", false));
    rt.frame(2.0);
    assert!(!card(&rt, "t-74").in_sidebar);
    let calls = fixture.settings_host().calls_of("orchestrator:task:sidebar");
    assert_eq!(calls.last().map(|call| call.args.clone()), Some(json!(["t-74", false])));
}

#[test]
fn the_cards_answer_pick_a_project_reroute_and_dismiss() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    board(&mut rt);
    press(&mut rt, "angelo/card/t-ask/option/1", 4.0);
    let answered = fixture.settings_host().calls_of("orchestrator:task:answer");
    assert_eq!(answered.last().map(|call| call.args.clone()), Some(json!(["t-ask", "JSON"])));
    assert_eq!(card(&rt, "t-ask").kind, Kind::Deciding, "answered, it starts");
    press(&mut rt, "angelo/card/t-project/project-value", 5.0);
    press(&mut rt, "angelo/pick/0", 6.0);
    assert_eq!(fixture.settings_host().calls_of("orchestrator:task:project").len(), 1);
    press(&mut rt, "angelo/card/t-failed/reroute", 7.0);
    assert_eq!(
        fixture.settings_host().calls_of("orchestrator:task:reroute").last().map(|call| call.args.clone()),
        Some(json!(["t-failed", {}]))
    );
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    board(&mut rt);
    press(&mut rt, "angelo/card/t-ask/cancel", 4.0);
    press(&mut rt, "angelo/card/t-failed/dismiss", 5.0);
    let tasks = &rt.state.angelo.snapshot.tasks;
    assert!(tasks.iter().all(|task| task.id != "t-ask" && task.id != "t-failed"), "cancelled and dismissed, they leave the board");
}

#[test]
fn open_angelos_chat_opens_the_assistant_chat() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, "angelo/assistant", 2.0);
    assert_eq!(fixture.settings_host().calls_of("orchestrator:assistant:open").len(), 1);
    let open = (*rt.state.open).clone().expect("a Chat is open");
    let chat = rt.state.sidebar.data.chat(&open).expect("the assistant Chat");
    let title = chat.summary.as_ref().and_then(|summary| summary.title_line.as_deref());
    assert_eq!(title, Some("What's a good name for a CLI?"));
}

#[test]
fn the_routines_tab_lists_only_routines_that_start_angelo_tasks() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, "angelo/view/routines", 2.0);
    rt.frame(3.0);
    assert!(rt.state.routines.orchestrated);
    assert!(rt.find("angelo/routines").is_some() && rt.find("angelo/body").is_none());
    let text = tree(&rt);
    assert!(text.contains(crate::routines::list::ORCHESTRATOR_HELP), "{text}");
    assert!(rt.find("routines/row/rt-flow").is_none(), "a Routine that starts a Chat stays out");
    press(&mut rt, "angelo/view/chat", 4.0);
    assert!(!rt.state.routines.orchestrated);
    assert!(rt.find("angelo/body").is_some());
}
