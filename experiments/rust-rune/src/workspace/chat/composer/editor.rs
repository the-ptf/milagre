//! The composer card (`PromptComposer.tsx`): the attachments, the prompt editor and the bar in one `surface` card
//! with a `line-strong` border, the `@` / `/` menu above it. The editor is a rune-edit [`text_input`] whose pills are
//! the prompt's chips (`prompt.rs`); its keys run through [`State::composer_key`] before the editor sees them, its
//! pastes through [`State::composer_paste`], and files dropped anywhere on the card attach.

use rune::{El, auto_grow, col, text_input};

use super::{COMPOSER_PAD, COMPOSER_RADIUS, PROMPT_LINES, attachments, bar, menu, prompt};
use crate::app::State;
use crate::logic::prompts::mentions::PROMPT_PLACEHOLDER;
use crate::theme::Look;
use crate::ui::overlay::Layer;

/// The card's key, which the menu anchors to.
pub const CARD: &str = "composer";
/// The prompt editor's key.
pub const INPUT: &str = "composer/input";

/// The prompt editor.
pub fn input(s: &State, look: Look) -> El {
    let t = look.t;
    let c = &s.composer;
    let placeholder = c.send_state().running_placeholder().unwrap_or(PROMPT_PLACEHOLDER);
    let field = text_input(&c.edit, look.ap.chat())
        .key(INPUT)
        .label("Prompt")
        .color(t.ink)
        .placeholder(placeholder, t.ink4)
        .caret(t.ink, t.accent.alpha(0.25))
        .pill_style(prompt::pill_style(look))
        .pill_copy_text(prompt::pill_copy)
        .on_edit(|s: &mut State| &mut s.composer.edit)
        .on_input_change(|s: &mut State, _| s.composer_changed())
        .on_input_key(|s: &mut State, key, tx| s.composer_key(key, tx))
        .on_input_paste(|s: &mut State, content, _| s.composer_paste(content));
    auto_grow(field, PROMPT_LINES.0, PROMPT_LINES.1)
}

/// The card, and its menu in `layer`.
pub fn card(s: &State, look: Look, layer: &mut Layer) -> El {
    let t = look.t;
    let c = &s.composer;
    let width = look.ap.column_width(f32::INFINITY);
    menu::layer(c, look, CARD, width, layer);
    col()
        .key(CARD)
        .role("group")
        .label("Composer")
        .w_full()
        .padding(COMPOSER_PAD)
        .gap(8.0)
        .radius(COMPOSER_RADIUS)
        .border(1.0, t.line_strong)
        .fill(t.surface)
        .on_drop_files(|s: &mut State, paths, _| s.composer_attach(paths.to_vec()))
        .children(attachments::view(&c.attachments, c.error.as_deref(), look))
        .child(col().w_full().px(2.0).child(input(s, look)))
        .child(bar::view(s, look, layer))
}
