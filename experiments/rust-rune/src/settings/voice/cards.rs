//! The compact choice cards Voice picks with (`ChoiceCards compact` in `ChatDisplayChoices.tsx`): two columns, each a
//! small picture of the choice over a radio and its label, then its description. The pictures are
//! `ShortcutPreview` and `DictationPreview`.

use std::rc::Rc;

use rune::{El, col, el, row, text};

use super::super::rows::{light, lit, row_key};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CHIP, RADIUS_CONTROL};
use crate::theme::typography::{SEMIBOLD, TEXT_11, TEXT_12, TEXT_13, weight};

/// One card: its id, label and description.
pub struct Choice {
    pub id: &'static str,
    pub label: &'static str,
    pub description: &'static str,
}

type Pick = Rc<dyn Fn(&mut State, &'static str)>;

/// The 16-point radio of a card (`CheckboxBox radio`): an ink disc with an `on-ink` dot when picked.
pub fn radio(look: Look, on: bool) -> El {
    let t = look.t;
    let b = el().size(16.0, 16.0).radius(8.0).center().a11y_hidden();
    if on {
        b.fill(t.ink).border(1.0, t.ink).child(el().size(8.0, 8.0).radius(4.0).fill(t.on_ink))
    } else {
        b.fill(t.surface).border(1.0, t.ink3)
    }
}

/// Compact choice cards in two columns, `selected` picked; `preview` draws each card's picture.
#[allow(clippy::too_many_arguments)]
pub fn compact(
    look: Look,
    s: &State,
    key: &str,
    label: &str,
    choices: &[Choice],
    selected: &str,
    preview: impl Fn(&'static str) -> El,
    pick: impl Fn(&mut State, &'static str) + 'static,
) -> El {
    let t = look.t;
    let pick: Pick = Rc::new(pick);
    let mut grid = col().key(key).role("radiogroup").label(label).focus_group().gap(12.0).w_full();
    for pair in choices.chunks(2) {
        let mut line = row().gap(12.0).w_full();
        for choice in pair {
            let on = choice.id == selected;
            let id = choice.id;
            let pick = pick.clone();
            let picture = col()
                .w_full()
                .h(64.0)
                .padding(8.0)
                .gap(4.0)
                .radius(RADIUS_CONTROL)
                .fill(t.inset)
                .clip_rounded(RADIUS_CONTROL)
                .child(preview(id));
            let mut card = col()
                .key(row_key(choice.label))
                .role("radio")
                .label(choice.label)
                .description(choice.description)
                .checked(on)
                .focusable(true)
                .grow(1.0)
                .w(0.0)
                .min_w(0.0)
                .px(16.0)
                .py(12.0)
                .gap(8.0)
                .radius(RADIUS_CARD)
                .border(if on { 2.0 } else { 1.0 }, if on { t.ink } else { t.line })
                .fill(t.surface)
                .no_window_drag()
                .child(picture.a11y_hidden())
                .child(
                    row()
                        .gap(8.0)
                        .center_y()
                        .child(radio(look, on))
                        .child(text(choice.label).font(look.ui(weight(TEXT_13, SEMIBOLD))).color(t.ink).min_w(0.0).truncate()),
                )
                .child(text(choice.description).font(look.ui(TEXT_12)).color(t.ink3).w_full().wrap())
                .on_press(move |s: &mut State| pick(s, id));
            card = if lit(s, choice.label) { light(s, choice.label, card) } else { card.hover(t.hover) };
            line = line.child(card);
        }
        grid = grid.child(line);
    }
    grid
}

/// `ShortcutPreview`: the key held down beside a wave, or pressed once on each side of it.
pub fn shortcut(look: Look, hold: bool, key: &str) -> El {
    let t = look.t;
    let cap = |pressed: bool| {
        let c = row()
            .h(24.0)
            .w(48.0)
            .center()
            .radius(RADIUS_CONTROL)
            .border(1.0, t.line_strong)
            .child(text(key).font(look.ui(weight(TEXT_11, SEMIBOLD))).color(t.ink2).nowrap());
        if pressed { c.fill(t.line).offset(0.0, 1.0) } else { c.fill(t.surface) }
    };
    let wave = |share: f32| el().h(6.0).w_frac(share).shrink().radius(3.0).fill(t.accent.alpha(0.5));
    let line = row().w_full().max_w(224.0).h_full().center().gap(8.0);
    let line = if hold { line.child(cap(true)).child(wave(0.6)) } else { line.child(cap(false)).child(wave(0.4)).child(cap(false)) };
    row().w_full().h_full().center().child(line)
}

/// `DictationPreview`: the words land in the composer to edit, or go straight out as a message.
pub fn dictation(look: Look, sent: bool) -> El {
    let t = look.t;
    let bubble = |share: f32, fill| el().h(10.0).w_frac(share).radius(RADIUS_CHIP).fill(fill).self_end();
    let composer = row()
        .w_full()
        .h(if sent { 18.0 } else { 26.0 })
        .px(6.0)
        .gap(4.0)
        .center_y()
        .radius(13.0)
        .border(1.0, t.line_strong)
        .fill(t.surface);
    let composer = if sent {
        composer.justify_end().child(icons::glyph(&icons::MIC_01, IconSize::S12, t.ink3))
    } else {
        composer.child(el().h(4.0).grow(1.0).radius(2.0).fill(t.ink4)).child(el().h(14.0).w(2.0).fill(t.accent)).child(
            el().ml(4.0).size(20.0, 20.0).radius(10.0).center().fill(t.ink).child(icons::glyph(
                &icons::ARROW_UP_01,
                IconSize::S12,
                t.surface,
            )),
        )
    };
    let mut stack = col().w_full().max_w(192.0).h_full().gap(4.0).justify_center().child(bubble(0.6, t.line));
    if sent {
        stack = stack.child(bubble(0.72, t.ink4));
    }
    row().w_full().h_full().justify_center().child(stack.child(composer))
}
