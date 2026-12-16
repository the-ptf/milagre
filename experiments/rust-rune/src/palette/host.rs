//! Message mode on a host that searches (`useMessageMode` over `messageSearchSource`): once the query and filters
//! settle for 120 ms, `chats:search` on the open Project's computer, narrowed to it for "This Project". The rows wait
//! for the answer to what is on screen; the Projects it couldn't read are listed under them.

use super::commands::{Action, Glyph, Item};
use super::corpus::copy;
use super::{Filters, Mode};
use crate::app::State;
use std::task::Waker;

use crate::data::{DataFuture, LOCAL, MessageSearch};
use crate::logic::identity::scopes::computer_of_key;
use crate::logic::lists::chat_row::activity_ago;
use crate::workspace::panel::changes::load::Read;

/// How long the query and filters stay put before the host is asked.
pub const SETTLE: f64 = 0.12;
const TIMER: &str = "palette/search";

/// A query and the filters it is searched with.
pub type Wanted = (String, Filters);

/// The host's search: what it was asked for, what is waiting to be asked, and its answer.
#[derive(Debug, Default)]
pub struct HostSearch {
    asked: Option<Wanted>,
    armed: Option<Wanted>,
    read: Read<MessageSearch>,
}

/// What the search's timer does after a poll.
#[derive(Debug, PartialEq)]
pub enum Timer {
    Keep,
    Arm,
    Cancel,
}

/// What message mode shows besides its rows.
#[derive(Debug, Default, PartialEq)]
pub struct Status {
    pub searching: bool,
    pub error: Option<String>,
    pub failed: Vec<String>,
}

impl HostSearch {
    /// Lands an answer and says what the timer does for `wanted`; whether an answer landed.
    pub fn poll(&mut self, wanted: Option<&Wanted>) -> (bool, Timer) {
        let landed = self.read.land();
        let timer = match wanted {
            None => {
                self.armed = None;
                Timer::Cancel
            }
            Some(wanted) if self.asked.as_ref() != Some(wanted) && self.armed.as_ref() != Some(wanted) => {
                self.armed = Some(wanted.clone());
                Timer::Arm
            }
            Some(_) => Timer::Keep,
        };
        (landed, timer)
    }

    /// Asks the host for `wanted`; `wake` wakes the window when a late answer is in.
    pub fn ask(&mut self, wanted: Wanted, search: DataFuture<MessageSearch>, wake: Option<Waker>) {
        match wake {
            Some(wake) => self.read.start_waking(search, wake),
            None => self.read.start(search),
        }
        self.asked = Some(wanted);
    }

    /// The host's answer to `wanted`, once it is in.
    pub fn answer(&self, wanted: Option<&Wanted>) -> Option<&MessageSearch> {
        let current = wanted.is_some() && self.asked.as_ref() == wanted && !self.read.loading();
        if current { self.read.ok() } else { None }
    }

    pub fn status(&self, wanted: Option<&Wanted>) -> Status {
        if wanted.is_none() {
            return Status::default();
        }
        if self.asked.as_ref() != wanted || self.read.loading() {
            return Status { searching: true, ..Status::default() };
        }
        Status {
            searching: false,
            error: self.read.error().map(str::to_string),
            failed: self.read.ok().map(|found| found.failed.clone()).unwrap_or_default(),
        }
    }
}

fn ask(s: &mut State) {
    let Some(wanted) = s.palette_wanted() else { return };
    let current = s.palette.corpus.current.clone();
    let computer = current.as_deref().map_or(LOCAL, computer_of_key).into();
    let scope = if wanted.1.here { current } else { None };
    let search = s.source.search_messages(computer, wanted.0.clone(), scope, wanted.1.archived);
    let wake = crate::settings::calls::waker(&s.source);
    s.palette.host.ask(wanted, search, Some(wake));
    s.palette.found.replace(None);
}

impl State {
    fn palette_wanted(&self) -> Option<Wanted> {
        let palette = &self.palette;
        let query = palette.text().trim();
        let wanted = palette.open && palette.mode == Mode::Messages && query.chars().count() >= 2 && self.source.searches_messages();
        wanted.then(|| (query.to_string(), palette.filters))
    }

    /// Asks the host once the query and filters settle, and lands its answer; whether one landed.
    pub fn palette_search_poll(&mut self) -> bool {
        let wanted = self.palette_wanted();
        let (landed, timer) = self.palette.host.poll(wanted.as_ref());
        match timer {
            Timer::Arm => self.timers.after(TIMER, SETTLE, ask),
            Timer::Cancel => self.timers.cancel(TIMER),
            Timer::Keep => {}
        }
        if landed {
            self.palette.found.replace(None);
        }
        landed | self.palette_fallback_poll()
    }

    /// Message mode's rows from the host's answer to the query on screen.
    pub fn palette_host_rows(&self) -> Vec<Item> {
        let wanted = self.palette_wanted();
        let Some(found) = self.palette.host.answer(wanted.as_ref()) else { return Vec::new() };
        hit_items(found, self.palette.filters.here, self.sidebar_clock())
    }

    /// Whether the host is still searching, why it couldn't, and the Projects it couldn't read.
    pub fn palette_search_status(&self) -> Status {
        self.palette.host.status(self.palette_wanted().as_ref())
    }
}

/// `hitCommands`: each row names its Chat (and its Project when the search covers every one) and its age, and marks
/// an archived Chat.
pub fn hit_items(found: &MessageSearch, here: bool, now: i64) -> Vec<Item> {
    found
        .hits
        .iter()
        .map(|hit| {
            let scope = hit.chat.rsplit_once('#').map_or(hit.chat.as_str(), |(scope, _)| scope);
            let age = hit.last_at.map(|at| activity_ago(at as f64, now as f64)).unwrap_or_default();
            let project = if here { "" } else { hit.project.as_str() };
            let detail = [hit.title.as_str(), project, age.as_str()].into_iter().filter(|part| !part.is_empty()).collect::<Vec<_>>();
            let mut item = Item::new(
                format!("hit:{scope}#{}", hit.message),
                hit.snippet.clone(),
                "Messages",
                Glyph::Message,
                Action::Message(hit.chat.clone(), hit.term.clone()),
            )
            .detail(detail.join(" · "));
            item.highlight = Some(hit.highlight);
            item.badge = hit.archived.then(|| copy::ARCHIVED_BADGE.to_string());
            item
        })
        .collect()
}
