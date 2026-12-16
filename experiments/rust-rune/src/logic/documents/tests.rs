use serde_json::json;

use super::*;

fn doc(url: &str, access: Option<bool>) -> Document {
    Document { connector_id: "notion".into(), url: url.into(), title: String::new(), note: None, access }
}

fn listing(documents: Vec<Document>, inherited: Vec<Document>, connected: bool) -> Listing {
    let connectors = if connected { vec![Connector { id: "notion".into(), name: "Notion".into() }] } else { Vec::new() };
    Listing { documents, inherited, connectors }
}

fn desktop(file: &str) -> Option<String> {
    std::fs::read_to_string(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps/desktop/app/src").join(file)).ok()
}

fn shared(file: &str) -> Option<String> {
    crate::logic::copy::source::shared(file)
}

#[test]
fn a_pasted_link_becomes_its_canonical_url() {
    assert_eq!(notion_document_url("https://www.Notion.so/Spec-1?pvs=4#top").as_deref(), Some("https://notion.so/Spec-1"));
    assert_eq!(notion_document_url("  https://team.notion.site/Plan-9/  ").as_deref(), Some("https://team.notion.site/Plan-9"));
    assert_eq!(notion_document_url("HTTPS://notion.so/a").as_deref(), Some("https://notion.so/a"));
    for refused in
        ["http://notion.so/a", "https://example.com/a", "https://notion.so", "https://notion.so/", "https://a.b.notion.site/x", "spec"]
    {
        assert_eq!(notion_document_url(refused), None, "{refused}");
    }
}

#[test]
fn the_first_notion_link_in_a_text_is_found() {
    assert_eq!(notion_url_in("see https://example.com then https://notion.so/a/ please").as_deref(), Some("https://notion.so/a"));
    assert_eq!(notion_url_in("nothing here"), None);
}

#[test]
fn the_count_joins_the_chats_and_the_links_documents_once_per_url() {
    let both =
        listing(vec![doc("https://notion.so/a", None)], vec![doc("https://notion.so/a", None), doc("https://notion.so/b", None)], true);
    assert_eq!(both.count(), 2);
}

#[test]
fn a_missing_connector_outranks_a_page_the_connector_cannot_open() {
    let page = doc("https://notion.so/a", Some(false));
    assert_eq!(listing(vec![], vec![], false).warning(&page), Some(Warning::NoConnector));
    assert_eq!(listing(vec![], vec![], true).warning(&page), Some(Warning::NoAccess));
    assert_eq!(listing(vec![], vec![], true).warning(&doc("https://notion.so/a", Some(true))), None);
    assert_eq!(listing(vec![], vec![], true).warning(&doc("https://notion.so/a", None)), None);
}

#[test]
fn attaching_is_refused_for_other_services_a_missing_connector_and_the_21st_document_but_not_an_update() {
    assert!(listing(vec![], vec![], true).attach_blocker("https://example.com/x").unwrap().contains("notion.so"));
    assert!(listing(vec![], vec![], false).attach_blocker("https://notion.so/a").unwrap().contains("Connect Notion"));
    let full = listing((0..20).map(|i| doc(&format!("https://notion.so/p-{i}"), None)).collect(), vec![], true);
    assert!(full.attach_blocker("https://notion.so/new").unwrap().contains("limit"));
    assert_eq!(full.attach_blocker("https://notion.so/p-3"), None);
    assert_eq!(listing(vec![], vec![], true).attach_blocker("https://www.notion.so/Spec-1?pvs=4"), None);
}

#[test]
fn a_listing_decodes_as_the_host_answers() {
    let raw = json!({
        "documents": [{ "connectorId": "notion", "url": "https://notion.so/a", "title": "Spec", "note": "read first", "access": false }],
        "inherited": [{ "connectorId": "notion", "url": "https://notion.so/b", "title": "" }],
        "connectors": [{ "id": "notion", "name": "Notion", "state": "connected" }],
        "limit": 20
    });
    let listing = Listing::decode(&raw);
    assert_eq!(listing.documents[0].label(), "Spec");
    assert_eq!(listing.documents[0].note.as_deref(), Some("read first"));
    assert_eq!(listing.inherited[0].label(), "https://notion.so/b");
    assert_eq!(listing.connectors, vec![Connector { id: "notion".into(), name: "Notion".into() }]);
}

#[test]
fn the_limits_and_copy_are_main_s() {
    if let Some(source) = shared("chat-documents.mjs") {
        assert!(source.contains(&format!("MAX_DOCUMENTS = {MAX_DOCUMENTS}")));
        assert!(source.contains(&format!("MAX_NOTE = {MAX_NOTE}")));
    }
    if let Some(source) = desktop("lib/documents.ts") {
        for copy in [
            "Paste a notion.so or notion.site page or database URL.",
            "Connect Notion first in Settings › Connectors.",
            "A ${MAX_DOCUMENTS}-Document limit applies. Remove one first.",
        ] {
            assert!(source.contains(copy), "{copy}");
        }
    }
    if let Some(source) = desktop("components/documents/DocumentRow.tsx") {
        for copy in [Warning::NoConnector.text(), Warning::NoAccess.text()] {
            assert!(source.contains(copy), "{copy}");
        }
    }
    if let Some(source) = desktop("components/documents/DocumentsDivider.tsx") {
        assert!(source.contains(r#"{ attached: "attached", updated: "updated", detached: "detached" }"#));
        assert!(source.contains("`Document ${VERBS[context.change]}: ${context.title || context.url}`"));
    }
}

#[test]
fn a_divider_names_the_change_and_the_page() {
    assert_eq!(divider_text("attached", "Spec", "https://notion.so/a"), "Document attached: Spec");
    assert_eq!(divider_text("detached", "", "https://notion.so/a"), "Document detached: https://notion.so/a");
    assert_eq!(divider_text("updated", "Plan", "u"), "Document updated: Plan");
}
