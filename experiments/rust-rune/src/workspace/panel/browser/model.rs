//! Each Chat's tabs, as `lib/browser-panel.ts` keeps them: open or not, the pages and the one in front, saved under
//! `milagre.browserPanel` for the last 40 Chats. Closed pages can be reopened, ten per Chat, as Chrome's ⌘⇧T does.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;

use serde_json::{Value, json};

use super::address::BLANK;

/// The `localStorage` key main saves the panels under.
pub const STORAGE_KEY: &str = "milagre.browserPanel";
const REMEMBERED_CHATS: usize = 40;
const REOPENABLE_TABS: usize = 10;

/// One page of a Chat's Browser panel (`BrowserTab`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct BrowserTab {
    pub id: String,
    pub url: String,
    pub title: String,
    pub loading: bool,
    pub can_go_back: bool,
    pub can_go_forward: bool,
    pub error: Option<String>,
}

impl BrowserTab {
    fn new(id: String, url: &str) -> BrowserTab {
        BrowserTab { id, url: url.to_owned(), loading: url != BLANK, ..BrowserTab::default() }
    }

    pub fn blank(&self) -> bool {
        self.url == BLANK
    }

    /// Whether a page draws: not the blank page and not one that failed.
    pub fn live(&self) -> bool {
        !self.blank() && self.error.is_none()
    }
}

/// What the page reported, patched onto its tab (`patchBrowserTab`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct TabPatch {
    pub url: Option<String>,
    pub title: Option<String>,
    pub loading: Option<bool>,
    pub history: Option<(bool, bool)>,
    pub error: Option<Option<String>>,
}

/// A Chat's panel (`ChatBrowser`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ChatBrowser {
    pub open: bool,
    pub tabs: Vec<BrowserTab>,
    pub active: Option<String>,
}

impl ChatBrowser {
    pub fn active_tab(&self) -> Option<&BrowserTab> {
        self.tabs.iter().find(|tab| Some(&tab.id) == self.active.as_ref())
    }
}

static EMPTY: ChatBrowser = ChatBrowser { open: false, tabs: Vec::new(), active: None };

/// Every Chat's panel, the pages to load once their view exists, and where they are saved.
#[derive(Clone, Debug, Default)]
pub struct Browsers {
    chats: Vec<(String, ChatBrowser)>,
    closed: HashMap<String, Vec<String>>,
    dismissed: HashMap<String, HashSet<String>>,
    /// Addresses typed or opened for a tab, waiting for its page to load them (`navigations`).
    navigations: HashMap<String, String>,
    /// Tabs the agent opened (`browser_open`).
    agent_pages: HashSet<String>,
    next_id: u64,
    store: Option<PathBuf>,
    dirty: bool,
}

impl Browsers {
    /// The panels saved in `store` (a JSON object of `localStorage` keys), or none kept.
    pub fn load(store: Option<PathBuf>) -> Browsers {
        let saved = store
            .as_ref()
            .and_then(|path| std::fs::read(path).ok())
            .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
            .and_then(|value| value.get(STORAGE_KEY).and_then(Value::as_str).map(str::to_owned))
            .unwrap_or_default();
        let mut browsers = Browsers::from_saved(&saved);
        browsers.store = store;
        browsers
    }

    /// The panels in main's saved form: `[[chat, {open, active, tabs: [{id, url, title}]}], …]`.
    pub fn from_saved(text: &str) -> Browsers {
        let mut browsers = Browsers::default();
        let Ok(Value::Array(saved)) = serde_json::from_str::<Value>(text) else { return browsers };
        for entry in saved {
            let (Some(chat), Some(value)) = (entry.get(0).and_then(Value::as_str), entry.get(1)) else { continue };
            let tabs: Vec<BrowserTab> = value
                .get("tabs")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(|tab| {
                    let id = tab.get("id")?.as_str()?;
                    let url = tab.get("url")?.as_str()?;
                    let title = tab.get("title").and_then(Value::as_str).unwrap_or_default();
                    Some(BrowserTab { id: id.to_owned(), url: url.to_owned(), title: title.to_owned(), ..BrowserTab::default() })
                })
                .collect();
            let Some(first) = tabs.first() else { continue };
            let wanted = value.get("active").and_then(Value::as_str);
            let active = wanted.filter(|id| tabs.iter().any(|tab| tab.id == *id)).unwrap_or(&first.id).to_owned();
            let open = value.get("open").and_then(Value::as_bool) == Some(true);
            browsers.chats.push((chat.to_owned(), ChatBrowser { open, tabs, active: Some(active) }));
        }
        browsers
    }

    /// The saved form of the last 40 Chats with tabs.
    pub fn to_saved(&self) -> String {
        let kept: Vec<_> = self.chats.iter().filter(|(_, chat)| !chat.tabs.is_empty()).collect();
        let kept = &kept[kept.len().saturating_sub(REMEMBERED_CHATS)..];
        let list: Vec<Value> = kept
            .iter()
            .map(|(key, chat)| {
                let tabs: Vec<Value> = chat.tabs.iter().map(|tab| json!({ "id": tab.id, "url": tab.url, "title": tab.title })).collect();
                json!([key, { "open": chat.open, "active": chat.active, "tabs": tabs }])
            })
            .collect();
        Value::Array(list).to_string()
    }

    /// Writes the panels when they changed since the last save.
    pub fn save(&mut self) {
        if !std::mem::take(&mut self.dirty) {
            return;
        }
        let Some(path) = &self.store else { return };
        let mut map = std::fs::read(path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
            .filter(Value::is_object)
            .unwrap_or_else(|| json!({}));
        map[STORAGE_KEY] = Value::String(self.to_saved());
        let _ = crate::platform::write_json(path, &map);
    }

    pub fn chat(&self, key: &str) -> &ChatBrowser {
        self.chats.iter().find(|(chat, _)| chat == key).map(|(_, chat)| chat).unwrap_or(&EMPTY)
    }

    /// Every Chat's panel, least recently changed first.
    pub fn all(&self) -> impl Iterator<Item = (&str, &ChatBrowser)> {
        self.chats.iter().map(|(key, chat)| (key.as_str(), chat))
    }

    fn fresh_id(&mut self) -> String {
        loop {
            self.next_id += 1;
            let id = format!("tab-{}", self.next_id);
            if !self.chats.iter().any(|(_, chat)| chat.tabs.iter().any(|tab| tab.id == id)) {
                return id;
            }
        }
    }

    fn update(&mut self, key: &str, change: impl FnOnce(&mut Browsers, ChatBrowser) -> ChatBrowser) {
        let before = self.chat(key).clone();
        let after = change(self, before.clone());
        if after == before {
            return;
        }
        self.chats.retain(|(chat, _)| chat != key);
        self.chats.push((key.to_owned(), after));
        self.dirty = true;
    }

    /// Opens or hides a Chat's panel; opening one with no tabs gives it a blank one (`setBrowserOpen`).
    pub fn set_open(&mut self, key: &str, open: bool) {
        self.update(key, |b, mut chat| {
            if chat.open == open {
                return chat;
            }
            if open && chat.tabs.is_empty() {
                let tab = BrowserTab::new(b.fresh_id(), BLANK);
                chat.active = Some(tab.id.clone());
                chat.tabs = vec![tab];
            }
            chat.open = open;
            chat
        });
    }

    /// Opens the panel as it is, with no blank tab (`showBrowserPanel`).
    pub fn show(&mut self, key: &str) {
        self.update(key, |_, chat| ChatBrowser { open: true, ..chat });
    }

    /// Shows `url` in a tab: the tab already on it, the blank tab in front, or a new one; `background` keeps the
    /// front tab (`openBrowserTab`). Returns the tab's id.
    pub fn open_tab(&mut self, key: &str, url: &str, background: bool, agent: bool) -> String {
        let mut id = String::new();
        self.update(key, |b, mut chat| {
            chat.open = true;
            if let Some(same) = chat.tabs.iter().find(|tab| tab.url == url) {
                id = same.id.clone();
                if !background {
                    chat.active = Some(id.clone());
                }
                return chat;
            }
            if !background && let Some(front) = chat.tabs.iter_mut().find(|tab| Some(&tab.id) == chat.active.as_ref() && tab.blank()) {
                id = front.id.clone();
                b.navigations.insert(id.clone(), url.to_owned());
                front.url = url.to_owned();
                front.loading = true;
                front.error = None;
                return chat;
            }
            let tab = BrowserTab::new(b.fresh_id(), url);
            id = tab.id.clone();
            if !(background && chat.active.is_some()) {
                chat.active = Some(id.clone());
            }
            chat.tabs.push(tab);
            chat
        });
        if agent && !id.is_empty() {
            self.agent_pages.insert(id.clone());
        }
        id
    }

    /// Whether the agent opened the tab.
    pub fn opened_by_agent(&self, id: &str) -> bool {
        self.agent_pages.contains(id)
    }

    /// The New page button (`addBlankTab`).
    pub fn add_blank(&mut self, key: &str) -> String {
        let id = self.fresh_id();
        let tab = BrowserTab::new(id.clone(), BLANK);
        self.update(key, |_, mut chat| {
            chat.open = true;
            chat.active = Some(tab.id.clone());
            chat.tabs.push(tab);
            chat
        });
        id
    }

    pub fn select(&mut self, key: &str, id: &str) {
        self.update(key, |_, mut chat| {
            if chat.tabs.iter().any(|tab| tab.id == id) {
                chat.active = Some(id.to_owned());
            }
            chat
        });
    }

    /// Closes a tab, remembering its page; the last one closes the panel (`closeBrowserTab`).
    pub fn close_tab(&mut self, key: &str, id: &str) {
        self.update(key, |b, mut chat| {
            let Some(index) = chat.tabs.iter().position(|tab| tab.id == id) else { return chat };
            let closing = chat.tabs.remove(index);
            if !closing.blank() {
                let list = b.closed.entry(key.to_owned()).or_default();
                list.push(closing.url);
                let over = list.len().saturating_sub(REOPENABLE_TABS);
                list.drain(..over);
            }
            b.agent_pages.remove(id);
            b.navigations.remove(id);
            if chat.tabs.is_empty() {
                return ChatBrowser::default();
            }
            if chat.active.as_deref() == Some(id) {
                let next = chat.tabs.get(index).or_else(|| chat.tabs.get(index.wrapping_sub(1))).or(chat.tabs.last());
                chat.active = next.map(|tab| tab.id.clone());
            }
            chat
        });
    }

    /// Closes every tab of a Chat; how many there were (`closeBrowserTabs`).
    pub fn close_all(&mut self, key: &str) -> usize {
        let closed = self.chat(key).tabs.len();
        self.update(key, |_, _| ChatBrowser::default());
        closed
    }

    /// Opens the page closed last again; false when none is left (`reopenClosedBrowserTab`).
    pub fn reopen_closed(&mut self, key: &str) -> bool {
        let Some(url) = self.closed.get_mut(key).and_then(Vec::pop) else { return false };
        self.open_tab(key, &url, false, false);
        true
    }

    /// Loads `url` in a tab (`navigateBrowserTab`).
    pub fn navigate(&mut self, key: &str, id: &str, url: &str) {
        self.navigations.insert(id.to_owned(), url.to_owned());
        self.update(key, |_, mut chat| {
            if let Some(tab) = chat.tabs.iter_mut().find(|tab| tab.id == id) {
                tab.url = url.to_owned();
                tab.loading = true;
                tab.error = None;
            }
            chat
        });
    }

    /// The address waiting for a tab's page, taken (`takeNavigation`).
    pub fn take_navigation(&mut self, id: &str) -> Option<String> {
        self.navigations.remove(id)
    }

    /// Applies what a page reported to its tab, wherever it is.
    pub fn patch(&mut self, id: &str, patch: TabPatch) {
        let Some(key) = self.chats.iter().find(|(_, chat)| chat.tabs.iter().any(|tab| tab.id == id)).map(|(key, _)| key.clone()) else {
            return;
        };
        let mut tab = self.chat(&key).tabs.iter().find(|tab| tab.id == id).cloned().unwrap_or_default();
        let before = tab.clone();
        if let Some(url) = patch.url {
            tab.url = url;
        }
        if let Some(title) = patch.title {
            tab.title = title;
        }
        if let Some(loading) = patch.loading {
            tab.loading = loading;
        }
        if let Some((back, forward)) = patch.history {
            tab.can_go_back = back;
            tab.can_go_forward = forward;
        }
        if let Some(error) = patch.error {
            tab.error = error;
        }
        if tab == before {
            return;
        }
        self.update(&key, |_, mut chat| {
            if let Some(slot) = chat.tabs.iter_mut().find(|item| item.id == id) {
                *slot = tab;
            }
            chat
        });
    }

    /// The listed pages the user closed in this Chat's panel.
    pub fn dismissed(&self, key: &str) -> HashSet<String> {
        self.dismissed.get(key).cloned().unwrap_or_default()
    }

    pub fn dismiss(&mut self, key: &str, targets: impl IntoIterator<Item = String>) {
        self.dismissed.entry(key.to_owned()).or_default().extend(targets);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const CHAT: &str = "local:/p#c1";

    #[test]
    fn opening_reuses_the_blank_front_tab_and_a_tab_on_the_same_page() {
        let mut b = Browsers::default();
        b.set_open(CHAT, true);
        let blank = b.chat(CHAT).active.clone().unwrap();
        assert_eq!(b.chat(CHAT).tabs.len(), 1);
        let first = b.open_tab(CHAT, "http://localhost:3000", false, false);
        assert_eq!(first, blank, "the blank front tab loads it");
        assert_eq!(b.take_navigation(&first).as_deref(), Some("http://localhost:3000"));
        let second = b.open_tab(CHAT, "https://milagre.cloud", false, true);
        assert_ne!(second, first);
        assert!(b.opened_by_agent(&second));
        assert_eq!(b.open_tab(CHAT, "http://localhost:3000", false, false), first);
        assert_eq!(b.chat(CHAT).active.as_deref(), Some(first.as_str()));
        let behind = b.open_tab(CHAT, "https://docs.rs", true, false);
        assert_eq!(b.chat(CHAT).active.as_deref(), Some(first.as_str()), "a background tab stays behind");
        assert_eq!(b.chat(CHAT).tabs.last().unwrap().id, behind);
    }

    #[test]
    fn closing_picks_the_next_tab_and_reopens_in_order() {
        let mut b = Browsers::default();
        let a = b.open_tab(CHAT, "https://a.com", false, false);
        let c = b.open_tab(CHAT, "https://c.com", false, false);
        b.select(CHAT, &a);
        b.close_tab(CHAT, &a);
        assert_eq!(b.chat(CHAT).active.as_deref(), Some(c.as_str()));
        b.close_tab(CHAT, &c);
        assert!(!b.chat(CHAT).open && b.chat(CHAT).tabs.is_empty(), "the last tab closes the panel");
        assert!(b.reopen_closed(CHAT));
        assert_eq!(b.chat(CHAT).active_tab().unwrap().url, "https://c.com");
        assert!(b.reopen_closed(CHAT));
        assert!(!b.reopen_closed(CHAT));
    }

    #[test]
    fn panels_round_trip_main_s_saved_form() {
        let saved = r#"[["k1",{"open":true,"active":"x","tabs":[{"id":"x","url":"https://a.com","title":"A"},{"id":"y","url":"about:blank"}]}],["k2",{"tabs":[]}],["k3",{"active":"gone","tabs":[{"id":"z","url":"https://z.com"}]}]]"#;
        let b = Browsers::from_saved(saved);
        assert!(b.chat("k1").open);
        assert_eq!(b.chat("k1").tabs.len(), 2);
        assert_eq!(b.chat("k1").active_tab().unwrap().title, "A");
        assert!(b.chat("k2").tabs.is_empty(), "a Chat with no tabs isn't kept");
        assert_eq!(b.chat("k3").active.as_deref(), Some("z"), "an unknown front tab falls back to the first");
        assert!(!b.chat("k3").open);
        let again = Browsers::from_saved(&b.to_saved());
        assert_eq!(again.chat("k1"), b.chat("k1"));
        assert_eq!(again.chat("k3"), b.chat("k3"));
    }

    #[test]
    fn only_the_last_forty_chats_are_saved() {
        let mut b = Browsers::default();
        for n in 0..45 {
            b.open_tab(&format!("chat{n}"), "https://a.com", false, false);
        }
        let again = Browsers::from_saved(&b.to_saved());
        assert!(again.chat("chat4").tabs.is_empty());
        assert_eq!(again.chat("chat5").tabs.len(), 1);
        assert_eq!(again.chat("chat44").tabs.len(), 1);
    }

    #[test]
    fn a_page_s_reports_patch_its_tab() {
        let mut b = Browsers::default();
        let id = b.open_tab(CHAT, "http://localhost:3000", false, false);
        assert!(b.chat(CHAT).active_tab().unwrap().loading);
        b.patch(&id, TabPatch { title: Some("App".into()), loading: Some(false), history: Some((true, false)), ..TabPatch::default() });
        let tab = b.chat(CHAT).active_tab().unwrap();
        assert_eq!((tab.title.as_str(), tab.loading, tab.can_go_back, tab.can_go_forward), ("App", false, true, false));
        b.patch(&id, TabPatch { error: Some(Some("Nothing is answering".into())), loading: Some(false), ..TabPatch::default() });
        assert!(!b.chat(CHAT).active_tab().unwrap().live());
        b.navigate(CHAT, &id, "http://localhost:3000");
        assert!(b.chat(CHAT).active_tab().unwrap().live(), "Try again clears the error");
    }
}
