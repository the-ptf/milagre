use rune::{Key, KeyEvent, Mods, Runtime};

use super::keys::{effort_key, pin_button, row_key};
use super::*;
use crate::app::State;
use crate::data::{FixtureSource, PermissionMode};
use crate::logic::model_pins::picker_efforts;
use crate::test_support::window;

fn runtime(change: impl FnOnce(&mut State)) -> Runtime<State> {
    let mut state = State::on_fixture(FixtureSource::new());
    change(&mut state);
    let mut rt = window(state);
    rt.frame(0.0);
    rt
}

fn focus(rt: &mut Runtime<State>, key: &'static str) {
    rt.update(move |_, tx| tx.focus(key, true));
    rt.frame(0.0);
}

fn press(rt: &mut Runtime<State>, key: Key) {
    rt.key(KeyEvent { key, mods: Mods::default() });
    rt.frame(0.0);
}

fn type_text(rt: &mut Runtime<State>, text: &str) {
    for c in text.chars() {
        press(rt, Key::Text(c.to_string()));
    }
}

fn click(rt: &mut Runtime<State>, key: &str) {
    let (x, y) = rt.find(key).unwrap_or_else(|| panic!("{key} is not drawn"));
    rt.pointer_move(x, y);
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(0.0);
}

fn hover(rt: &mut Runtime<State>, key: &str) {
    let (x, y) = rt.find(key).unwrap_or_else(|| panic!("{key} is not drawn"));
    rt.pointer_move(x, y);
    rt.frame(0.0);
}

fn open(rt: &mut Runtime<State>) {
    click(rt, "composer/model-chip");
    assert!(rt.state.surfaces.is_open(MODEL_CHIP));
}

fn row_of(provider: &str, id: &str) -> String {
    row_key(&format!("{provider}:{id}"))
}

fn ids(rt: &Runtime<State>) -> Vec<&'static str> {
    rows(&rt.state.composer).models.iter().map(|model| model.id).collect()
}

#[test]
fn the_picker_switches_provider_and_model() {
    let mut rt = runtime(|_| {});
    open(&mut rt);
    assert!(rt.find("composer/model-content").is_some());
    for provider in catalog::PROVIDERS {
        assert!(rt.find(&format!("composer/picker/provider/{provider}")).is_some(), "{provider}");
    }
    click(&mut rt, "composer/picker/provider/grok");
    assert_eq!(ids(&rt).len(), 4, "Grok's four models");
    click(&mut rt, &row_of("grok", "grok:grok-4.7"));
    let c = &rt.state.composer;
    assert_eq!((c.provider, c.model, c.effort), ("grok", "grok:grok-4.7", Some("high")));
    assert!(!rt.state.surfaces.is_open(MODEL_CHIP), "a choice closes the picker");
    assert!(rt.find("composer/model-content").is_none());
}

#[test]
fn a_model_keeps_the_effort_it_can() {
    let mut rt = runtime(|_| {});
    rt.update(|s, _| s.composer.effort = Some("max"));
    open(&mut rt);
    click(&mut rt, "composer/picker/provider/opencode");
    click(&mut rt, &row_of("opencode", "opencode:opencode/deepseek-v4.1-flash-free"));
    let c = &rt.state.composer;
    assert_eq!((c.provider, c.model, c.effort), ("opencode", "opencode:opencode/deepseek-v4.1-flash-free", Some("max")));
    open(&mut rt);
    click(&mut rt, "composer/picker/provider/pi");
    click(&mut rt, &row_of("pi", "pi:ollama/qwen3-coder:30b"));
    let c = &rt.state.composer;
    assert_eq!((c.provider, c.model, c.effort), ("pi", "pi:ollama/qwen3-coder:30b", Some("high")));
}

#[test]
fn a_bar_picks_the_model_at_that_effort_and_ultra_is_ultracode() {
    let mut rt = runtime(|_| {});
    open(&mut rt);
    let opus = "claude:claude-opus-5-5";
    assert!(rt.find(&effort_key(opus, "max")).is_some(), "the picked model shows its bars");
    assert!(rt.find(&effort_key("claude:claude-sonnet-5-5", "low")).is_none(), "another row shows none until it is hovered");
    hover(&mut rt, &row_of("claude", "claude-sonnet-5-5"));
    click(&mut rt, &effort_key("claude:claude-sonnet-5-5", "low"));
    let c = &rt.state.composer;
    assert_eq!((c.model, c.effort, c.ultracode), ("claude-sonnet-5-5", Some("low"), false));
    open(&mut rt);
    click(&mut rt, &effort_key("claude:claude-sonnet-5-5", "ultra"));
    let c = &rt.state.composer;
    assert_eq!((c.effort, c.ultracode), (Some("max"), true), "Ultra is Ultracode on the highest effort");
    open(&mut rt);
    click(&mut rt, "composer/picker/provider/codex");
    hover(&mut rt, &row_of("codex", "gpt-6-sol"));
    click(&mut rt, &row_of("codex", "gpt-6-sol"));
    assert!(!rt.state.composer.ultracode, "GPT models have no Ultracode");
}

#[test]
fn search_spans_the_providers_and_enter_takes_the_highlight() {
    let mut rt = runtime(|_| {});
    open(&mut rt);
    focus(&mut rt, SEARCH);
    type_text(&mut rt, "5.5");
    let found = ids(&rt);
    assert!(found.contains(&"claude-opus-5-5") && found.contains(&"gpt-5.5") && found.contains(&"kiro:claude-opus-5.5"), "{found:?}");
    assert!(rows(&rt.state.composer).mixed);
    assert_eq!(rt.state.composer.picker.active, None, "no row is highlighted until an arrow key moves");
    press(&mut rt, Key::Down);
    press(&mut rt, Key::Down);
    let second = rows(&rt.state.composer).models[1];
    press(&mut rt, Key::Enter);
    assert_eq!(rt.state.composer.model, second.id);
    assert!(!rt.state.surfaces.is_open(MODEL_CHIP));
}

#[test]
fn enter_with_no_highlight_takes_the_first_row() {
    let mut rt = runtime(|_| {});
    open(&mut rt);
    focus(&mut rt, SEARCH);
    type_text(&mut rt, "fable");
    press(&mut rt, Key::Enter);
    assert_eq!(rt.state.composer.model, "claude-fable-5-1");
}

#[test]
fn left_and_right_preview_an_effort_that_enter_takes() {
    let mut rt = runtime(|_| {});
    open(&mut rt);
    focus(&mut rt, SEARCH);
    press(&mut rt, Key::Down);
    let first = rows(&rt.state.composer).models[0];
    let id = pin_key(&first);
    assert_eq!(rt.state.composer.picker.active.as_deref(), Some(id.as_str()));
    press(&mut rt, Key::Left);
    press(&mut rt, Key::Left);
    let low = picker_efforts(&first, true)[0];
    assert_eq!(rt.state.composer.picker.preview, Some((id, low)), "stops at the first level");
    press(&mut rt, Key::Enter);
    assert_eq!(rt.state.composer.effort, Some(low));
}

#[test]
fn a_starred_model_leads_the_list_and_shows_under_favorites() {
    let mut rt = runtime(|_| {});
    open(&mut rt);
    let haiku = row_of("claude", "claude-haiku-4-5");
    hover(&mut rt, &haiku);
    click(&mut rt, &pin_button("claude:claude-haiku-4-5"));
    assert_eq!(rt.state.composer.picker.pins, ["claude:claude-haiku-4-5"]);
    assert_eq!(rt.state.source.model_pins(), serde_json::json!(["claude:claude-haiku-4-5"]), "kept on this device");
    assert_eq!(ids(&rt)[0], "claude-haiku-4-5");
    assert_eq!(rows(&rt.state.composer).pinned, 1);
    click(&mut rt, "composer/picker/favorites");
    assert_eq!(ids(&rt), ["claude-haiku-4-5"]);
    click(&mut rt, "composer/model-chip");
    open(&mut rt);
    assert_eq!(rt.state.composer.picker.pins, ["claude:claude-haiku-4-5"], "read again when the picker opens");
}

#[test]
fn favorites_with_none_says_how_to_add_one() {
    let mut rt = runtime(|_| {});
    open(&mut rt);
    click(&mut rt, "composer/picker/favorites");
    assert!(ids(&rt).is_empty());
    assert!(format!("{:?}", rt.accessibility_tree()).contains("Star a model to keep it here"));
}

#[test]
fn the_footer_offers_fast_mode_only_where_the_model_has_it() {
    let mut rt = runtime(|_| {});
    open(&mut rt);
    click(&mut rt, "composer/picker/fast");
    assert!(rt.state.composer.fast);
    click(&mut rt, &row_of("claude", "claude-sonnet-5-5"));
    open(&mut rt);
    assert!(rt.find("composer/picker/fast").is_none(), "Sonnet has no fast tier");
}

#[test]
fn the_footer_switches_the_permission_mode() {
    let mut rt = runtime(|s| s.composer.running = false);
    open(&mut rt);
    click(&mut rt, "composer/picker/permissions-value");
    assert!(rt.state.composer.picker.permissions);
    click(&mut rt, "composer/picker/permissions/2");
    assert_eq!(rt.state.composer.permission, PermissionMode::Full);
    assert!(!rt.state.composer.picker.permissions, "a choice closes the menu");
    let tree = format!("{:?}", rt.accessibility_tree());
    assert!(tree.contains("Agent permissions: Full permissions"), "the footer names the mode");
}

#[test]
fn the_picker_sits_over_the_chip_and_stays_inside_the_chat_card() {
    let mut anchors = Anchors {
        chat: [305.0, 46.0, 810.0, 854.0],
        card: [442.0, 757.0, 536.0, 124.0],
        model_chip: [750.0, 842.0, 115.0, 28.0],
        ..Anchors::default()
    };
    assert_eq!(place(&anchors), Some((505.0, 745.0)), "right-aligned to the chip, its bottom 12 above the composer");
    anchors.card = [442.0, 757.0, 300.0, 124.0];
    anchors.model_chip = [330.0, 842.0, 115.0, 28.0];
    assert_eq!(place(&anchors), Some((330.0, 745.0)), "wider than the composer: left-aligned, 8 inside the Chat card");
    assert_eq!(place(&Anchors::default()), None);
}

#[test]
fn a_press_above_the_card_still_reaches_the_scrim() {
    let mut rt = runtime(|_| {});
    open(&mut rt);
    let ([x, y, w, _], _) = rt.presented("composer/picker/slot").expect("the slot");
    rt.pointer_down(x + w / 2.0, y + 4.0);
    rt.pointer_up(x + w / 2.0, y + 4.0);
    rt.frame(0.0);
    assert!(!rt.state.surfaces.is_open(MODEL_CHIP));
}
