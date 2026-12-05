//! Browser panel states for the headless runs, on the fixture's open Chat. No page loads in them: the card draws
//! the stand-in where a native page would lie.

use super::feed;
use super::model::TabPatch;
use crate::app::State;

fn key(s: &State) -> String {
    (*s.open).clone().unwrap_or_default()
}

/// A loaded page in front, a page still loading beside it, and two pages streamed in from other browsers.
pub fn tabs(s: &mut State) {
    s.open_browser();
    let key = key(s);
    s.browser.feeds.insert(key.clone(), feed::fixture());
    let docs = s.browser.tabs.open_tab(&key, "http://localhost:5173/settings", false, false);
    s.browser.tabs.patch(
        &docs,
        TabPatch { title: Some("Settings · Acme".into()), loading: Some(false), history: Some((true, false)), ..TabPatch::default() },
    );
    let loading = s.browser.tabs.open_tab(&key, "http://localhost:3000/", true, true);
    s.browser.tabs.patch(&loading, TabPatch { loading: Some(true), ..TabPatch::default() });
    s.browser.tabs.select(&key, &docs);
}

/// A blank tab offering the Chat's servers and another browser to attach.
pub fn servers(s: &mut State) {
    s.open_browser();
    let key = key(s);
    let mut list = feed::fixture();
    list.targets.clear();
    s.browser.feeds.insert(key, list);
}

/// A page whose server wasn't running.
pub fn error(s: &mut State) {
    s.open_browser();
    let key = key(s);
    let id = s.browser.tabs.open_tab(&key, "http://localhost:3000/", false, false);
    let error = "Nothing is answering at localhost:3000. Is the server running?".to_owned();
    s.browser.tabs.patch(&id, TabPatch { loading: Some(false), error: Some(Some(error)), ..TabPatch::default() });
}

/// Maximize browser over the Chat.
pub fn expanded(s: &mut State) {
    tabs(s);
    s.browser.expanded = true;
}
