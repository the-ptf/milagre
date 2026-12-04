use std::path::PathBuf;

use rune::{ClipboardContent, ClipboardImage, Env, Key, KeyEvent, Mods, Runtime};

use super::bar::MODEL_CHIP;
use super::editor::INPUT;
use super::picker::SEARCH;
use super::*;
use crate::app::{State, WINDOW_SIZE};
use crate::data::{Action, FixtureSource, Isolation, Recorder};

fn runtime(change: impl FnOnce(&mut State)) -> (Runtime<State>, Recorder) {
    let fixture = FixtureSource::new();
    let recorder = fixture.recorder().clone();
    let mut state = State::on_fixture(fixture);
    change(&mut state);
    let mut rt = Runtime::new(state, crate::workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.frame(0.0);
    focus(&mut rt, INPUT);
    (rt, recorder)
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

fn chat_key(rt: &Runtime<State>) -> String {
    rt.state.composer.chat.as_ref().expect("the open Chat").key.clone()
}

fn sent(recorder: &Recorder) -> Vec<(String, Delivery)> {
    recorder
        .actions()
        .into_iter()
        .filter_map(|action| match action {
            Action::Send { message, .. } => Some((message.body.to_string(), message.delivery)),
            _ => None,
        })
        .collect()
}

fn on(rt: &mut Runtime<State>, provider: &'static str, model: &'static str, running: bool) {
    rt.update(move |s, _| {
        s.composer.provider = provider;
        s.composer.model = model;
        s.composer.running = running;
    });
    rt.frame(0.0);
}

#[test]
fn the_composer_reads_the_open_chat() {
    let (rt, _) = runtime(|_| {});
    let c = &rt.state.composer;
    assert_eq!(c.chat.as_ref().map(|chat| chat.key.as_str()), Some(rt.state.model.chat.key.as_str()));
    assert_eq!(c.provider, "claude");
    assert_eq!(c.model, "claude-opus-5-5");
    assert_eq!(c.effort, Some("high"));
    assert!(c.files.len() > 10, "the Project's files: {}", c.files.len());
    assert!(c.skill_names.iter().any(|name| name == "tldr"));
    for key in ["composer", INPUT, "composer/bar", "composer/attach", "composer/model-chip", "composer/permission-chip", "composer/send"] {
        assert!(rt.find(key).is_some(), "{key}");
    }
}

#[test]
fn typing_fills_the_prompt_and_keeps_the_draft() {
    let (mut rt, recorder) = runtime(|_| {});
    type_text(&mut rt, "hello");
    assert_eq!(rt.state.composer.edit.text, "hello");
    assert_eq!(recorder.draft(&chat_key(&rt)).as_deref(), Some("hello"));
}

#[test]
fn each_chat_keeps_its_own_draft() {
    let (mut rt, _) = runtime(|_| {});
    type_text(&mut rt, "draft A");
    let first = chat_key(&rt);
    let other = rt.state.model.rows.iter().map(|row| row.key.clone()).find(|key| *key != first).expect("another Chat");
    rt.update(move |s, _| s.open_chat(&other));
    rt.frame(0.0);
    assert_eq!(rt.state.composer.edit.text, "");
    rt.update(move |s, _| s.open_chat(&first));
    rt.frame(0.0);
    assert_eq!(rt.state.composer.edit.text, "draft A");
}

#[test]
fn at_opens_the_menu_and_a_pick_becomes_a_pill() {
    let (mut rt, recorder) = runtime(|_| {});
    type_text(&mut rt, "@app.rs");
    assert!(rt.find("composer/menu").is_some(), "the @ menu");
    let (_, rows) = rt.state.composer.open_menu().expect("rows");
    assert_eq!(rows[0].desc, "src/app.rs");
    press(&mut rt, Key::Enter);
    let c = &rt.state.composer;
    assert_eq!(c.edit.pills().count(), 1);
    assert_eq!(c.prompt(), "@src/app.rs ");
    assert!(rt.find("composer/menu").is_none(), "the pick closes the menu");
    assert!(sent(&recorder).is_empty(), "Enter picked, it didn't send");
}

#[test]
fn the_menu_follows_arrows_and_escape_closes_it() {
    let (mut rt, _) = runtime(|_| {});
    type_text(&mut rt, "@src/");
    assert_eq!(rt.state.composer.menu.active, 0);
    press(&mut rt, Key::Down);
    assert_eq!(rt.state.composer.menu.active, 1);
    press(&mut rt, Key::Up);
    assert_eq!(rt.state.composer.menu.active, 0);
    press(&mut rt, Key::Escape);
    assert!(rt.state.composer.open_menu().is_none());
    assert!(rt.find("composer/menu").is_none());
    assert_eq!(rt.state.composer.edit.text, "@src/", "Escape keeps the text");
}

#[test]
fn slash_lists_milagre_commands_and_skills() {
    let (mut rt, _) = runtime(|_| {});
    type_text(&mut rt, "/");
    let (token, rows) = rt.state.composer.open_menu().expect("the / menu");
    assert_eq!(token.kind, MenuKind::Slash);
    let names: Vec<&str> = rows.iter().map(|row| row.name.as_str()).collect();
    for name in ["/plan", "/review", "/tldr", "/frontend-design", "/review-pr"] {
        assert!(names.contains(&name), "{name} in {names:?}");
    }
    type_text(&mut rt, "tld");
    press(&mut rt, Key::Tab);
    assert_eq!(rt.state.composer.edit.pills().count(), 1);
    assert_eq!(rt.state.composer.prompt(), "/tldr ");
}

#[test]
fn backspace_takes_a_pill_whole() {
    let (mut rt, _) = runtime(|_| {});
    type_text(&mut rt, "@app.rs");
    press(&mut rt, Key::Enter);
    press(&mut rt, Key::Backspace);
    press(&mut rt, Key::Backspace);
    let c = &rt.state.composer;
    assert_eq!(c.edit.pills().count(), 0);
    assert_eq!(c.edit.text, "");
}

#[test]
fn pasted_text_naming_files_becomes_pills() {
    let (mut rt, _) = runtime(|_| {});
    rt.paste("look at @src/app.rs please");
    rt.frame(0.0);
    let c = &rt.state.composer;
    assert_eq!(c.edit.pills().count(), 1);
    assert_eq!(c.prompt(), "look at @src/app.rs please");
}

#[test]
fn enter_sends_through_the_source_and_clears_the_prompt() {
    let (mut rt, recorder) = runtime(|_| {});
    type_text(&mut rt, "Fix it");
    press(&mut rt, Key::Enter);
    assert_eq!(sent(&recorder), [("Fix it".to_owned(), Delivery::Now)]);
    let Some(Action::Send { message, .. }) = recorder.actions().into_iter().find(|action| matches!(action, Action::Send { .. })) else {
        panic!("no send")
    };
    assert_eq!(&*message.provider, "claude");
    assert_eq!(&*message.model, "claude-opus-5-5");
    assert_eq!(message.effort.as_deref(), Some("high"));
    let c = &rt.state.composer;
    assert_eq!(c.edit.text, "");
    assert!(c.running, "the turn starts");
    assert_eq!(recorder.draft(&chat_key(&rt)), None, "the draft goes with the send");
}

#[test]
fn shift_enter_is_a_new_line() {
    let (mut rt, recorder) = runtime(|_| {});
    type_text(&mut rt, "one");
    rt.key(KeyEvent { key: Key::Enter, mods: Mods { shift: true, ..Mods::default() } });
    rt.frame(0.0);
    type_text(&mut rt, "two");
    assert_eq!(rt.state.composer.edit.text, "one\ntwo");
    assert!(sent(&recorder).is_empty());
}

#[test]
fn a_provider_that_cannot_steer_queues_while_running() {
    let (mut rt, recorder) = runtime(|_| {});
    on(&mut rt, "grok", "grok:grok-4.7", true);
    assert_eq!(rt.state.composer.send_state().label(), "Stop agent");
    type_text(&mut rt, "next");
    assert_eq!(rt.state.composer.send_state().label(), "Queue message");
    press(&mut rt, Key::Enter);
    assert_eq!(sent(&recorder), [("next".to_owned(), Delivery::Queue)]);
    assert_eq!(rt.state.composer.queued.len(), 1);
    assert!(rt.find("composer/queued").is_some());
    click(&mut rt, "composer/queued/0/remove");
    assert!(rt.state.composer.queued.is_empty());
    assert!(recorder.actions().iter().any(|action| matches!(action, Action::RemoveQueued { id, .. } if id.starts_with("local-"))));
}

#[test]
fn stop_and_send_interrupts_first_for_a_provider_that_cannot_steer() {
    let (mut rt, recorder) = runtime(|_| {});
    on(&mut rt, "grok", "grok:grok-4.7", true);
    type_text(&mut rt, "later");
    press(&mut rt, Key::Enter);
    click(&mut rt, "composer/queued/0/send");
    let actions = recorder.actions();
    let tail: Vec<&Action> = actions.iter().rev().take(2).collect();
    assert!(matches!(tail[1], Action::Interrupt { .. }), "{actions:?}");
    assert!(matches!(tail[0], Action::SendQueuedNow { .. }), "{actions:?}");
}

#[test]
fn a_provider_that_steers_sends_now_while_running() {
    let (mut rt, recorder) = runtime(|_| {});
    on(&mut rt, "claude", "claude-opus-5-5", true);
    type_text(&mut rt, "also check Linux");
    assert_eq!(rt.state.composer.send_state().label(), "Send now");
    press(&mut rt, Key::Enter);
    assert_eq!(sent(&recorder), [("also check Linux".to_owned(), Delivery::Now)]);
    assert!(rt.state.composer.queued.is_empty());
}

#[test]
fn queue_follow_ups_queue_even_where_the_provider_steers() {
    let (mut rt, recorder) = runtime(|s| s.composer.follow_ups = Delivery::Queue);
    on(&mut rt, "claude", "claude-opus-5-5", true);
    type_text(&mut rt, "after this");
    press(&mut rt, Key::Enter);
    assert_eq!(sent(&recorder), [("after this".to_owned(), Delivery::Queue)]);
}

#[test]
fn the_send_button_stops_a_running_turn() {
    let (mut rt, recorder) = runtime(|_| {});
    on(&mut rt, "claude", "claude-opus-5-5", true);
    assert!(rt.find("composer/send/stop").is_some());
    click(&mut rt, "composer/send");
    assert!(recorder.actions().iter().any(|action| matches!(action, Action::Interrupt { .. })));
    assert!(!rt.state.composer.running);
    assert!(rt.find("composer/send/arrow").is_some(), "the button morphs back");
}

#[test]
fn up_and_down_walk_the_sent_prompts() {
    let (mut rt, _) = runtime(|_| {});
    type_text(&mut rt, "first");
    press(&mut rt, Key::Enter);
    rt.update(|s, _| s.composer.running = false);
    type_text(&mut rt, "second");
    press(&mut rt, Key::Enter);
    press(&mut rt, Key::Up);
    assert_eq!(rt.state.composer.edit.text, "second");
    press(&mut rt, Key::Up);
    assert_eq!(rt.state.composer.edit.text, "first");
    press(&mut rt, Key::Down);
    assert_eq!(rt.state.composer.edit.text, "second");
    press(&mut rt, Key::Down);
    assert_eq!(rt.state.composer.edit.text, "");
}

#[test]
fn pasted_files_attach_and_images_get_chips() {
    let (mut rt, recorder) = runtime(|_| {});
    rt.paste_content(ClipboardContent::new("").with_files([PathBuf::from("/tmp/shot.png"), PathBuf::from("/tmp/notes.txt")]));
    rt.frame(0.0);
    let c = &rt.state.composer;
    assert_eq!(c.attachments.len(), 2);
    assert_eq!(c.prompt(), "[Image #1] ");
    assert!(rt.find("composer/attachments").is_some());
    assert!(rt.find("composer/attachment/1").is_some());
    type_text(&mut rt, " see these");
    press(&mut rt, Key::Enter);
    let Some(Action::Send { message, .. }) = recorder.actions().into_iter().find(|action| matches!(action, Action::Send { .. })) else {
        panic!("no send")
    };
    assert_eq!(message.images.len(), 1);
    assert_eq!(message.images[0].index, 1);
    assert_eq!(message.files, [Arc::<str>::from("/tmp/notes.txt")]);
    assert!(rt.state.composer.attachments.is_empty());
}

#[test]
fn a_pasted_image_attaches_and_removing_it_renumbers() {
    let (mut rt, _) = runtime(|_| {});
    let image = || ClipboardImage::from_rgba(2, 2, &[200; 16]).expect("an image");
    rt.paste_content(ClipboardContent::new("").with_image(image()));
    rt.frame(0.0);
    rt.paste_content(ClipboardContent::new("").with_image(image()));
    rt.frame(0.0);
    let c = &rt.state.composer;
    assert_eq!(c.attachments.len(), 2);
    assert_eq!(&*c.attachments[1].name, "Pasted image 2.png");
    assert_eq!(c.attachments[1].image, Some((2, 2)));
    assert_eq!(c.prompt(), "[Image #1] [Image #2] ");
    click(&mut rt, "composer/attachment/0/remove");
    let c = &rt.state.composer;
    assert_eq!(c.attachments.len(), 1);
    assert_eq!(c.prompt(), "[Image #1] ");
    assert_eq!(c.edit.pills().count(), 1);
}

#[test]
fn dropped_files_attach() {
    let (mut rt, _) = runtime(|_| {});
    let (x, y) = rt.find("composer").expect("the composer");
    rt.drop_files(vec![PathBuf::from("/tmp/design.pdf")], Some((x, y)));
    rt.frame(0.0);
    assert_eq!(rt.state.composer.attachments.len(), 1);
    assert_eq!(&*rt.state.composer.attachments[0].name, "design.pdf");
}

#[test]
fn the_model_picker_switches_provider_and_model() {
    let (mut rt, _) = runtime(|_| {});
    click(&mut rt, "composer/model-chip");
    assert!(rt.state.surfaces.is_open(MODEL_CHIP));
    assert!(rt.find("composer/model-content").is_some());
    for provider in catalog::PROVIDERS {
        assert!(rt.find(&format!("composer/picker/provider/{provider}")).is_some(), "{provider}");
    }
    click(&mut rt, "composer/picker/provider/grok");
    assert!(rt.find("composer/picker/model/3").is_some(), "Grok's four models");
    click(&mut rt, "composer/picker/model/0");
    let c = &rt.state.composer;
    assert_eq!((c.provider, c.model, c.effort), ("grok", "grok:grok-4.7", Some("high")));
    assert!(!rt.state.surfaces.is_open(MODEL_CHIP), "a choice closes the picker");
    assert!(rt.find("composer/model-content").is_none());
}

#[test]
fn the_picker_lists_opencode_and_pi_and_keeps_effort_where_it_can() {
    let (mut rt, _) = runtime(|_| {});
    rt.update(|s, _| s.composer.effort = Some("max"));
    click(&mut rt, "composer/model-chip");
    click(&mut rt, "composer/picker/provider/opencode");
    click(&mut rt, "composer/picker/model/1");
    let c = &rt.state.composer;
    assert_eq!((c.provider, c.model, c.effort), ("opencode", "opencode:opencode/deepseek-v4.1-flash-free", Some("max")));
    click(&mut rt, "composer/model-chip");
    click(&mut rt, "composer/picker/provider/pi");
    click(&mut rt, "composer/picker/model/0");
    let c = &rt.state.composer;
    assert_eq!((c.provider, c.model, c.effort), ("pi", "pi:ollama/qwen3-coder:30b", Some("high")));
}

#[test]
fn the_picker_search_filters_and_enter_takes_the_highlight() {
    let (mut rt, _) = runtime(|_| {});
    click(&mut rt, "composer/model-chip");
    focus(&mut rt, SEARCH);
    type_text(&mut rt, "sonnet");
    let shown: Vec<&str> = picker::shown_models(&rt.state.composer).iter().map(|model| model.id).collect();
    assert_eq!(shown, ["claude-sonnet-5-5", "claude-sonnet-4-6"]);
    press(&mut rt, Key::Down);
    press(&mut rt, Key::Enter);
    assert_eq!(rt.state.composer.model, "claude-sonnet-4-6");
    assert!(!rt.state.surfaces.is_open(MODEL_CHIP));
}

#[test]
fn the_picker_offers_fast_mode_and_ultracode_where_the_model_has_them() {
    let (mut rt, _) = runtime(|_| {});
    click(&mut rt, "composer/model-chip");
    assert!(rt.find("composer/picker/effort").is_some());
    assert!(rt.find("composer/picker/ultracode").is_some(), "Opus 5.5 has Ultracode");
    click(&mut rt, "composer/picker/ultracode");
    assert!(rt.state.composer.ultracode);
    click(&mut rt, "composer/picker/provider/codex");
    click(&mut rt, "composer/picker/model/0");
    assert!(!rt.state.composer.ultracode, "GPT models have no Ultracode");
}

#[test]
fn the_context_meter_reads_the_window_and_its_card_explains_it() {
    let (mut rt, _) = runtime(|s| s.composer.context = Some((160_000.0, 200_000.0)));
    rt.frame(0.0);
    let tree = format!("{:?}", rt.accessibility_tree());
    assert!(tree.contains("Context window 80% full"), "the meter's label");
    rt.update(|s, _| s.composer.context_card = true);
    rt.frame(0.0);
    assert!(rt.find("composer/context-card").is_some());
}

#[test]
fn the_permission_chip_switches_mode() {
    let (mut rt, _) = runtime(|s| s.composer.running = false);
    click(&mut rt, "composer/permission-chip");
    assert!(rt.state.surfaces.is_open(super::bar::PERMISSION));
    rt.update(|s, _| s.composer.permission = PermissionMode::Full);
    rt.frame(0.0);
    let tree = format!("{:?}", rt.accessibility_tree());
    assert!(tree.contains("Full"), "the chip names the mode");
    assert_eq!(rt.state.composer.send_state().label(), "Send");
}

#[test]
fn new_chat_opens_the_tray_and_starts_the_chat() {
    let (mut rt, recorder) = runtime(|_| {});
    let path = rt.state.composer.chat.as_ref().map(|chat| chat.scope.as_str().to_owned()).expect("a Chat");
    click(&mut rt, "bar/new-chat");
    assert!(rt.state.composer.new_chat.is_some());
    assert!(rt.find("new-chat/tray").is_some());
    assert!(rt.find("new-chat/heading").is_some());
    assert!(rt.find("chat/scroll").is_none(), "the tray replaces the transcript");
    assert!(rt.find("new-chat/isolation-chip").is_some());
    assert_eq!(rt.state.composer.send_state().label(), "Send");
    focus(&mut rt, INPUT);
    type_text(&mut rt, "Build the thing");
    press(&mut rt, Key::Enter);
    let Some(Action::StartChat(request)) = recorder.actions().into_iter().find(|action| matches!(action, Action::StartChat(_))) else {
        panic!("no start")
    };
    assert_eq!(&*request.project, path);
    assert_eq!(request.isolation, Isolation::Local);
    assert_eq!(&*request.message.body, "Build the thing");
    assert!(rt.state.composer.new_chat.is_none(), "the tray closes");
}

#[test]
fn the_tray_picks_isolation_and_closes_back_to_the_chat() {
    let (mut rt, _) = runtime(|s| s.composer_new_chat());
    rt.update(|s, _| {
        if let Some(tray) = &mut s.composer.new_chat {
            tray.isolation = Isolation::Worktree;
        }
    });
    rt.frame(0.0);
    let tree = format!("{:?}", rt.accessibility_tree());
    assert!(tree.contains("New Worktree"));
    rt.update(|s, _| s.composer_close_new_chat());
    rt.frame(0.0);
    assert!(rt.state.composer.new_chat.is_none());
    assert!(rt.find("chat/scroll").is_some());
}

#[test]
fn tab_takes_the_suggestion_into_an_empty_prompt() {
    let (mut rt, _) = runtime(|s| s.composer.suggestion = Some("Run the tests".into()));
    press(&mut rt, Key::Tab);
    assert_eq!(rt.state.composer.edit.text, "Run the tests");
}

#[test]
fn the_controls_are_labelled() {
    let (rt, _) = runtime(|s| s.composer.running = false);
    let tree = format!("{:?}", rt.accessibility_tree());
    for label in ["Prompt", "Attach files", "Model: Opus 5.5 \u{b7} High", "Send", "Ask"] {
        assert!(tree.contains(label), "{label}");
    }
}
