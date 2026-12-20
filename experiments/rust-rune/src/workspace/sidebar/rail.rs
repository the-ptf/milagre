//! The collapsed rail's Chats (`railFamilies` in `subchat-rows.ts`, `ScopeRail.tsx`, `ChatHoverCard.tsx`): each
//! listed Chat is one tile, its Subchats folded into it. Resting on a tile opens the Chat's hover card beside the
//! rail, with a "Sub-Chats" list under it that opens each one.

use rune::{El, Tx, col, el, row, text};
use rune_kit::Placement;

use super::list::{Entry, Row, chat_row};
use crate::app::State;
use crate::logic::lists::snooze::is_snoozed;
use crate::logic::marks::ChatMark;
use crate::logic::marks::chat_mark::chat_mark_presentation;
use crate::theme::Look;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, TEXT_13, weight};
use crate::ui::dot;
use crate::ui::overlay::{overlay_kit, raised};
use crate::workspace::tabs::card::{CARD_WIDTH, HOVER_DELAY, HOVER_GRACE, chat_card};

const OPEN_TIMER: &str = "rail/card-open";
const CLOSE_TIMER: &str = "rail/card-close";
pub const CARD_GAP: f32 = 6.0;

/// Opens the card of the tile for the Chat `key` at once (a scene or a test).
pub fn open_card(s: &mut State, key: &str) {
    s.sidebar.rail_card = Some(key.to_owned());
    s.surfaces.open(&card_key(key));
}

pub fn tile_key(key: &str) -> String {
    format!("rail/{key}")
}

pub fn card_key(key: &str) -> String {
    format!("rail/card/{key}")
}

/// The Subchats a listed Chat hides, nested ones too, in the order their ids grew: live Chats only.
pub fn family(s: &State, root: &Row) -> Vec<Row> {
    let data = &s.sidebar.data;
    let Some(scope) = data.scopes.get(root.scope) else { return Vec::new() };
    let now = s.sidebar.now;
    let mut under = vec![root.id];
    let mut out = Vec::new();
    let mut ids: Vec<u64> = scope.state.sessions.keys().copied().collect();
    ids.sort_unstable();
    let mut grew = true;
    while grew {
        grew = false;
        for id in &ids {
            let Some(chat) = scope.state.sessions.get(id) else { continue };
            if under.contains(id) || !chat.parent.is_some_and(|parent| under.contains(&parent)) {
                continue;
            }
            under.push(*id);
            grew = true;
            if chat.archived || chat.done_at.is_some() || is_snoozed(chat.snoozed_until, false, false, now) {
                continue;
            }
            if let Some(row) = chat_row(data, &scope.project.scope().chat_key(*id), now) {
                out.push(row);
            }
        }
    }
    out.sort_by_key(|row| row.id);
    out
}

/// The tiles: every Chat the list shows on its own, each with the Subchats folded into it.
pub fn items(s: &State) -> Vec<(Row, Vec<Row>)> {
    s.sidebar
        .lists
        .entries
        .iter()
        .filter_map(|entry| match entry {
            Entry::Chat { row, depth: 0, .. } => Some(row.as_ref().clone()),
            _ => None,
        })
        .map(|row| {
            let under = family(s, &row);
            (row, under)
        })
        .collect()
}

impl State {
    pub fn sidebar_rail_hover(&mut self, key: &str, on: bool, tx: &mut Tx) {
        if on {
            self.timers.cancel(CLOSE_TIMER);
            let open = self.sidebar.rail_card.as_ref().is_some_and(|at| self.surfaces.is_open(&card_key(at)));
            let switching = open && self.sidebar.rail_card.as_deref() != Some(key);
            crate::ui::hover::set(&mut self.sidebar.rail_card, Some(key.to_owned()), tx);
            if switching {
                self.surfaces.open(&card_key(key));
            } else if !open && !self.timers.pending(OPEN_TIMER) {
                self.timers.after(OPEN_TIMER, HOVER_DELAY, |s: &mut State| {
                    if let Some(key) = s.sidebar.rail_card.clone()
                        && !s.surfaces.any_open()
                    {
                        s.surfaces.open(&card_key(&key));
                    }
                });
            }
        } else {
            self.timers.cancel(OPEN_TIMER);
            self.timers.after(CLOSE_TIMER, HOVER_GRACE, State::sidebar_close_rail_card);
            tx.live_only();
        }
    }

    pub fn sidebar_close_rail_card(&mut self) {
        self.timers.cancel(OPEN_TIMER);
        if let Some(key) = self.sidebar.rail_card.take()
            && self.surfaces.is_open(&card_key(&key))
        {
            self.surfaces.close();
        }
    }
}

fn mark_dot(look: Look, row: &Row) -> El {
    let t = look.t;
    let ink = match row.mark {
        ChatMark::Question | ChatMark::Waiting | ChatMark::Interrupted => t.orange_ink,
        ChatMark::Idle if row.failed => t.red,
        ChatMark::Idle => t.ink4,
        ChatMark::Unread => t.accent,
        _ => t.ink3,
    };
    el().size(16.0, 16.0).center().child(dot(ink, 8.0))
}

fn subchat(look: Look, sub: &Row) -> El {
    let t = look.t;
    let label = chat_mark_presentation(sub.mark).label;
    let state = if sub.mark == ChatMark::Idle || label.is_empty() { "Idle" } else { label };
    let key = sub.key.clone();
    row()
        .key(format!("rail/subchat/{}", sub.key))
        .h(32.0)
        .px(8.0)
        .gap(8.0)
        .items_center()
        .radius(crate::theme::metrics::RADIUS_INLINE)
        .hover(t.hover2)
        .role("button")
        .label(sub.title.clone())
        .focusable(true)
        .press_on_return()
        .on_press_tx(move |s: &mut State, tx: &mut Tx| {
            s.sidebar_close_rail_card();
            s.pick_chat(&key, tx);
        })
        .child(mark_dot(look, sub))
        .child(text(sub.title.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).truncate().grow(1.0).shrink().min_w(0.0))
        .child(text(state).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).nowrap())
}

/// `ChatHoverCard` with its sub-Chats: the card of the Chat, then "Sub-Chats · N" and a row for each.
pub fn card(look: Look, chat: &Row, subchats: &[Row], digit: Option<u8>) -> El {
    let t = look.t;
    let mut out = col().key("rail/card").w_full().child(chat_card(look, chat, digit));
    if !subchats.is_empty() {
        out = out.child(
            col()
                .key("rail/subchats")
                .mt(2.0)
                .pt(8.0)
                .px(8.0)
                .pb(2.0)
                .border_sides([0.0, 1.0, 0.0, 0.0], t.line)
                .child(text(format!("Sub-Chats · {}", subchats.len())).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink3).pb(4.0))
                .child(col().gap(1.0).mx(-6.0).children(subchats.iter().map(|sub| subchat(look, sub)))),
        );
    }
    out
}

/// The open card, beside its tile, for the window's overlay layer.
pub fn overlay(s: &State, look: Look, layer: &mut Vec<El>) {
    if *s.sidebar_open {
        return;
    }
    let Some(key) = s.sidebar.rail_card.clone() else { return };
    if !s.surfaces.is_open(&card_key(&key)) {
        return;
    }
    let Some(chat) = items(s).into_iter().find(|(row, _)| row.key == key) else { return };
    let (row, under) = chat;
    let surface = raised(look, card(look, &row, &under, None).w(CARD_WIDTH))
        .key(card_key(&key))
        .role("dialog")
        .label(row.title.clone())
        .on_hover_change(|s: &mut State, on: bool, tx: &mut Tx| {
            if on {
                s.timers.cancel(CLOSE_TIMER);
                tx.live_only();
            } else {
                s.timers.after(CLOSE_TIMER, HOVER_GRACE, State::sidebar_close_rail_card);
                tx.live_only();
            }
        });
    layer.push(rune_kit::popover::anchored(&overlay_kit(look), surface, &tile_key(&key), Placement::RightStart, CARD_GAP));
}
