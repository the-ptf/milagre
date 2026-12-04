//! The transcript: a virtual list that sticks to the bottom, holding Show earlier, every saved row, the live turn
//! and a failed action's notice. Only the rows on screen are built; each row keeps a key from its message, so a
//! page loaded on top leaves the rows under the reader where they were.

use std::borrow::Cow;

use rune::{El, GrowthSpec, ScrollSpec, col, el, row, text};

use super::build::Thread;
use super::live::{LiveRow, live_row, live_rows};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::typography::{MEDIUM, TEXT_13, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::spinner;
use crate::workspace::chat::{BUBBLE_RADIUS, COMPOSER_GAP};
use crate::workspace::model::TranscriptItem;

/// The space between rows.
const ROW_GAP: f32 = 20.0;
const FIRST_ROW_TOP: f32 = 24.0;
const ESTIMATED_ROW: f32 = 72.0;
const BUBBLE_MAX: f32 = 460.0;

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

struct Plan {
    earlier: bool,
    items: usize,
    live: Vec<LiveRow>,
    notice: bool,
}

impl Plan {
    fn of(s: &State) -> Plan {
        let chat = &s.model.chat;
        let thread_rows = consistent(&chat.thread, &chat.items);
        Plan {
            earlier: thread_rows && chat.thread.has_more,
            items: chat.items.len(),
            live: if thread_rows { live_rows(s) } else { Vec::new() },
            notice: s.chat_column.error.is_some(),
        }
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

fn row_key(s: &State, row: Row) -> Cow<'_, str> {
    match row {
        Row::Earlier => "chat/row/earlier".into(),
        Row::Item(i) => match s.model.chat.thread.keys.get(i).filter(|_| consistent(&s.model.chat.thread, &s.model.chat.items)) {
            Some(key) => format!("chat/row/{key}").into(),
            None => format!("chat/row/i{i}").into(),
        },
        Row::Live(live) => format!("chat/row/live/{live:?}").into(),
        Row::Notice => "chat/row/notice".into(),
    }
}

fn earlier(look: Look) -> El {
    row().w_full().justify_center().child(
        Button::new("chat/earlier", "Show earlier messages")
            .variant(Variant::Ghost)
            .size(Size::Sm)
            .icon(&icons::ARROW_UP_01)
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
        .gap(8.0)
        .items_center()
        .role("alert")
        .label(message.clone())
        .child(icons::glyph(&icons::ALERT_02, IconSize::S14, t.red_ink))
        .child(text(message).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.red_ink).wrap().shrink())
        .child(el().grow(1.0))
        .child(
            crate::ui::icon_button(look, "chat/notice/close", &icons::CANCEL_01, "Dismiss", crate::theme::metrics::CONTROL_XS)
                .on_press(|s: &mut State| s.chat_column.error = None),
        )
}

/// The element of saved row `i`.
pub fn item(s: &State, look: Look, i: usize) -> El {
    let key = format!("chat/item/{i}");
    let t = look.t;
    let stable = s.model.chat.thread.keys.get(i).cloned().unwrap_or_else(|| format!("i{i}"));
    let built = match &s.model.chat.items[i] {
        TranscriptItem::User(body) => row().w_full().justify_end().child(
            el().max_w(BUBBLE_MAX)
                .px(14.0)
                .py(8.0)
                .radius(BUBBLE_RADIUS)
                .fill(t.field)
                .child(crate::markdown::prompt::prompt(look, &key, body)),
        ),
        TranscriptItem::Assistant(body) => crate::markdown::reply(s, look, i, body),
        TranscriptItem::Activity { fold: Some(fold), .. } => {
            col().key(key).w_full().child(super::fold::fold(s, look, &format!("chat/fold/{stable}"), fold, false))
        }
        TranscriptItem::Activity { summary, running, fold: None } => row()
            .key(key)
            .gap(8.0)
            .items_center()
            .child(if *running { spinner(t, 13.0) } else { icons::glyph(&icons::AI_BRAIN_01, IconSize::S14, t.ink3) })
            .child(text(summary.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink3).truncate()),
        TranscriptItem::Card(card) => col().key(key).w_full().child(super::cards::card(s, look, &format!("chat/card/{stable}"), card)),
    };
    crate::workspace::chat::find::highlight(s, look, i, built)
}

fn build_row(s: &State, look: Look, plan: &Plan, i: usize) -> El {
    let element = match plan.at(i) {
        Row::Earlier => earlier(look),
        Row::Item(ix) => item(s, look, ix),
        Row::Live(live) => live_row(s, look, live, plan.items),
        Row::Notice => notice(s, look),
    };
    let last = i + 1 == plan.len();
    col().w_full().pt(if i == 0 { FIRST_ROW_TOP } else { 0.0 }).pb(if last { COMPOSER_GAP } else { ROW_GAP }).child(element)
}

/// The scrolling transcript, `column` wide.
pub fn transcript(s: &State, column: f32) -> El {
    let plan = Plan::of(s);
    let count = plan.len();
    let list = col()
        .key("chat/column")
        .w_full()
        .max_w(column)
        .selection_group(true)
        .on_selection_change(crate::workspace::chat::find::on_selection)
        .growth(GrowthSpec::default())
        .virtual_rows(
            count,
            ESTIMATED_ROW,
            |s: &State, i| {
                let plan = Plan::of(s);
                row_key(s, plan.at(i)).into_owned().into()
            },
            move |s: &State, i| {
                let plan = Plan::of(s);
                let look = Look::new(s.ap, s.drawn_dark.get());
                build_row(s, look, &plan, i)
            },
        );
    col()
        .key("chat/scroll")
        .grow(1.0)
        .w_full()
        .items_center()
        .scroll(ScrollSpec::stick_bottom())
        .on_far_from_bottom(240.0, |s: &mut State, far| s.chat_column.far = far)
        .child(list)
}
