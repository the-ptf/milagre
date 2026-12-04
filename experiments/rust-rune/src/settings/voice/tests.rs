use rune::{Env, Runtime};

use super::models::{detail, megabytes};
use super::{SPEECH_MODELS, shortcut_label, speech_model};
use crate::app::{State, WINDOW_SIZE};
use crate::settings::nav::Section;
use crate::settings::rows::row_key;
use crate::settings::store::SettingsStore;

fn runtime(change: impl FnOnce(&mut State)) -> Runtime<State> {
    let mut state = State::fixture();
    state.open_settings(Some(Section::Voice));
    change(&mut state);
    let mut rt = Runtime::new(state, crate::workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.frame(0.0);
    rt
}

fn press(rt: &mut Runtime<State>, key: &str) {
    assert!(rt.accessibility_action(key, rune::accesskit::Action::Click, None), "{key} takes a click");
    rt.frame(1.0);
}

fn tree(rt: &Runtime<State>) -> String {
    format!("{:?}", rt.accessibility_tree())
}

#[test]
fn the_page_reads_each_models_download_from_this_computer() {
    let rt = runtime(|_| {});
    let voice = &rt.state.settings.pages.voice;
    assert_eq!(voice.state("large-v3-turbo").map(|state| state.ready), Some(true));
    assert!(voice.state("parakeet-v3").is_some_and(|state| state.received.is_some()), "Parakeet is part way down");
    let tree = tree(&rt);
    for words in [
        "Best, any language · 574 MB · Downloaded",
        "Fastest, English and European languages · 268 of 671 MB",
        "More for Whisper Large v3 Turbo",
    ] {
        assert!(tree.contains(words), "the list shows {words}");
    }
    assert!(tree.contains("Cancel the Parakeet TDT 0.6B v3 download"));
    assert!(tree.contains("Accuracy 3 of 3") && tree.contains("Speed 2 of 3"));
}

#[test]
fn picking_a_model_saves_it_and_starts_its_download() {
    let mut rt = runtime(|_| {});
    press(&mut rt, "settings/speech-model/medium-en");
    assert_eq!(rt.state.settings.store.dictation_model, "medium-en");
    assert!(rt.state.settings.pages.voice.state("medium-en").is_some_and(|state| state.received.is_some()), "the download started");
    let shown = tree(&rt);
    assert!(shown.contains("Cancel the Whisper Medium.en download"));
    assert!(shown.contains("Whisper Medium.en only understands English."), "an English-only model says so under Language");
    press(&mut rt, "settings/speech-model/medium-en/cancel");
    assert!(rt.state.settings.pages.voice.state("medium-en").is_some_and(|state| state.received.is_none()));
    assert!(tree(&rt).contains("Best for English · 539 MB · Downloads on your next take"));
}

#[test]
fn a_downloaded_model_deletes_from_its_menu() {
    let mut rt = runtime(|_| {});
    press(&mut rt, "settings/speech-model/large-v3-turbo/more");
    assert!(tree(&rt).contains("Delete download · 574 MB"));
    press(&mut rt, "settings/speech-model/large-v3-turbo/delete");
    assert_eq!(rt.state.settings.pages.voice.state("large-v3-turbo").map(|state| state.ready), Some(false));
    assert!(rt.find("settings/speech-model/large-v3-turbo/download").is_some(), "it offers Download again");
}

#[test]
fn choices_save_at_once() {
    let mut rt = runtime(|_| {});
    press(&mut rt, &row_key("Press to start, press to stop"));
    press(&mut rt, &row_key("Send now"));
    press(&mut rt, &row_key("Spoken symbols"));
    press(&mut rt, &row_key("Enable dictation"));
    let store = &rt.state.settings.store;
    assert_eq!((store.dictation_shortcut_mode.as_str(), store.dictation_action.as_str()), ("toggle", "send"));
    assert!(store.dictation_symbols && !store.dictation_enabled);
    let saved = SettingsStore::read(&store.write());
    assert_eq!(saved.dictation_shortcut_mode, "toggle");
    assert!(!saved.dictation_enabled && saved.dictation_symbols);
}

#[test]
fn the_fix_up_model_waits_for_the_fix_up() {
    let mut rt = runtime(|s| s.settings.store.dictation_fix_up = false);
    assert!(tree(&rt).contains("Fix-up model: Automatic (the Chat's agent)"));
    press(&mut rt, &row_key("Fix names with AI"));
    assert!(rt.state.settings.store.dictation_fix_up);
    press(&mut rt, "settings/dictation-fix-model-value");
    press(&mut rt, "settings/dictation-fix-model/2");
    assert_eq!(rt.state.settings.store.dictation_fix_model, "codex");
}

#[test]
fn change_opens_keybindings_and_the_shortcut_reads_as_main_shows_it() {
    let mut rt = runtime(|_| {});
    let label = shortcut_label(&rt.state).unwrap_or_default();
    assert!(tree(&rt).contains(&label), "the shortcut shows {label}");
    if cfg!(target_os = "macos") {
        assert_eq!(label, "⌥Space");
    }
    press(&mut rt, "settings/dictation-shortcut/change");
    assert_eq!(rt.state.settings.section, Section::Keybindings);
}

#[test]
fn details_and_models_follow_main() {
    assert_eq!(megabytes(670_576_784), 671);
    assert_eq!(speech_model("gone").id, "large-v3-turbo", "an unknown model is the first");
    let base = &SPEECH_MODELS[4];
    assert_eq!(detail(base, None, true), "Fastest, any language · 60 MB · Downloads on your next take");
    assert_eq!(detail(base, None, false), "Fastest, any language · 60 MB");
    let store = SettingsStore::read(
        &serde_json::json!({ "dictationShortcutMode": "nope", "dictationFixModel": "gpt", "dictationLanguage": "xx" })
            .as_object()
            .cloned()
            .unwrap_or_default(),
    );
    assert_eq!(
        (store.dictation_shortcut_mode.as_str(), store.dictation_fix_model.as_str(), store.dictation_language.as_str()),
        ("hold", "auto", "auto")
    );
}
