//! The messages under the commands when none match, on a host that searches its own Chats (`useFallbackMessages`
//! over `searchChats`): once the query settles for 120 ms, `chats:search` in the open Project, at most
//! [`PER_CHAT`] hits from a Chat and [`TOTAL`] in all. While the host searches, no "Start a new Chat" row shows.

use std::collections::HashMap;

use super::commands::{Action, Glyph, Item, filter_items};
use super::host::{SETTLE, Timer, Wanted};
use super::search::{PER_CHAT, TOTAL};
use super::{Filters, Mode};
use crate::app::State;
use crate::data::{LOCAL, MessageSearch};
use crate::logic::identity::scopes::computer_of_key;

const TIMER: &str = "palette/fallback";

/// `messageCommandsFrom` over the host's hits: a row per hit under "Messages", named by its Chat.
pub fn fallback_items(found: &MessageSearch) -> Vec<Item> {
    let mut per_chat: HashMap<&str, usize> = HashMap::new();
    let mut items = Vec::new();
    for hit in &found.hits {
        let count = per_chat.entry(hit.chat.as_str()).or_default();
        if *count >= PER_CHAT {
            continue;
        }
        *count += 1;
        let mut item = Item::new(
            format!("message:{}", hit.message),
            hit.snippet.clone(),
            "Messages",
            Glyph::Message,
            Action::Message(hit.chat.clone(), hit.term.clone()),
        )
        .detail(hit.title.clone());
        item.highlight = Some(hit.highlight);
        items.push(item);
        if items.len() >= TOTAL {
            break;
        }
    }
    items
}

fn ask(s: &mut State) {
    let Some(wanted) = s.palette_fallback_wanted() else { return };
    let current = s.palette.corpus.current.clone();
    let computer = current.as_deref().map_or(LOCAL, computer_of_key).into();
    let search = s.source.search_messages(computer, wanted.0.trim().to_string(), current, false);
    let wake = crate::settings::calls::waker(&s.source);
    s.palette.fallback.ask(wanted, search, Some(wake));
}

impl State {
    fn palette_fallback_wanted(&self) -> Option<Wanted> {
        let palette = &self.palette;
        let query = palette.text();
        let on = palette.open
            && palette.mode == Mode::Commands
            && self.source.searches_messages()
            && query.trim().chars().count() >= 2
            && filter_items(&palette.items, query).iter().all(|item| item.search_only);
        on.then(|| (query.to_string(), Filters { here: true, archived: false }))
    }

    /// Asks the host once the query settles, and lands its answer; whether one landed.
    pub fn palette_fallback_poll(&mut self) -> bool {
        let wanted = self.palette_fallback_wanted();
        let (landed, timer) = self.palette.fallback.poll(wanted.as_ref());
        match timer {
            Timer::Arm => self.timers.after(TIMER, SETTLE, ask),
            Timer::Cancel => self.timers.cancel(TIMER),
            Timer::Keep => {}
        }
        landed
    }

    /// The host's rows for the query on screen, and whether it is still searching for them.
    pub fn palette_fallback(&self) -> (Vec<Item>, bool) {
        let wanted = self.palette_fallback_wanted();
        let searching = self.palette.fallback.status(wanted.as_ref()).searching;
        (self.palette.fallback.answer(wanted.as_ref()).map(fallback_items).unwrap_or_default(), searching)
    }
}
