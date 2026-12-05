use rune::{App, Env, Runtime};

use super::build::build;
use super::commands::Action;
use super::run::{REPORT_BUG_PROMPT, with_report_prompt, with_side_question};
use crate::app::{State, WINDOW_SIZE, spec};
use crate::data::{FixtureSource, LOCAL};
use crate::workspace::chat::pills::{Panel, StartMode};

fn runtime(fixture: &FixtureSource) -> Runtime<State> {
    let mut rt = App::new(spec()).headless_runtime(WINDOW_SIZE, Env::new(true, 2.0));
    let source = fixture.clone();
    rt.update(move |s, _| *s = State::on_fixture(source));
    rt.frame(0.0);
    rt.frame(1.0);
    rt
}

fn run(rt: &mut Runtime<State>, id: &str) {
    rt.update(|s, tx| {
        let item = build(s).into_iter().find(|item| item.id == id).unwrap_or_else(|| panic!("no {id} row"));
        s.palette_run(item, tx);
    });
    rt.frame(2.0);
}

#[test]
fn no_listed_command_waits_for_a_surface() {
    let state = State::fixture();
    let waiting: Vec<String> =
        build(&state).into_iter().filter(|item| matches!(item.action, Action::Unported(_))).map(|item| item.id).collect();
    assert!(waiting.is_empty(), "{waiting:?}");
}

#[test]
fn new_subchat_and_ask_an_advisor_open_the_agents_form() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    for (id, mode) in [("new-subchat", StartMode::Subchat), ("ask-advisor", StartMode::Advisor)] {
        run(&mut rt, id);
        assert_eq!(rt.state.chat_column.pills.open, Some(Panel::Agents));
        assert_eq!(rt.state.chat_column.pills.start, Some(mode));
        assert!(rt.find("pills/agents/start").is_some(), "{id}");
    }
}

#[test]
fn side_question_and_report_bug_type_into_the_prompt() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.update(|s, tx| s.palette_type_prompt("why is it slow", tx));
    run(&mut rt, "btw");
    assert_eq!(rt.state.composer.prompt(), "/btw why is it slow");
    run(&mut rt, "btw");
    assert_eq!(rt.state.composer.prompt(), "/btw why is it slow", "once");
    rt.update(|s, tx| s.palette_type_prompt("  the sidebar flickers", tx));
    run(&mut rt, "report-bug");
    assert_eq!(rt.state.composer.prompt(), format!("{REPORT_BUG_PROMPT}the sidebar flickers"));
}

#[test]
fn the_prompt_openings_follow_main() {
    assert_eq!(with_report_prompt(""), REPORT_BUG_PROMPT);
    assert_eq!(with_report_prompt("  x"), format!("{REPORT_BUG_PROMPT}x"));
    assert_eq!(with_report_prompt(&format!("{REPORT_BUG_PROMPT}y")), format!("{REPORT_BUG_PROMPT}y"));
    assert_eq!(with_side_question(""), "/btw ");
    assert_eq!(with_side_question("/btw a"), "/btw a");
}

#[test]
fn run_validation_asks_the_chats_computer() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    let key = (*rt.state.open).clone().expect("an open Chat");
    run(&mut rt, "validation");
    let calls = fixture.settings_host().calls_of("validation:run");
    assert_eq!(calls.len(), 1);
    let id = key.rsplit_once('#').map(|(_, id)| id.to_owned()).unwrap_or_default();
    assert!(calls[0].args[0]["chatId"].as_str().is_some_and(|chat| chat.ends_with(&format!("#{id}"))), "{:?}", calls[0].args);
}

#[test]
fn triage_opens_a_new_chat_on_this_computer_with_the_hosts_prompt() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    run(&mut rt, "triage");
    rt.frame(3.0);
    let calls = fixture.settings_host().calls_of("triage:prepare");
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0].computer, LOCAL);
    assert!(calls[0].args[0].as_str().is_some_and(|build| build.starts_with("Milagre desktop ")));
    assert!(rt.state.composer.new_chat.is_some());
    assert!(rt.state.composer.prompt().starts_with("Help me triage"), "{}", rt.state.composer.prompt());
}

#[test]
fn routines_pull_requests_and_back_to_chat() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    run(&mut rt, "routines");
    assert!(rt.state.routines.open);
    run(&mut rt, "back-to-chat");
    assert!(!rt.state.routines.open);
    run(&mut rt, "pull-requests");
    assert!(rt.state.pull_requests.open);
    run(&mut rt, "pull-requests");
    assert!(rt.state.pull_requests.open, "the palette opens, it doesn't toggle");
}

#[test]
fn unlink_shows_for_a_linked_chat_and_link_otherwise() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    let ids: Vec<String> = build(&rt.state).into_iter().map(|item| item.id).collect();
    assert!(ids.iter().any(|id| id == "link-issue" || id == "unlink-issue"), "{ids:?}");
    rt.update(|s, _| {
        let key = (*s.open).clone().unwrap_or_default();
        if let Some(summary) = s.sidebar.data.chat_mut(&key).and_then(|chat| chat.summary.as_mut()) {
            summary.linear_issue = Some("FLD-42".into());
        }
        s.sidebar.refresh();
    });
    rt.frame(3.0);
    let unlink = build(&rt.state).into_iter().find(|item| item.id == "unlink-issue").map(|item| item.label);
    assert_eq!(unlink.as_deref(), Some("Unlink FLD-42"));
    run(&mut rt, "unlink-issue");
    let calls = fixture.settings_host().calls_of("worktree:unlink-issue");
    assert_eq!(calls.first().map(|call| call.args[0]["worktreeId"].is_u64()), Some(true));
}
