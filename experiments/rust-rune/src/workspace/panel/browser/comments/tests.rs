use std::sync::Arc;

use base64::Engine;
use rune::Runtime;
use serde_json::{Value, json};

use super::scripts::{self, Palette};
use super::*;
use crate::data::{Action, FixtureSource};
use crate::logic::page_comments::Rect;
use crate::platform::webview::{PageCommand, PageEvent, Recorder};
use crate::workspace::panel::browser::tests::{docked_on, step};

const URL: &str = "http://localhost:5173/checkout";

/// A Browser panel on a loaded page that draws, with the fixture's Chat open.
fn page() -> (Runtime<State>, FixtureSource, String) {
    let source = FixtureSource::new();
    let mut state = State::fixture();
    state.source = Arc::new(source.clone());
    let mut rt = docked_on(state, |_| {});
    webview::recorded(|recorder: &mut Recorder| recorder.drawn = true);
    rt.update(|s, _| s.open_in_browser_panel(URL));
    step(&mut rt);
    let tab = rt.state.browser_tab().unwrap().id.clone();
    event(PageEvent::State { id: tab.clone(), url: URL.into(), loading: false, back: false, forward: false });
    step(&mut rt);
    drop(taken());
    (rt, source, tab)
}

fn event(event: PageEvent) {
    webview::recorded(|recorder| recorder.events.push(event));
}

fn taken() -> Vec<(String, PageCommand)> {
    webview::recorded(|recorder| std::mem::take(&mut recorder.commands)).unwrap()
}

/// One DevTools message the window sent: its token, the method and the expression or parameters.
#[derive(Debug)]
struct Sent {
    token: u64,
    method: String,
    params: Value,
}

impl Sent {
    fn script(&self) -> &str {
        self.params["expression"].as_str().unwrap_or_default()
    }
}

fn messages(commands: &[(String, PageCommand)]) -> Vec<Sent> {
    commands
        .iter()
        .filter_map(|(_, command)| match command {
            PageCommand::Cdp { token, method, params } => {
                Some(Sent { token: *token, method: method.clone(), params: serde_json::from_str(params).unwrap() })
            }
            _ => None,
        })
        .collect()
}

fn running(commands: &[(String, PageCommand)], needle: &str) -> Option<Sent> {
    messages(commands).into_iter().find(|sent| sent.script().contains(needle))
}

fn answer(rt: &mut Runtime<State>, tab: &str, token: u64, value: Value) -> Vec<(String, PageCommand)> {
    let result = json!({ "result": { "type": "object", "value": value } }).to_string();
    event(PageEvent::Cdp { id: tab.to_owned(), token, result: Ok(result) });
    step(rt);
    taken()
}

fn chat(rt: &Runtime<State>) -> state::Chat {
    rt.state.browser.comments.store.chat(rt.state.open.as_deref().unwrap_or_default())
}

fn element() -> Value {
    json!({
        "selector": "button.pay", "tag": "button", "label": "Button \"Pay now\"", "html": "<button class=\"pay\">Pay now</button>",
        "styles": { "display": "inline-flex" }, "box": { "x": 120, "y": 240, "width": 180, "height": 44 },
        "viewport": { "width": 440, "height": 640 }, "point": { "x": 0.5, "y": 0.5 },
    })
}

fn screenshot() -> String {
    let image = image::RgbaImage::from_pixel(880, 1280, image::Rgba([240, 240, 240, 255]));
    let mut png = std::io::Cursor::new(Vec::new());
    image.write_to(&mut png, image::ImageFormat::Png).unwrap();
    json!({ "data": base64::engine::general_purpose::STANDARD.encode(png.into_inner()) }).to_string()
}

fn toggle(rt: &mut Runtime<State>) -> Vec<(String, PageCommand)> {
    let (x, y) = rt.find("browser/comment").expect("the Comment toggle is drawn");
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    step(rt);
    taken()
}

/// Pins a comment on the page and has it written: the picker answers, the capture comes back, the card is kept.
fn pinned(rt: &mut Runtime<State>, tab: &str, text: &str) -> Vec<(String, PageCommand)> {
    let commands = toggle(rt);
    let pick = running(&commands, "milagre-pick").expect("the picker runs").token;
    let hide = answer(rt, tab, pick, element());
    let hidden = running(&hide, "requestAnimationFrame").expect("the pins step aside for the capture").token;
    let shot = answer_raw(rt, tab, hidden, json!({ "result": { "type": "boolean", "value": true } }).to_string());
    let capture = messages(&shot).into_iter().find(|sent| sent.method == "Page.captureScreenshot").expect("the page is captured");
    let placed = answer_raw(rt, tab, capture.token, screenshot());
    let card = running(&placed, "milagre-card").expect("the new comment opens its card");
    answer(rt, tab, card.token, json!({ "id": chat(rt).open.unwrap(), "action": "keep", "text": text }))
}

fn answer_raw(rt: &mut Runtime<State>, tab: &str, token: u64, result: String) -> Vec<(String, PageCommand)> {
    event(PageEvent::Cdp { id: tab.to_owned(), token, result: Ok(result) });
    step(rt);
    taken()
}

#[test]
fn the_toggle_needs_a_page_that_draws() {
    let source = FixtureSource::new();
    let mut state = State::fixture();
    state.source = Arc::new(source);
    let mut rt = docked_on(state, |_| {});
    rt.update(|s, _| s.open_in_browser_panel(URL));
    step(&mut rt);
    let key = rt.state.open.as_deref().unwrap_or_default().to_owned();
    let (x, y) = rt.find("browser/comment").unwrap();
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    step(&mut rt);
    assert!(!rt.state.browser.comments.store.chat(&key).commenting, "a stand-in page can't be pinned on");
    assert!(messages(&taken()).is_empty());
}

#[test]
fn pinning_runs_the_picker_and_the_box_drawing_in_the_page_and_stopping_cancels_them() {
    let (mut rt, _, tab) = page();
    let commands = toggle(&mut rt);
    assert!(chat(&rt).commenting);
    assert!(running(&commands, "milagre-pick").is_some() && running(&commands, "milagre-area").is_some());
    assert!(commands.contains(&(tab.clone(), PageCommand::Focus)), "the page takes the keyboard to hear Escape");
    let off = toggle(&mut rt);
    assert!(!chat(&rt).commenting);
    assert!(running(&off, "__milagrePick?.cancel()").is_some() && running(&off, "__milagreArea?.cancel()").is_some());
    let label = rt.accessibility_tree();
    assert!(format!("{label:?}").contains("Comment on the page"));
}

#[test]
fn escape_in_the_picker_stops_pinning() {
    let (mut rt, _, tab) = page();
    let commands = toggle(&mut rt);
    let pick = running(&commands, "milagre-pick").unwrap().token;
    answer(&mut rt, &tab, pick, Value::Null);
    assert!(!chat(&rt).commenting);
}

#[test]
fn a_picked_element_is_captured_then_opens_its_card_and_a_kept_draft_counts_on_send() {
    let (mut rt, _, tab) = page();
    let after = pinned(&mut rt, &tab, "Make this green.");
    let comments = chat(&rt);
    assert_eq!(comments.pending.len(), 1);
    assert_eq!(comments.pending[0].text, "Make this green.");
    assert_eq!(comments.pending[0].element.selector, "button.pay");
    assert!(comments.pending[0].shot.as_ref().is_some_and(|png| png.starts_with(b"\x89PNG")), "the part of the page is kept");
    assert_eq!(comments.open, None, "keeping closes the card");
    assert!(running(&after, "__milagreCard?.cancel()").is_none());
    assert!(running(&after, "milagre-pick").is_some(), "pinning goes on for the next comment");
    assert!(rt.find("browser/send-comments").is_some(), "the Send button shows with the draft");
}

#[test]
fn a_box_drawn_in_the_page_is_described_then_captured_around_the_box() {
    let (mut rt, _, tab) = page();
    let commands = toggle(&mut rt);
    let area = running(&commands, "milagre-area").unwrap().token;
    let described = answer(&mut rt, &tab, area, json!({ "x": 0.1, "y": 0.2, "width": 0.3, "height": 0.1 }));
    let describe = running(&described, "value.area =").expect("the box is described").token;
    assert!(running(&described, "__milagrePick?.cancel()").is_some(), "the picker ends with the box");
    let mut inside = element();
    inside["area"] = json!({ "x": 44, "y": 128, "width": 132, "height": 64 });
    let hide = answer(&mut rt, &tab, describe, inside);
    assert!(running(&hide, "requestAnimationFrame").is_some());
}

#[test]
fn sending_puts_the_drafts_in_one_message_with_their_captures_and_the_host_keeps_them() {
    let (mut rt, source, tab) = page();
    pinned(&mut rt, &tab, "Make this green.");
    let (x, y) = rt.find("browser/send-comments").unwrap();
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    step(&mut rt);
    let sent: Vec<_> = source
        .recorder()
        .actions()
        .into_iter()
        .filter_map(|action| if let Action::Send { message, .. } = action { Some(message) } else { None })
        .collect();
    assert_eq!(sent.len(), 1);
    assert!(sent[0].body.starts_with("A comment on the page"), "{}", sent[0].body);
    assert!(sent[0].body.contains("Comment: Make this green."));
    assert!(sent[0].body.contains("Each comment's screenshot is attached, in order."));
    assert_eq!(sent[0].images.len(), 1);
    assert!(sent[0].images[0].name.starts_with("page-comment-") && sent[0].images[0].name.ends_with(".png"));
    let added = source.settings_host().calls_of("browser-comments:add");
    assert_eq!(added.len(), 1);
    assert_eq!(added[0].args[0]["comments"][0]["text"], "Make this green.");
    assert_eq!(added[0].args[0]["comments"][0]["element"]["selector"], "button.pay");
    let comments = chat(&rt);
    assert!(comments.pending.is_empty() && !comments.commenting);
    assert_eq!(comments.sent.len(), 1);
    assert!(!rt.state.browser.comments.sending && !rt.state.browser.comments.failed);
    assert!(rt.find("browser/send-comments").is_none());
}

#[test]
fn a_draft_still_in_the_card_is_handed_over_before_it_sends() {
    let (mut rt, source, tab) = page();
    let commands = toggle(&mut rt);
    let pick = running(&commands, "milagre-pick").unwrap().token;
    let hide = answer(&mut rt, &tab, pick, element());
    let hidden = running(&hide, "requestAnimationFrame").unwrap().token;
    let shot = answer_raw(&mut rt, &tab, hidden, json!({ "result": { "type": "boolean", "value": true } }).to_string());
    let capture = messages(&shot).into_iter().find(|sent| sent.method == "Page.captureScreenshot").unwrap();
    let placed = answer_raw(&mut rt, &tab, capture.token, screenshot());
    let card = running(&placed, "milagre-card").unwrap().token;
    let open = chat(&rt).open.unwrap();
    rt.update(|s, _| s.browser.comments.store.edit(s.open.as_deref().unwrap_or_default(), &open, "typed in the card"));
    rt.update(|s, _| s.comments_send());
    step(&mut rt);
    let asked = taken();
    assert!(running(&asked, "__milagreCard?.submit(\"send\")").is_some(), "the card is asked to finish");
    assert!(source.settings_host().calls_of("browser-comments:add").is_empty(), "nothing goes before the card answers");
    answer(&mut rt, &tab, card, json!({ "id": open, "action": "send", "text": "typed in the card" }));
    assert_eq!(source.settings_host().calls_of("browser-comments:add").len(), 1);
}

#[test]
fn a_page_that_loads_again_loses_what_ran_in_it_and_gets_it_back() {
    let (mut rt, _, tab) = page();
    toggle(&mut rt);
    event(PageEvent::State { id: tab.clone(), url: URL.into(), loading: true, back: false, forward: false });
    step(&mut rt);
    let leaving = taken();
    assert!(running(&leaving, "__milagrePick?.cancel()").is_some());
    event(PageEvent::State { id: tab.clone(), url: URL.into(), loading: false, back: false, forward: false });
    step(&mut rt);
    assert!(running(&taken(), "milagre-pick").is_some(), "the picker runs again once the page is loaded");
}

#[test]
fn a_comment_the_host_holds_is_a_pin_and_pressing_it_opens_its_card() {
    let (mut rt, _, tab) = page();
    let key = rt.state.open.as_deref().unwrap_or_default().to_owned();
    rt.update(|s, _| {
        s.browser.comments.store.set_sent(
            &key,
            Saved::list(&json!([
                { "id": "0a1b2c3d", "url": "http://localhost:5173/checkout?step=2", "title": "Checkout", "label": "h1", "selector": "h1",
                  "text": "Bigger", "createdAt": 1, "point": { "x": 0.2, "y": 0.4 } },
                { "id": "4e5f6a7b", "url": "http://localhost:5173/other", "title": "Other", "label": "h2", "selector": "h2", "text": "Elsewhere", "createdAt": 1 },
            ])),
        );
    });
    step(&mut rt);
    let commands = taken();
    let pins = running(&commands, "milagre-pins").expect("the pins go in the page");
    assert!(pins.script().contains("\"selector\":\"h1\"") && !pins.script().contains("\"selector\":\"h2\""), "only this page's pins");
    let tap = running(&commands, "__milagrePinWait = resolve").expect("a press on a pin is waited for");
    let opened = answer(&mut rt, &tab, tap.token, json!("0a1b2c3d"));
    assert_eq!(chat(&rt).open.as_deref(), Some("0a1b2c3d"));
    let card = running(&opened, "milagre-card").expect("the sent comment opens");
    assert!(card.script().contains("\"sent\":true") && card.script().contains("Bigger"));
    answer(&mut rt, &tab, card.token, json!({ "id": "0a1b2c3d", "action": "close", "text": "Bigger" }));
    assert_eq!(chat(&rt).open, None);
}

#[test]
fn resolved_comments_show_only_when_asked_for() {
    let (mut rt, _, _) = page();
    let key = rt.state.open.as_deref().unwrap_or_default().to_owned();
    rt.update(|s, _| {
        s.browser.comments.store.set_sent(
            &key,
            Saved::list(
                &json!([{ "id": "0a1b2c3d", "url": URL, "title": "C", "label": "h1", "selector": "h1", "text": "Bigger", "createdAt": 1,
                "resolved": { "note": "Done", "at": 2 } }]),
            ),
        );
    });
    step(&mut rt);
    drop(taken());
    let chat_now = chat(&rt);
    assert!(state::pins(&chat_now, URL).is_empty());
    rt.update(|s, _| s.comments_show_resolved(true));
    step(&mut rt);
    let shown = state::pins(&chat(&rt), URL);
    assert_eq!(shown.len(), 1);
    assert_eq!(shown[0].note.as_deref(), Some("Done"));
    assert!(running(&taken(), "Done").is_some(), "the pin carries how it was resolved");
}

#[test]
fn the_host_s_comments_are_read_when_the_panel_opens() {
    let (rt, source, _) = page();
    let listed = source.settings_host().calls_of("browser-comments:list");
    assert!(!listed.is_empty());
    assert!(listed[0].args[0]["chatId"].as_str().is_some());
    drop(rt);
}

#[test]
fn the_scripts_are_main_s_with_the_theme_s_colours() {
    let palette = Palette::of(crate::theme::Theme::dark());
    let pick = scripts::pick(&palette);
    assert!(pick.contains(&palette.orange) && !pick.contains("__ACCENT__"));
    assert!(!scripts::area(&palette).contains("__COLOR__"));
    let describe = scripts::describe_area(Rect { x: 0.1, y: 0.2, width: 0.3, height: 0.4 });
    assert!(
        describe.contains("const left = 0.1 * innerWidth, top = 0.2 * innerHeight;")
            && !describe.contains("__X__")
            && !describe.contains("__H__")
    );
    let pins = scripts::pins(&[], &palette);
    assert!(pins.contains("const pins = [];") && !pins.contains("__GREEN__") && !pins.contains("__ON_INK__"));
}

#[test]
fn the_send_button_says_how_many_go() {
    assert_eq!(send_label(false, 1), "Send your comment to the agent");
    assert_eq!(send_label(false, 3), "Send 3 comments to the agent");
    assert_eq!(send_label(false, 60), "Send the first 50 of 60 comments to the agent. Send again for the rest.");
    assert_eq!(send_label(true, 3), "Didn't send. Try again");
    assert_eq!(toggle_label(false), "Comment on the page");
    assert_eq!(toggle_label(true), "Stop commenting");
}
