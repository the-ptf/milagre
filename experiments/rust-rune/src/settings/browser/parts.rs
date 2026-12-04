//! Pieces the Skills, Connectors, Secrets and Browser pages share beyond `rows`: the round badge, a section label over
//! a divided list, an inline error (`InlineError`) and a compact empty state (`EmptyState size="compact"`).

use rune::{El, col, el, row, text};

use crate::theme::Look;
use crate::theme::metrics::RADIUS_CARD;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_11, TEXT_12, TEXT_13, weight};

pub use crate::workspace::panel::changes::kit::mono;

/// `rounded-full bg-field px-2 py-px text-11 font-medium text-ink-2`.
pub fn pill(look: Look, label: &str) -> El {
    let t = look.t;
    row()
        .px(8.0)
        .py(1.0)
        .radius(999.0)
        .fill(t.field)
        .center()
        .child(text(label).font(look.ui(weight(TEXT_11, MEDIUM))).color(t.ink2).nowrap())
}

/// `SectionLabel` with `mb-2 px-1`: `text-12` medium `ink-3`.
pub fn section_label(look: Look, title: &str) -> El {
    text(title).font(look.ui(weight(TEXT_12, MEDIUM))).color(look.t.ink3).px(4.0).mb(8.0).role("heading").level(2)
}

/// `divide-y divide-line rounded-card border border-line bg-surface`: `rows` in one card.
pub fn list(look: Look, rows: Vec<El>) -> El {
    let t = look.t;
    let mut card = col().w_full().radius(RADIUS_CARD).border(1.0, t.line).fill(t.surface).clip_rounded(RADIUS_CARD);
    for (i, r) in rows.into_iter().enumerate() {
        if i > 0 {
            card = card.child(el().h(1.0).w_full().fill(t.line));
        }
        card = card.child(r);
    }
    card
}

/// `InlineError`: red ink at 13 or 12.
pub fn inline_error(look: Look, words: &str, size: f32) -> El {
    let style = if size <= 12.0 { TEXT_12 } else { TEXT_13 };
    text(words).font(look.ui(weight(style, REGULAR))).color(look.t.red_ink).w_full().wrap().role("alert")
}

/// `EmptyState size="compact"`: one muted `text-12` line, centred in `px-3 py-6`.
pub fn empty_compact(look: Look, key: &str, words: &str) -> El {
    col()
        .key(key)
        .role("status")
        .w_full()
        .px(12.0)
        .py(24.0)
        .center()
        .child(text(words).font(look.ui(weight(TEXT_12, REGULAR))).color(look.t.ink3).wrap())
}
