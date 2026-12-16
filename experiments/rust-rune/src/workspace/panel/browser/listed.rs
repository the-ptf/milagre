//! What the Browser panel shows besides its own tabs, read from the host as main's `useChatBrowserTargets` and
//! `useAgentPorts` keep it, and what the host asks of the panel ([`crate::data::panel`]):
//!
//! - `browser:list [{ chatId }]` on the open Chat's computer when the Chat opens, when its turn ends, when the window
//!   comes back to the front, after a step completes (at most every [`POLL`] seconds) and every [`POLL`] seconds
//!   while its panel is open, pages are streamed in or a browser is being attached. A Chat on this
//!   computer leaves out its own panel's pages (`withoutOwnPanel`); a computer that can't list browsers shows none.
//! - Attach and Detach (`browser:attach`, `browser:detach`) answer the list as it is after; Attach opens the
//!   attached browser's first page here.
//! - `agent:ports` when the window starts, then each `agent:ports` push's snapshot: this computer's Chats' servers.
//! - `browser-panel:open` opens the page in its Chat's panel as the agent's, `browser-panel:close-page` closes the
//!   panel page it names, `browser-panel:close-chat-pages` closes all of a Chat's.

use std::collections::{HashMap, HashSet};

use rune::Tx;
use serde_json::{Value, json};

use super::address::is_page_url;
use super::feed::{BrowserCandidate, BrowserTarget, ChatPort, Feed, TargetSource};
use super::remote;
use crate::app::State;
use crate::data::LOCAL;
use crate::data::panel::PanelAsk;
use crate::logic::activity::send_retry::ipc_error_message;
use crate::logic::identity::scopes::{computer_of_key, unqualify_key};
use crate::platform::webview;
use crate::workspace::dock::PanelKind;

/// How often the list is read while it is being watched (`POLL_MS`), in seconds.
pub const POLL: f64 = 15.0;
const LIST: &str = "browser/list";
const CHANGE: &str = "browser/change";
const PORTS: &str = "agent:ports";

/// Where the reads stand.
#[derive(Debug, Default)]
pub struct Listing {
    /// The Chat the list was last read for.
    chat: Option<String>,
    /// Whether that Chat's turn was running at the last look.
    running: bool,
    read_at: f64,
    /// The `agent:ports` pushes taken, once the first read went out.
    ports_seen: Option<u64>,
    /// The Chats the last ports snapshot listed.
    ported: HashSet<String>,
    /// The last host ask taken.
    asked: u64,
    /// The window came back to the front: the next frame reads the list.
    again: bool,
    /// The open Chat's turn's steps completed at the last look.
    steps: usize,
    /// When a completed step has the list read: at most every [`POLL`] seconds.
    soon: Option<f64>,
}

fn source(value: &Value) -> Option<TargetSource> {
    Some(match value.as_str()? {
        "agent" => TargetSource::Agent,
        "attached" => TargetSource::Attached,
        "panel" => TargetSource::Panel,
        _ => return None,
    })
}

fn target(value: &Value) -> Option<BrowserTarget> {
    Some(BrowserTarget {
        id: value["id"].as_str()?.to_owned(),
        title: value["title"].as_str().unwrap_or_default().to_owned(),
        url: value["url"].as_str().unwrap_or_default().to_owned(),
        browser: value["browser"].as_str().unwrap_or_default().to_owned(),
        source: source(&value["source"])?,
    })
}

fn candidate(value: &Value) -> Option<BrowserCandidate> {
    Some(BrowserCandidate {
        id: value["id"].as_str()?.to_owned(),
        browser: value["browser"].as_str().unwrap_or_default().to_owned(),
        pages: value["pages"].as_u64().and_then(|n| u32::try_from(n).ok()).unwrap_or(0),
        title: value["title"].as_str().unwrap_or_default().to_owned(),
    })
}

impl Feed {
    /// A `BrowserList` as the host answered it for a Chat on this computer (`local`) or another.
    pub fn take(&mut self, list: &Value, local: bool) {
        let supported = list["supported"].as_bool() == Some(true);
        let items = |field: &str| list[field].as_array().filter(|_| supported).cloned().unwrap_or_default();
        self.targets =
            items("targets").iter().filter_map(target).filter(|target| !(local && target.source == TargetSource::Panel)).collect();
        self.others = items("others").iter().filter_map(candidate).collect();
        self.error = list["error"].as_str().map(str::to_owned);
    }
}

/// `AgentPorts` (servers by Chat id) as this window lists them: each Chat's ports and commands.
pub fn ports(snapshot: &Value) -> HashMap<String, Vec<ChatPort>> {
    let chats = snapshot.as_object().into_iter().flatten();
    chats
        .map(|(chat, list)| {
            let ports = list.as_array().into_iter().flatten().filter_map(|port| {
                let number = port["port"].as_u64().and_then(|n| u16::try_from(n).ok())?;
                Some(ChatPort { port: number, command: port["command"].as_str().unwrap_or_default().to_owned() })
            });
            (chat.clone(), ports.collect())
        })
        .collect()
}

impl State {
    /// The window came back to the front: the open Chat's list is read again.
    pub fn browser_focused(&mut self) {
        self.browser.listing.again = true;
    }

    fn browser_list_read(&mut self, key: String, clock: f64) {
        let listing = &mut self.browser.listing;
        listing.chat = Some(key.clone());
        listing.read_at = clock;
        listing.again = false;
        listing.soon = None;
        let computer = computer_of_key(&key).to_owned();
        let args = json!([{ "chatId": unqualify_key(&key) }]);
        self.settings_request(LIST, &computer, "browser:list", args, move |s, answer| s.browser_list_landed(&key, answer, None));
    }

    fn browser_list_landed(&mut self, key: &str, answer: anyhow::Result<Value>, attached: Option<&str>) {
        let feed = self.browser.feeds.entry(key.to_owned()).or_default();
        let list = match answer {
            Ok(list) => list,
            Err(error) => return feed.error = Some(ipc_error_message(&error.to_string()).to_owned()),
        };
        feed.take(&list, !remote(key));
        let Some(browser) = attached else { return };
        let first = feed.targets.iter().find(|target| target.browser_id() == browser && is_page_url(&target.url));
        if let Some(url) = first.map(|target| target.url.clone()) {
            self.browser.tabs.open_tab(key, &url, false, false);
        }
    }

    /// Attach or Detach: asks the host to stream another browser's pages into the open Chat, or to stop.
    pub(super) fn browser_change(&mut self, browser: &str, attach: bool) {
        let Some(key) = self.browser_key() else { return };
        self.browser.feeds.entry(key.clone()).or_default().attaching = Some(browser.to_owned());
        let method = if attach { "browser:attach" } else { "browser:detach" };
        let args = json!([{ "chatId": unqualify_key(&key), "browserId": browser }]);
        let browser = browser.to_owned();
        let computer = computer_of_key(&key).to_owned();
        self.settings_request(CHANGE, &computer, method, args, move |s, answer| {
            s.browser.feeds.entry(key.clone()).or_default().attaching = None;
            s.browser_list_landed(&key, answer, attach.then_some(browser.as_str()));
        });
    }

    fn browser_ports_landed(&mut self, snapshot: &Value) {
        let next = ports(snapshot);
        let browser = &mut *self.browser;
        for chat in browser.listing.ported.iter().filter(|chat| !next.contains_key(*chat)) {
            if let Some(feed) = browser.feeds.get_mut(chat) {
                feed.ports.clear();
            }
        }
        self.browser.listing.ported = next.keys().cloned().collect();
        for (chat, ports) in next {
            self.browser.feeds.entry(chat).or_default().ports = ports;
        }
    }

    fn browser_asked(&mut self, ask: PanelAsk) {
        let open = self.browser_key();
        match ask {
            PanelAsk::Open { chat, url } => {
                self.browser.tabs.open_tab(&chat, &url, false, true);
                if open.as_deref() == Some(chat.as_str()) {
                    self.open_dock(PanelKind::Browser);
                    self.browser.chat_seen = Some(chat);
                }
            }
            PanelAsk::ClosePage { chat, page } => {
                let Some(id) = webview::page_of(&page).filter(|id| self.browser.chat_of(id).as_deref() == Some(chat.as_str())) else {
                    return;
                };
                if open.as_deref() == Some(chat.as_str()) {
                    self.browser_close_tab(&id);
                } else {
                    self.browser.tabs.close_tab(&chat, &id);
                }
            }
            PanelAsk::CloseChat { chat } => {
                self.browser.tabs.close_all(&chat);
                if open.as_deref() == Some(chat.as_str()) {
                    self.close_browser();
                }
            }
        }
    }
}

fn follow_ports(s: &mut State) -> bool {
    let version = s.source.topic(PORTS);
    match s.browser.listing.ports_seen.replace(version) {
        None => {
            s.settings_request("browser/ports", LOCAL, PORTS, json!([]), |s, answer| {
                if let Ok(snapshot) = answer {
                    s.browser_ports_landed(&snapshot);
                }
            });
            true
        }
        Some(seen) if seen != version => {
            let snapshot = s.source.last_push(PORTS).unwrap_or_default();
            s.browser_ports_landed(&snapshot);
            true
        }
        Some(_) => false,
    }
}

fn take_asks(s: &mut State) -> bool {
    let asks = s.source.panel_asks(s.browser.listing.asked);
    let took = !asks.is_empty();
    for (number, ask) in asks {
        s.browser.listing.asked = number;
        s.browser_asked(ask);
    }
    took
}

/// The open Chat's turn's steps that completed.
fn steps_done(s: &State, key: &str) -> usize {
    let chat = &s.model.chat;
    let run = chat.thread.run.as_ref().filter(|_| chat.key == key);
    run.map_or(0, |run| run.steps.iter().filter(|step| step.status != crate::data::StepStatus::Running).count())
}

/// Each frame: the host's asks, the servers, and the open Chat's list when it is due: a Chat opened, its turn ended,
/// the window came to the front, every [`POLL`] seconds while it is watched, and after a step completes, at most
/// every [`POLL`] seconds.
pub fn poll(s: &mut State, clock: f64, tx: &mut Tx) -> bool {
    let mut changed = take_asks(s) | follow_ports(s);
    let Some(key) = s.browser_key() else { return changed };
    let running = s.sidebar.data.runs.get(&key).is_some();
    let steps = steps_done(s, &key);
    let listing = &mut s.browser.listing;
    let fresh = listing.chat.as_deref() != Some(key.as_str());
    let ended = !fresh && listing.running && !running;
    listing.running = running;
    if !fresh && steps > listing.steps && listing.soon.is_none() {
        listing.soon = Some(listing.read_at + POLL);
    }
    listing.steps = steps;
    let stepped = listing.soon.is_some_and(|at| clock >= at);
    let again = listing.again;
    let feed = s.browser.feed(&key);
    let watched = !feed.targets.is_empty() || s.browser.tabs.chat(&key).open || feed.attaching.is_some();
    let due = watched && clock >= s.browser.listing.read_at + POLL;
    if fresh || ended || again || stepped || due {
        s.browser_list_read(key, clock);
        changed = true;
    }
    if watched {
        tx.wake_at(s.browser.listing.read_at + POLL);
    }
    if let Some(at) = s.browser.listing.soon {
        tx.wake_at(at);
    }
    changed
}
