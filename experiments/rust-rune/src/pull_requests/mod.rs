//! The Pull requests page (`components/pull-requests/`): every PR in the repositories of the Projects on this
//! computer and the paired ones, grouped by what they need from you, with the PR panel beside the list.
//!
//! - `view.rs`: the page, its toolbar, the sections and the empty states.
//! - `row.rs`: one PR's row and its checks hover card.
//! - `menus.rs`: Sort, Filters and the Computer choice.
//! - `pane.rs`: the PR panel beside the list, on the Changes panel's PR pane.
//! - `findings.rs`: the review agent's findings, counted on the rows and listed in the panel.
//!
//! Each computer that is on and not away answers `pull-requests:list [{ state, force? }]` (`lib/pull-requests.ts`);
//! the lists are read when the page opens, every minute while it shows, when the State filter changes and when a
//! paired computer comes back online.
//! The sort, filters and computer persist in `pull-requests.json` under main's `milagre.pullRequests`.

pub mod avatars;
pub mod findings;
pub mod menus;
pub mod pane;
pub mod prefs;
pub mod row;
pub mod scenes;
pub mod view;

#[cfg(test)]
mod tests;

use std::collections::{BTreeMap, HashMap, HashSet};

use findings::{Counts, Shown};

use rune::{KeyEvent, TextEdit, Tx};
use serde_json::json;

use crate::app::State;
use crate::data::{LOCAL, ScopeKey};
use crate::logic::prs::list::{Check, PrList, PrRow, filter, filter_values, merge, review_prompt, sort};
use crate::workspace::panel::pr::PrPane;

pub use prefs::Prefs;

/// How often the lists are read again while the page shows (`PULL_REQUESTS_POLL_MS`).
pub const POLL_SECONDS: f64 = 60.0;
pub const SEARCH: &str = "pull-requests/search";
const OLDER_HOST: [&str; 4] = ["not available", "unknown command", "unknown method", "no handler"];

/// One computer's last answer.
#[derive(Clone, Debug, Default)]
pub struct Listing {
    pub list: Option<PrList>,
    pub error: Option<String>,
    /// The computer's Milagre predates the list: it is left out.
    pub unsupported: bool,
}

/// A PR's checks as `pull-requests:checks` answered.
pub type ChecksRead = Result<Vec<Check>, String>;

/// Everything the page keeps while the window is open.
#[derive(Default)]
pub struct PullRequests {
    pub open: bool,
    pub prefs: Prefs,
    pub query: TextEdit,
    /// The Filters menu's open submenu.
    pub filter_open: Option<&'static str>,
    /// The PR open in the panel, by URL.
    pub selected: Option<String>,
    /// Each computer's list, by computer id.
    pub lists: BTreeMap<String, Listing>,
    /// The window clock of the last read, for the minute's poll.
    pub read_at: Option<f64>,
    /// Checks read for the hover cards, by URL.
    pub checks: HashMap<String, ChecksRead>,
    /// Review for me sends waiting for Angelo.
    pub sending: HashSet<String>,
    /// The review agent is on (`pr-reviews:settings:read`): Review for me asks for a report, and findings show.
    pub report: bool,
    /// Each computer's `pr-reviews:counts`, by computer id, then PR URL.
    pub findings: BTreeMap<String, BTreeMap<String, Counts>>,
    /// The report of the PR in the panel.
    pub report_shown: Shown,
    /// The `pr-reviews:changed` pushes taken.
    pub reviews_seen: u64,
    /// The computers that were on and reachable at the last look, once the page has looked.
    pub online: Option<HashSet<String>>,
    /// GitHub avatars of the authors, reviewers and commenters drawn, by login.
    pub avatars: avatars::Avatars,
    /// The Chat's PR pane, kept while the page's panel borrows it.
    pub saved_pane: Option<PrPane>,
    /// "Now" for ages, set by scenes and tests; the system clock otherwise.
    pub now: Option<i64>,
}

fn list_slot(computer: &str) -> String {
    format!("pull-requests/list/{computer}")
}

fn first_line(text: &str) -> String {
    text.lines().find(|line| !line.trim().is_empty()).unwrap_or(text).trim().to_string()
}

impl PullRequests {
    /// Now, in milliseconds, for the rows' ages.
    pub fn now_ms(&self) -> i64 {
        self.now.unwrap_or_else(crate::routines::timer::system_now)
    }
}

impl State {
    /// The computers the page reads, this one first: every one that is on, and not away (offline or refused).
    pub fn pull_request_computers(&self) -> Vec<(String, bool)> {
        let computers = &self.sidebar.data.computers;
        computers
            .ids()
            .into_iter()
            .filter(|id| {
                id.as_ref() == LOCAL || computers.computers.iter().any(|c| c.id == *id && c.state != crate::data::ComputerState::Off)
            })
            .map(|id| (id.to_string(), id.as_ref() != LOCAL && computers.is_offline(&id)))
            .collect()
    }

    /// The sidebar's Pull requests button, ⌘⇧P and the palette's Pull requests.
    pub fn open_pull_requests(&mut self) {
        if self.canvas.open {
            self.close_canvas();
        }
        if self.designs_page_open() {
            self.designs_page_close();
        }
        self.leave_routines();
        self.leave_angelo();
        self.close_settings();
        if self.pull_requests.open {
            return;
        }
        self.pull_requests.open = true;
        if self.pull_requests.prefs == Prefs::default() {
            self.pull_requests.prefs = prefs::read(prefs::file().as_deref());
        }
        self.pull_requests_refresh(false);
        self.pull_requests.reviews_seen = self.source.topic(findings::CHANGED);
        self.settings_request("pull-requests/report", LOCAL, "pr-reviews:settings:read", json!([]), |s, answer| {
            s.pull_requests.report = answer.ok().and_then(|settings| settings["enabled"].as_bool()).unwrap_or(false);
            s.pull_requests_read_findings();
        });
    }

    /// Back to the Chat: Escape, the button again, the palette's Back to Chat, or opening a Chat.
    pub fn leave_pull_requests(&mut self) {
        if !self.pull_requests.open {
            return;
        }
        self.pull_requests.open = false;
        self.pull_requests.online = None;
        self.pull_request_close();
    }

    pub fn toggle_pull_requests(&mut self) {
        if self.pull_requests.open { self.leave_pull_requests() } else { self.open_pull_requests() }
    }

    /// Reads every computer's list again; `force` skips the hosts' one-minute cache (Refresh).
    pub fn pull_requests_refresh(&mut self, force: bool) {
        for (computer, away) in self.pull_request_computers() {
            let unsupported = self.pull_requests.lists.get(&computer).is_some_and(|listing| listing.unsupported);
            if away || unsupported {
                self.pull_requests.lists.entry(computer).or_default();
                continue;
            }
            self.pull_requests_read(&computer, force);
        }
        self.pull_requests.read_at = None;
    }

    /// Reads the list of each paired computer that came back online since the last look.
    fn pull_requests_follow_computers(&mut self) -> bool {
        let on: HashSet<String> = self.pull_request_computers().into_iter().filter(|(_, away)| !away).map(|(id, _)| id).collect();
        let Some(before) = self.pull_requests.online.replace(on.clone()) else { return false };
        let back: Vec<String> = on.difference(&before).cloned().collect();
        for computer in &back {
            self.pull_requests_read(computer, false);
        }
        if !back.is_empty() {
            self.pull_requests_read_findings();
        }
        !back.is_empty()
    }

    fn pull_requests_read(&mut self, computer: &str, force: bool) {
        let mut request = json!({ "state": self.pull_requests.prefs.filters.state.id() });
        if force {
            request["force"] = json!(true);
        }
        let id = computer.to_string();
        self.settings_request(list_slot(computer), computer, "pull-requests:list", json!([request]), move |s, answer| {
            let listing = s.pull_requests.lists.entry(id.clone()).or_default();
            match answer {
                Ok(value) => *listing = Listing { list: Some(PrList::parse(&value, &id)), error: None, unsupported: false },
                Err(error) => {
                    let message = error.to_string();
                    let lower = message.to_lowercase();
                    if OLDER_HOST.iter().any(|older| lower.contains(older)) {
                        *listing = Listing { unsupported: true, ..Listing::default() };
                    } else {
                        listing.error = Some(message);
                    }
                }
            }
        });
    }

    /// Whether a computer's list is being read (the Refresh spinner).
    pub fn pull_requests_reading(&self) -> bool {
        self.pull_requests.lists.keys().any(|id| self.settings_loading(&list_slot(id)))
    }

    /// Nothing listed yet and a read in flight (the skeleton rows).
    pub fn pull_requests_loading(&self) -> bool {
        self.pull_requests_rows().is_empty()
            && self.pull_requests.lists.iter().any(|(id, listing)| listing.list.is_none() && self.settings_loading(&list_slot(id)))
    }

    /// Every computer's PRs merged, this one's first (`mergePullRequestLists`).
    pub fn pull_requests_rows(&self) -> Vec<PrRow> {
        let away: HashMap<String, bool> = self.pull_request_computers().into_iter().collect();
        let mut ids: Vec<&String> = self.pull_requests.lists.keys().collect();
        ids.sort_by_key(|id| id.as_str() != LOCAL);
        let reads: Vec<(&str, Option<&PrList>, bool)> = ids
            .into_iter()
            .map(|id| (id.as_str(), self.pull_requests.lists[id].list.as_ref(), away.get(id).copied().unwrap_or(false)))
            .collect();
        merge(&reads)
    }

    /// The first line of each failure, the hosts' own and the repositories' they couldn't read.
    pub fn pull_requests_errors(&self) -> Vec<String> {
        let mut errors = Vec::new();
        for listing in self.pull_requests.lists.values() {
            errors.extend(listing.error.iter().cloned());
            errors.extend(listing.list.iter().flat_map(|list| list.errors.iter().cloned()));
        }
        errors.iter().map(|error| first_line(error)).collect()
    }

    /// The rows the page shows: the computer picked, the filters, the search, then the sort.
    pub fn pull_requests_shown(&self) -> Vec<PrRow> {
        let picked = self.pull_requests.prefs.computer.as_str();
        let rows: Vec<PrRow> =
            self.pull_requests_rows().into_iter().filter(|row| picked == "all" || row.computers.iter().any(|c| c == picked)).collect();
        let mut shown = filter(&rows, &self.pull_requests.prefs.filters, &self.pull_requests.query.text);
        sort(&mut shown, self.pull_requests.prefs.sort);
        shown
    }

    pub fn pull_requests_filter_values(&self) -> crate::logic::prs::list::FilterValues {
        filter_values(&self.pull_requests_rows())
    }

    /// Changes the saved choices; a new State reads the hosts again, as only they filter by it.
    pub fn pull_requests_set_prefs(&mut self, change: impl FnOnce(&mut Prefs)) {
        let state = self.pull_requests.prefs.filters.state;
        change(&mut self.pull_requests.prefs);
        prefs::write(prefs::file().as_deref(), &self.pull_requests.prefs);
        if self.pull_requests.prefs.filters.state != state {
            for listing in self.pull_requests.lists.values_mut() {
                listing.list = None;
            }
            self.pull_requests_refresh(false);
        }
    }

    /// A row's press: its PR in the panel.
    pub fn pull_request_select(&mut self, url: &str) {
        if self.pull_requests.selected.as_deref() == Some(url) {
            return;
        }
        let row = self.pull_requests_rows().into_iter().find(|row| row.url == url);
        self.pull_requests.selected = Some(url.to_string());
        if self.pull_requests.saved_pane.is_none() {
            self.pull_requests.saved_pane = Some(std::mem::take(&mut self.review.pr));
        }
        let now = self.pull_requests.now;
        self.review.pr = PrPane { now, ..PrPane::default() };
        if let Some((row, project)) = row.as_ref().and_then(|row| row.projects.first().map(|project| (row, project))) {
            let cwd = ScopeKey::project(&project.computer, &project.cwd).0;
            let source = self.source.clone();
            self.review.pr.refresh(source.as_ref(), cwd, row.number);
        }
        self.pull_request_read_report();
    }

    /// The panel's Close, and Escape while it is open: the Chat's own PR pane comes back.
    pub fn pull_request_close(&mut self) {
        self.pull_requests.selected = None;
        self.pull_requests.report_shown = Shown::default();
        if let Some(pane) = self.pull_requests.saved_pane.take() {
            self.review.pr = pane;
        }
    }

    /// A row's Chat: the Chat itself, leaving the page.
    pub fn pull_request_open_chat(&mut self, computer: &str, project: &str, chat: u64) {
        let key = ScopeKey::project(computer, project).chat_key(chat);
        self.leave_pull_requests();
        self.open_chat(&key);
    }

    /// Reads a PR's checks for its hover card, once.
    pub fn pull_request_checks(&mut self, row: &PrRow) {
        if self.pull_requests.checks.contains_key(&row.url) || self.settings_loading(&format!("pull-requests/checks/{}", row.url)) {
            return;
        }
        let url = row.url.clone();
        let request = json!([{ "repo": row.repo, "number": row.number }]);
        self.settings_request(format!("pull-requests/checks/{url}"), &row.computer, "pull-requests:checks", request, move |s, answer| {
            let read = answer.map(|value| Check::parse_list(&value)).map_err(|error| error.to_string());
            s.pull_requests.checks.insert(url, read);
        });
    }

    /// Review for me: Angelo gets main's prompt; the button shows it reviewing until its task stops running.
    pub fn pull_request_review(&mut self, row: &PrRow) {
        let url = row.url.clone();
        self.pull_requests.sending.insert(url.clone());
        let prompt = review_prompt(row, self.pull_requests.report);
        let mode = self.settings.store.default_permission_mode.clone();
        let args = json!([prompt, { "permissionMode": mode }]);
        let note = format!("#{} {}", row.number, row.title);
        self.settings_request(format!("pull-requests/review/{url}"), LOCAL, "orchestrator:send", args, move |s, answer| {
            s.pull_requests.sending.remove(&url);
            match answer {
                Ok(task) => {
                    s.angelo_fly_review(task["id"].as_str(), &note);
                    s.angelo_read();
                }
                Err(error) => {
                    let words = format!("Couldn't send the review to {}: {error}", s.angelo.snapshot.name);
                    s.settings_effect(move |s, tx| s.notify(words, tx));
                }
            }
        });
    }

    /// Review for me's busy state.
    pub fn pull_request_reviewing(&self, url: &str) -> bool {
        self.pull_requests.sending.contains(url) || self.angelo_reviewing(url)
    }
}

/// `AppSpec::poll`: the minute's read while the page shows.
pub fn poll(s: &mut State, clock: f64, tx: &mut Tx) -> bool {
    let faces = avatars::poll(s);
    if !s.pull_requests.open {
        return faces;
    }
    let moved = faces | findings::follow(s) | s.pull_requests_follow_computers();
    let Some(read_at) = s.pull_requests.read_at else {
        s.pull_requests.read_at = Some(clock);
        tx.wake_at(clock + POLL_SECONDS);
        return moved;
    };
    if clock - read_at >= POLL_SECONDS {
        s.pull_requests_refresh(false);
        s.pull_requests.read_at = Some(clock);
        tx.wake_at(clock + POLL_SECONDS);
        return true;
    }
    tx.wake_at(read_at + POLL_SECONDS);
    moved
}

/// Escape on the page: closes the panel, then clears the search, then leaves the page.
pub fn escape_key(s: &mut State, key: &KeyEvent, _: &mut Tx) -> bool {
    if !s.pull_requests.open || key.key != rune::Key::Escape || s.surfaces.any_open() || s.settings.open {
        return false;
    }
    if s.pull_requests.selected.is_some() {
        s.pull_request_close();
    } else if !s.pull_requests.query.text.is_empty() && s.pull_requests.query.focused {
        s.pull_requests.query = TextEdit::default();
        s.pull_requests.query.focused = true;
    } else {
        s.leave_pull_requests();
    }
    true
}
