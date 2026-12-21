//! The Browser panel (WP-35), as main's `BrowserPanel.tsx` draws it in its dock card: the tab row with the pages
//! streamed in from other browsers, the toolbar with the address bar, and the page under them.
//!
//! - [`model`]: each Chat's tabs, saved as `milagre.browserPanel`; [`address`]: what the address bar loads.
//! - [`feed`]: streamed pages, other browsers and the Chat's servers; [`listed`] reads them from the host and takes
//!   what the host asks of the panel.
//! - The page itself is a native web view from [`crate::platform::webview`], laid over the slot the card leaves for
//!   it. [`flush`] turns the state into the host's specs each time the state or the slot moves: the eight pages shown
//!   last stay alive (`LIVE_PAGES`), only the open Chat's front tab is visible, and none is while a menu, dialog,
//!   Settings or the gallery would draw over it.
//! - A Chat on another computer loads its pages through that computer (`computers:browser-proxy`) in its own
//!   sign-in session; [`Session`] keeps one per computer.

pub mod address;
pub mod comments;
pub mod feed;
pub mod listed;
pub mod model;
pub mod scenes;
mod view;

#[cfg(test)]
mod listed_tests;
#[cfg(test)]
mod tests;

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use rune::{TextEdit, Tx};

pub use view::{content, expanded_card, tab_name};

use crate::app::State;
use crate::platform::webview::{self, PageCommand, PageEvent, PageKey, Session, WebSource, WebSpec};
use crate::theme::metrics::RADIUS_WINDOW;
use crate::workspace::dock::PanelKind;
use crate::workspace::panel::changes::load::Read;
use address::{BLANK, address_text, address_to_url, is_page_url, same_page};
use feed::Feed;
use model::{BrowserTab, Browsers, TabPatch};

/// Pages kept alive at once (`LIVE_PAGES`).
pub const LIVE_PAGES: usize = 8;
/// The address field's key, for focus.
pub const ADDRESS_KEY: &str = "browser/address";
/// The file the tabs are saved in, in the app's state folder.
pub const FILE_NAME: &str = "browser-panel.json";
/// How often a loading page is read while the engine says nothing.
const LOADING_POLL: Duration = Duration::from_millis(250);
/// `render-process-gone`.
const GONE: &str = "The page stopped responding. Reload to try again.";

/// The panel's state across Chats.
#[derive(Default)]
pub struct BrowserState {
    pub tabs: Browsers,
    /// Each Chat's streamed pages, other browsers and servers, by Chat key.
    pub feeds: HashMap<String, Feed>,
    /// The local SOCKS port that reaches each paired computer, or why it can't, by computer id.
    pub proxies: HashMap<String, Result<u16, String>>,
    /// `computers:browser-proxy` reads in flight, by computer id.
    proxy_reads: HashMap<String, Read<u16>>,
    /// The host reads behind [`Self::feeds`] and the asks taken.
    listing: listed::Listing,
    /// Comments on the pages: drafts, sent ones and what runs in the shown page.
    pub comments: comments::Comments,
    /// Maximize browser.
    pub expanded: bool,
    /// The page a Workspace tab shows over or beside the Chat: the card drops its own tab row.
    pub staged: Option<String>,
    pub address: TextEdit,
    /// The address bar has been typed in since it last read the page's address.
    pub editing: bool,
    /// The page slot's rect in window points, from its last layout.
    pub slot: Option<[f32; 4]>,
    /// The tabs shown most recently, most recent first: the pages kept alive.
    pub recent: Vec<String>,
    /// The window hasn't drawn its first frame yet: Chromium starts, and pages open, only after it has.
    pub held: bool,
    /// The page ids the host was last told about.
    made: HashSet<String>,
    outbox: Vec<(String, PageCommand)>,
    /// The Chat whose panel state the dock last showed.
    chat_seen: Option<String>,
    /// The front tab the address bar last read.
    addressed: Option<(String, String)>,
}

impl BrowserState {
    /// Tabs saved in `store`.
    pub fn load(store: Option<std::path::PathBuf>) -> BrowserState {
        BrowserState { tabs: Browsers::load(store), ..BrowserState::default() }
    }

    /// The feed for a Chat; empty when the daemon listed nothing.
    pub fn feed(&self, key: &str) -> &Feed {
        static EMPTY: std::sync::LazyLock<Feed> = std::sync::LazyLock::new(Feed::default);
        self.feeds.get(key).unwrap_or(&EMPTY)
    }

    /// The session a Chat's pages load in, or why its computer can't be reached.
    pub fn session(&self, key: &str) -> Result<Session, String> {
        if !remote(key) {
            return Ok(Session::this_computer());
        }
        let computer = crate::logic::identity::scopes::computer_of_key(key);
        match self.proxies.get(computer) {
            Some(Ok(port)) => Ok(Session::computer(computer, Some(*port))),
            Some(Err(reason)) => Err(reason.clone()),
            None => Err("no route to it is open".to_owned()),
        }
    }

    /// Why a tab shows no page: its load failed, or its computer can't be reached.
    pub fn page_error(&self, key: &str, tab: &BrowserTab) -> Option<String> {
        if let Some(error) = &tab.error {
            return Some(error.clone());
        }
        if tab.blank() {
            return None;
        }
        self.session(key).err().map(|reason| format!("This page goes through its computer, which can't be reached: {reason}"))
    }

    fn chat_of(&self, id: &str) -> Option<String> {
        self.tabs.all().find(|(_, chat)| chat.tabs.iter().any(|tab| tab.id == id)).map(|(key, _)| key.to_owned())
    }

    fn tab(&self, id: &str) -> Option<(String, BrowserTab)> {
        let key = self.chat_of(id)?;
        let tab = self.tabs.chat(&key).tabs.iter().find(|tab| tab.id == id)?.clone();
        Some((key, tab))
    }
}

/// Whether a Chat lives on another computer.
pub fn remote(key: &str) -> bool {
    let computer = crate::logic::identity::scopes::computer_of_key(key);
    !computer.is_empty() && computer != crate::data::LOCAL
}

/// Whether anything draws over the panel's card: a menu, picker or hover card, Settings, the command palette, a
/// dialog, a sidebar or Routines popover, the update card, release notes, onboarding or the image viewer. A native
/// page can't be drawn under them, so it hides.
pub fn covered(s: &State) -> bool {
    let update = s.host.updates.state();
    s.surfaces.any_open()
        || s.settings.open
        || s.palette.open
        || s.onboarding.active
        || s.dialogs.any_open()
        || s.terminals.confirm_link.is_some()
        || s.notices.notes.is_some()
        || (s.notices.shown(update) && s.notices.open(update))
        || (s.simulator.opened && !s.simulator.docked())
        || s.routines.flow.pop.is_some()
        || s.routines.flow.discarding
        || s.gallery.is_some()
        || s.review.dialog.is_some()
        || s.chat_column.preview.is_some()
        || s.sidebar.menu.is_some()
        || s.sidebar.filters.is_some()
        || s.sidebar.scope_menu.is_some()
        || s.sidebar.links_open.is_some()
        || s.sidebar.removing.is_some()
}

/// Whether the open Chat's panel shows its page now.
fn showing(s: &State) -> bool {
    s.dock.is_open(PanelKind::Browser) && s.slot_ready() && !covered(s) && !s.canvas.open && !crate::workspace::page_shown(s)
}

impl State {
    fn slot_ready(&self) -> bool {
        self.browser.slot.is_some_and(|[_, _, w, h]| w >= 1.0 && h >= 1.0)
    }

    /// The open Chat's key, when a Chat is open.
    fn browser_key(&self) -> Option<String> {
        (*self.open).clone().filter(|key| !key.is_empty())
    }

    /// The open Chat's front tab.
    pub fn browser_tab(&self) -> Option<&BrowserTab> {
        self.browser.tabs.chat(self.open.as_deref()?).active_tab()
    }

    /// Opens the panel on the open Chat. One with no tabs opens the first page streamed in, else a blank tab.
    pub fn open_browser(&mut self) {
        self.open_dock(PanelKind::Browser);
        let Some(key) = self.browser_key() else { return };
        match self.browser_first_streamed(&key).filter(|_| self.browser.tabs.chat(&key).tabs.is_empty()) {
            Some(url) => {
                self.browser.tabs.open_tab(&key, &url, false, false);
            }
            None => self.browser.tabs.set_open(&key, true),
        }
        self.browser.chat_seen = Some(key);
    }

    /// The first page streamed into `key`'s panel that isn't dismissed.
    fn browser_first_streamed(&self, key: &str) -> Option<String> {
        let dismissed = self.browser.tabs.dismissed(key);
        let mut shown = self.browser.feed(key).shown_targets(&dismissed, &[]);
        shown.find(|target| is_page_url(&target.url)).map(|target| target.url.clone())
    }

    /// Hide Browser panel: the tabs stay for the next time.
    pub fn close_browser(&mut self) {
        self.dock.close(PanelKind::Browser);
        self.browser.expanded = false;
        if let Some(key) = self.browser_key() {
            self.browser.tabs.set_open(&key, false);
        }
    }

    /// Opens `url` in the open Chat's panel, as a link opened in Milagre does (`openBrowserTab`).
    pub fn open_in_browser_panel(&mut self, url: &str) {
        let Some(key) = self.browser_key() else { return };
        self.open_dock(PanelKind::Browser);
        self.browser.tabs.open_tab(&key, url, false, false);
        self.browser.chat_seen = Some(key);
    }

    /// New page.
    pub fn browser_new_tab(&mut self, tx: &mut Tx) {
        let Some(key) = self.browser_key() else { return };
        self.browser.tabs.add_blank(&key);
        tx.focus(ADDRESS_KEY, false);
    }

    pub fn browser_select(&mut self, id: &str) {
        if let Some(key) = self.browser_key() {
            self.browser.tabs.select(&key, id);
        }
    }

    /// Closes a tab and the streamed pages showing the same page; the last one closes the panel unless streamed
    /// pages are left, whose first then opens.
    pub fn browser_close_tab(&mut self, id: &str) {
        let Some(key) = self.browser_key() else { return };
        let Some(closing) = self.browser.tabs.chat(&key).tabs.iter().find(|tab| tab.id == id).cloned() else { return };
        let same: Vec<String> = self
            .browser
            .feed(&key)
            .targets
            .iter()
            .filter(|target| same_page(&target.url) == same_page(&closing.url))
            .map(|target| target.id.clone())
            .collect();
        self.browser.tabs.dismiss(&key, same);
        self.browser.tabs.close_tab(&key, id);
        if !self.browser.tabs.chat(&key).tabs.is_empty() {
            return;
        }
        match self.browser_first_streamed(&key) {
            Some(url) => {
                self.browser.tabs.open_tab(&key, &url, false, false);
            }
            None => self.close_browser(),
        }
    }

    /// A streamed page pressed: it opens here as a tab.
    pub fn browser_view_target(&mut self, target: &str) {
        let Some(key) = self.browser_key() else { return };
        let Some(url) = self.browser.feed(&key).targets.iter().find(|t| t.id == target).map(|t| t.url.clone()) else { return };
        if is_page_url(&url) {
            self.browser.tabs.open_tab(&key, &url, false, false);
        }
    }

    pub fn browser_dismiss_target(&mut self, target: &str) {
        if let Some(key) = self.browser_key() {
            self.browser.tabs.dismiss(&key, [target.to_owned()]);
        }
    }

    /// Attach: asks the host to stream another browser's pages into this Chat.
    pub fn browser_attach(&mut self, browser: &str) {
        self.browser_change(browser, true);
    }

    pub fn browser_detach(&mut self, browser: &str) {
        self.browser_change(browser, false);
    }

    /// The address bar's Enter: loads what was typed and hands the keyboard to the page.
    pub fn browser_submit(&mut self, tx: &mut Tx) {
        let (Some(key), Some(id)) = (self.browser_key(), self.browser_tab().map(|tab| tab.id.clone())) else { return };
        let url = address_to_url(&self.browser.address.text);
        self.browser.address = TextEdit::new(address_text(&url));
        self.browser.editing = false;
        self.browser.addressed = Some((id.clone(), url.clone()));
        self.browser.tabs.navigate(&key, &id, &url);
        self.browser.outbox.push((id, PageCommand::Focus));
        tx.blur();
    }

    /// Escape in the address bar: the page's address again.
    pub fn browser_restore_address(&mut self, tx: &mut Tx) {
        let url = self.browser_tab().map(|tab| tab.url.clone()).unwrap_or_default();
        self.browser.address = TextEdit::new(address_text(&url));
        self.browser.editing = false;
        tx.blur();
    }

    /// Focusing the address bar selects it, as a browser's does.
    pub fn browser_address_focused(&mut self, focused: bool) {
        let address = &mut self.browser.address;
        if focused {
            address.anchor = 0;
            address.focus = address.text.len();
        } else {
            self.browser.editing = false;
        }
    }

    /// ⌘L from a page.
    pub fn browser_focus_address(&mut self, tx: &mut Tx) {
        let address = &mut self.browser.address;
        address.focused = true;
        address.anchor = 0;
        address.focus = address.text.len();
        tx.focus(ADDRESS_KEY, false);
    }

    fn browser_page(&mut self, command: PageCommand) {
        if let Some(id) = self.browser_tab().map(|tab| tab.id.clone()) {
            self.browser.outbox.push((id, command));
        }
    }

    pub fn browser_back(&mut self) {
        self.browser_page(PageCommand::Back);
    }

    pub fn browser_forward(&mut self) {
        self.browser_page(PageCommand::Forward);
    }

    /// Reload, or Stop while loading; a page that never loaded loads its address again.
    pub fn browser_reload(&mut self) {
        let (Some(key), Some(tab)) = (self.browser_key(), self.browser_tab().cloned()) else { return };
        if tab.blank() {
            return;
        }
        if tab.loading && tab.error.is_none() {
            self.browser.tabs.patch(&tab.id, TabPatch { loading: Some(false), ..TabPatch::default() });
            return self.browser.outbox.push((tab.id, PageCommand::Stop));
        }
        if tab.error.is_some() || !self.browser.made.contains(&tab.id) {
            return self.browser.tabs.navigate(&key, &tab.id, &tab.url);
        }
        self.browser.tabs.patch(&tab.id, TabPatch { loading: Some(true), ..TabPatch::default() });
        self.browser.outbox.push((tab.id, PageCommand::Reload));
    }

    /// Try again under a page that didn't load: a computer that couldn't be reached is asked for its route again.
    pub fn browser_try_again(&mut self) {
        let (Some(key), Some(tab)) = (self.browser_key(), self.browser_tab().cloned()) else { return };
        let computer = crate::logic::identity::scopes::computer_of_key(&key);
        if self.browser.proxies.get(computer).is_some_and(Result::is_err) {
            self.browser.proxies.remove(computer);
        }
        self.browser.tabs.navigate(&key, &tab.id, &tab.url);
    }

    /// `browser.reopenTab`: the last tab closed in the open Chat's panel.
    pub fn browser_reopen_closed(&mut self) -> bool {
        let Some(key) = self.browser_key() else { return false };
        let reopened = self.browser.tabs.reopen_closed(&key);
        if reopened {
            self.open_dock(PanelKind::Browser);
        }
        reopened
    }

    pub fn browser_toggle_expanded(&mut self) {
        self.browser.expanded = !self.browser.expanded;
    }

    /// Settings › Browser's Sign out on this window's side: every site in one computer's session.
    pub fn browser_clear_session(&mut self, computer: &str) {
        let proxy = self.browser.proxies.get(computer).and_then(|proxy| proxy.as_ref().ok().copied());
        webview::clear_session(&Session::for_computer(computer, proxy));
    }

    /// The slot's layout: the page follows it.
    pub fn browser_slot(&mut self, rect: [f32; 4]) {
        self.browser.slot = Some(rect);
        flush(self);
    }
}

/// The pages the host should hold now.
pub fn specs(s: &State) -> Vec<WebSpec> {
    let shown = showing(s);
    let front = s.browser_tab().map(|tab| tab.id.clone());
    let rect = s.browser.slot.unwrap_or([0.0, 0.0, 1.0, 1.0]);
    s.browser
        .recent
        .iter()
        .filter_map(|id| {
            let (key, tab) = s.browser.tab(id)?;
            if tab.blank() || s.browser.page_error(&key, &tab).is_some() {
                return None;
            }
            let session = s.browser.session(&key).ok()?;
            let visible = shown && front.as_deref() == Some(id.as_str()) && s.open.as_deref() == Some(key.as_str());
            Some(WebSpec {
                id: id.clone(),
                source: WebSource::Url(tab.url),
                session,
                rect,
                visible,
                radius: RADIUS_WINDOW,
                chat: Some(key),
            })
        })
        .collect()
}

/// Makes the native pages match the state: remembers the front tab as shown, then syncs, loads and runs what was
/// asked. Nothing while the window's first frame is [`BrowserState::held`].
pub fn flush(s: &mut State) {
    if s.browser.held {
        return;
    }
    if showing(s)
        && let Some(id) = s.browser_tab().filter(|tab| !tab.blank()).map(|tab| tab.id.clone())
    {
        s.browser.recent.retain(|item| *item != id);
        s.browser.recent.insert(0, id);
    }
    let alive: Vec<String> = s.browser.recent.iter().filter(|id| s.browser.chat_of(id).is_some()).cloned().collect();
    s.browser.recent = alive.into_iter().take(LIVE_PAGES).collect();
    let specs = specs(s);
    let mut commands = Vec::new();
    for spec in &specs {
        let navigation = s.browser.tabs.take_navigation(&spec.id);
        if let Some(url) = navigation.filter(|_| s.browser.made.contains(&spec.id)) {
            commands.push((spec.id.clone(), PageCommand::Load(url)));
        }
    }
    webview::sync(&specs);
    s.browser.made = specs.iter().map(|spec| spec.id.clone()).collect();
    commands.append(&mut s.browser.outbox);
    for (id, command) in commands {
        if s.browser.made.contains(&id) {
            webview::command(&id, command);
        }
    }
}

/// Keeps the dock's Browser card and the open Chat's saved panel state together: a Chat switch shows that Chat's
/// panel as it was left, and the card's toggle opens or hides the Chat's.
fn sync_dock(s: &mut State) -> bool {
    let Some(key) = s.browser_key() else { return false };
    let docked = s.dock.is_open(PanelKind::Browser);
    if s.browser.chat_seen.as_deref() != Some(key.as_str()) {
        let first = s.browser.chat_seen.replace(key.clone()).is_none();
        let wanted = s.browser.tabs.chat(&key).open;
        if first && docked {
            s.browser.tabs.set_open(&key, true);
            return true;
        }
        if wanted && !docked {
            s.open_dock(PanelKind::Browser);
        } else if !wanted && docked {
            s.dock.close(PanelKind::Browser);
        }
        return wanted != docked;
    }
    let chat = s.browser.tabs.chat(&key);
    if docked != chat.open {
        s.browser.tabs.set_open(&key, docked);
        s.browser.expanded &= docked;
        return true;
    }
    if docked && chat.tabs.is_empty() {
        s.browser.tabs.add_blank(&key);
        return true;
    }
    false
}

fn apply(s: &mut State, event: PageEvent, tx: &mut Tx) {
    match event {
        PageEvent::State { id, url, loading, back, forward } => {
            let url = Some(url).filter(|url| !url.is_empty() && *url != BLANK);
            s.browser.tabs.patch(&id, TabPatch { url, loading: Some(loading), history: Some((back, forward)), ..TabPatch::default() });
        }
        PageEvent::Title { id, title } => s.browser.tabs.patch(&id, TabPatch { title: Some(title), ..TabPatch::default() }),
        PageEvent::Failed { id, error } => {
            s.browser.tabs.patch(&id, TabPatch { loading: Some(false), error: Some(Some(error)), ..TabPatch::default() });
        }
        PageEvent::Gone { id } => {
            s.browser.tabs.patch(&id, TabPatch { loading: Some(false), error: Some(Some(GONE.to_owned())), ..TabPatch::default() });
        }
        PageEvent::NewWindow { id, url } => {
            if let Some(key) = s.browser.chat_of(&id) {
                s.browser.tabs.open_tab(&key, &url, false, false);
            }
        }
        PageEvent::Key { id, key } => {
            if s.browser_tab().is_none_or(|tab| tab.id != id) {
                return;
            }
            match key {
                PageKey::Address => s.browser_focus_address(tx),
                PageKey::Reload => s.browser_reload(),
                PageKey::Close => s.browser_close_tab(&id),
            }
        }
        PageEvent::External { url } => drop(tx.open_url(&url)),
        PageEvent::Cdp { id, token, result } => comments::answered(s, &id, token, result),
    }
}

/// The address bar follows the front tab's address while it isn't being typed in; a blank tab coming to the front
/// takes the keyboard.
fn sync_address(s: &mut State, tx: &mut Tx) -> bool {
    let Some((id, url)) = s.browser_tab().map(|tab| (tab.id.clone(), tab.url.clone())) else { return false };
    let fresh = s.browser.addressed.as_ref().is_none_or(|(seen, _)| *seen != id);
    if s.browser.editing && !fresh {
        return false;
    }
    if s.browser.addressed.as_ref() == Some(&(id.clone(), url.clone())) {
        return false;
    }
    s.browser.addressed = Some((id, url.clone()));
    s.browser.editing = false;
    let focused = s.browser.address.focused;
    s.browser.address = TextEdit::new(address_text(&url));
    s.browser.address.focused = focused;
    if fresh && url == BLANK && s.dock.is_open(PanelKind::Browser) {
        tx.focus(ADDRESS_KEY, false);
    }
    true
}

/// Asks for the route to each paired computer whose Chats have pages in the panel, and lands the answers.
fn read_proxies(s: &mut State) -> bool {
    let wanted: HashSet<String> = s
        .browser
        .tabs
        .all()
        .filter(|(key, chat)| remote(key) && chat.tabs.iter().any(|tab| !tab.blank()))
        .map(|(key, _)| crate::logic::identity::scopes::computer_of_key(key).to_owned())
        .collect();
    for computer in wanted {
        if !s.browser.proxies.contains_key(&computer) && !s.browser.proxy_reads.contains_key(&computer) {
            let mut read = Read::default();
            read.start(s.source.browser_proxy(computer.as_str().into()));
            s.browser.proxy_reads.insert(computer, read);
        }
    }
    let mut changed = false;
    let browser = &mut *s.browser;
    browser.proxy_reads.retain(|computer, read| {
        read.land();
        if read.loading() {
            return true;
        }
        let route = match (read.ok(), read.error()) {
            (Some(port), _) => Ok(*port),
            (None, error) => Err(error.unwrap_or("no route to it is open").to_owned()),
        };
        browser.proxies.insert(computer.clone(), route);
        changed = true;
        false
    });
    changed
}

/// Each frame: the dock and the Chat's panel together, the routes to other computers, the pages' news into their
/// tabs, the address bar, the native pages, and the tabs saved.
pub fn poll(s: &mut State, clock: f64, tx: &mut Tx) -> bool {
    let mut changed = listed::poll(s, clock, tx);
    changed |= sync_dock(s);
    changed |= read_proxies(s);
    for event in webview::drain() {
        apply(s, event, tx);
        changed = true;
    }
    changed |= sync_address(s, tx);
    changed |= comments::poll(s);
    flush(s);
    s.browser.tabs.save();
    let loading = s.browser.recent.iter().any(|id| s.browser.tab(id).is_some_and(|(_, tab)| tab.loading));
    if loading && webview::live() {
        tx.wake_after(LOADING_POLL);
    }
    changed
}
