//! The composer surface (`PromptComposer.tsx`, `.promptbar-surface` in `styles.css`): main's `surface` at 76% over a
//! chip blur, drawn opaque as that glass reads over the page, solid `surface` while the `@` or
//! `/` tray rises from behind it; a `line` border, radius 14, padding 12 and gap 8, holding the attachments, the image error and the
//! grid of the prompt editor over the bar. The editor is a rune-edit [`text_input`] whose pills are the prompt's chips
//! (`prompt.rs`); its keys run through [`State::composer_key`] before the editor sees them, its pastes through
//! [`State::composer_paste`], and files dropped anywhere on the card attach. While the agent waits on a question its
//! banner heads the card and its typed answer takes the prompt's place (`QuestionPromptComposer`).

use rune::{El, Shadow, auto_grow, col, row, text};

use super::{COMPOSER_PAD, COMPOSER_RADIUS, attachments, bar, prompt};
use crate::app::State;
use crate::logic::prompts::mentions::PROMPT_PLACEHOLDER;
use crate::theme::elevation::{composite, glass_fill, ring, shadow_composer, with_shadows};
use crate::theme::typography::{REGULAR, TEXT_12, resize, weight};
use crate::theme::{Look, Theme};
use crate::ui::field::entry;
use crate::ui::overlay::Layer;
use crate::workspace::chat::transcript::question;

/// The card's key, which the menu and the picker anchor to.
pub const CARD: &str = "composer";
/// The prompt editor's key.
pub const INPUT: &str = "composer/input";
/// The editor box: `min-h-[68px]`, `maxHeight={100}`, `px-2 py-2`, `leading-5`.
const EDITOR_MIN: f32 = 68.0;
const EDITOR_MAX: f32 = 100.0;
const EDITOR_PAD: f32 = 8.0;
const EDITOR_LINE: f32 = 20.0;
/// The compact editor: `min-h-7 px-1 py-1`.
const COMPACT_MIN: f32 = 28.0;
const COMPACT_PAD: f32 = 4.0;
/// The editor is taller than this once the text takes a second line (`text > lineHeight * 1.5`).
pub const COMPACT_WRAP: f32 = EDITOR_LINE * 1.5 + 2.0 * COMPACT_PAD;
/// The card's padding when compact (`p-2`).
const COMPACT_CARD_PAD: f32 = 8.0;
/// The card's `border`, which takes room in CSS and not in Rune: its padding adds it back.
const BORDER: f32 = 1.0;
/// `.promptbar-surface[data-ultracode]`: its purple-tinted surface at 80%.
const ULTRACODE_ALPHA: f32 = 0.80;

/// `.promptbar-surface`'s two drops, and the still glow `prefers-reduced-motion` gives Ultracode.
fn shadows(t: &Theme, ultracode: bool) -> Vec<Shadow> {
    if ultracode {
        vec![ring(t.purple.alpha(0.16), 2.0), Shadow { x: 0.0, y: 0.0, blur: 8.0, spread: 0.0, color: t.purple.alpha(0.30), inset: false }]
    } else {
        shadow_composer(t)
    }
}

/// The key of the field the composer types into: the prompt, or the answer while a question waits.
pub fn prompt_key(s: &State) -> String {
    question::answer_field(s).unwrap_or_else(|| INPUT.to_owned())
}

/// The prompt editor: `text-[chat-size + 1px] leading-5`, 68 high at rest and 100 at most before it scrolls.
pub fn input(s: &State, look: Look, compact: bool) -> El {
    let _t = look.t;
    let c = &s.composer;
    let placeholder = c.placeholder().unwrap_or(PROMPT_PLACEHOLDER);
    let font = weight(resize(look.ap.chat(), 1.0), REGULAR).lh(EDITOR_LINE);
    if let Some(answer) = question::answer_input(s, look, font) {
        return sized(answer, false);
    }
    let field = entry(look, &c.edit, font, placeholder)
        .key(INPUT)
        .label("Prompt")
        .pill_style(prompt::pill_style(look))
        .pill_copy_text(prompt::pill_copy)
        .spans(super::dictation::view::provisional_spans(s, look))
        .on_edit(|s: &mut State| &mut s.composer.edit)
        .on_input_change(|s: &mut State, _| s.composer_changed())
        .on_input_key(|s: &mut State, key, tx| s.composer_key(key, tx))
        .on_input_paste(|s: &mut State, content, _| s.composer_paste(content));
    sized(field, compact)
}

fn sized(field: El, compact: bool) -> El {
    let (min, pad) = if compact { (COMPACT_MIN, COMPACT_PAD) } else { (EDITOR_MIN, EDITOR_PAD) };
    let inner = (min - pad * 2.0, EDITOR_MAX - pad * 2.0);
    let grow = auto_grow(field, 1, (inner.1 / EDITOR_LINE).ceil() as usize).min_h(inner.0).max_h(inner.1);
    let grow =
        if compact { grow.on_layout_tx(|s: &mut State, rect: [f32; 4], tx: &mut rune::Tx| s.composer_measure(rect[3], tx)) } else { grow };
    col().w_full().padding(pad).child(grow)
}

/// The card, opaque so the transcript scrolling under it and the `@` or `/` or babysit tray rising from behind it stay hidden.
pub fn card(s: &State, look: Look, layer: &mut Layer) -> El {
    let t = look.t;
    let c = &s.composer;
    let under = t.page;
    let (border, fill) = if c.ultracode {
        (t.purple.alpha(0.55), composite(composite(t.purple, 0.12, t.surface), ULTRACODE_ALPHA, under))
    } else if c.token().is_some() || c.babysit.status.is_some() {
        (t.line, t.surface)
    } else {
        (t.line, glass_fill(t, under))
    };
    let compact = s.composer_one_row();
    let body = if compact {
        let [attach, chip, trailing] = bar::parts(s, look, layer);
        row()
            .key("composer/compact")
            .w_full()
            .items_center()
            .gap(4.0)
            .child(attach)
            .child(input(s, look, true).grow(1.0).min_w(0.0))
            .child(chip)
            .child(trailing)
    } else {
        col().w_full().gap(6.0).child(input(s, look, false)).child(bar::view(s, look, layer))
    };
    let surface = col()
        .key(CARD)
        .role("group")
        .label("Composer")
        .w_full()
        .padding(if compact { COMPACT_CARD_PAD } else { COMPOSER_PAD } + BORDER)
        .gap(8.0)
        .radius(COMPOSER_RADIUS)
        .border(BORDER, border)
        .fill(fill)
        .on_layout_tx(super::Anchors::keep(|a| &mut a.card))
        .children(question::header(s, look))
        .children(attachments::view(&c.attachments, look).filter(|_| question::asking(s).is_none()))
        .children(c.error.as_deref().map(|error| text(error).font(look.ui(weight(TEXT_12, REGULAR))).color(t.red_ink).wrap().px(8.0)))
        .child(body);
    with_shadows(surface, shadows(t, c.ultracode))
}
