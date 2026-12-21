//! Settings › Models: the defaults, the context card's host settings and their failure.

use rune::{Runtime, TextEdit};
use serde_json::json;

use super::context::{Handle, Preview, Values, compact_window_choices, compact_window_label};
use super::{provider_for_id, resolve_model};
use crate::app::State;
use crate::data::{FixtureSource, LOCAL};
use crate::settings::nav::Section;
use crate::settings::rows::row_key;
use crate::settings::testing::*;

fn runtime(fixture: &FixtureSource) -> Runtime<State> {
    draw(open(State::on_fixture(fixture.clone()), Section::Models), false)
}

fn saves(fixture: &FixtureSource) -> Vec<serde_json::Value> {
    fixture.settings_host().calls_of("context:settings:save").into_iter().map(|call| call.args).collect()
}

#[test]
fn the_page_reads_the_hosts_context_settings_and_draws_every_row() {
    let fixture = FixtureSource::new();
    let rt = runtime(&fixture);
    assert_eq!(fixture.settings_host().calls_of("context:settings:read").len(), 1);
    assert_eq!(rt.state.settings.pages.models.host, Some(Values::default()));
    for title in [
        "Default model",
        "Default permission",
        "Context size beside Send",
        "Auto compact quietly",
        "Claude compacts at",
        "Thresholds on this computer",
        "Reset to defaults",
        "Show Compact below threshold",
        "Claude replies",
    ] {
        assert!(rt.find(&row_key(title)).is_some(), "{title} is keyed for search");
    }
    let tree = tree(&rt);
    assert!(tree.contains("Default permission: Ask for approval"), "{tree}");
    assert!(tree.contains("Context 100% used; Compact at 70%; automatic at 85%"));
}

#[test]
fn defaults_save_to_the_settings_store() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, "settings/default-permission-value");
    press(&mut rt, "settings/default-permission/2");
    assert_eq!(rt.state.settings.store.default_permission_mode, "full");
    press(&mut rt, "settings/claude-replies-value");
    press(&mut rt, "settings/claude-replies/1");
    assert_eq!(rt.state.settings.store.claude_replies, "normal");
    let opus = rt.state.settings.pages.models.models.iter().position(|m| m.id == "claude-opus-5-5");
    assert!(opus.is_some(), "the fixture's Claude models are listed");
    press(&mut rt, "settings/default-model-value");
    press(&mut rt, &format!("settings/default-model/{}", opus.unwrap_or(0)));
    assert_eq!(rt.state.settings.store.default_model_id, "claude-opus-5-5");
}

#[test]
fn a_stored_model_that_isnt_listed_shows_its_providers_first() {
    let fixture = FixtureSource::new();
    let rt = runtime(&fixture);
    let models = &rt.state.settings.pages.models.models;
    assert_eq!(provider_for_id("claude-old"), "claude");
    assert_eq!(provider_for_id("kiro:auto"), "kiro");
    assert_eq!(provider_for_id("grok:grok-4.7"), "grok");
    assert_eq!(provider_for_id("opencode:opencode/big-pickle"), "opencode");
    assert_eq!(provider_for_id("ollama:qwen3"), "pi");
    assert_eq!(provider_for_id("gemini-3"), "antigravity");
    assert_eq!(provider_for_id("gpt-9"), "codex");
    assert_eq!(resolve_model(models, "claude-old").provider, "claude");
}

#[test]
fn steppers_fields_and_reset_save_through_the_host_which_clamps() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    press(&mut rt, "settings/context/buttonThreshold-up");
    assert_eq!(saves(&fixture).last(), Some(&json!([{ "buttonThreshold": 71 }])));
    assert_eq!(rt.state.settings.pages.models.host.map(|v| v.button), Some(71));
    rt.state.settings.pages.models.fields[1] = TextEdit::new("120");
    rt.state.context_commit(Handle::Auto);
    assert_eq!(saves(&fixture).last(), Some(&json!([{ "autoThreshold": 95 }])), "a typed value is clamped before it saves");
    rt.state.settings.pages.models.fields[0] = TextEdit::new("abc");
    rt.state.context_commit(Handle::Button);
    assert_eq!(rt.state.settings.pages.models.fields[0].text, "71", "text that isn't a number puts the saved value back");
    rt.frame(1.0);
    press(&mut rt, &row_key("Reset to defaults"));
    assert_eq!(saves(&fixture).last(), Some(&json!([{ "buttonThreshold": 70, "autoThreshold": 85 }])));
    press(&mut rt, &row_key("Auto compact quietly"));
    assert_eq!(saves(&fixture).last(), Some(&json!([{ "autoCompact": true }])));
    rt.frame(1.0);
    assert!(rt.find("settings/context/send").is_some());
    assert!(!tree(&rt).contains("After turn"), "auto compact hides the chip");
}

#[test]
fn dragging_a_marker_keeps_a_draft_and_saves_on_release() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    let ([x, y, w, _], _) = rt.presented("settings/context/bar").expect("the bar is drawn");
    assert!((w - super::context::bar_width(&rt.state)).abs() < 0.5, "a marker's drag measures the bar it's on: {w}");
    let at = |percent: f32| x + w * percent / 100.0;
    rt.pointer_down(at(70.0), y + 31.0);
    rt.pointer_move(at(95.0), y + 31.0);
    rt.frame(0.016);
    let draft = rt.state.settings.pages.models.draft.expect("a drag keeps a draft");
    assert_eq!(draft.button, 80, "the button stays 5 below automatic compaction");
    assert!(saves(&fixture).is_empty(), "nothing saves mid-drag");
    rt.pointer_up(at(95.0), y + 31.0);
    rt.frame(0.016);
    assert_eq!(saves(&fixture).last(), Some(&json!([{ "buttonThreshold": 80, "autoThreshold": 85 }])));
    assert!(rt.state.settings.pages.models.draft.is_none());
}

#[test]
fn the_preview_follows_the_thresholds_and_the_local_choices() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    assert!(tree(&rt).contains("Compact"), "78% is past the 70% button");
    press(&mut rt, "settings/context/preview/0");
    assert_eq!(rt.state.settings.pages.models.preview, Preview::Forty);
    assert!(!tree(&rt).contains("Compact\""), "40% is under the button and Compact shows only at the threshold");
    press(&mut rt, &row_key("Show Compact below threshold"));
    assert_eq!(rt.state.settings.store.compact_button_display, "always");
    press(&mut rt, "settings/context/preview/2");
    assert!(tree(&rt).contains("After turn"));
}

#[test]
fn a_failed_read_says_so_and_keeps_the_host_controls_off() {
    let fixture = FixtureSource::new();
    fixture.settings_host().call(LOCAL, "fixture:fail", json!(["context:settings:read"])).unwrap();
    let mut rt = runtime(&fixture);
    assert!(tree(&rt).contains("Could not read context settings."));
    assert!(rt.state.settings.pages.models.host.is_none());
    rt.accessibility_action(&row_key("Auto compact quietly"), rune::accesskit::Action::Click, None);
    rt.frame(1.0);
    assert!(saves(&fixture).is_empty(), "the host's controls stay off until it answers");
}

#[test]
fn compact_window_choices_keep_the_current_value() {
    assert_eq!(compact_window_label(None), "Claude's default");
    assert_eq!(compact_window_label(Some(1_000_000)), "Full window (1M)");
    assert_eq!(compact_window_label(Some(450_000)), "450K tokens");
    let choices = compact_window_choices(Some(450_000));
    assert_eq!(choices.len(), 7);
    assert_eq!(choices[0], None);
    assert_eq!(choices[3], Some(450_000));
    assert_eq!(compact_window_choices(Some(400_000)).len(), 6);
}

#[test]
fn the_default_model_names_the_effort_a_new_chat_runs_at() {
    let fixture = FixtureSource::new();
    let mut rt = runtime(&fixture);
    rt.update(|s, _| s.settings_change(|store| store.default_model_id = "claude-opus-5-5".into()));
    rt.frame(0.0);
    assert!(tree(&rt).contains("Default model: Opus 5.5 \u{b7} High"), "{}", tree(&rt));
    rt.update(|s, _| s.settings_change(|store| store.default_model_id = "claude-haiku-4-5".into()));
    rt.frame(0.0);
    assert!(tree(&rt).contains("Default model: Haiku 4.5\""), "a model without effort levels shows none");
    rt.update(|s, _| {
        s.settings_change(|store| store.default_model_id = "claude-opus-5-5".into());
        s.composer_open_new_chat();
        s.composer.effort = Some("low");
    });
    rt.frame(0.0);
    assert!(tree(&rt).contains("Default model: Opus 5.5 \u{b7} Low"), "the new-Chat tray's own effort");
}
