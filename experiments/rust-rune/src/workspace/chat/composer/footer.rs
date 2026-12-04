//! What sits around the composer card in `ChatComposer.tsx`: the PR pill in the row above it (a `StatusPill` in the
//! `pr-action` slot, `mr-auto`, 12 above the card) and the composer's note under it (`ComposerFooter`, `composerBlock`)
//! with Restore Chat for an archived Chat.

use rune::{Color, El, Shadow, Tx, el, row, text};

use crate::app::State;
use crate::icons::{self, IconSize};
use crate::logic::prs::blockers::BlockerTone;
use crate::theme::Look;
use crate::theme::elevation::{BLUR_CHIP, with_shadows};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, weight};
use crate::ui::button::{Button, DISABLED_OPACITY, Variant};
use crate::ui::motion::PRESS_SCALE;

/// `StatusPill`: `h-7 gap-1.5 rounded-full px-2.5 text-12`.
const PILL_HEIGHT: f32 = 28.0;
/// The pill row's `mb-3` less the wrap's `-mt-1.5`, plus its `p-1.5`: 12 from the row to the card.
const PILLS_GAP: f32 = 12.0;

fn ring(color: Color) -> Shadow {
    Shadow { x: 0.0, y: 0.0, blur: 0.0, spread: 1.0, color, inset: false }
}

/// The PR pill row, when the Chat's PRs have a blocker left to act on.
pub fn pills(s: &State, look: Look) -> Option<El> {
    let t = look.t;
    let c = &s.composer;
    let pill = c.pr_pill()?;
    let (tint, ink) = match pill.blocker.tone() {
        BlockerTone::Red => (t.red, t.red_ink),
        BlockerTone::Orange => (t.orange, t.orange_ink),
    };
    let disabled = c.block.is_some() || c.running;
    let fill = t.surface.mix(tint, 0.09).alpha(0.68);
    let highlight = if t.is_dark() { Color::WHITE.alpha(0.08) } else { Color::WHITE.alpha(0.55) };
    let drop = if t.is_dark() { Color::BLACK.alpha(0.24) } else { t.ink.alpha(0.05) };
    let button = row()
        .key("composer/pr-pill")
        .role("button")
        .label(pill.blocker.action_label())
        .h(PILL_HEIGHT)
        .px(10.0)
        .gap(6.0)
        .items_center()
        .radius(PILL_HEIGHT / 2.0)
        .fill(fill)
        .backdrop_blur(BLUR_CHIP)
        .child(icons::glyph(&icons::GIT_PULL_REQUEST, IconSize::S12, ink))
        .child(text(pill.blocker.action_label()).font(look.ui(weight(TEXT_12, MEDIUM))).color(ink).nowrap());
    let button =
        with_shadows(button, [ring(tint.alpha(0.25)), Shadow { x: 0.0, y: 1.0, blur: 0.0, spread: 0.0, color: highlight, inset: true }])
            .box_shadow(Shadow { x: 0.0, y: 1.0, blur: 2.0, spread: 0.0, color: drop, inset: false });
    let button = if disabled {
        button.opacity(DISABLED_OPACITY).disabled(true)
    } else {
        button.hover(t.hover).press_scale(PRESS_SCALE).on_press(|s: &mut State| s.composer_run_pr_action())
    };
    Some(row().key("composer/pills").w_full().mb(PILLS_GAP).child(button).child(el().grow(1.0)))
}

/// The note under a Chat that takes no messages, and Restore Chat when it is archived.
pub fn note(s: &State, look: Look) -> Option<El> {
    let t = look.t;
    let block = s.composer.block?;
    let line = text(block.note).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).wrap().mt(6.0).px(8.0);
    let restore = block.restore.then(|| {
        Button::new("composer/restore", "Restore Chat")
            .variant(Variant::Ghost)
            .on_press(|s: &mut State, _: &mut Tx| s.composer_restore())
            .build(look)
    });
    Some(rune::col().key("composer/note").w_full().items_start().child(line).children(restore))
}
