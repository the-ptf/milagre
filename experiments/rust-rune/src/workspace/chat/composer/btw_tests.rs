use rune::{Env, Key, KeyEvent, Mods, Runtime};
use serde_json::json;

use super::btw::{ANSWER, BRING_BACK, DISMISS, OVERLAY, STOP};
use super::editor::INPUT;
use crate::app::{State, WINDOW_SIZE, spec};
use crate::data::{Action, FixtureSource};

fn runtime(fixture: &FixtureSource) -> Runtime<State> {
    let mut rt = rune::App::new(spec()).headless_runtime(WINDOW_SIZE, Env::new(true, 2.0));
    let source = fixture.clone();
    rt.update(move |s, _| *s = State::on_fixture(source));
    rt.frame(0.0);
    rt.update(|_, tx| tx.focus(INPUT, true));
    rt.frame(1.0 / 60.0);
    rt
}

fn press(rt: &mut Runtime<State>, key: Key) {
    rt.key(KeyEvent { key, mods: Mods::default() });
    rt.frame(1.0 / 60.0);
}

fn ask(rt: &mut Runtime<State>, prompt: &str) {
    for c in prompt.chars() {
        press(rt, Key::Text(c.to_string()));
    }
    press(rt, Key::Enter);
}

fn click(rt: &mut Runtime<State>, key: &str) {
    let (x, y) = rt.find(key).unwrap_or_else(|| panic!("{key} is not drawn"));
    rt.pointer_move(x, y);
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(1.0 / 60.0);
}

fn shows(rt: &Runtime<State>, words: &str) -> bool {
    rt.elements().iter().any(|element| !element.exiting && element.text.as_deref().is_some_and(|text| text.contains(words)))
}

fn chat(rt: &Runtime<State>) -> String {
    rt.state.composer.chat.as_ref().expect("the open Chat").key.clone()
}

#[test]
fn btw_asks_the_host_and_shows_the_answer_over_the_composer_instead_of_sending() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    let key = chat(&rt);
    assert_eq!(fixture.settings_host().calls_of("chat:btw-read")[0].args, json!([key]), "the open Chat's last one is read");
    assert!(rt.presented(OVERLAY).is_none());
    ask(&mut rt, "/btw what does Pi run on?");
    assert!(!fixture.recorder().actions().iter().any(|action| matches!(action, Action::Send { .. })), "nothing reaches the Chat");
    let asked = fixture.settings_host().calls_of("chat:btw");
    assert_eq!(asked.len(), 1);
    let c = &rt.state.composer;
    let mut request = json!({ "chatId": key, "prompt": "what does Pi run on?", "provider": c.provider, "model": c.model });
    if let Some(effort) = c.effort {
        request["effort"] = json!(effort);
    }
    assert_eq!(asked[0].args, json!([request]));
    assert_eq!(rt.state.composer.edit.text, "");
    assert!(rt.presented(OVERLAY).is_some());
    assert!(rt.presented(ANSWER).is_some());
    assert!(shows(&rt, "what does Pi run on?"));
    assert!(rt.presented(BRING_BACK).is_some() && rt.presented(STOP).is_none());
}

#[test]
fn a_side_question_runs_until_the_host_answers_and_its_pushes_win_over_the_answer() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    let key = chat(&rt);
    fixture.settings_host().hold("chat:btw");
    ask(&mut rt, "/btw why is sync slow?");
    assert!(shows(&rt, "Thinking…"), "it runs at once");
    assert!(rt.presented(STOP).is_some() && rt.presented(BRING_BACK).is_none());
    let running = json!({
        "requestId": "btw-live", "chatId": key, "question": "why is sync slow?", "text": "", "status": "running",
        "steps": [{ "title": "Read sync.rs", "status": "running" }], "provider": "claude", "model": "x", "startedAt": 1
    });
    fixture.recorder().push_with("chat:btw-event", json!({ "chatId": key, "btw": running }));
    rt.frame(1.0 / 60.0);
    assert!(shows(&rt, "Running Read sync.rs…"));
    let elsewhere = json!({ "chatId": "/elsewhere#1", "btw": null });
    fixture.recorder().push_with("chat:btw-event", elsewhere);
    rt.frame(1.0 / 60.0);
    assert!(shows(&rt, "Running Read sync.rs…"), "another Chat's push leaves this one");
    let done = json!({
        "requestId": "btw-live", "chatId": key, "question": "why is sync slow?", "text": "The queue retries every **30 s**.",
        "steps": [], "status": "completed", "provider": "claude", "model": "x", "startedAt": 1, "endedAt": 2
    });
    fixture.recorder().push_with("chat:btw-event", json!({ "chatId": key, "btw": done }));
    rt.frame(1.0 / 60.0);
    assert!(rt.presented(ANSWER).is_some() && rt.presented(BRING_BACK).is_some());
    fixture.settings_host().release("chat:btw");
    rt.frame(1.0 / 60.0);
    rt.frame(1.0 / 60.0);
    let shown = rt.state.composer.btw.shown().expect("still shown");
    assert_eq!(shown.request_id, "btw-1", "the host's answer replaces the pending one");
}

#[test]
fn escape_dismisses_and_stops_it_and_an_empty_ask_from_the_palette_shows_it_again() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    let key = chat(&rt);
    ask(&mut rt, "/btw what is FLD-42?");
    assert!(rt.presented(OVERLAY).is_some());
    press(&mut rt, Key::Escape);
    rt.frame(1.0);
    assert!(rt.presented(OVERLAY).is_none(), "Escape dismisses it");
    let stop = fixture.settings_host().calls_of("chat:btw-stop").last().map(|call| call.args.clone()).unwrap();
    assert_eq!(stop[0], json!(key));
    assert!(stop[1]["requestId"].is_string(), "the stop names the answer it dismisses");
    rt.update(|s, _| s.composer_btw_ask(""));
    rt.frame(1.0 / 60.0);
    assert!(rt.presented(OVERLAY).is_some(), "asking again with nothing typed shows the dismissed one");
    rt.frame(1.0);
    click(&mut rt, DISMISS);
    rt.frame(1.0);
    assert!(rt.presented(OVERLAY).is_none());
}

#[test]
fn bring_back_quotes_the_answer_into_the_prompt() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    ask(&mut rt, "/btw where is the sync queue?");
    rt.frame(1.0);
    click(&mut rt, BRING_BACK);
    rt.frame(1.0);
    let c = &rt.state.composer;
    assert_eq!(c.quotes.len(), 1);
    assert_eq!(c.quotes[0].source.as_deref(), Some("Side question"));
    assert!(c.quotes[0].text.contains("sync queue"));
    assert!(c.prompt().contains("[Quote #1]"), "{}", c.prompt());
    assert!(rt.presented(OVERLAY).is_none(), "and dismisses it");
}

#[test]
fn a_failed_side_question_says_why() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.update(|s, _| s.composer_btw_ask("   "));
    rt.frame(1.0 / 60.0);
    assert!(fixture.settings_host().calls_of("chat:btw").is_empty(), "an empty question isn't asked");
    rt.update(|s, _| {
        s.composer.provider = "nobody";
    });
    rt.update(|s, _| s.composer_btw_ask("why?"));
    rt.frame(1.0 / 60.0);
    assert_eq!(fixture.settings_host().calls_of("chat:btw").len(), 1);
    assert!(shows(&rt, "why?"), "the question stays");
    assert!(shows(&rt, "Choose an available provider for the side question."));
    assert!(rt.presented(STOP).is_none() && rt.presented(BRING_BACK).is_none());
}
