use rune::{Key, KeyEvent, TextEdit};
use serde_json::json;

use super::*;
use crate::workspace::chat::transcript::tests::{press, runtime_with};

fn chat_key(rt: &rune::Runtime<State>) -> String {
    rt.state.chat_column.pills.documents.chat.clone()
}

fn type_into(rt: &mut rune::Runtime<State>, key: &str, words: &str) {
    press(rt, key);
    rt.key(KeyEvent::from(Key::Text(words.into())));
    rt.frame(0.016);
}

fn open_list(rt: &mut rune::Runtime<State>) {
    rt.state.documents_open(None, &mut rune::Tx::default());
    rt.invalidate();
    rt.frame(0.016);
}

fn attach(rt: &mut rune::Runtime<State>, source: &crate::data::FixtureSource, url: &str, note: &str) {
    let chat = chat_key(rt);
    let _ = rt.state.settings_call("local", "chat-documents:attach", json!([{ "chatId": chat, "url": url, "note": note }]));
    source.recorder().push_with("chat-documents:changed", json!({ "key": chat, "change": "attached", "url": url }));
    rt.frame(0.016);
    rt.frame(0.016);
}

#[test]
fn the_pill_hides_while_the_chat_has_no_documents() {
    let (rt, _) = runtime_with(|_| {});
    assert!(rt.presented(PILL).is_none(), "no Documents, no pill");
    assert!(rt.state.chat_column.pills.documents.listing.is_some(), "the list was read");
}

#[test]
fn the_pill_counts_the_documents_and_opens_the_list() {
    let (mut rt, source) = runtime_with(|_| {});
    attach(&mut rt, &source, "https://www.notion.so/Journal-sync-plan-0f3a9c1d7e2b4a65", "Read first");
    attach(&mut rt, &source, "https://atlas.notion.site/Release-checklist-5d1b8e0c2f4a4791", "");
    assert!(rt.presented(PILL).is_some(), "the pill shows with Documents");
    let tree = format!("{:?}", rt.accessibility_tree());
    assert!(tree.contains("Documents, 2 attached"), "the pill speaks its count");
    let tasks = rt.presented("pills/tasks").expect("Tasks").0;
    let documents = rt.presented(PILL).expect("Documents").0;
    assert!(documents[0] + documents[2] <= tasks[0] + 0.5, "Documents sits left of Tasks");
    press(&mut rt, PILL);
    assert_eq!(rt.state.chat_column.pills.open, Some(Panel::Documents));
    assert!(rt.presented(PANEL).is_some());
    for row in ["pills/documents/row/0", "pills/documents/row/1"] {
        assert!(rt.presented(row).is_some(), "{row}");
    }
    let tree = format!("{:?}", rt.accessibility_tree());
    assert!(tree.contains("Journal sync plan"), "the title comes off the page");
    assert!(tree.contains("Attach Notion page"));
    assert!(tree.contains("2 of 20 Documents in this Chat."));
}

#[test]
fn attaching_sends_the_link_and_the_note_and_clears_the_form() {
    let (mut rt, source) = runtime_with(|_| {});
    open_list(&mut rt);
    type_into(&mut rt, URL_FIELD, "https://www.notion.so/Spec-1?pvs=4");
    type_into(&mut rt, "pills/documents/new-note", "  when it matters ");
    press(&mut rt, "pills/documents/attach");
    let sent = source.settings_host().calls_of("chat-documents:attach");
    let request = &sent.last().expect("attach sent").args[0];
    assert_eq!(request["url"], "https://notion.so/Spec-1");
    assert_eq!(request["note"], "when it matters");
    assert_eq!(request["chatId"], json!(chat_key(&rt)));
    let docs = &rt.state.chat_column.pills.documents;
    assert!(docs.url.text.is_empty() && docs.note.text.is_empty(), "the form cleared");
    assert_eq!(docs.listing.as_ref().map(|l| l.documents.len()), Some(1));
}

#[test]
fn the_attach_button_waits_for_a_notion_link() {
    let (mut rt, source) = runtime_with(|_| {});
    open_list(&mut rt);
    type_into(&mut rt, URL_FIELD, "https://example.com/x");
    let tree = format!("{:?}", rt.accessibility_tree());
    assert!(tree.contains("Paste a notion.so or notion.site page or database URL."), "the blocker shows");
    rt.state.documents_attach();
    assert!(source.settings_host().calls_of("chat-documents:attach").is_empty(), "nothing is sent for it");
}

#[test]
fn removing_a_document_detaches_it_and_the_pill_goes_with_the_last_one() {
    let (mut rt, source) = runtime_with(|_| {});
    attach(&mut rt, &source, "https://www.notion.so/Spec-1", "");
    press(&mut rt, PILL);
    press(&mut rt, "pills/documents/row/0/remove");
    assert_eq!(
        source.settings_host().calls_of("chat-documents:detach").last().expect("detach sent").args[0]["url"],
        "https://notion.so/Spec-1"
    );
    assert_eq!(rt.state.chat_column.pills.documents.listing.as_ref().map(|l| l.documents.len()), Some(0));
    press(&mut rt, PILL);
    assert!(rt.presented(PILL).is_none(), "the pill hides once its list is closed and empty");
}

#[test]
fn a_note_saves_when_it_leaves_the_field_changed() {
    let (mut rt, source) = runtime_with(|_| {});
    attach(&mut rt, &source, "https://www.notion.so/Spec-1", "old");
    open_list(&mut rt);
    rt.state.chat_column.pills.documents.notes.get_mut("https://notion.so/Spec-1").expect("a note field").edit =
        TextEdit::new(" new note ");
    rt.state.documents_set_note("https://notion.so/Spec-1");
    let sent = source.settings_host().calls_of("chat-documents:set-note");
    assert_eq!(sent.last().expect("set-note sent").args[0]["note"], "new note");
    let note = rt.state.chat_column.pills.documents.notes.get("https://notion.so/Spec-1").expect("kept");
    assert_eq!(note.edit.text, "new note");
    rt.state.documents_set_note("https://notion.so/Spec-1");
    assert_eq!(source.settings_host().calls_of("chat-documents:set-note").len(), 1, "an unchanged note sends nothing");
}

#[test]
fn a_pasted_notion_link_is_offered_and_attached() {
    let (mut rt, source) = runtime_with(|_| {});
    press(&mut rt, "composer/input");
    rt.paste("no link here");
    rt.frame(0.016);
    assert!(rt.state.chat_column.pills.documents.offer.is_none());
    rt.paste("see https://www.notion.so/Billing-9a7c3e5b1d2f4086?x=1 please");
    rt.frame(0.016);
    assert!(rt.presented(offer::OFFER).is_some(), "the offer shows");
    let tree = format!("{:?}", rt.accessibility_tree());
    assert!(tree.contains("Notion page pasted: https://notion.so/Billing-9a7c3e5b1d2f4086"), "{tree}");
    press(&mut rt, offer::ATTACH);
    assert!(rt.presented(offer::OFFER).is_none(), "attached, the offer goes");
    assert_eq!(source.settings_host().calls_of("chat-documents:attach")[0].args[0]["url"], "https://notion.so/Billing-9a7c3e5b1d2f4086");
    assert!(rt.presented(PILL).is_some(), "and the pill shows");
}

#[test]
fn dismissing_the_offer_attaches_nothing() {
    let (mut rt, source) = runtime_with(|_| {});
    rt.state.documents_saw_paste("https://notion.so/Billing");
    rt.invalidate();
    rt.frame(0.016);
    press(&mut rt, offer::DISMISS);
    assert!(rt.presented(offer::OFFER).is_none());
    assert!(source.settings_host().calls_of("chat-documents:attach").is_empty());
}

#[test]
fn an_open_chat_takes_documents() {
    let (rt, _) = runtime_with(|_| {});
    assert!(!read_only(&rt.state), "an open Chat takes them");
}

#[test]
fn the_palette_opens_the_list() {
    let (mut rt, _) = runtime_with(|_| {});
    let mut tx = rune::Tx::default();
    rt.state.documents_open(Some("https://notion.so/Plan"), &mut tx);
    rt.invalidate();
    rt.frame(0.016);
    assert_eq!(rt.state.chat_column.pills.open, Some(Panel::Documents));
    assert_eq!(rt.state.chat_column.pills.documents.url.text, "https://notion.so/Plan");
    assert!(rt.presented(PILL).is_some(), "an open list keeps its pill, empty");
}

#[test]
fn closing_an_empty_list_gives_focus_back_to_the_prompt() {
    let (mut rt, _) = runtime_with(|_| {});
    rt.on_key = crate::app::spec().on_key;
    open_list(&mut rt);
    assert!(rt.presented(PANEL).is_some());
    rt.key(KeyEvent::from(Key::Escape));
    rt.frame(0.016);
    rt.frame(0.016);
    assert!(rt.presented(PANEL).is_none());
    let input = crate::workspace::chat::composer::INPUT;
    assert!(rt.elements().into_iter().any(|e| e.key.as_deref() == Some(input) && e.focused), "the prompt has focus");
}
