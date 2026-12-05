use rune::{Env, Runtime};

use super::corpus;
use super::live::Live;
use super::*;
use crate::app::{State, WINDOW_SIZE, spec};
use crate::workspace;
use crate::workspace::model::TranscriptItem;

fn with_items(state: &mut State, items: Vec<TranscriptItem>, running: bool) {
    state.model.edit_chat(|chat| {
        chat.items = items;
        chat.running = running;
    });
}

fn runtime(kind: &str, running: bool) -> Runtime<State> {
    let mut state = State::fixture();
    with_items(&mut state, corpus::transcript(kind), running);
    let mut rt = Runtime::new(state, workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.poll = spec().poll;
    rt.frame(0.0);
    rt
}

fn press(rt: &mut Runtime<State>, key: &str, at: f64) {
    let (x, y) = rt.find(key).unwrap_or_else(|| panic!("{key} is not drawn"));
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(at);
}

fn drag(rt: &mut Runtime<State>, from: &str, to: &str) -> String {
    let a = rt.presented(from).unwrap_or_else(|| panic!("{from}")).0;
    let b = rt.presented(to).unwrap_or_else(|| panic!("{to}")).0;
    rt.pointer_down(a[0] + 1.0, a[1] + 4.0);
    rt.frame(0.016);
    rt.pointer_move(b[0] + b[2] - 1.0, b[1] + b[3] - 4.0);
    rt.frame(0.032);
    rt.pointer_up(b[0] + b[2] - 1.0, b[1] + b[3] - 4.0);
    rt.frame(0.048);
    rt.selected_text().expect("a selection")
}

#[test]
fn links_classify_by_destination() {
    assert_eq!(LinkTarget::of("https://example.com", None), LinkTarget::Web("https://example.com".into()));
    assert_eq!(LinkTarget::of("mailto:a@b.c", None), LinkTarget::Other("mailto:a@b.c".into()));
    assert!(matches!(LinkTarget::of("/Users/you/a.md", None), LinkTarget::File(_)));
    match LinkTarget::of("milagre-chip:src/lib.rs:7", None) {
        LinkTarget::Chip(target) => assert_eq!((target.path.as_str(), target.line), ("src/lib.rs", Some(7))),
        other => panic!("{other:?}"),
    }
}

#[test]
fn only_the_last_answer_of_a_running_chat_streams() {
    let items = corpus::transcript("streaming");
    assert_eq!(streaming_item(&items, true), Some(3));
    assert_eq!(streaming_item(&items, false), None);
    assert_eq!(streaming_item(&items[..3], true), None, "a question last");
}

#[test]
fn a_drag_selects_from_a_question_into_the_answers_markdown() {
    let mut rt = runtime("streaming", false);
    let selected = drag(&mut rt, "chat/item/2", "chat/item/3");
    assert!(selected.contains("Now the fallback."), "{selected:?}");
    assert!(selected.contains("Here is the fix"), "{selected:?}");
    assert!(selected.contains("window.setTimeout(onReady, 1200)"), "the code block is in the same selection: {selected:?}");
}

#[test]
fn copy_puts_the_code_on_the_clipboard_and_ticks_for_a_moment() {
    let mut rt = runtime("rich", false);
    let clipboard = rune::clipboard::memory();
    rt.use_clipboard(&clipboard);
    let copy = "chat/item/1/b0/code/0/copy";
    press(&mut rt, copy, 0.1);
    assert!(clipboard.text().expect("copied").starts_with("useEffect(() => {"));
    assert!(rt.state.markdown.is_copied("chat/item/1/b0/code/0"));
    rt.frame(0.1 + COPIED_FOR + 0.01);
    assert!(rt.state.markdown.copied.is_none(), "the tick goes after 1.5 s");
}

#[test]
fn a_file_chip_waits_for_the_editor_and_a_web_link_opens() {
    let mut rt = runtime("kinds", false);
    rt.state.markdown.open_link("milagre-chip:src/lib.rs:7", &mut rune::Tx::default());
    assert!(matches!(rt.state.markdown.opened.last(), Some(LinkTarget::Chip(_))));
    press(&mut rt, "https://example.com", 0.1);
    assert_eq!(rt.take_url_requests(), ["https://example.com"]);
}

#[test]
fn a_diagram_switches_to_its_source_and_back() {
    let mut rt = runtime("diagram", false);
    let block = "chat/item/1/b0/diagram/0";
    assert!(rt.find(&format!("{block}/header")).is_some(), "the flowchart draws");
    press(&mut rt, &format!("{block}/source"), 0.1);
    assert_eq!(rt.state.markdown.sources.len(), 1);
    assert!(rt.find(&format!("{block}/header")).is_none(), "the picture gives way to the source");
    let source = rt.state.markdown.sources.iter().next().cloned().unwrap_or_default();
    rt.update(move |s, _| s.markdown.show_source(&source, false));
    rt.frame(0.2);
    assert!(rt.find(&format!("{block}/header")).is_some());
}

#[test]
fn a_diagram_that_does_not_draw_says_why_over_its_source() {
    let rt = runtime("diagrams", false);
    assert!(rt.find("chat/item/3/b0/code/2/error").is_some(), "an unknown diagram type explains itself");
    assert!(rt.find("chat/item/3/b0/diagram/0/header").is_some(), "the state diagram draws");
    let rt = runtime("diagram", false);
    assert!(rt.find("chat/item/2/b0/code/0/error").is_some());
    assert!(rt.find("chat/item/2/b0/code/0/source").is_some(), "the switch stays, on Source");
}

#[test]
fn generative_ui_buttons_send_their_messages_once_the_reply_is_done() {
    let mut rt = runtime("genui", false);
    press(&mut rt, "chat/item/1/b0/code/0/button/0", 0.1);
    assert_eq!(rt.state.markdown.sent, ["Merge the PRs whose CI is green"]);
    assert!(rt.find("chat/item/2/b0/code/1/label").is_some(), "the rootless block shows as code");
}

#[test]
fn the_reply_being_written_splits_into_blocks_and_highlights_at_its_pauses() {
    let mut state = State::fixture();
    with_items(&mut state, corpus::transcript("streaming"), true);
    state.markdown.live = Some(Live::frozen(3, corpus::STREAMING.0, corpus::STREAMING.1));
    let mut rt = Runtime::new(state, workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.poll = spec().poll;
    rt.frame(0.0);
    assert!(rt.find("chat/item/3/b0").is_some() && rt.find("chat/item/3/b1").is_some(), "intro and code are two blocks");
    assert!(rt.find("chat/item/3/b1/code/0/label").is_some());
    assert!(rt.find("chat/item/1/b0").is_some() && rt.find("chat/item/1/b1").is_none(), "a finished answer is one block");
}

#[test]
fn the_live_reply_follows_the_clock() {
    let mut rt = runtime("streaming", true);
    let first = rt.state.markdown.live.clone().expect("live");
    assert_eq!(first.item, 3);
    rt.state.model.edit_chat(|chat| chat.items[3] = TranscriptItem::Assistant(format!("{}Timeout(fallback);", corpus::STREAMING.0)));
    rt.frame(0.01);
    assert_eq!(rt.state.markdown.live.as_ref().map(|live| live.shown.as_str()), Some(corpus::STREAMING.0), "throttled");
    rt.frame(0.2);
    assert!(rt.state.markdown.live.as_ref().is_some_and(|live| live.shown.ends_with("Timeout(fallback);")));
}

#[test]
fn a_pull_requests_html_is_formatting() {
    let state = State::fixture();
    let look = state.look(true);
    let _ = pull_request_text(&state, look, "pr/body", corpus::PR_HTML);
}

#[test]
fn each_token_of_a_long_reply_builds_only_the_block_being_written() {
    fn builds_per_token(paragraphs: usize) -> Vec<usize> {
        let mut items = corpus::transcript("streaming");
        let mut body: String = (0..paragraphs).map(|p| format!("Paragraph {p} says a few **plain** words.\n\n")).collect();
        body.push_str("The last one");
        *items.last_mut().expect("a reply") = TranscriptItem::Assistant(body);
        let mut state = State::fixture();
        with_items(&mut state, items, true);
        let mut rt = Runtime::new(state, workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
        rt.poll = spec().poll;
        rt.frame(0.0);
        rt.frame(0.1);
        (0..10)
            .map(|_| {
                rt.state.model.edit_chat(|chat| {
                    if let Some(TranscriptItem::Assistant(body)) = chat.items.last_mut() {
                        body.push_str(" word");
                    }
                });
                let before = BLOCK_BUILDS.get();
                rt.frame(0.06);
                BLOCK_BUILDS.get() - before
            })
            .collect()
    }
    let tall = builds_per_token(40);
    assert_eq!(tall, [1; 10], "the block being written, not the forty before it");
    assert_eq!(builds_per_token(400), tall, "a reply ten times longer builds as much per token");
}

fn drawn_height(source: &'static str) -> f32 {
    let view = |source: &&'static str, _: &mut rune::Cx<&'static str>| {
        let look = crate::test_support::dark_look();
        rune::col().w(600.0).child(rune_kit::Markdown::new(*source).render(&style::markdown_style(look)).key("md"))
    };
    let mut rt = Runtime::new(source, view, (700.0, 900.0), Env::new(true, 2.0));
    rt.set_font_families(crate::theme::typography::SYSTEM_UI, crate::theme::typography::SYSTEM_MONO);
    rt.frame(0.0);
    rt.presented("md").expect("drawn").0[3]
}

#[test]
fn a_file_chip_copies_without_the_room_around_its_code() {
    let mut rt = runtime("kinds", false);
    let drawn = drag(&mut rt, "chat/item/1", "chat/item/1");
    assert!(drawn.contains("\u{202f}\u{202f}src/lib.rs:7"), "{drawn:?}");
    let clipboard = rune::clipboard::memory();
    rt.use_clipboard(&clipboard);
    rt.key(rune::KeyEvent { key: rune::Key::Command('c'), mods: rune::Mods { cmd: true, ..rune::Mods::default() } });
    rt.frame(0.1);
    let copied = clipboard.text().expect("copied");
    assert!(copied.contains("nested, with src/lib.rs:7"), "{copied:?}");
    assert!(!copied.contains('\u{202f}'), "{copied:?}");
}

fn close(a: f32, b: f32) -> bool {
    (a - b).abs() < 0.05
}

#[test]
fn inline_code_and_file_chips_keep_the_chat_line_pitch() {
    let line = style::body(crate::test_support::dark_look()).line_height;
    for one_line in ["plain words", "plain `code` words", "`chip.rs` opens this line", "**bold `code` words**"] {
        assert!(close(drawn_height(one_line), line), "{one_line:?}: {} against {line}", drawn_height(one_line));
    }
    let prose = "The relay now reconnects on its own, so a phone that sleeps through a deploy picks up where it left off; ";
    let with_code = drawn_height(Box::leak(format!("{prose}`session:closed` ends it, and `reconnect()` waits a second.").into_boxed_str()));
    let without = drawn_height(Box::leak(format!("{prose}session:closed ends it, and reconnect() waits a second.").into_boxed_str()));
    assert!(close(with_code, without), "{with_code} against {without}");
}

#[test]
fn table_rows_are_22_points_with_or_without_code() {
    let two = drawn_height("| A | B |\n| - | - |\n| a | b |");
    let row = drawn_height("| A | B |\n| - | - |\n| a | b |\n| c | d |") - two;
    assert!((row - 22.19).abs() < 0.3, "a row is {row}");
    assert!(close(drawn_height("| A `x` | B |\n| - | - |\n| a | b |"), two), "code in the header");
    assert!(close(drawn_height("| A | B |\n| - | - |\n| a `x` | b |"), two), "code in a cell");
}

#[test]
fn list_items_are_a_line_and_two_fifths_of_an_em_apart() {
    let line = style::body(crate::test_support::dark_look()).line_height;
    for list in ["- one\n- two\n- three", "1. one\n2. two\n3. three", "- [ ] one\n- [x] two\n- [ ] three"] {
        let pitch = (drawn_height(list) - line) / 2.0;
        assert!(close(pitch, 25.2), "{list:?}: {pitch}");
    }
}
