//! The Details overlay (`.details-glass`): a 300-point glass card under the strip, flush with the Chat area's
//! right edge, as tall as its sections up to 12 points above the window's bottom, over the Chat. Its corner toggle
//! opens and closes it for every Chat; its sections fold for the session.
//!
//! Each section is a heading row (a 12-point medium `ink-3` label, with a chevron when it folds) and 32-point rows:
//! a 16-point `ink-3` glyph, the text in 13 `ink-2`, the value in 12 `ink-3`. A row with text to copy copies it.

use rune::{El, ScrollSpec, col, row, text};

use super::model::{DetailRow, DetailSection};
use super::{CHROME_HEIGHT, GUTTER, chat_right};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::elevation::{BLUR_CHIP, glass, shadow_glass, with_shadows};
use crate::theme::metrics::{RADIUS_CONTROL, RADIUS_WINDOW};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, TEXT_13, weight};

pub const WIDTH: f32 = 300.0;
pub const ROW: f32 = 32.0;
/// A row's inset in the card (`mx-2`) and its own padding (`px-2`).
pub const ROW_INSET: f32 = 8.0;
pub const ROW_PAD: f32 = 8.0;
/// The body's padding top and bottom and the gap between sections (`pt-3 pb-3 gap-3`), and each section's `pb-1`.
pub const BODY_PAD: f32 = 12.0;
pub const SECTION_PAD: f32 = 4.0;

fn row_frame(key: String) -> El {
    row().key(key).h(ROW).mx(ROW_INSET).px(ROW_PAD).gap(8.0).items_center().radius(RADIUS_CONTROL)
}

fn heading(s: &State, look: Look, section: &DetailSection) -> El {
    let t = look.t;
    let title = section.title;
    let label = text(title).font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink3);
    let frame = row_frame(format!("details/heading/{title}"));
    if !section.foldable {
        return frame.child(label);
    }
    let open = !s.details_folds.contains(&title);
    frame
        .hover(t.hover)
        .role("button")
        .expanded(open)
        .on_press(move |s: &mut State| {
            if !s.details_folds.insert(title) {
                s.details_folds.remove(title);
            }
        })
        .child(label.grow(1.0).min_w(0.0))
        .child(icons::glyph(if open { &icons::ARROW_DOWN_01 } else { &icons::ARROW_RIGHT_01 }, IconSize::S14, t.ink3))
}

fn detail_row(look: Look, section: &str, i: usize, r: &DetailRow) -> El {
    let t = look.t;
    let mut e = row_frame(format!("details/{section}/{i}"))
        .child(icons::glyph(r.icon, IconSize::S16, t.ink3))
        .child(text(r.label.clone()).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2).truncate().shrink().grow(1.0).min_w(0.0))
        .children(
            (!r.value.is_empty())
                .then(|| text(r.value.clone()).font(look.ui(weight(TEXT_12, REGULAR))).color(if r.warn { t.orange_ink } else { t.ink3 })),
        );
    if !r.full.is_empty() {
        let full = r.full.clone();
        e = e
            .hover(t.hover)
            .role("button")
            .label(format!("Copy {}", r.full))
            .on_press_tx(move |_: &mut State, tx: &mut rune::Tx| crate::platform::clipboard::copy_rich_text(tx, &full, None));
        if r.full != r.label {
            e = e.help(r.full.clone());
        }
    }
    e
}

fn section(s: &State, look: Look, section: &DetailSection) -> El {
    let open = !section.foldable || !s.details_folds.contains(&section.title);
    let mut c = col().key(format!("details/section/{}", section.title)).pb(SECTION_PAD).child(heading(s, look, section));
    if open {
        c = c.children(section.rows.iter().enumerate().map(|(i, r)| detail_row(look, section.title, i, r)));
        if section.rows.is_empty()
            && let Some(empty) = section.empty
        {
            c = c.child(row().h(ROW).px(16.0).items_center().child(text(empty).font(look.ui(weight(TEXT_13, REGULAR))).color(look.t.ink3)));
        }
    }
    c
}

/// The overlay, while it is open and a Chat is.
pub fn view(s: &State, look: Look) -> Option<El> {
    if !s.layout.details_open || s.open.is_none() {
        return None;
    }
    let t = look.t;
    let right = chat_right(s);
    let card = col()
        .key("details")
        .absolute(right - WIDTH, CHROME_HEIGHT)
        .w(WIDTH)
        .max_h((s.window[1] - CHROME_HEIGHT - GUTTER).max(0.0))
        .radius(RADIUS_WINDOW)
        .fill(glass(t))
        .backdrop_blur(BLUR_CHIP)
        .role("complementary")
        .label("Details")
        .child(
            col()
                .key("details/body")
                .w_full()
                .min_h(0.0)
                .shrink()
                .py(BODY_PAD)
                .gap(BODY_PAD)
                .clip_rounded(RADIUS_WINDOW)
                .scroll(ScrollSpec::default())
                .children(s.model.chat.details.iter().map(|d| section(s, look, d))),
        );
    Some(with_shadows(card, shadow_glass(t)))
}
