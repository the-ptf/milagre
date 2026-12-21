//! Dictation in the composer against the fixture and a scripted take.

use std::sync::Arc;

use rune::{Key, KeyEvent, Mods, Runtime, TextEdit};

use super::shortcut;
use crate::app::State;
use crate::data::{Action as Sent, FixtureSource};
use crate::logic::dictation::{Error, ErrorKind, Phase, Selection};
use crate::platform::speech::take::{Scripted, TakeEvent};
use crate::test_support::window;
use crate::workspace::chat::composer::SendState;

fn scripted(partial: &str, done: &str) -> Scripted {
    Scripted {
        opening: vec![TakeEvent::Recording, TakeEvent::Level(0.5), TakeEvent::Partial { text: partial.into(), settled: 0 }],
        after_stop: vec![TakeEvent::Done(done.into())],
        ..Scripted::default()
    }
}

fn state(take: Scripted) -> (State, FixtureSource, Scripted) {
    let fixture = FixtureSource::new();
    let mut s = State::on_fixture(fixture.clone());
    s.settings.store.dictation_fix_up = false;
    s.dictation.recorder = Arc::new(take.clone());
    (s, fixture, take)
}

fn draft(s: &mut State, text: &str, start: usize, end: usize) {
    let mut edit = TextEdit::new(text);
    edit.set_selection(start, end);
    s.composer.edit = edit;
}

fn sent(fixture: &FixtureSource) -> Vec<String> {
    fixture
        .recorder()
        .actions()
        .into_iter()
        .filter_map(|action| match action {
            Sent::Send { message, .. } => Some(message.body.to_string()),
            _ => None,
        })
        .collect()
}

#[test]
fn a_take_writes_its_words_at_the_selection_provisional_until_it_ends() {
    let (mut s, _, take) = state(scripted("the ring", "the download ring"));
    draft(&mut s, "Fix and ship", 4, 7);
    s.dictation_start();
    assert_eq!(s.dictation.phase(), Phase::Recording);
    assert_eq!(s.composer.prompt(), "Fix the ring ship");
    assert_eq!(s.dictation.provisional, Some(Selection { start: 4, end: 12 }), "nothing settled yet");
    assert_eq!(s.dictation.level, 0.5);
    assert_eq!(s.composer.edit.range(), (12, 12));
    assert!(!SendState { dictating: true, ..s.composer.send_state() }.button().eq(&crate::workspace::chat::composer::SendAction::Send));
    s.dictation_stop();
    assert_eq!(s.dictation.phase(), Phase::Idle);
    assert_eq!(s.composer.prompt(), "Fix the download ring ship");
    assert_eq!(s.dictation.provisional, None);
    assert_eq!(s.dictation.level, 0.0);
    let started = take.started.lock().expect("started").clone();
    assert_eq!(started.len(), 1);
    assert_eq!(started[0].model, "large-v3-turbo");
    assert_eq!(started[0].language, "auto");
    assert!(started[0].prompt.starts_with("Olá"), "{:?}", started[0].prompt);
}

#[test]
fn the_project_s_names_reach_the_recognizer_and_spell_the_words() {
    let (mut s, fixture, take) = state(scripted("", "ask mill agree about voice dictation"));
    draft(&mut s, "", 0, 0);
    s.dictation_start();
    let calls = fixture.settings_host().calls_of("dictation:context");
    assert_eq!(calls.len(), 1);
    assert!(calls[0].args[0]["cwd"].as_str().is_some_and(|cwd| !cwd.is_empty()));
    let prompts = take.prompts.lock().expect("prompts").clone();
    assert!(prompts.last().is_some_and(|prompt| prompt.contains("Milagre") && prompt.contains("PromptComposer")), "{prompts:?}");
    s.dictation_stop();
    assert_eq!(s.composer.prompt(), "ask Milagre about voice dictation");
}

#[test]
fn the_fix_up_rewrites_the_words_unless_the_draft_changed_first() {
    let (mut s, fixture, _) = state(scripted("", "fix the rune port"));
    s.settings.store.dictation_fix_up = true;
    draft(&mut s, "", 0, 0);
    fixture.settings_host().hold("dictation:polish");
    s.dictation_start();
    s.dictation_stop();
    assert_eq!(s.composer.prompt(), "fix the rune port");
    assert_eq!(s.dictation.fixing, Some("Claude Haiku"));
    assert_eq!(s.dictation.provisional, Some(Selection { start: 0, end: 17 }));
    assert_eq!(super::view::mic_help(s.dictation.fixing), "Correcting names \u{b7} Claude Haiku");
    fixture.settings_host().release("dictation:polish");
    crate::settings::calls::land(&mut s);
    assert_eq!(s.composer.prompt(), "fix the Rune port");
    assert_eq!(s.dictation.fixing, None);
    assert_eq!(s.dictation.provisional, None);

    fixture.settings_host().hold("dictation:polish");
    draft(&mut s, "", 0, 0);
    s.dictation_start();
    s.dictation_stop();
    s.composer.edit.insert(" now");
    s.composer_changed();
    assert_eq!(s.dictation.fixing, None, "the edit drops the correction");
    fixture.settings_host().release("dictation:polish");
    crate::settings::calls::land(&mut s);
    assert_eq!(s.composer.prompt(), "fix the rune port now");
}

#[test]
fn send_after_dictating_sends_the_finished_draft() {
    let (mut s, fixture, _) = state(scripted("", "ship it"));
    s.settings.store.dictation_action = "send".into();
    draft(&mut s, "", 0, 0);
    s.dictation_start();
    assert!(sent(&fixture).is_empty());
    s.dictation_stop();
    assert_eq!(sent(&fixture), ["ship it"]);
}

#[test]
fn discard_puts_the_draft_and_selection_back() {
    let (mut s, _, _) = state(scripted("half a thought", "never"));
    draft(&mut s, "keep this", 5, 9);
    s.dictation_start();
    assert_eq!(s.composer.prompt(), "keep half a thought");
    s.dictation_discard();
    assert_eq!(s.dictation.phase(), Phase::Idle);
    assert_eq!(s.dictation.state.error, None);
    assert_eq!(s.composer.prompt(), "keep this");
    assert_eq!(s.composer.edit.range(), (5, 9));
}

#[test]
fn no_speech_reverts_and_its_notice_goes_after_three_seconds() {
    let (mut s, _, _) = state(scripted("", "  "));
    draft(&mut s, "draft", 5, 5);
    s.dictation_start();
    s.dictation_stop();
    assert_eq!(s.composer.prompt(), "draft");
    assert_eq!(s.dictation.state.error, Some(Error::of(ErrorKind::NoSpeech)));
    assert_eq!(s.timers.due("dictation/notice"), Some(s.timers.now() + 3.0));
}

#[test]
fn the_permission_notice_stays_until_dismissed() {
    let take = Scripted { opening: vec![TakeEvent::Failed(Error::of(ErrorKind::Permission))], ..Scripted::default() };
    let (mut s, _, _) = state(take);
    draft(&mut s, "", 0, 0);
    s.dictation_start();
    assert_eq!(s.dictation.state.error.as_ref().map(|error| error.kind), Some(ErrorKind::Permission));
    assert!(!s.timers.pending("dictation/notice"));
    s.dictation_dismiss();
    assert_eq!(s.dictation.state.error, None);
}

#[test]
fn a_missing_model_downloads_first_with_its_progress_and_cancels() {
    let (mut s, fixture, take) = state(scripted("", "words"));
    s.settings.store.dictation_model = "small".into();
    draft(&mut s, "", 0, 0);
    fixture.settings_host().hold("app:dictation-download");
    s.dictation_start();
    assert_eq!(s.dictation.phase(), Phase::Downloading);
    assert_eq!(s.dictation.download(), Some((0, 190_085_487)));
    assert!(s.timers.pending("dictation/progress"));
    assert_eq!(super::view::download_copy(95_042_744, 190_085_487).0, "Downloading speech model \u{b7} 50% of 190 MB");
    fixture.settings_host().release("app:dictation-download");
    crate::settings::calls::land(&mut s);
    assert_eq!(s.dictation.phase(), Phase::Recording);
    assert!(!s.timers.pending("dictation/progress"));
    s.dictation_discard();

    fixture.settings_host().hold("app:dictation-download");
    s.dictation_start();
    s.dictation_discard();
    assert_eq!(fixture.settings_host().calls_of("app:dictation-cancel").len(), 1);
    fixture.settings_host().release("app:dictation-download");
    crate::settings::calls::land(&mut s);
    assert_eq!(s.dictation.phase(), Phase::Idle, "a cancelled take's download answer is dropped");
    assert_eq!(take.started.lock().expect("started").len(), 1);
}

#[test]
fn opening_another_chat_ends_the_take_without_a_notice() {
    let (mut s, _, _) = state(scripted("words", "words"));
    draft(&mut s, "", 0, 0);
    s.dictation_start();
    let other = s.model.rows.iter().map(|row| row.key.clone()).find(|key| Some(key) != s.open.as_ref()).expect("another Chat");
    s.open_chat(&other);
    assert_eq!(s.dictation.phase(), Phase::Idle);
    assert_eq!(s.dictation.state.error, None);
    assert_eq!(s.dictation.provisional, None);
}

#[test]
fn turning_dictation_off_hides_the_microphone_and_cancels_the_take() {
    let (mut s, _, _) = state(scripted("words", "words"));
    draft(&mut s, "", 0, 0);
    assert!(s.dictation_shown());
    s.dictation_start();
    s.settings.store.dictation_enabled = false;
    s.dictation_poll();
    assert_eq!(s.dictation.phase(), Phase::Idle);
    assert_eq!(s.composer.prompt(), "");
    assert!(!s.dictation_shown());
}

fn runtime(take: Scripted, change: impl FnOnce(&mut State)) -> (Runtime<State>, FixtureSource) {
    let (mut s, fixture, _) = state(take);
    draft(&mut s, "", 0, 0);
    change(&mut s);
    let rt = window(s);
    (rt, fixture)
}

const ALT: Mods = Mods { shift: false, cmd: false, alt: true, ctrl: false, logo: false };

fn down(rt: &mut Runtime<State>, key: Key, mods: Mods) -> bool {
    let mut took = false;
    rt.update(|s, tx| took = shortcut::key_down(s, &KeyEvent { key, mods }, tx));
    took
}

fn up(rt: &mut Runtime<State>, key: Key) {
    rt.update(|s, tx| {
        shortcut::key_up(s, &KeyEvent { key, mods: Mods::default() }, tx);
    });
}

#[test]
fn holding_the_shortcut_records_until_it_is_let_go() {
    let (mut rt, _) = runtime(scripted("words", "held words"), |_| {});
    assert!(down(&mut rt, Key::Text(" ".into()), ALT));
    assert_eq!(rt.state.dictation.phase(), Phase::Recording);
    assert!(down(&mut rt, Key::Text(" ".into()), ALT), "a repeat is taken and does nothing");
    assert_eq!(rt.state.dictation.phase(), Phase::Recording);
    up(&mut rt, Key::Text("\u{a0}".into()));
    assert_eq!(rt.state.dictation.phase(), Phase::Idle);
    assert_eq!(rt.state.composer.prompt(), "held words");
    assert!(!down(&mut rt, Key::Text("a".into()), Mods::default()), "other keys pass");
}

#[test]
fn letting_go_of_the_modifier_or_the_window_ends_a_held_take() {
    let (mut rt, _) = runtime(scripted("words", "words"), |_| {});
    down(&mut rt, Key::Text(" ".into()), ALT);
    rt.update(|s, tx| shortcut::modifiers(s, Mods::default(), tx));
    assert_eq!(rt.state.dictation.phase(), Phase::Idle);
    down(&mut rt, Key::Text(" ".into()), ALT);
    assert_eq!(rt.state.dictation.phase(), Phase::Recording);
    rt.update(|s, tx| shortcut::focus(s, false, tx));
    assert_eq!(rt.state.dictation.phase(), Phase::Idle);
}

#[test]
fn toggle_mode_stops_on_the_second_press() {
    let (mut rt, _) = runtime(scripted("words", "toggled"), |s| s.settings.store.dictation_shortcut_mode = "toggle".into());
    down(&mut rt, Key::Text(" ".into()), ALT);
    up(&mut rt, Key::Text(" ".into()));
    assert_eq!(rt.state.dictation.phase(), Phase::Recording, "letting go doesn't stop it");
    down(&mut rt, Key::Text(" ".into()), ALT);
    assert_eq!(rt.state.dictation.phase(), Phase::Idle);
    assert_eq!(rt.state.composer.prompt(), "toggled");
}

#[test]
fn letting_go_before_the_download_ends_drops_the_take_and_escape_cancels_one() {
    let fixture_take = scripted("words", "words");
    let (mut rt, fixture) = runtime(fixture_take.clone(), |s| s.settings.store.dictation_model = "small".into());
    fixture.settings_host().hold("app:dictation-download");
    down(&mut rt, Key::Text(" ".into()), ALT);
    assert_eq!(rt.state.dictation.phase(), Phase::Downloading);
    up(&mut rt, Key::Text(" ".into()));
    assert!(rt.state.dictation.finish_when_recording);
    fixture.settings_host().release("app:dictation-download");
    rt.update(|s, _| {
        crate::settings::calls::land(s);
    });
    assert_eq!(rt.state.dictation.phase(), Phase::Idle);
    assert!(fixture_take.started.lock().expect("started").is_empty(), "no recording started");

    fixture.settings_host().hold("app:dictation-download");
    down(&mut rt, Key::Text(" ".into()), ALT);
    assert!(down(&mut rt, Key::Escape, Mods::default()));
    assert_eq!(rt.state.dictation.phase(), Phase::Idle);
}

#[test]
fn the_microphone_draws_each_state() {
    let (mut rt, _) = runtime(scripted("words", "words"), |_| {});
    assert!(rt.find(super::view::MIC).is_some());
    rt.update(|s, _| s.dictation_start());
    rt.frame(0.0);
    assert!(rt.find("composer/dictation/stop").is_some());
    assert!(rt.find("composer/dictation/discard").is_some());
    rt.update(|s, _| s.dictation_discard());
    rt.update(|s, _| s.dictation.state.error = Some(Error::of(ErrorKind::Permission)));
    rt.frame(0.0);
    assert!(rt.find("composer/dictation/open-settings").is_some());
}

#[test]
fn a_download_settings_started_shows_on_the_microphone_and_its_ring_cancels_it() {
    let (mut s, fixture, _) = state(scripted("words", "words"));
    s.settings.store.dictation_model = "parakeet-v3".into();
    assert_eq!(s.dictation_download(), None);
    crate::settings::voice::load(&mut s);
    let (received, total) = s.dictation_download().expect("Parakeet is part way down");
    assert!(received > 0 && received < total);
    let mut rt = window(s);
    assert!(rt.find(&format!("{}/download", super::view::MIC)).is_some(), "the ring replaces the microphone");
    let (x, y) = rt.find(&format!("{}/download", super::view::MIC)).expect("ring");
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(0.0);
    assert_eq!(fixture.settings_host().calls_of("app:dictation-cancel").len(), 1);
    assert_eq!(rt.state.dictation_download(), None);
}

#[test]
fn escape_in_settings_leaves_a_downloading_take_running() {
    let (mut s, fixture, _) = state(scripted("", "words"));
    s.settings.store.dictation_model = "small".into();
    draft(&mut s, "", 0, 0);
    fixture.settings_host().hold("app:dictation-download");
    s.dictation_start();
    assert_eq!(s.dictation.phase(), Phase::Downloading);
    s.open_settings(None);
    let mut rt = window(s);
    assert!(!down(&mut rt, Key::Escape, Mods::default()), "Settings closes on it instead");
    assert_eq!(rt.state.dictation.phase(), Phase::Downloading);
}
