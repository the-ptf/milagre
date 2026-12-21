use std::path::PathBuf;

use rune::{ClipboardContent, ClipboardImage, Key, KeyEvent, Mods, Runtime};

use super::editor::INPUT;
use super::picker::SEARCH;
use super::*;
use crate::app::State;
use crate::data::{Action, FixtureSource, Isolation, Recorder};
use crate::test_support::window;

fn runtime(change: impl FnOnce(&mut State)) -> (Runtime<State>, Recorder) {
    let fixture = FixtureSource::new();
    let recorder = fixture.recorder().clone();
    let mut state = State::on_fixture(fixture);
    change(&mut state);
    let mut rt = window(state);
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

fn new_chat(rt: &mut Runtime<State>) {
    click(rt, "sidebar/new");
    click(rt, "sidebar/new-menu/chat");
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
    for key in ["composer", INPUT, "composer/bar", "composer/attach", "composer/model-chip", "composer/send"] {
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
fn cmd_enter_sends_as_enter_does() {
    let (mut rt, recorder) = runtime(|_| {});
    type_text(&mut rt, "ship it");
    rt.key(KeyEvent { key: Key::Enter, mods: Mods { cmd: true, ..Mods::default() } });
    rt.frame(0.0);
    assert_eq!(sent(&recorder).first().map(|(body, _)| body.as_str()), Some("ship it"), "chat.sendStay sends from a Chat's composer");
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
    rt.frame(5.0);
    let (ledge, card) = (rt.presented("composer/ledge").expect("the ledge").0, rt.presented("composer").expect("the composer").0);
    assert_eq!(ledge[1] + ledge[3] - card[1], super::ledge::OVERLAP, "the composer rides up over the ledge's foot");
    assert_eq!((ledge[0] - card[0], card[0] + card[2] - ledge[0] - ledge[2]), (16.0, 16.0), "the ledge sits 16 in from each side");
    rt.update(|s, _| s.composer.queued[0].compaction = true);
    rt.frame(6.0);
    assert!(rt.find("composer/ledge").is_none(), "a queued /compact stays off the ledge");
    rt.update(|s, _| s.composer.queue_held = true);
    rt.frame(7.0);
    assert!(rt.find("composer/queued/0").is_some(), "a held queue shows it");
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
fn files_dropped_anywhere_on_the_chat_attach_and_focus_the_prompt() {
    let (mut rt, _) = runtime(|_| {});
    let (card, _) = rt.presented("card").expect("the Chat");
    let composer = rt.presented("composer").expect("the composer").0;
    let (x, y) = (card[0] + card[2] / 2.0, card[1] + 40.0);
    assert!(y < composer[1], "a point over the transcript");
    rt.drop_files(vec![PathBuf::from("/tmp/design.pdf")], Some((x, y)));
    rt.frame(0.0);
    assert_eq!(rt.state.composer.attachments.len(), 1);
    assert!(rt.state.composer.edit.focused);
}

#[test]
fn the_context_meter_reads_the_window_and_its_card_explains_it() {
    let (mut rt, _) = runtime(|s| s.composer.context = Some((160_000.0, 200_000.0)));
    rt.frame(0.0);
    let tree = format!("{:?}", rt.accessibility_tree());
    assert!(tree.contains("Context: 80% used"), "the meter's label");
    assert!(rt.find("composer/compact").is_some(), "past 70% the capsule offers Compact");
    rt.update(|s, _| s.composer.context_card = true);
    rt.frame(0.0);
    assert!(rt.find("composer/context-body").is_some());
    assert!(rt.find("composer/compact-now").is_some());
}

#[test]
fn compact_runs_now_or_queues_behind_the_turn() {
    let (mut rt, recorder) = runtime(|s| {
        s.composer.context = Some((150_000.0, 200_000.0));
        s.composer.running = false;
    });
    click(&mut rt, "composer/compact");
    let compacts = |recorder: &Recorder| {
        recorder
            .actions()
            .into_iter()
            .filter_map(|action| match action {
                Action::Compact { message, .. } => Some((message.body.to_string(), message.delivery)),
                _ => None,
            })
            .collect::<Vec<_>>()
    };
    assert_eq!(compacts(&recorder), [("/compact".to_owned(), Delivery::Now)]);
    assert!(rt.state.composer.compacting);
    assert_eq!(context::compact_label(&rt.state), "Compacting\u{2026}");

    let (mut rt, recorder) = runtime(|s| {
        s.composer.context = Some((150_000.0, 200_000.0));
        s.composer.running = true;
    });
    assert_eq!(context::compact_label(&rt.state), "Compact after turn");
    click(&mut rt, "composer/compact");
    assert_eq!(compacts(&recorder), [("/compact".to_owned(), Delivery::Queue)]);
    assert_eq!(context::compact_label(&rt.state), "Queued for after turn");
    click(&mut rt, "composer/compact");
    assert!(!rt.state.composer.compact_queued, "the second press cancels it");
    assert!(recorder.actions().iter().any(|action| matches!(action, Action::RemoveQueued { .. })));
}

#[test]
fn typed_mentions_become_chips_as_they_are_typed() {
    let (mut rt, _) = runtime(|_| {});
    type_text(&mut rt, "see @src/app.rs and /tldr ");
    let c = &rt.state.composer;
    assert_eq!(c.edit.pills().count(), 2, "{:?}", c.edit.text);
    assert_eq!(c.prompt(), "see @src/app.rs and /tldr ");
    type_text(&mut rt, "now");
    assert_eq!(rt.state.composer.edit.pills().count(), 2);
    assert_eq!(rt.state.composer.prompt(), "see @src/app.rs and /tldr now");
}

#[test]
fn a_computer_mention_this_window_does_not_list_becomes_a_chip_once_something_follows() {
    let (mut rt, _) = runtime(|_| {});
    type_text(&mut rt, "Send to @computer:Elsewhere");
    assert_eq!(rt.state.composer.edit.pills().count(), 0, "the name being typed at the end stays text");
    type_text(&mut rt, " now");
    assert_eq!(rt.state.composer.edit.pills().count(), 1, "{:?}", rt.state.composer.edit.text);
    assert_eq!(rt.state.composer.prompt(), "Send to @computer:Elsewhere now");
}

fn blocked_pr() -> crate::data::PullRequest {
    crate::data::PullRequest {
        number: Some(42),
        title: "Fix onboarding".into(),
        url: "https://github.com/acme/app/pull/42".into(),
        checks: Some(crate::data::Checks::Failed),
        ..Default::default()
    }
}

#[test]
fn the_pr_pill_asks_the_chat_to_fix_the_blocker_once() {
    let (mut rt, recorder) = runtime(|s| {
        s.composer.prs = vec![blocked_pr()];
        s.composer.running = false;
    });
    rt.frame(0.0);
    assert!(rt.find("composer/pr-pill").is_some());
    click(&mut rt, "composer/pr-pill");
    let pr = recorder.actions().into_iter().find_map(|action| match action {
        Action::PrAction { pr, message, .. } => Some((pr, message.delivery)),
        _ => None,
    });
    let (pr, delivery) = pr.expect("the PR action");
    assert_eq!(pr.pr, 42);
    assert_eq!(delivery, Delivery::Now);
    assert!(rt.state.composer.running);
    assert!(rt.state.composer.pr_pill().is_none(), "the blocker is used up");
    assert!(rt.find("composer/pr-pill").is_none());
}

#[test]
fn an_archived_chat_blocks_sending_until_restored() {
    let (mut rt, recorder) = runtime(|s| s.composer.block = Some(Block { note: ARCHIVED_CHAT_NOTE, restore: true }));
    type_text(&mut rt, "hello");
    press(&mut rt, Key::Enter);
    assert!(sent(&recorder).is_empty(), "a blocked Chat takes no messages");
    let tree = format!("{:?}", rt.accessibility_tree());
    assert!(tree.contains(ARCHIVED_CHAT_NOTE));
    click(&mut rt, "composer/restore");
    assert!(recorder.actions().iter().any(|action| matches!(action, Action::Restore { .. })));
    assert!(rt.state.composer.block.is_none());
    assert!(rt.find("composer/note").is_none());
    assert_eq!(rt.state.composer.edit.text, "hello", "the prompt waits for the Chat");
    focus(&mut rt, INPUT);
    press(&mut rt, Key::Enter);
    assert_eq!(sent(&recorder).len(), 1, "the restored Chat takes it");
}

#[test]
fn the_new_chat_tray_focuses_its_prompt() {
    let (mut rt, _) = runtime(|_| {});
    rt.update(|_, tx| tx.focus(SEARCH, true));
    rt.frame(0.0);
    new_chat(&mut rt);
    type_text(&mut rt, "Start here");
    assert_eq!(rt.state.composer.edit.text, "Start here", "typing lands in the tray's prompt");
}

#[test]
fn reported_models_replace_the_catalog_for_their_provider() {
    let reported = vec![(
        std::sync::Arc::<str>::from("claude"),
        vec![
            crate::data::ReportedModel { id: "claude-a".into(), name: "A".into(), ..Default::default() },
            crate::data::ReportedModel { id: "claude-b".into(), name: "B".into(), recommended: true, ..Default::default() },
        ],
    )];
    let merged = catalog::merge(&reported);
    let claude: Vec<&str> = catalog::models_of(&merged, "claude").map(|model| model.id).collect();
    assert_eq!(claude, ["claude-b", "claude-a"], "recommended first, and only what the CLI reports");
    assert!(catalog::models_of(&merged, "grok").count() > 0, "other providers keep the catalog");
    let (rt, _) = runtime(|_| {});
    let claude: Vec<&str> = catalog::models_of(&rt.state.composer.models, "claude").map(|model| model.name).collect();
    assert_eq!(claude.first().copied(), Some("Opus 5.5"), "the fixture reports its own list: {claude:?}");
}

#[test]
fn new_chat_opens_the_tray_and_starts_the_chat() {
    let (mut rt, recorder) = runtime(|_| {});
    let path = rt.state.composer.chat.as_ref().map(|chat| chat.scope.as_str().to_owned()).expect("a Chat");
    new_chat(&mut rt);
    assert!(rt.state.composer.new_chat.is_some());
    assert!(rt.find("new-chat/tray").is_some());
    assert!(rt.find("new-chat/heading").is_some());
    assert!(rt.find("chat/scroll").is_none(), "the tray replaces the transcript");
    assert!(rt.find("new-chat/isolation-chip").is_some());
    let at = |key: &str| rt.presented(key).unwrap_or_else(|| panic!("{key}")).0;
    let (chips, ledge, card) = (at("new-chat/chips"), at("new-chat/ledge"), at("composer"));
    assert!(chips[1] + chips[3] <= card[1], "the pickers sit above the composer");
    assert_eq!(ledge[1] + ledge[3] - card[1], super::ledge::OVERLAP, "on the ledge the composer climbs over");
    let words = |key: &str| {
        rt.elements()
            .into_iter()
            .filter(|e| e.rect[1] >= at(key)[1] && e.rect[1] < at(key)[1] + at(key)[3])
            .filter_map(|e| e.text)
            .collect::<Vec<_>>()
    };
    assert!(words("new-chat/branch-chip").iter().any(|w| w == "main"), "the branch chip names the checkout's branch");
    let corner: Vec<String> = rt.elements().into_iter().filter_map(|e| e.key).filter(|k| k.starts_with("corner/")).collect();
    assert!(corner.iter().all(|k| !k.contains("details") && !k.contains("terminal")), "only Canvas in the corner: {corner:?}");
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
fn new_chat_clears_the_title_the_selected_row_and_the_changes_panel() {
    let (mut rt, _) = runtime(|s| s.open_dock(crate::workspace::dock::PanelKind::Changes));
    let open = (*rt.state.open).clone().expect("an open Chat");
    let title = rt.state.model.info.title.clone();
    let named = |rt: &Runtime<State>| {
        let Some((bar, _)) = rt.presented("bar/title") else { return false };
        rt.elements().into_iter().any(|e| e.text.as_deref() == Some(title.as_str()) && e.rect[1] >= bar[1] && e.rect[1] < bar[1] + bar[3])
    };
    assert!(named(&rt));
    new_chat(&mut rt);
    rt.frame(1.0);
    assert!(!named(&rt), "the top bar still names {title}");
    assert!(!rt.state.dock.is_open(crate::workspace::dock::PanelKind::Changes), "the Changes panel stays open");
    let row = rt.elements().into_iter().find(|e| e.key.as_deref() == Some(open.as_str())).expect("the old row");
    assert_eq!(row.fill, rune::Color::TRANSPARENT, "the old row stays selected");
}

#[test]
fn another_chat_leaves_the_model_chip_unfocused() {
    let (mut rt, _) = runtime(|_| {});
    rt.poll = crate::app::spec().poll;
    let chip = format!("{}-chip", super::bar::MODEL_CHIP);
    let focused = |rt: &Runtime<State>| rt.elements().into_iter().any(|e| e.key.as_deref() == Some(chip.as_str()) && e.focused);
    let key = chip.clone();
    rt.update(move |_, tx| tx.focus(key.clone(), true));
    rt.frame(0.0);
    assert!(focused(&rt), "the chip takes focus");
    let open = rt.state.model.chat.key.clone();
    let other = rt.state.model.rows.iter().find(|row| row.key != open).expect("another Chat").key.clone();
    rt.update(move |s, _| s.open_chat(&other));
    rt.frame(0.016);
    rt.frame(0.016);
    assert!(!focused(&rt), "the chip keeps focus in the other Chat");
}

#[test]
fn the_tray_picks_isolation_and_closes_back_to_the_chat() {
    let (mut rt, _) = runtime(|s| s.composer_open_new_chat());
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
    for label in ["Prompt", "Attach files", "Model: Opus 5.5 \u{b7} High", "Send"] {
        assert!(tree.contains(label), "{label}");
    }
}

fn undo_panel_bottom(queued: bool) -> (f32, f32) {
    let (mut rt, _) = crate::workspace::chat::transcript::tests::runtime_with(|_| {});
    rt.update(move |s, _| {
        s.composer.queued.clear();
        if queued {
            crate::workspace::chat::composer::scenes::running_queue(s);
        }
        crate::workspace::chat::pills::toggle_undo(s);
    });
    for _ in 0..60 {
        rt.frame(0.016);
    }
    let panel = rt.presented("pills/undo/panel").expect("the Undo panel").0;
    (panel[1] + panel[3], rt.state.composer_anchors.dock[3])
}

#[test]
fn the_pill_panels_sit_on_the_composer_as_measured() {
    let (bare, bare_dock) = undo_panel_bottom(false);
    let (queued, queued_dock) = undo_panel_bottom(true);
    assert!(queued_dock > bare_dock, "a queue makes the composer taller");
    assert!((bare - queued - (queued_dock - bare_dock)).abs() < 0.5, "the panel rises with the composer: {bare} {queued}");
}

fn escape_after(rt: &mut Runtime<State>, seconds: f64) {
    rt.key(KeyEvent { key: Key::Escape, mods: Mods::default() });
    rt.frame(seconds);
}

fn undo_open(rt: &Runtime<State>) -> bool {
    rt.state.chat_column.pills.open == Some(crate::workspace::chat::pills::Panel::Undo)
}

#[test]
fn escape_twice_on_an_empty_prompt_opens_undo_and_escape_closes_it() {
    let (mut rt, _) = runtime(|_| {});
    escape_after(&mut rt, 0.0);
    escape_after(&mut rt, 1.0);
    assert!(!undo_open(&rt), "two Escapes a second apart are two single ones");
    assert!(rt.state.composer.edit.focused, "a lone Escape leaves the prompt focused");
    escape_after(&mut rt, 0.2);
    assert!(undo_open(&rt), "Esc Esc inside 450 ms opens the Undo panel");
    escape_after(&mut rt, 1.0);
    assert!(!undo_open(&rt), "Escape in the prompt closes it");
    type_text(&mut rt, "draft");
    escape_after(&mut rt, 1.0);
    escape_after(&mut rt, 0.1);
    assert!(!undo_open(&rt), "a typed prompt keeps Escape for itself");
}

#[test]
fn quotes_wait_in_the_prompt_as_chips_and_send_where_they_stand() {
    let (mut rt, recorder) = runtime(|s| s.composer.running = false);
    let quote = crate::logic::prompts::parts::composer_quote("Is the fallback logged?", Some("Your message")).expect("a passage");
    rt.update(move |s, tx| s.composer_add_quotes(vec![quote], tx));
    rt.frame(0.0);
    let pills: Vec<String> = rt.state.composer.edit.pills().map(|(_, id)| id.to_owned()).collect();
    assert_eq!(pills, ["quote:[Quote #1]"]);
    assert!(rt.state.composer.edit.text.starts_with('\u{201C}'), "the chip reads as the passage");
    type_text(&mut rt, "Yes, at warn");
    press(&mut rt, Key::Enter);
    assert_eq!(sent(&recorder).last().map(|(body, _)| body.as_str()), Some("> Is the fallback logged?\n\nYes, at warn"));
    assert!(rt.state.composer.quotes.is_empty(), "sending clears the draft's quotes");
}

#[test]
fn a_deleted_quote_chip_leaves_its_passage_out() {
    let (mut rt, recorder) = runtime(|s| s.composer.running = false);
    let quote = crate::logic::prompts::parts::composer_quote("Dropped passage", None).expect("a passage");
    rt.update(move |s, tx| s.composer_add_quotes(vec![quote], tx));
    rt.frame(0.0);
    press(&mut rt, Key::Backspace);
    press(&mut rt, Key::Backspace);
    assert_eq!(rt.state.composer.edit.pills().count(), 0);
    type_text(&mut rt, "Only this");
    press(&mut rt, Key::Enter);
    assert_eq!(sent(&recorder).last().map(|(body, _)| body.as_str()), Some("Only this"));
}

#[test]
fn the_update_pill_leaves_room_under_the_new_chat_heading() {
    let gap = |change: fn(&mut State)| {
        let (rt, _) = runtime(change);
        let heading = rt.presented("new-chat/heading").expect("the heading").0;
        let tray = rt.presented("new-chat/tray").expect("the tray").0;
        tray[1] - (heading[1] + heading[3])
    };
    let rest = gap(|s| s.composer_open_new_chat());
    let with_pill = gap(|s| {
        crate::notices::scenes::update_pill(s);
        s.composer_open_new_chat();
    });
    assert_eq!(with_pill - rest, 16.0, "pb-10 instead of pb-6");
}

fn compact(rt: &mut Runtime<State>) {
    rt.update(|s, _| s.change_appearance(|a| a.composer = "compact".into()));
    rt.frame(0.0);
}

fn say(rt: &mut Runtime<State>, words: &str) {
    rt.update(|s, _| {
        let (edit, known) = s.composer.edit_known();
        prompt::replace_all(edit, words, known);
        s.composer_changed();
    });
    for _ in 0..3 {
        rt.frame(0.0);
    }
}

#[test]
fn the_compact_composer_keeps_an_empty_prompt_on_one_row() {
    let (mut rt, _) = runtime(|s| s.composer.running = false);
    assert!(rt.find("composer/compact").is_none(), "expanded is the default");
    let tall = rt.presented("composer").expect("the card").0[3];
    compact(&mut rt);
    assert!(rt.find("composer/compact").is_some());
    let card = rt.presented("composer").expect("the card").0;
    assert!(card[3] < tall - 40.0, "one row, not the tall box: {} against {tall}", card[3]);
    let key_y = |rt: &Runtime<State>, key: &str| rt.presented(key).expect(key).0[1] + rt.presented(key).expect(key).0[3] / 2.0;
    let line = key_y(&rt, "composer/attach");
    for key in [INPUT, "composer/model-chip", "composer/send"] {
        assert!((key_y(&rt, key) - line).abs() < 4.0, "{key} shares the row");
    }
}

#[test]
fn a_wrapped_prompt_opens_the_tall_layout_until_the_draft_is_empty() {
    let (mut rt, _) = runtime(|s| s.composer.running = false);
    compact(&mut rt);
    say(&mut rt, "short");
    assert!(rt.find("composer/compact").is_some(), "a short prompt stays on its row");
    say(&mut rt, &"a prompt that keeps going well past the first line ".repeat(6));
    assert!(rt.find("composer/compact").is_none(), "wrapped: tall");
    say(&mut rt, "short again");
    assert!(rt.find("composer/compact").is_none(), "it stays tall while there is a draft");
    say(&mut rt, "");
    assert!(rt.find("composer/compact").is_some(), "and returns when the draft is empty");
}

#[test]
fn the_compact_choice_is_a_setting_with_its_words() {
    let ts = std::fs::read_to_string(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps/desktop/app/src/components/settings/AppearanceSettings.tsx"),
    )
    .expect("AppearanceSettings.tsx");
    assert!(ts.contains("Compact keeps the prompt on one row until it wraps."));
    let shared = crate::logic::copy::source::shared("appearance.mjs").expect("appearance.mjs");
    assert!(shared.contains("COMPOSER_IDS = [\"expanded\", \"compact\"]") && shared.contains("composer: \"expanded\""));
    let mut state = State::fixture();
    state.open_settings(Some(crate::settings::nav::Section::Appearance));
    assert_eq!(state.settings.store.appearance.composer, "expanded");
}
