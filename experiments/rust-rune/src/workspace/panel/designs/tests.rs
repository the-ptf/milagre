use std::sync::Arc;

use rune::{Env, Key, KeyEvent, Mods, Runtime};
use serde_json::json;

use super::board::{self, View};
use super::canvas::CANVAS_KEY;
use super::model::{self, Comment};
use super::scenes::{INTRO, OPEN_COMMENT, SIGN_IN};
use super::*;
use crate::app::{WINDOW_SIZE, spec};
use crate::data::{Action, FixtureSource};
use crate::workspace;

thread_local! {
    static CLOCK: std::cell::Cell<f64> = const { std::cell::Cell::new(0.0) };
}

fn step(rt: &mut Runtime<State>) {
    let clock = CLOCK.with(|c| {
        c.set(c.get() + 0.5);
        c.get()
    });
    rt.update(|s, tx| {
        poll(s, clock, tx);
    });
    rt.frame(clock);
    rt.frame(clock + 0.1);
}

fn runtime(change: impl FnOnce(&mut State)) -> (Runtime<State>, FixtureSource) {
    let source = FixtureSource::new();
    let mut state = State::fixture();
    state.source = Arc::new(source.clone());
    scenes::open(&mut state);
    change(&mut state);
    let mut rt = Runtime::new(state, workspace::view, WINDOW_SIZE, Env::new(true, 2.0));
    rt.poll = spec().poll;
    step(&mut rt);
    (rt, source)
}

fn sent(source: &FixtureSource) -> Vec<String> {
    let actions = source.recorder().actions().into_iter();
    actions.filter_map(|a| if let Action::Send { message, .. } = a { Some(message.body.to_string()) } else { None }).collect()
}

fn rect(rt: &Runtime<State>, key: &str) -> [f32; 4] {
    rt.presented(key).unwrap_or_else(|| panic!("{key} is not drawn")).0
}

fn hover(rt: &mut Runtime<State>, key: &str) {
    let (x, y) = rt.find(key).unwrap_or_else(|| panic!("{key} is not drawn"));
    rt.pointer_move(x, y);
    step(rt);
}

fn click(rt: &mut Runtime<State>, key: &str) {
    let (x, y) = rt.find(key).unwrap_or_else(|| panic!("{key} is not drawn"));
    rt.pointer_move(x, y);
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    step(rt);
}

fn key(rt: &mut Runtime<State>, key: Key) {
    rt.key(KeyEvent { key, mods: Mods::default() });
    step(rt);
}

fn frame(id: &str) -> String {
    format!("designs/frame/{id}")
}

fn design(id: &str, group: Option<&str>, w: f64, h: f64) -> model::Summary {
    model::Summary::from_json(&json!({ "id": id, "title": id, "version": 1, "group": group, "width": w, "height": h })).unwrap()
}

#[test]
fn a_choice_names_the_design_as_main_does() {
    assert_eq!(
        model::choice_message("home-b", "Home, variant B", 3),
        "I chose the design \"Home, variant B\" (home-b, version 3). Continue from this one."
    );
}

#[test]
fn a_reply_names_the_comment_and_what_it_said() {
    let comment = Comment::from_json(&json!({
        "id": "0a1b2c3d", "design": { "id": "home", "version": 2, "title": "Home" }, "text": "Make the \"Log\" button bigger"
    }))
    .unwrap();
    let message = model::reply_message(&comment, "  And darker, please.\nThanks ");
    assert!(message.starts_with(
        "A reply on comment 0a1b2c3d on the design \"Home\" (home, version 2), which said \"Make the Log button bigger\": And darker, please.\nThanks\n\n"
    ));
    assert!(message.contains("artifact_reply_comment"));
}

#[test]
fn a_comment_names_its_spot_area_and_layer() {
    let comment = Comment::from_json(&json!({
        "id": "1234abcd", "design": { "id": "welcome", "version": 2, "title": "Welcome" },
        "x": 0.42, "y": 0.181, "w": 0.2, "h": 0.1, "nodeId": "heading", "text": " Use a larger title "
    }))
    .unwrap();
    let message = model::comment_message(&comment);
    assert!(message.starts_with("A comment on the designs:\n\n1. (comment 1234abcd) On the design \"Welcome\" (welcome, version 2), 42% across and 18% down, 20% wide and 10% tall, layer \"heading\": Use a larger title\n\n"));
    assert!(message.contains("design_apply and expectedVersion"));
    assert!(message.contains("artifact_resolve_comment"));
}

#[test]
fn sent_comments_are_numbered_per_design_without_deleted_ones() {
    let list = Comment::list(&json!([
        { "id": "a", "design": { "id": "home" } },
        { "id": "b", "design": { "id": "home" }, "deletedAt": 3 },
        { "id": "c", "design": { "id": "page" } },
        { "id": "d", "design": { "id": "home" } },
    ]));
    assert_eq!(model::numbers(&list), [("a".into(), 1), ("c".into(), 1), ("d".into(), 2)]);
}

#[test]
fn options_letter_past_z() {
    let labels: Vec<String> = [0, 1, 25, 26, 27, 51, 52].into_iter().map(model::option_label).collect();
    assert_eq!(labels, ["A", "B", "Z", "AA", "AB", "AZ", "BA"]);
}

#[test]
fn rows_keep_each_group_where_it_first_appears() {
    let rows = model::rows(&[
        design("a", Some("One"), 390.0, 844.0),
        design("b", Some("Two"), 390.0, 844.0),
        design("c", Some("One"), 390.0, 844.0),
    ]);
    let shape: Vec<(Option<&str>, Vec<&str>)> =
        rows.iter().map(|r| (r.group.as_deref(), r.designs.iter().map(|d| d.id.as_str()).collect())).collect();
    assert_eq!(shape, [(Some("One"), vec!["a", "c"]), (Some("Two"), vec!["b"])]);
}

#[test]
fn fit_centres_every_frame_inside_the_margins_and_above_the_zoom_bar() {
    let rows = model::rows(&[
        design("a", Some("One"), 390.0, 844.0),
        design("b", Some("One"), 390.0, 844.0),
        design("c", Some("Two"), 1280.0, 800.0),
    ]);
    let size = |id: &str| if id == "c" { (1280.0, 800.0) } else { (390.0, 844.0) };
    let (w, h) = (600.0, 700.0);
    let view = board::fit(&rows, None, w, h, size).unwrap();
    let laid = board::layout(&rows, view.scale, size);
    let mut boxes = laid.frames.iter().map(|f| f.frame).chain(laid.sections.iter().map(|s| s.section));
    let first = boxes.next().unwrap();
    let (mut l, mut t, mut r, mut b) = (first.x, first.y, first.x + first.w, first.y + first.h);
    for x in boxes {
        (l, t, r, b) = (l.min(x.x), t.min(x.y), r.max(x.x + x.w), b.max(x.y + x.h));
    }
    let (left, top) = view.to_screen(l, t);
    let (right, bottom) = view.to_screen(r, b);
    assert!(left >= board::FIT_MARGIN - 0.5 && right <= w - board::FIT_MARGIN + 0.5, "{left}..{right}");
    assert!(
        top >= board::FIT_MARGIN - 0.5 && bottom <= h - board::FIT_BOTTOM + 2.0,
        "{top}..{bottom}: the headers follow the zoom, so the last pass may be a point out"
    );
    assert!(((left + right) / 2.0 - w / 2.0).abs() < 1.0, "centred across");
}

#[test]
fn fit_never_zooms_past_one_hundred_percent() {
    let rows = model::rows(&[design("a", None, 100.0, 100.0)]);
    assert_eq!(board::fit(&rows, None, 2000.0, 2000.0, |_| (100.0, 100.0)).unwrap().scale, 1.0);
}

#[test]
fn zooming_keeps_the_point_under_the_pointer_and_stays_in_bounds() {
    let view = View { x: 40.0, y: 60.0, scale: 0.5 };
    let next = view.zoom_at(2.0, 300.0, 200.0);
    let before = ((300.0 - view.x) / view.scale, (200.0 - view.y) / view.scale);
    let (sx, sy) = next.to_screen(before.0, before.1);
    assert!((sx - 300.0).abs() < 1e-9 && (sy - 200.0).abs() < 1e-9);
    assert_eq!(view.zoom_at(1000.0, 0.0, 0.0).scale, board::MAX_SCALE);
    assert_eq!(view.zoom_at(0.0001, 0.0, 0.0).scale, board::MIN_SCALE);
}

#[test]
fn dots_double_until_twelve_points_apart() {
    assert_eq!(board::dot_step(1.0), 24.0);
    assert_eq!(board::dot_step(0.4), 19.200000000000003);
    assert_eq!(board::dot_step(0.25), 12.0);
    assert_eq!(board::dot_step(0.1), 19.200000000000003);
}

#[test]
fn a_cut_off_json_text_keeps_whole_members_and_items_and_the_container_being_written() {
    let parse = live::parse_partial_json;
    assert_eq!(parse(r#"{"title":"Log"#), Some(json!({})));
    assert_eq!(parse(r#"{"title":"Login","document":{"width":39"#), Some(json!({ "title": "Login", "document": {} })));
    assert_eq!(
        parse(r#"{"title":"Login","document":{"width":390,"nodes":[{"id":"a","type":"text"},{"id":"b""#),
        Some(json!({ "title": "Login", "document": { "width": 390, "nodes": [{ "id": "a", "type": "text" }] } }))
    );
    assert_eq!(parse(r#"{"a":[1,2,3],"b":true,"c":null,"d":"x\"y"}"#), Some(json!({ "a": [1, 2, 3], "b": true, "c": null, "d": "x\"y" })));
    assert_eq!(parse(r#"{"a":tr"#), Some(json!({})));
    assert_eq!(parse("  "), None);
    assert_eq!(parse(r#"{"a":1,"#), Some(json!({ "a": 1 })));
    assert_eq!(parse(r#"{"a":"\u00e9"#), Some(json!({})));
    assert_eq!(parse(r#"{"a" 1}"#), None);
    assert_eq!(parse("{a:1}"), None);
    assert_eq!(parse("[1 2]"), None);
}

fn doc(nodes: serde_json::Value) -> serde_json::Value {
    json!({ "schemaVersion": 1, "width": 390, "height": 844, "nodes": nodes })
}

#[test]
fn a_replay_adds_changed_layers_parent_first_and_ends_on_the_new_version() {
    let before = doc(json!([{ "id": "root", "type": "frame", "width": 390, "height": 844 }]));
    let after = doc(json!([
        { "id": "root", "type": "frame", "width": 390, "height": 844 },
        { "id": "title", "type": "text", "text": "Hi", "width": 200, "height": 30, "parentId": "card" },
        { "id": "card", "type": "frame", "width": 300, "height": 200, "parentId": "root" },
    ]));
    assert_eq!(live::design_changes(&before, &after), (vec!["title".to_owned(), "card".to_owned()], vec![]));
    let steps = live::design_replay(&before, &after, live::MAX_STEPS);
    let changed: Vec<Vec<String>> = steps.iter().map(|s| s.changed.clone()).collect();
    assert_eq!(changed, [vec!["card".to_owned()], vec!["title".to_owned()]]);
    assert_eq!(steps[0].document["nodes"].as_array().unwrap().len(), 2, "the title waits for its card");
    assert!(live::design_replay(&after, &after, live::MAX_STEPS).is_empty());
    assert_eq!(live::step_time(2), live::STEP_MAX);
    assert_eq!(live::step_time(100), live::STEP_MIN);
}

#[test]
fn the_panel_reads_the_chat_s_designs_and_draws_each_with_its_option_letter() {
    let (rt, _) = runtime(|_| {});
    assert_eq!(rt.state.designs.designs().len(), 3);
    for id in [INTRO, SIGN_IN] {
        assert!(rt.presented(&format!("{}/body", frame(id))).is_some(), "{id} is drawn");
    }
    assert!(rt.find("designs/group/Onboarding").is_some());
    let canvas = rect(&rt, CANVAS_KEY);
    let bar = rect(&rt, "designs/zoom-bar");
    assert!((bar[1] + bar[3] - (canvas[1] + canvas[3] - 16.0)).abs() < 0.5, "the zoom bar sits 16 points off the foot");
    assert!(rt.state.designs.docs.keys().any(|(id, _)| id == INTRO), "the shown version is read");
}

#[test]
fn choose_sends_the_choice_and_steps_the_other_option_back() {
    let (mut rt, source) = runtime(|_| {});
    hover(&mut rt, &format!("{}/body", frame(SIGN_IN)));
    click(&mut rt, &format!("{}/choose", frame(SIGN_IN)));
    let messages = sent(&source);
    assert_eq!(messages.len(), 1);
    assert!(messages[0].starts_with("I chose the design \"Sign in\" (onboarding-sign-in, version"), "{}", messages[0]);
    assert_eq!(rt.state.designs.chosen.as_ref().map(|c| c.0.as_str()), Some(SIGN_IN));
    assert!(rt.find(&format!("{}/choose", frame(SIGN_IN))).is_none(), "a chosen design offers no Choose");
}

#[test]
fn delete_asks_first_then_removes_the_design() {
    let (mut rt, _) = runtime(|_| {});
    hover(&mut rt, &format!("{}/body", frame(INTRO)));
    click(&mut rt, &format!("{}/delete", frame(INTRO)));
    assert!(rt.find(&format!("{}/body", frame(INTRO))).is_some(), "nothing goes before the confirm");
    click(&mut rt, &format!("{}/delete-cancel", frame(INTRO)));
    assert!(rt.state.designs.deleting.is_none());
    hover(&mut rt, &format!("{}/body", frame(INTRO)));
    click(&mut rt, &format!("{}/delete", frame(INTRO)));
    click(&mut rt, &format!("{}/delete-confirm", frame(INTRO)));
    assert!(rt.find(&frame(INTRO)).is_none(), "the design is gone");
    for _ in 0..8 {
        step(&mut rt);
    }
    assert!(rt.find(&frame(INTRO)).is_none(), "a later listing doesn't bring it back");
}

#[test]
fn a_pin_in_comment_mode_sends_the_comment_and_lands_on_the_design() {
    let (mut rt, source) = runtime(|_| {});
    click(&mut rt, "designs/tool/comment");
    assert_eq!(rt.state.designs.tool, Tool::Comment);
    click(&mut rt, &format!("{}/body", frame(SIGN_IN)));
    let draft = rt.state.designs.draft.clone().expect("a draft pin");
    assert_eq!(draft.design, SIGN_IN);
    for c in "Bigger".chars() {
        key(&mut rt, Key::Text(c.to_string()));
    }
    key(&mut rt, Key::Enter);
    let messages = sent(&source);
    assert_eq!(messages.len(), 1);
    assert!(messages[0].contains(&format!("(comment {}) On the design \"Sign in\"", draft.id)), "{}", messages[0]);
    assert!(messages[0].contains(": Bigger\n\n"));
    assert!(rt.state.designs.draft.is_none());
    assert!(rt.state.designs.comments.iter().any(|c| c.id == draft.id), "the host keeps it");
    assert!(rt.find(&format!("designs/pin/{}", draft.id)).is_some(), "its pin shows");
}

#[test]
fn a_sent_pin_opens_its_thread_and_a_reply_reaches_the_agent() {
    let (mut rt, source) = runtime(|_| {});
    click(&mut rt, &format!("designs/pin/{OPEN_COMMENT}"));
    assert_eq!(rt.state.designs.open.as_deref(), Some(OPEN_COMMENT));
    assert!(rt.find(&format!("designs/comment/{OPEN_COMMENT}")).is_some());
    click(&mut rt, "designs/comment/reply");
    for c in "Yes".chars() {
        key(&mut rt, Key::Text(c.to_string()));
    }
    key(&mut rt, Key::Enter);
    let messages = sent(&source);
    assert_eq!(messages.len(), 1);
    assert!(messages[0].starts_with(&format!("A reply on comment {OPEN_COMMENT} on the design")), "{}", messages[0]);
    let comment = rt.state.designs.comments.iter().find(|c| c.id == OPEN_COMMENT).unwrap();
    assert_eq!(comment.replies.last().map(|r| r.text.as_str()), Some("Yes"));
    key(&mut rt, Key::Escape);
    assert!(rt.state.designs.open.is_none(), "Escape closes the thread");
}

#[test]
fn the_tool_keys_switch_tools_and_escape_leaves_comment_mode() {
    let (mut rt, _) = runtime(|_| {});
    click(&mut rt, &format!("{}/body", frame(INTRO)));
    rt.update(|_, tx| tx.focus(CANVAS_KEY, false));
    step(&mut rt);
    key(&mut rt, Key::Text("h".into()));
    assert_eq!(rt.state.designs.tool, Tool::Hand);
    key(&mut rt, Key::Text("c".into()));
    assert_eq!(rt.state.designs.tool, Tool::Comment);
    key(&mut rt, Key::Escape);
    assert_eq!(rt.state.designs.tool, Tool::Pointer);
    key(&mut rt, Key::Text("c".into()));
    key(&mut rt, Key::Text("v".into()));
    assert_eq!(rt.state.designs.tool, Tool::Pointer);
}

#[test]
fn zoom_buttons_step_and_fit_returns_to_every_design() {
    let (mut rt, _) = runtime(|_| {});
    let size = canvas::canvas_size(&rt.state);
    let fitted = rt.state.designs.view_in(size.0 as f64, size.1 as f64).scale;
    click(&mut rt, "designs/zoom-in");
    let zoomed = rt.state.designs.view.expect("a set view").scale;
    assert!((zoomed - fitted * board::ZOOM_STEP).abs() < 1e-6);
    click(&mut rt, "designs/zoom");
    assert_eq!(rt.state.designs.view.unwrap().scale, 1.0, "the percentage goes to 100%");
    click(&mut rt, "designs/fit");
    assert!((rt.state.designs.view_in(size.0 as f64, size.1 as f64).scale - fitted).abs() < 1e-6);
}

#[test]
fn the_page_menu_switches_to_a_library_page_and_back() {
    let (mut rt, _) = runtime(|_| {});
    let page = rt.state.designs.library.first().map(|p| p.id.clone()).expect("a library page");
    rt.update(|s, _| s.designs_page(Page::Library(page.clone())));
    step(&mut rt);
    assert!(rt.state.designs.library_open());
    assert!(rt.state.designs.designs().iter().all(|d| d.id.starts_with("library:")));
    assert!(rt.find(&frame(&format!("library:{INTRO}"))).is_some());
    assert!(rt.find(&format!("{}/choose", frame(&format!("library:{INTRO}")))).is_none(), "library designs aren't chosen");
    rt.update(|s, _| s.designs_page(Page::Canvas));
    step(&mut rt);
    assert!(rt.find(&frame(INTRO)).is_some());
}

#[test]
fn a_transcript_card_focuses_its_design() {
    let (mut rt, _) = runtime(|s| s.designs.focus = None);
    rt.update(|s, _| s.designs_focus(SIGN_IN));
    step(&mut rt);
    let canvas = rect(&rt, CANVAS_KEY);
    let body = rect(&rt, &format!("{}/body", frame(SIGN_IN)));
    assert!((body[0] + body[2] / 2.0 - (canvas[0] + canvas[2] / 2.0)).abs() < 1.0, "centred across the canvas");
}

#[test]
fn a_new_version_replays_in_and_settles() {
    let (mut rt, _) = runtime(scenes::replay);
    assert!(rt.state.designs.replay.is_some());
    assert!(rt.find("designs/agent-cursor").is_some(), "the agent's cursor shows");
    for _ in 0..16 {
        step(&mut rt);
    }
    assert!(rt.state.designs.replay.is_none(), "the replay ends");
    assert!(rt.find("designs/agent-cursor").is_none());
}
