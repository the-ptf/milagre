//! Page comments for the headless runs: the toolbar with the Comment toggle armed and drafts waiting to be sent, on
//! the fixture's open Chat. The picker, the pins and the card live in the page, which no headless run loads.

use crate::app::State;
use crate::logic::page_comments::{PageElement, Pending, Rect, Resolved, Saved};
use crate::platform::webview;
use crate::workspace::panel::browser::model::TabPatch;
use crate::workspace::tabs::set::Tab;

fn element(selector: &str, label: &str, point: (f64, f64)) -> PageElement {
    PageElement {
        selector: selector.into(),
        tag: "button".into(),
        label: label.into(),
        bounds: Rect { x: 120.0, y: 240.0, width: 180.0, height: 44.0 },
        viewport: (440.0, 640.0),
        point: Some(point),
        ..PageElement::default()
    }
}

fn pending(id: &str, text: &str, element: PageElement) -> Pending {
    Pending { id: id.into(), url: URL.into(), title: "Checkout · Acme".into(), element, text: text.into(), shot: None }
}

const URL: &str = "http://localhost:5173/checkout";

/// A page that draws, the Comment toggle armed, two drafts written and a comment the agent already resolved.
pub fn drafts(s: &mut State) {
    webview::recorded(|recorder| recorder.drawn = true);
    s.open_browser();
    let key = (*s.open).clone().unwrap_or_default();
    let id = s.browser.tabs.open_tab(&key, URL, false, false);
    s.browser.tabs.patch(
        &id,
        TabPatch { title: Some("Checkout · Acme".into()), loading: Some(false), history: Some((true, false)), ..TabPatch::default() },
    );
    let comments = &mut s.browser.comments.store;
    comments.set_sent(
        &key,
        vec![Saved {
            id: "0a1b2c3d".into(),
            url: URL.into(),
            title: "Checkout · Acme".into(),
            label: "Button \"Pay now\"".into(),
            selector: "button.pay".into(),
            text: "Make this green.".into(),
            created_at: 1,
            resolved: Some(Resolved { note: "Used the brand green".into(), at: 2 }),
            ..Saved::default()
        }],
    );
    comments.add_pending(&key, pending("11112222", "Full width on mobile.", element("button.pay", "Button \"Pay now\"", (0.5, 0.5))));
    comments.add_pending(&key, pending("33334444", "Sentence case.", element("h1", "Heading \"Checkout\"", (0.2, 0.5))));
    comments.set_commenting(&key, true);
    crate::workspace::tabs::sync::update(s, 0.0);
    let front = s.tabs.shown().and_then(|set| set.tabs.iter().find(|tab| matches!(tab.tab, Tab::Browser { .. }))).map(|tab| tab.id());
    if let Some(front) = front {
        s.tabs_select(&front);
        crate::workspace::tabs::sync::update(s, 0.0);
    }
}

/// The Comment toggle's menu open.
pub fn options(s: &mut State) {
    drafts(s);
    s.surfaces.open_at("browser/comment-options", 400.0, 60.0);
}
