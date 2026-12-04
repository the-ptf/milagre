//! The `.markdown` rules of `apps/desktop/app/src/styles.css` as a kit [`MarkdownStyle`], from theme tokens and the
//! user's Chat and code sizes only.

use rune::{Color, TextStyle};
use rune_kit::MarkdownStyle;

use super::code::syntax_theme;
use crate::theme::typography::{REGULAR, SEMIBOLD, TEXT_12, TEXT_13, weight};
use crate::theme::{Look, kit};

/// `.markdown h1`, `h2`, `h3` in em; `h4` and deeper are 1em.
pub const HEADING_EM: [f32; 4] = [18.0 / 14.0, 16.0 / 14.0, 15.0 / 14.0, 1.0];
/// `.markdown :where(h1..h6)` line height.
pub const HEADING_LINE: f32 = 1.35;
/// `CODE_CHIP`'s `text-[0.875em]`.
pub const CHIP_EM: f32 = 0.875;
/// `leading-[1.6]` on a code block's `pre`.
pub const CODE_LINE: f32 = 1.6;
/// `.markdown :where(p, ul, ol, blockquote)`: `margin-block: 0.5em`.
const BLOCK_EM: f32 = 0.5;
/// `.markdown :where(h1..h6)`: `margin-block: 1.25em 0.4em`.
const HEADING_MARGIN_EM: [f32; 2] = [1.25, 0.4];
/// `.markdown hr`: `margin-block: 1em`.
const RULE_EM: f32 = 1.0;
/// `--list-gutter: 1.35em`, and `li`'s `margin-block: 0.2em`.
const LIST_EM: [f32; 2] = [1.35, 0.2];
/// `blockquote`: `padding-left: 0.8em` beside a 2px rule.
const QUOTE_PAD_EM: f32 = 0.8;
const QUOTE_RULE: f32 = 2.0;
/// `my-2`: the room above and below a code block and a table.
pub const BLOCK_MARGIN: f32 = 8.0;
/// `px-3 py-2` inside a code block's `pre`.
pub const CODE_PAD: [f32; 2] = [12.0, 8.0];
/// `px-1` on an inline code chip.
pub const CHIP_PAD: f32 = 4.0;
/// `.markdown :where(th, td)`: `padding: 0.3em 0.65em` at the table's 12px.
const CELL_PAD_EM: [f32; 2] = [0.65, 0.3];

/// Chat text at the user's size.
pub fn body(look: Look) -> TextStyle {
    look.ap.chat()
}

/// Heading `level` (1 to 4) over the Chat size.
pub fn heading(look: Look, level: usize) -> TextStyle {
    let chat = body(look);
    let size = chat.size * HEADING_EM[level.clamp(1, 4) - 1];
    TextStyle { size, line_height: size * HEADING_LINE, weight: SEMIBOLD, ..chat }
}

/// Code at the user's code size on the code block's 1.6 line.
pub fn code(look: Look) -> TextStyle {
    let code = look.ap.code();
    TextStyle { line_height: code.size * CODE_LINE, ..code }
}

/// `.markdown table`'s 12px on the Chat line height.
fn table(look: Look) -> TextStyle {
    let step = look.ui(weight(TEXT_12, REGULAR));
    TextStyle { line_height: step.size * 1.6, ..step }
}

/// The diagram's labels (`text-13` on the diagram box).
fn diagram_font(look: Look) -> TextStyle {
    look.ui(weight(TEXT_13, REGULAR))
}

/// Pele's `--pele-surface` (`ink` 6% over `inset`), `--pele-surface-alt` (11%) and `--pele-border` (28%).
fn diagram_mix(look: Look, amount: f32) -> Color {
    look.t.inset.mix(look.t.ink, amount)
}

/// The style a message's markdown is drawn with. Code blocks draw bare here: their frame, header and Copy come
/// from [`super::code::frame`], so the kit's card has no fill, border or corner of its own.
pub fn markdown_style(look: Look) -> MarkdownStyle {
    let t = look.t;
    let chat = body(look);
    let em = chat.size;
    let block = em * BLOCK_EM;
    let mut style = MarkdownStyle::from_kit(&kit(look))
        .text(t.ink)
        .muted(t.ink3)
        .heading_color(t.ink)
        .link(t.accent_ink)
        .link_hover(t.accent_ink)
        .strong_weight(SEMIBOLD)
        .strong_color(t.ink)
        .body_font(chat)
        .inline_code_bg(t.hover2)
        .inline_code_text(t.ink)
        .inline_code_font(CHIP_EM, REGULAR)
        .inline_code_pad(CHIP_PAD)
        .code_block(Color::TRANSPARENT, Color::TRANSPARENT)
        .code_block_radius(0.0)
        .code_block_padding(CODE_PAD[0], CODE_PAD[1])
        .code_block_font(code(look))
        .code_margin(BLOCK_MARGIN, BLOCK_MARGIN)
        .paragraph_margin(block, block)
        .list_margin(block, block)
        .list(em * LIST_EM[0], em * LIST_EM[1])
        .quote(t.line_strong, QUOTE_RULE, em * QUOTE_PAD_EM, t.ink2)
        .quote_margin(block, block)
        .rule(t.line)
        .rule_margin(em * RULE_EM, em * RULE_EM)
        .table(t.line, t.inset)
        .table_column_rules(Some(t.line))
        .table_header_text(t.ink)
        .table_header_weight(SEMIBOLD)
        .table_font(table(look))
        .table_cell_padding(TEXT_12.size * CELL_PAD_EM[0], TEXT_12.size * CELL_PAD_EM[1])
        .table_margin(BLOCK_MARGIN, BLOCK_MARGIN)
        .table_column_align(false)
        .diff(t.diff_add, t.diff_remove)
        .syntax_theme(syntax_theme(t))
        .diagram(diagram_mix(look, 0.06), diagram_mix(look, 0.28), t.ink2)
        .diagram_surface(Color::TRANSPARENT, Color::TRANSPARENT, diagram_mix(look, 0.11))
        .diagram_note(diagram_mix(look, 0.11), diagram_mix(look, 0.28))
        .diagram_font(diagram_font(look));
    for level in 1..=4u8 {
        let font = heading(look, level as usize);
        style = style.heading_font(level, font).heading_margin(level, font.size * HEADING_MARGIN_EM[0], font.size * HEADING_MARGIN_EM[1]);
    }
    style
}
