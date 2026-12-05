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

fn review_row(s: &State) -> String {
    let task = s.angelo.snapshot.tasks.iter().find(|task| task.title == "Fix the onboarding hang on Linux").unwrap();
    format!("angelo/message/trail-reply/task/{}", task.id)
}

fn click(rt: &mut Runtime<State>, key: &str, at: f64) {
    assert!(rt.accessibility_action(key, rune::accesskit::Action::Click, None), "{key} takes a click");
    rt.frame(at);
}

#[test]
fn a_brief_expands_and_replying_sends_the_message_id_and_image() {
    let fixture = FixtureSource::new();
    fixture.settings_host().seed_angelo_thread();
    let mut rt = runtime(&fixture);
    run(&mut rt, "orchestrator");
    assert!(rt.find("angelo/message/trail-reply/cards").is_some());
    assert!(rt.find("angelo/message/trail-reply/tasks").is_some());
    assert!(rt.find(&format!("{}/open-pr", review_row(&rt.state))).is_some());
    click(&mut rt, "angelo/message/trail-brief/prompt", 3.0);
    assert!(rt.presented("angelo/message/trail-brief/full-prompt").is_some_and(|(rect, _)| rect[3] > 24.0));
    click(&mut rt, "angelo/message/trail-reply/reply", 4.0);
    assert!(rt.find("angelo/reply").is_some());
    rt.paste("Use the screenshot for the preview.");
    let image = rune::ClipboardImage::from_rgba(2, 2, &[200; 16]).expect("a valid clipboard image");
    rt.paste_content(rune::ClipboardContent::new("").with_image(image));
    rt.frame(5.0);
    click(&mut rt, "angelo/send", 6.0);
    let sends = fixture.settings_host().calls_of("orchestrator:send");
    assert_eq!(sends.last().unwrap().args[0], "Use the screenshot for the preview.");
    let options = &sends.last().unwrap().args[1];
    assert_eq!(options["replyTo"], "trail-reply");
    assert_eq!(options["images"][0]["name"], "Pasted image 1.png");
    assert!(options["images"][0]["dataUrl"].as_str().unwrap().starts_with("data:image/png;base64,"));
    assert!(rt.find("angelo/message/message-1/quote").is_some());
    assert!(rt.find("angelo/reply").is_none());
}

#[test]
fn the_bulk_start_button_starts_each_waiting_task() {
    let fixture = FixtureSource::new();
    fixture.settings_host().seed_angelo_thread();
    let mut rt = runtime(&fixture);
    run(&mut rt, "orchestrator");
    click(&mut rt, "angelo/message/trail-reply/bulk", 3.0);
    let ids: Vec<_> = fixture.settings_host().calls_of("orchestrator:task:start").into_iter().map(|call| call.args[0].clone()).collect();
    assert_eq!(ids, [json!("t-wait"), json!("t-preview")]);
    assert!(rt.find("angelo/message/trail-reply/bulk").is_none());
}

#[test]
fn the_first_run_tour_saves_the_notes_the_owner_keeps() {
    let fixture = FixtureSource::new();
    let host = fixture.settings_host();
    host.call(crate::data::LOCAL, "orchestrator:settings:save", json!([{ "tourDone": false }])).unwrap();
    host.call(crate::data::LOCAL, "orchestrator:memory:forget", json!([])).unwrap();
    let mut rt = runtime(&fixture);
    run(&mut rt, "orchestrator");
    click(&mut rt, "angelo/tour/next", 3.0);
    click(&mut rt, "angelo/tour/skip", 4.0);
    assert!(rt.find("angelo/tour/consent").is_some());
    assert!(host.calls_of("orchestrator:memory:import").is_empty());
    click(&mut rt, "angelo/tour/read", 5.0);
    assert!(rt.find("angelo/tour/summary").is_some());
    click(&mut rt, "angelo/tour/start", 6.0);
    assert!(rt.find("angelo/empty").is_some());
    assert_eq!(host.calls_of("orchestrator:settings:save").last().unwrap().args, json!([{ "tourDone": true }]));
    assert_eq!(host.calls_of("orchestrator:memory:save").len(), 1);
}

#[test]
fn a_task_sent_here_offers_host_undo_when_it_starts() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    run(&mut rt, "orchestrator");
    rt.update(|s, _| {
        s.angelo_send("Tidy the preview");
        let original = s.angelo.snapshot.tasks.iter().find(|task| task.id == "sent-1").unwrap();
        let mut received = s.angelo.snapshot.clone();
        let running = received.tasks.iter_mut().find(|task| task.id == original.id).unwrap();
        running.state = "started".into();
        running.project = Some("/fixture/site".into());
        s.angelo_check_started(&received);
    });
    rt.frame(1.0 / 60.0);
    assert!(rt.presented("angelo/started-toast").is_some());
    click(&mut rt, "angelo/started-toast/undo", 1.0 / 60.0);
    assert_eq!(fixture.settings_host().calls_of("orchestrator:task:undo").last().unwrap().args, json!(["sent-1"]));
    assert!(rt.find("angelo/started-toast").is_none());
}

#[test]
fn a_ready_pull_request_requires_confirmation_then_requests_a_squash_merge() {
    let fixture = FixtureSource::new();
    let host = fixture.settings_host();
    host.seed_angelo_thread();
    let mut rt = runtime(&fixture);
    run(&mut rt, "orchestrator");
    rt.update(|s, _| super::scenes::ready_pull_requests(s));
    rt.frame(3.0);
    let key = format!("{}/merge", review_row(&rt.state));
    click(&mut rt, &key, 4.0);
    assert!(host.calls_of("pr:merge").is_empty());
    click(&mut rt, &key, 5.0);
    let merges = host.calls_of("pr:merge");
    let call = &merges[0];
    assert_eq!(call.computer, crate::data::LOCAL);
    assert_eq!(call.args[0]["number"], 1020);
    assert_eq!(call.args[0]["method"], "squash");
    assert!(call.args[0]["cwd"].as_str().unwrap().starts_with("/fixture/"));
}
