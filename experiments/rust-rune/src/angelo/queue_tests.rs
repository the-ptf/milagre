use rune::{App, Env, Runtime};
use serde_json::json;

use super::queue::{Ask, is_direct_run};
use crate::app::{State, WINDOW_SIZE, spec};
use crate::data::fixture::{FixtureSource, NOW};
use crate::data::{AgentQuestion, ChatAction, QuestionOption, QuestionRequest, SentAnswer};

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
    assert!(rt.accessibility_action(key, rune::accesskit::Action::Click, None), "{key} takes a click");
    rt.frame(at);
}

fn tree(rt: &Runtime<State>) -> String {
    format!("{:?}", rt.accessibility_tree())
}

fn focus(rt: &mut Runtime<State>, id: &str, at: f64) {
    let id = id.to_string();
    rt.update(move |s, _| s.angelo_queue_focus(&id));
    rt.frame(at);
}

fn shown_id(rt: &Runtime<State>) -> Option<String> {
    rt.state.angelo_queue_shown().and_then(|shown| shown.card().map(|card| card.id.clone()))
}

/// The started task whose Chat waits on an approval: its id and Chat key.
fn approval_task(rt: &Runtime<State>) -> (String, String) {
    let card = rt
        .state
        .angelo_cards()
        .into_iter()
        .find(|card| matches!(card.ask, Some(Ask::Approval(_))))
        .expect("a task Chat waiting on an approval");
    (card.id.clone(), card.key.clone().expect("its Chat"))
}

fn calls(fixture: &FixtureSource, method: &str) -> Vec<serde_json::Value> {
    fixture.settings_host().calls_of(method).into_iter().map(|call| call.args).collect()
}

#[test]
fn a_direct_run_skips_the_typed_answer() {
    assert!(is_direct_run("run on Codex: review this code"));
    assert!(is_direct_run("Please run the tests with claude"));
    assert!(!is_direct_run("CSV"));
    assert!(!is_direct_run("running late"));
}

#[test]
fn every_waiting_task_shows_above_the_box_one_at_a_time() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    let needs = rt.state.angelo_cards().into_iter().filter(|card| card.column == super::tasks::Column::Needs).count();
    assert!(needs > 1);
    assert!(rt.find(super::queue::KEY).is_some(), "the card sits in the box");
    let text = tree(&rt);
    assert!(text.contains(&format!("1 of {needs}")), "{text}");
    let first = shown_id(&rt);
    press(&mut rt, "angelo/queue/next", 2.0);
    assert!(tree(&rt).contains(&format!("2 of {needs}")));
    assert_ne!(shown_id(&rt), first);
    press(&mut rt, "angelo/queue/previous", 3.0);
    assert_eq!(shown_id(&rt), first);
    press(&mut rt, "angelo/queue/previous", 4.0);
    assert!(tree(&rt).contains(&format!("{needs} of {needs}")), "paging wraps around");
}

#[test]
fn hide_keeps_the_card_away_until_a_side_panel_row_asks_for_it() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, "angelo/queue/hide", 2.0);
    assert!(rt.find(super::queue::KEY).is_none());
    press(&mut rt, "angelo/task/t-project", 3.0);
    assert!(rt.find(super::queue::KEY).is_some(), "a row of a task without a Chat brings the card back on it");
    assert_eq!(shown_id(&rt).as_deref(), Some("t-project"));
    assert!(rt.state.angelo.pane.is_none(), "it opens no pane");
}

#[test]
fn an_option_answers_and_the_next_task_shows() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    focus(&mut rt, "t-ask", 2.0);
    let before = rt.state.angelo_queue().cards.len();
    assert!(tree(&rt).contains("CSV or JSON for the workout export?"));
    let option = rt.state.angelo_queue().card().and_then(|card| card.task.question.clone()).expect("its question").options[0].label.clone();
    press(&mut rt, "angelo/queue/option/0", 3.0);
    assert_eq!(calls(&fixture, "orchestrator:task:answer").last(), Some(&json!(["t-ask", option])));
    let after = rt.state.angelo_queue();
    assert_eq!(after.cards.len(), before - 1);
    assert!(after.cards.iter().all(|card| card.id != "t-ask"));
    assert!(shown_id(&rt).is_some(), "the next one shows");
}

#[test]
fn the_box_sends_a_typed_answer_or_the_projects_name() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    focus(&mut rt, "t-ask", 2.0);
    assert!(tree(&rt).contains("Or type your own answer"));
    rt.update(|s, _| {
        s.angelo.draft.text = "Both, zipped".into();
        s.angelo_submit();
    });
    rt.frame(3.0);
    assert_eq!(calls(&fixture, "orchestrator:task:answer").last(), Some(&json!(["t-ask", "Both, zipped"])));
    assert!(calls(&fixture, "orchestrator:send").is_empty(), "not a new message");
    assert!(rt.state.angelo.draft.text.is_empty());

    focus(&mut rt, "t-project", 4.0);
    assert!(tree(&rt).contains("Or type the Project's name"));
    rt.update(|s, _| {
        s.angelo.draft.text = "nowhere".into();
        s.angelo_submit();
    });
    rt.frame(5.0);
    assert!(tree(&rt).contains("Pick one of the Projects above, or type its exact name."));
    assert_eq!(rt.state.angelo.draft.text, "nowhere", "the draft stays to fix");
    let (path, name) = rt.state.angelo.projects[0].clone();
    rt.update(move |s, _| {
        s.angelo.draft.text = name.to_uppercase();
        s.angelo_submit();
    });
    rt.frame(6.0);
    assert_eq!(calls(&fixture, "orchestrator:task:project").last(), Some(&json!(["t-project", path])));
}

#[test]
fn a_direct_run_typed_while_asked_goes_to_angelo() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    focus(&mut rt, "t-ask", 2.0);
    rt.update(|s, _| {
        s.angelo.draft.text = "run on codex: tidy the README".into();
        s.angelo_submit();
    });
    rt.frame(3.0);
    assert!(calls(&fixture, "orchestrator:task:answer").is_empty());
    assert_eq!(calls(&fixture, "orchestrator:send").len(), 1);
}

#[test]
fn a_failed_start_routes_again_or_dismisses() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    focus(&mut rt, "t-failed", 2.0);
    press(&mut rt, "angelo/queue/reroute", 3.0);
    assert_eq!(calls(&fixture, "orchestrator:task:reroute").last(), Some(&json!(["t-failed", {}])));
    assert!(rt.state.angelo_queue().cards.iter().all(|card| card.id != "t-failed"));
}

#[test]
fn a_task_chats_approval_is_answered_in_place() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    let (id, key) = approval_task(&rt);
    focus(&mut rt, &id, 2.0);
    let text = tree(&rt);
    assert!(text.contains("Deny") && text.contains("Always allow in this Chat") && text.contains("Allow once"), "{text}");
    assert!(text.contains("Open Chat"));
    press(&mut rt, "angelo/queue/once", 3.0);
    let sent = fixture.actions();
    assert!(
        sent.iter().any(|action| matches!(action, ChatAction::RespondPermission { chat, answer: SentAnswer::Allow, .. } if *chat == key)),
        "{sent:?}"
    );
    assert!(rt.state.angelo_queue().cards.iter().all(|card| card.id != id || card.ask.is_none()));
}

#[test]
fn open_chat_opens_the_task_beside_the_page() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    let (id, key) = approval_task(&rt);
    focus(&mut rt, &id, 2.0);
    press(&mut rt, "angelo/queue/open", 3.0);
    assert_eq!(rt.state.angelo.pane.as_deref(), Some(key.as_str()));
}

#[test]
fn more_context_says_what_was_asked_and_where() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    focus(&mut rt, "t-project", 2.0);
    press(&mut rt, "angelo/queue/context", 3.0);
    let text = tree(&rt);
    assert!(text.contains("Less context") && text.contains("You asked: Rename the onboarding screens"), "{text}");
}

#[test]
fn a_task_chats_question_is_answered_from_its_options() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    let (id, key) = approval_task(&rt);
    let chat = key.clone();
    rt.update(move |s, _| {
        let Some(run) = s.sidebar.data.runs.runs.get_mut(&chat) else { return };
        run.approvals.clear();
        run.questions = vec![QuestionRequest {
            request_id: "question-7".into(),
            questions: vec![AgentQuestion {
                id: "q1".into(),
                header: "Scope".into(),
                question: "Fix the hang on every distro?".into(),
                options: vec![
                    QuestionOption { label: "Yes".into(), description: Some("All of them.".into()) },
                    QuestionOption { label: "Only Ubuntu".into(), description: None },
                ],
                multi_select: false,
                allow_other: true,
                secret: false,
            }],
            ..QuestionRequest::default()
        }];
    });
    focus(&mut rt, &id, 2.0);
    assert!(tree(&rt).contains("Fix the hang on every distro?"));
    press(&mut rt, "angelo/queue/option/1", 3.0);
    let sent = fixture.actions();
    let answered = sent.iter().find_map(|action| match action {
        ChatAction::AnswerQuestion { chat, request_id, answers } if *chat == key && &**request_id == "question-7" => Some(answers.clone()),
        _ => None,
    });
    assert_eq!(answered, Some(Some(vec![("q1".into(), vec!["Only Ubuntu".into()])])));
}

#[test]
fn the_options_viewport_fits_its_rows() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    for (i, id) in ["t-ask", "t-project"].into_iter().enumerate() {
        focus(&mut rt, id, 2.0 + i as f64);
        let area = rt.presented("angelo/queue/scroll-area").expect("drawn").0;
        let rows = rt.presented("angelo/queue/options").expect("drawn").0;
        assert_eq!(area[3], rows[3], "{id}: every option shows without scrolling");
    }
}
