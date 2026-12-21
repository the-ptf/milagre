//! The transcript: a virtual list that sticks to the bottom, holding Show earlier, every saved row, the running turn
//! and a failed action's notice, in the desktop's chat column (704 wide, 12 in, 48 from the top). A message's parts
//! sit 6 apart and messages 12. Only the rows on screen are built; each row keeps a key from its message, so a page
//! loaded on top leaves the rows under the reader where they were. The rows are planned once per build, and a saved
//! message or reply is kept from the last build until something it reads changes. Sources: `ChatComposer.tsx` (the
//! column), `transcript/MessageTranscript.tsx` and `transcript/MessageSection.tsx` in
//! `apps/desktop/app/src/components/`.

use std::borrow::Cow;
use std::hash::{Hash, Hasher};
use std::rc::Rc;

use rune::{El, GrowthSpec, ScrollSpec, col, el, memo, row, text};

use super::build::Thread;
use super::live::{LiveRow, LiveTurn, live_row, live_rows, live_turn};
use super::state::{Then, act};
use crate::app::State;
use crate::data::{ChatAction, Role};
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::{CONTROL_SM, RADIUS_CARD};
use crate::theme::typography::{REGULAR, TEXT_12, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::spinner;
use crate::workspace::chat::COMPOSER_GAP;
use crate::workspace::model::TranscriptItem;

const COLUMN_TOP: f32 = 48.0;
const EDGE_FADE: f32 = 24.0;
/// The scroller's `pt-12` over `pt-7` while the find bar is open.
const FIND_ROOM: f32 = 20.0;
const MESSAGE_GAP: f32 = 12.0;
const PART_GAP: f32 = 6.0;
/// A card straight after a message sits 4 further down (`[data-slot="message"] + [data-slot="transcript-card"]`).
const CARD_AFTER_MESSAGE: f32 = 4.0;
const ESTIMATED_ROW: f32 = 72.0;
/// The bubble's left gutter, room for its hover actions: Edit, Fork and Copy (`pl-24`).
const BUBBLE_GUTTER: f32 = 96.0;
const BUBBLE_ACTIONS_TOP: f32 = 3.0;
const BUBBLE_ACTIONS_GAP: f32 = 6.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Row {
    Earlier,
    Item(usize),
    Live(LiveRow),
    Notice,
}

/// Whether the rows came from the thread (a scene that swaps the rows draws them alone).
pub fn consistent(thread: &Thread, items: &[TranscriptItem]) -> bool {
    !thread.keys.is_empty() && thread.keys.len() == items.len()
}

/// The rows one build of the transcript draws, worked out once for the list's keys and every row it builds.
struct Plan {
    earlier: bool,
    items: usize,
    consistent: bool,
    turn: Option<LiveTurn>,
    live: Vec<LiveRow>,
    notice: bool,
    /// The message whose Copy and Fork show.
    active: Option<String>,
    look: u64,
}

#[cfg(test)]
thread_local! {
    pub static PLANS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
    pub static SAVED_ROW_BUILDS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

impl Plan {
    fn of(s: &State) -> Plan {
        #[cfg(test)]
        PLANS.with(|plans| plans.set(plans.get() + 1));
        let chat = &s.model.chat;
        let thread_rows = consistent(&chat.thread, &chat.items);
        let turn = if thread_rows { live_turn(s) } else { None };
        let live = live_rows(s, turn.as_ref());
        let look = Look::new(*s.ap, s.drawn_dark.get());
        Plan {
            earlier: thread_rows && chat.thread.has_more,
            items: chat.items.len(),
            consistent: thread_rows,
            turn,
            live,
            notice: s.chat_column.error.is_some(),
            active: active_message(s),
            look: look.stamp(),
        }
    }

    /// Changes whenever a row's key does, so the list reads its keys again only then.
    fn keys_version(&self, s: &State) -> u64 {
        let thread = &s.model.chat.thread;
        hash_of(&(
            s.model.chat.key.as_str(),
            self.earlier,
            self.consistent.then_some(&thread.keys),
            self.turn.as_ref().map(|turn| &turn.keys),
            &self.live,
            self.notice,
        ))
    }

    fn len(&self) -> usize {
        usize::from(self.earlier) + self.items + self.live.len() + usize::from(self.notice)
    }

    fn at(&self, i: usize) -> Row {
        let mut i = i;
        if self.earlier {
            if i == 0 {
                return Row::Earlier;
            }
            i -= 1;
        }
        if i < self.items {
            return Row::Item(i);
        }
        i -= self.items;
        self.live.get(i).copied().map_or(Row::Notice, Row::Live)
    }
}

fn stable_key(s: &State, i: usize) -> Option<&str> {
    s.model.chat.thread.keys.get(i).filter(|_| consistent(&s.model.chat.thread, &s.model.chat.items)).map(String::as_str)
}

fn row_key(s: &State, plan: &Plan, row: Row) -> Cow<'static, str> {
    match row {
        Row::Earlier => "chat/row/earlier".into(),
        Row::Item(i) => match stable_key(s, i) {
            Some(key) => format!("chat/row/{key}").into(),
            None => format!("chat/row/i{i}").into(),
        },
        Row::Live(LiveRow::Item(ix)) => match plan.turn.as_ref().and_then(|turn| turn.keys.get(ix)) {
            Some(key) => format!("chat/row/{key}").into(),
            None => format!("chat/row/live{ix}").into(),
        },
        Row::Live(live) => format!("chat/row/live/{live:?}").into(),
        Row::Notice => "chat/row/notice".into(),
    }
}

/// The message a row belongs to: `m12` for `m12.f`, `live` for the running turn's.
fn message_of(key: &str) -> &str {
    key.split('.').next().unwrap_or(key)
}

fn row_message(s: &State, plan: &Plan, row: Row) -> Option<String> {
    match row {
        Row::Item(i) => stable_key(s, i).map(|key| message_of(key).to_owned()),
        Row::Live(LiveRow::Item(ix)) => plan.turn.as_ref().and_then(|turn| turn.keys.get(ix)).map(|key| message_of(key).to_owned()),
        _ => None,
    }
}

fn message_id(message: &str) -> Option<crate::data::MessageId> {
    message.strip_prefix('m').and_then(|id| id.parse().ok())
}

/// The message whose Copy and Fork show: the one the reader clicked, else the latest while no turn runs
/// (`useTranscriptActions`).
fn active_message(s: &State) -> Option<String> {
    let thread = &s.model.chat.thread;
    let scope = actions_scope(s);
    if let Some((at, id)) = &s.chat_column.selected
        && *at == scope
    {
        return Some(id.clone());
    }
    if thread.run.is_some() {
        return None;
    }
    thread.messages.last().map(|m| format!("m{}", m.id))
}

fn actions_scope(s: &State) -> String {
    let thread = &s.model.chat.thread;
    format!("{}:{:?}:{}", s.model.chat.key, thread.messages.last().map(|m| m.id), thread.run.is_some())
}

fn select(message: String) -> impl Fn(&mut State) + 'static {
    move |s: &mut State| {
        if s.chat_column.find.selection.is_none() {
            s.chat_column.selected = Some((actions_scope(s), message.clone()));
        }
    }
}

fn earlier(s: &State, look: Look) -> El {
    let thread = &s.model.chat.thread;
    let count = thread.total.saturating_sub(thread.messages.len());
    let label = if count > 0 { format!("Show earlier messages ({count})") } else { "Show earlier messages".to_owned() };
    row().w_full().justify_center().child(
        Button::new("chat/earlier", label)
            .variant(Variant::Secondary)
            .size(Size::Sm)
            .on_press(|s: &mut State, _| super::state::load_earlier(s))
            .build(look),
    )
}

fn notice(s: &State, look: Look) -> El {
    let t = look.t;
    let message = s.chat_column.error.clone().unwrap_or_default();
    row()
        .key("chat/notice")
        .w_full()
        .gap(6.0)
        .items_center()
        .role("alert")
        .label(message.clone())
        .child(icons::glyph(&icons::ALERT_02, IconSize::S12, t.red_ink))
        .child(text(message).font(look.ui(weight(TEXT_12, REGULAR))).color(t.red_ink).wrap().shrink())
        .child(el().grow(1.0))
        .child(
            crate::ui::icon_button(look, "chat/notice/close", &icons::CANCEL_01, "Dismiss", crate::theme::metrics::CONTROL_XS)
                .on_press(|s: &mut State| s.chat_column.error = None),
        )
}

fn copy_message(s: &State, look: Look, key: &str, body: &str) -> El {
    let copied = s.markdown.is_copied(key);
    let (icon, label) = if copied { (&icons::TICK_02, "Copied") } else { (&icons::COPY_01, "Copy message") };
    let (key_owned, body) = (key.to_owned(), body.to_owned());
    crate::ui::icon_button(look, &format!("{key}/copy"), icon, label, CONTROL_SM)
        .on_press_tx(move |s: &mut State, tx| s.markdown.copy(&key_owned, &body, tx))
}

fn fork_message(look: Look, key: &str, id: crate::data::MessageId) -> El {
    crate::ui::icon_button(look, &format!("{key}/fork"), &icons::GIT_FORK, "Fork Chat from here", CONTROL_SM).on_press(
        move |s: &mut State| {
            let chat = s.model.chat.key.clone();
            act(s, ChatAction::ForkChat { chat, message: id }, Then::OpenChat);
        },
    )
}

/// A reply the usage limit stopped with nothing but its card to show: no Copy or Fork row under it.
fn limit_only(s: &State, id: crate::data::MessageId) -> bool {
    s.model.chat.thread.messages.iter().rev().find(|m| m.id == id).and_then(super::build::limit_of).is_some_and(|limit| limit.only)
}

/// `ReplyActions`: the 28 px row under a reply, Copy and Fork on the active message.
fn reply_actions(s: &State, look: Look, key: &str, message: &str, answer: &str) -> El {
    let shown = active_message(s).as_deref() == Some(message);
    let id = message_id(message).filter(|id| *id > 0);
    row()
        .key(format!("{key}/actions"))
        .h(CONTROL_SM)
        .gap(2.0)
        .items_center()
        .children((shown && !answer.trim().is_empty()).then(|| copy_message(s, look, &format!("{key}/actions"), answer)))
        .children(id.filter(|_| shown).map(|id| fork_message(look, &format!("{key}/actions"), id)))
}

/// A user's message: the bubble at the column's right, `field` behind the prompt, Fork and Copy left of it on the
/// active message.
fn bubble(s: &State, look: Look, key: &str, message: &str, body: &str) -> El {
    let t = look.t;
    let shown = active_message(s).as_deref() == Some(message);
    let id = message_id(message).filter(|id| *id > 0);
    let buttons: Vec<El> = id
        .filter(|_| shown)
        .map(|id| fork_message(look, key, id))
        .into_iter()
        .chain(shown.then(|| copy_message(s, look, key, body)))
        .collect();
    let width = buttons.len() as f32 * CONTROL_SM;
    let actions = row().absolute(-(width + BUBBLE_ACTIONS_GAP), BUBBLE_ACTIONS_TOP).children(buttons);
    let sent = id
        .and_then(|id| s.model.chat.thread.messages.iter().rev().find(|m| m.id == id))
        .filter(|m| !m.images.is_empty() || !m.files.is_empty());
    let tiles = sent.and_then(|m| match super::build::attachments(m) {
        super::build::Card::Attachments { images, files } => {
            Some(super::cards::attachments(look, &format!("{key}/attachments"), &images, &files).mb(8.0))
        }
        _ => None,
    });
    row().w_full().justify_end().pl(BUBBLE_GUTTER).child(
        col()
            .key(format!("{key}/bubble"))
            .shrink()
            .px(12.0)
            .py(6.0)
            .radius(RADIUS_CARD)
            .fill(t.field)
            .children(tiles)
            .child(crate::markdown::prompt::prompt(look, key, body))
            .child(actions),
    )
}

/// The element of a transcript row: `key` keys its text, `stable` names its message part.
pub fn item_el(s: &State, look: Look, key: &str, stable: &str, item: &TranscriptItem, live: bool) -> El {
    let t = look.t;
    let message = message_of(stable);
    match item {
        TranscriptItem::User(body) => bubble(s, look, key, message, body),
        TranscriptItem::Assistant(body) => {
            let index = key.strip_prefix("chat/item/").and_then(|i| i.parse().ok()).unwrap_or(usize::MAX);
            crate::markdown::reply(s, look, index, body)
        }
        TranscriptItem::Activity { fold: Some(fold), .. } => {
            col().key(key.to_owned()).w_full().child(super::fold::fold(s, look, &format!("chat/fold/{stable}"), fold, live))
        }
        TranscriptItem::Activity { summary, running, fold: None } => row()
            .key(key.to_owned())
            .gap(8.0)
            .items_center()
            .child(if *running { spinner(t, 12.0) } else { icons::glyph(&icons::AI_BRAIN_01, IconSize::S14, t.ink3) })
            .child(text(summary.clone()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink2).truncate()),
        TranscriptItem::Card(card) => {
            col().key(key.to_owned()).w_full().child(super::cards::card(look, &format!("chat/card/{stable}"), card))
        }
    }
}

/// The answer a reply's footer copies: its `Assistant` row.
fn answer_of<'a>(items: &'a [TranscriptItem], keys: &[String], message: &str) -> &'a str {
    keys.iter()
        .position(|key| key == message)
        .and_then(|at| match &items[at] {
            TranscriptItem::Assistant(body) => Some(body.as_str()),
            _ => None,
        })
        .unwrap_or_default()
}

fn is_reply(s: &State, message: &str) -> bool {
    message == "live"
        || message_id(message).is_some_and(|id| s.model.chat.thread.messages.iter().rev().any(|m| m.id == id && m.role == Role::Assistant))
}

/// Whether row `ix` is the last of its reply before a trailing thought: `ReplyActions` sits under it.
fn footer_at(keys: &[String], ix: usize) -> bool {
    let key = &keys[ix];
    let message = message_of(key);
    if key.ends_with(".t") {
        return false;
    }
    match keys.get(ix + 1) {
        None => true,
        Some(next) => message_of(next) != message || *next == format!("{message}.t"),
    }
}

fn with_footer(s: &State, look: Look, element: El, items: &[TranscriptItem], keys: &[String], ix: usize) -> El {
    let message = message_of(&keys[ix]);
    if !footer_at(keys, ix) || !is_reply(s, message) || message_id(message).is_some_and(|id| limit_only(s, id)) {
        return element;
    }
    let answer = answer_of(items, keys, message);
    let live = message == "live";
    col().w_full().gap(PART_GAP).child(element).child(if live {
        el().h(CONTROL_SM)
    } else {
        reply_actions(s, look, &format!("chat/row/{message}"), message, answer)
    })
}

/// What a part of a message is, for the space around it: inside a reply, parts sit flush but for the margins the
/// desktop's sibling rules give them.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Slot {
    /// A fold (`my-1`).
    Activity,
    /// A lone tool row.
    Step,
    /// An answer.
    Content,
    /// An image, the viewed strip or an artifact (`my-2`).
    Media,
    /// The usage-limit card (`mt-3`).
    Limit,
    Other,
}

fn slot_of(item: &TranscriptItem) -> Slot {
    match item {
        TranscriptItem::Activity { fold: Some(fold), .. } if fold.entries.len() == 1 && fold.steps.len() == 1 => Slot::Step,
        TranscriptItem::Activity { .. } => Slot::Activity,
        TranscriptItem::Assistant(_) => Slot::Content,
        TranscriptItem::Card(card) => match card.as_ref() {
            super::build::Card::Generated(_) | super::build::Card::Viewed(_) | super::build::Card::Artifact { .. } => Slot::Media,
            super::build::Card::Limit { .. } => Slot::Limit,
            _ => Slot::Other,
        },
        TranscriptItem::User(_) => Slot::Other,
    }
}

fn slot(s: &State, plan: &Plan, row: Row) -> Slot {
    match row {
        Row::Item(ix) => slot_of(&s.model.chat.items[ix]),
        Row::Live(LiveRow::Item(ix)) => plan.turn.as_ref().and_then(|turn| turn.items.get(ix)).map_or(Slot::Other, slot_of),
        _ => Slot::Other,
    }
}

/// The space between two parts of one message, margins collapsed as the desktop's block flow does.
fn part_gap(above: Slot, below: Slot) -> f32 {
    let margin = |slot: Slot| match slot {
        Slot::Activity => 4.0,
        Slot::Media => 8.0,
        _ => 0.0,
    };
    let rule = match (above, below) {
        (Slot::Activity, Slot::Content) | (Slot::Content, Slot::Activity) => 12.0,
        (Slot::Step, Slot::Content) | (Slot::Content, Slot::Step) => 16.0,
        (_, Slot::Limit) => 12.0,
        (Slot::Other, Slot::Other) => PART_GAP,
        _ => 0.0,
    };
    rule.max(margin(above)).max(margin(below))
}

fn hash_of(value: &impl Hash) -> u64 {
    let mut hasher = std::hash::DefaultHasher::new();
    value.hash(&mut hasher);
    hasher.finish()
}

fn row_el(s: &State, look: Look, plan: &Plan, row: Row) -> El {
    match row {
        Row::Earlier => earlier(s, look),
        Row::Item(ix) => {
            let stable = stable_key(s, ix).map_or_else(|| format!("i{ix}"), str::to_owned);
            let built = item_el(s, look, &format!("chat/item/{ix}"), &stable, &s.model.chat.items[ix], false);
            let built = crate::workspace::chat::find::highlight(s, look, ix, built);
            if plan.consistent { with_footer(s, look, built, &s.model.chat.items, &s.model.chat.thread.keys, ix) } else { built }
        }
        Row::Live(LiveRow::Item(ix)) => match plan.turn.as_ref() {
            Some(turn) => with_footer(s, look, live_row(s, look, LiveRow::Item(ix), turn), &turn.items, &turn.keys, ix),
            None => el(),
        },
        Row::Live(live) => plan.turn.as_ref().map_or_else(el, |turn| live_row(s, look, live, turn)),
        Row::Notice => notice(s, look),
    }
}

/// What a saved message or reply row reads, when it can be kept between builds: not while it streams, and not a
/// prompt with attachments, folds or cards, which read more of the column's state.
fn saved_version(s: &State, plan: &Plan, ix: usize, space: (f32, f32)) -> Option<u64> {
    let (items, keys) = (&s.model.chat.items, &s.model.chat.thread.keys);
    if !plan.consistent || crate::markdown::streaming_item(items, s.model.chat.running) == Some(ix) {
        return None;
    }
    let stable = keys[ix].as_str();
    let message = message_of(stable);
    let body = match &items[ix] {
        TranscriptItem::User(body) if !has_attachments(s, message) => body,
        TranscriptItem::Assistant(body) => body,
        _ => return None,
    };
    let find = &s.chat_column.find;
    Some(hash_of(&(
        (s.model.chat.key.as_str(), ix, stable, body.as_str(), plan.look),
        (space.0.to_bits(), space.1.to_bits(), plan.active.as_deref() == Some(message)),
        (keys.get(ix + 1), answer_of(items, keys, message)),
        crate::markdown::reply_reads(s),
        (find.open, find.query.text.as_str(), find.current),
    )))
}

fn has_attachments(s: &State, message: &str) -> bool {
    message_id(message)
        .and_then(|id| s.model.chat.thread.messages.iter().rev().find(|m| m.id == id))
        .is_some_and(|m| !m.images.is_empty() || !m.files.is_empty())
}

fn build_row(s: &State, plan: &Plan, i: usize) -> El {
    let row = plan.at(i);
    let message = row_message(s, plan, row);
    let next = (i + 1 < plan.len()).then(|| plan.at(i + 1));
    let same_next = next.is_some_and(|next| message.is_some() && row_message(s, plan, next) == message);
    let gap = match next {
        None => COMPOSER_GAP,
        Some(next) if same_next => part_gap(slot(s, plan, row), slot(s, plan, next)),
        Some(Row::Live(LiveRow::Approval)) => MESSAGE_GAP + CARD_AFTER_MESSAGE,
        Some(_) => MESSAGE_GAP,
    };
    let top = if i > 0 {
        0.0
    } else if s.chat_column.find.open {
        COLUMN_TOP + FIND_ROOM
    } else {
        COLUMN_TOP
    };
    let wrap = |element: El| {
        let wrapper = col().w_full().pt(top).pb(gap).child(element);
        match message.clone() {
            Some(message) if message != "live" => wrapper.on_press(select(message)),
            _ => wrapper,
        }
    };
    let look = || Look::new(*s.ap, s.drawn_dark.get());
    if let Row::Item(ix) = row
        && let Some(version) = saved_version(s, plan, ix, (top, gap))
    {
        return memo(row_key(s, plan, row), version, || {
            #[cfg(test)]
            SAVED_ROW_BUILDS.with(|builds| builds.set(builds.get() + 1));
            wrap(row_el(s, look(), plan, row))
        });
    }
    wrap(row_el(s, look(), plan, row))
}

/// The scrolling transcript, `column` wide: a zone, reused while nothing it reads changes.
pub fn transcript(s: &State, column: f32, foot: f32, to_edge: bool) -> El {
    let inputs = (column.to_bits(), foot.to_bits(), to_edge, crate::markdown::run_error(s), crate::markdown::runs_here(s));
    crate::ui::zone::zone("chat/scroll", inputs, || scroll(s, column, foot, to_edge))
}

fn scroll(s: &State, column: f32, foot: f32, to_edge: bool) -> El {
    s.chat_column.ticks.begin();
    let plan = Rc::new(Plan::of(s));
    let count = plan.len();
    let version = plan.keys_version(s);
    let keys = plan.clone();
    let list = col()
        .key("chat/column")
        .w_full()
        .max_w(column)
        .selection_group(true)
        .selection_copy(crate::markdown::without_chip_pads)
        .on_selection_change(crate::workspace::chat::find::on_selection)
        .growth(GrowthSpec::default())
        .virtual_rows(
            count,
            ESTIMATED_ROW,
            move |s: &State, i| row_key(s, &keys, keys.at(i)).into_owned().into(),
            move |s: &State, i| build_row(s, &plan, i),
        )
        .virtual_rows_version(version)
        .virtual_overscan(0.5, 0.25);
    let viewport = col()
        .key("chat/scroll")
        .grow(1.0)
        .w_full()
        .items_center()
        .scroll(ScrollSpec::stick_bottom())
        .on_far_from_bottom(240.0, |s: &mut State, far| s.chat_column.far = far)
        .child(list)
        .child(el().key("chat/foot").h(foot).min_h(foot));
    if to_edge { viewport.clip_fade_linear(0.0, 0.0, 0.0, EDGE_FADE) } else { viewport }
}
