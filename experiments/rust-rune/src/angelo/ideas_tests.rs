use rune::{App, Env, Runtime};
use serde_json::json;

use crate::app::{State, WINDOW_SIZE, spec};
use crate::data::fixture::FixtureSource;

fn runtime(fixture: &FixtureSource) -> Runtime<State> {
    fixture.settings_host().seed_angelo_thread();
    let mut rt = App::new(spec()).headless_runtime(WINDOW_SIZE, Env::new(true, 2.0));
    let source = fixture.clone();
    rt.update(move |s, _| *s = State::on_fixture(source));
    rt.frame(0.0);
    rt.update(|s, _| {
        s.angelo.clock = Some(crate::data::fixture::NOW);
        s.show_angelo();
        s.angelo_queue_hide();
    });
    rt.frame(1.0);
    rt.frame(2.0);
    rt
}

fn tree(rt: &Runtime<State>) -> String {
    format!("{:?}", rt.accessibility_tree())
}

fn click(rt: &mut Runtime<State>, key: &str, at: f64) {
    assert!(rt.accessibility_action(key, rune::accesskit::Action::Click, None), "{key} takes a click");
    rt.frame(at);
    rt.frame(at + 0.5);
}

fn idea_status(rt: &Runtime<State>) -> String {
    rt.state.angelo.snapshot.messages.iter().find_map(|message| message.idea.as_ref()).map(|idea| idea.status.clone()).unwrap()
}

#[test]
fn an_idea_reads_as_one_card_with_do_it_and_not_now_under_it() {
    let fixture = FixtureSource::new();
    let rt = runtime(&fixture);
    let idea = rt.state.angelo.snapshot.messages.iter().find_map(|message| message.idea.clone()).expect("the thread holds an idea");
    assert_eq!(super::ideas::label(&idea), "Idea \u{b7} after #1702");
    let shown = tree(&rt);
    for words in ["Idea \u{b7} after #1702", "Replace the fixed sleep in the sync tests", "fieldnotes \u{b7} tests/sync", "See the brief"] {
        assert!(shown.contains(words), "the card shows {words}");
    }
    assert!(rt.find("angelo/message/trail-idea/accept").is_some() && rt.find("angelo/message/trail-idea/dismiss").is_some());
    assert!(rt.find("angelo/message/trail-idea/more").is_some());
    assert!(rt.find("angelo/message/trail-idea/undo").is_none());
}

#[test]
fn do_it_and_not_now_resolve_the_idea_and_undo_opens_it_again() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    click(&mut rt, "angelo/message/trail-idea/accept", 3.0);
    let calls = fixture.settings_host().calls_of("orchestrator:idea:resolve");
    assert_eq!(calls.last().unwrap().args, json!(["trail-idea", "accept"]));
    assert_eq!(idea_status(&rt), "accepted");
    assert!(tree(&rt).contains("Doing it"));
    assert!(rt.find("angelo/message/trail-idea/accept").is_none() && rt.find("angelo/message/trail-idea/more").is_none());
    click(&mut rt, "angelo/message/trail-idea/undo", 4.0);
    assert_eq!(idea_status(&rt), "open");
    click(&mut rt, "angelo/message/trail-idea/dismiss", 5.0);
    assert_eq!(fixture.settings_host().calls_of("orchestrator:idea:resolve").last().unwrap().args, json!(["trail-idea", "dismiss"]));
    assert!(tree(&rt).contains("Not now"));
}

#[test]
fn the_more_menu_asks_tomorrow_or_never() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    click(&mut rt, "angelo/message/trail-idea/more", 3.0);
    click(&mut rt, "angelo/message/trail-idea/more-menu/later", 4.0);
    assert_eq!(fixture.settings_host().calls_of("orchestrator:idea:resolve").last().unwrap().args, json!(["trail-idea", "later"]));
    assert!(tree(&rt).contains("I'll ask again tomorrow"));
}

#[test]
fn a_brief_lists_its_checks_and_the_owner_adds_and_removes_them_before_it_starts() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    let summary = "Done when 2 checks pass";
    assert!(tree(&rt).contains(summary) && tree(&rt).contains("1 rule \u{b7} 1 look"));
    assert!(rt.find("angelo/message/trail-brief/check/0").is_none(), "the checks start folded");
    click(&mut rt, "angelo/message/trail-brief/checks", 3.0);
    assert!(tree(&rt).contains("npm run docs:links"));
    rt.update(|s, _| s.angelo.check_drafts.entry("t-wait".into()).or_default().edit = rune::TextEdit::new("The index links resolve"));
    rt.update(|s, _| {
        let checks = s.angelo.snapshot.messages.iter().find_map(|m| m.brief.as_ref().map(|b| b.checks.clone())).unwrap();
        s.angelo_add_check("t-wait", &checks);
    });
    rt.frame(4.0);
    rt.frame(4.5);
    let sent = fixture.settings_host().calls_of("orchestrator:task:checks");
    assert_eq!(
        sent.last().unwrap().args,
        json!(["t-wait", { "add": { "kind": "look", "text": "The index links resolve", "expect": "" } }])
    );
    assert!(tree(&rt).contains("Done when 3 checks pass"));
    click(&mut rt, "angelo/message/trail-brief/check/0/remove", 5.0);
    assert_eq!(
        fixture.settings_host().calls_of("orchestrator:task:checks").last().unwrap().args[1]["remove"],
        "Every section has a heading and a short intro"
    );
    assert!(tree(&rt).contains("Done when 2 checks pass"));
}

#[test]
fn a_started_tasks_checks_stay_read_only_and_bad_checks_say_why() {
    use super::checks::{Check, problem};
    let check = |text: &str| Check { kind: "look".into(), text: text.into(), expect: String::new() };
    assert_eq!(problem("look", "  ", &[]).as_deref(), Some("Type a check."));
    assert_eq!(problem("look", "A", &[check("A")]).as_deref(), Some("That check is already there."));
    assert_eq!(
        problem("look", "B", &(0..6).map(|i| check(&i.to_string())).collect::<Vec<_>>()).as_deref(),
        Some("A task can have at most 6 checks.")
    );
    assert_eq!(problem("rule", &"x".repeat(1001), &[]).as_deref(), Some("A rule can be at most 1000 characters."));
    assert!(super::checks::editable("waiting") && !super::checks::editable("started"));
}

#[test]
fn angelos_own_question_sits_in_the_conversation_and_an_option_or_other_answers_it() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    assert!(rt.state.angelo_queue().cards.iter().all(|card| card.id != "t-ask"), "the box above the composer leaves it out");
    assert!(tree(&rt).contains("CSV or JSON for the workout export?") && tree(&rt).contains("Before I start: Export past workouts"));
    let option =
        rt.state.angelo.snapshot.tasks.iter().find(|task| task.id == "t-ask").and_then(|task| task.question.clone()).unwrap().options[0]
            .label
            .clone();
    click(&mut rt, "angelo/asked/t-ask/option/0", 3.0);
    assert_eq!(fixture.settings_host().calls_of("orchestrator:task:answer").last().unwrap().args, json!(["t-ask", option]));
    assert!(rt.find("angelo/asked/t-ask").is_none(), "it leaves once answered");
}

fn type_digit(rt: &mut Runtime<State>, digit: &str) {
    rt.key(rune::KeyEvent { key: rune::Key::Text(digit.into()), mods: rune::Mods::default() });
    rt.frame(5.0);
}

#[test]
fn number_keys_pick_the_option_and_the_number_after_the_last_focuses_other() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    assert!(rt.accessibility_action("angelo/asked/t-ask/option/0", rune::accesskit::Action::Focus, None));
    rt.frame(3.0);
    type_digit(&mut rt, "3");
    assert!(fixture.settings_host().calls_of("orchestrator:task:answer").is_empty(), "the other field takes focus first");
    assert!(rt.state.angelo.asked_busy.is_empty());
    type_digit(&mut rt, "7");
    assert!(fixture.settings_host().calls_of("orchestrator:task:answer").is_empty(), "a number past Other does nothing");
    assert!(rt.accessibility_action("angelo/asked/t-ask/option/0", rune::accesskit::Action::Focus, None));
    rt.frame(6.0);
    let option =
        rt.state.angelo.snapshot.tasks.iter().find(|task| task.id == "t-ask").and_then(|task| task.question.clone()).unwrap().options[1]
            .label
            .clone();
    type_digit(&mut rt, "2");
    assert_eq!(fixture.settings_host().calls_of("orchestrator:task:answer").last().unwrap().args, json!(["t-ask", option]));
}

#[test]
fn showing_a_question_returns_to_the_conversation() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.update(|s, _| s.angelo_show_view(super::View::Board));
    rt.update(|s, _| s.angelo_show_question("t-ask"));
    rt.frame(3.0);
    assert_eq!(rt.state.angelo.shown_view(), super::View::Chat);
    assert!(rt.find("angelo/asked/t-ask").is_some());
}

#[test]
fn other_sends_the_typed_answer() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    assert!(rt.find("angelo/asked/t-ask/other-send").is_none());
    rt.update(|s, _| drop(s.angelo.other.insert("t-ask".into(), rune::TextEdit::new("Both, zipped"))));
    rt.frame(3.0);
    click(&mut rt, "angelo/asked/t-ask/other-send", 4.0);
    assert_eq!(fixture.settings_host().calls_of("orchestrator:task:answer").last().unwrap().args, json!(["t-ask", "Both, zipped"]));
}

#[test]
fn the_thinking_line_counts_seconds_and_stop_stops_the_message() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.update(|s, _| {
        s.angelo_send("What's running?");
    });
    rt.frame(3.0);
    rt.frame(3.5);
    assert!(rt.find("angelo/working").is_some() && tree(&rt).contains("Reading your message"));
    assert!(tree(&rt).contains("0s"));
    click(&mut rt, "angelo/working/stop", 4.0);
    let id =
        rt.state.angelo.snapshot.messages.iter().rev().find(|message| message.role == "user").map(|message| message.id.clone()).unwrap();
    assert_eq!(fixture.settings_host().calls_of("orchestrator:message:stop").last().unwrap().args, json!([id]));
    assert!(rt.find("angelo/working").is_none(), "the line goes once the message stops");
}
