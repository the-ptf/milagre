use rune::{App, Env, Key, KeyEvent, Mods, Runtime, TextEdit};
use serde_json::json;

use crate::app::{State, WINDOW_SIZE, spec};
use crate::data::fixture::FixtureSource;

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
        let item = crate::palette::build::build(s).into_iter().find(|item| item.id == id).unwrap_or_else(|| panic!("no {id} row"));
        s.palette_run(item, tx);
    });
    rt.frame(2.0);
}

#[test]
fn the_window_reads_angelo_and_the_palette_offers_it_while_on() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    assert!(rt.state.angelo_enabled());
    assert!(!fixture.settings_host().calls_of("orchestrator:read").is_empty());
    run(&mut rt, "orchestrator");
    assert!(rt.state.angelo.open);
    assert!(rt.find("angelo/empty").is_some());
    assert!(rt.find("composer").is_none());
}

#[test]
fn the_box_sends_to_angelo_and_the_thread_shows_it() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    run(&mut rt, "orchestrator");
    rt.update(|s, _| {
        s.angelo_queue_hide();
        s.angelo.draft = TextEdit::new("What's running?");
        s.angelo_submit();
    });
    rt.frame(3.0);
    let sent = fixture.settings_host().calls_of("orchestrator:send");
    assert_eq!(sent.last().map(|call| call.args[0].clone()), Some(json!("What's running?")));
    assert!(rt.state.angelo.snapshot.messages.iter().any(|message| message.text == "What's running?"));
    assert!(rt.find("angelo/thread").is_some());
    assert!(rt.state.angelo.draft.text.is_empty());
}

#[test]
fn escape_stays_and_opening_a_chat_leaves_the_page() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    run(&mut rt, "orchestrator");
    rt.key(KeyEvent { key: Key::Escape, mods: Mods::default() });
    rt.frame(3.0);
    assert!(rt.state.angelo.open);
    let key = rt.state.sidebar.lists.entries.iter().find_map(|entry| entry.row()).map(|row| row.key.clone()).expect("a Chat");
    rt.update(move |s, _| s.open_chat(&key));
    rt.frame(4.0);
    assert!(!rt.state.angelo.open);
}

#[test]
fn off_angelo_is_not_in_the_palette() {
    let mut state = State::fixture();
    state.angelo.snapshot.enabled = false;
    let ids: Vec<String> = crate::palette::build::build(&state).into_iter().map(|item| item.id).collect();
    assert!(!ids.iter().any(|id| id == "orchestrator"));
}
