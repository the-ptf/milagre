//! Code blocks (WP-15): `CodeBlock.tsx`'s frame, header and Copy around the kit's code card, and the desktop's
//! Shiki colours on Rune's highlighter.
//!
//! The desktop highlights with Shiki's CSS-variables theme: every TextMate scope lands in one of ten `--shiki-*`
//! buckets, and `lib/theme-sheet.ts` fills each with one of the theme's syntax colours. Rune's highlighter names
//! tokens by [`Syntax`] kind instead; [`bucket`] sends each kind to the bucket the scopes behind it mostly fall into,
//! so the colours are the live theme's `syntax` and a theme switch recolours without highlighting again.

use std::hash::{Hash, Hasher};
use std::rc::Rc;

use pulldown_cmark::{CodeBlockKind, Event, Parser, Tag, TagEnd};
use rune::{El, TextStyle, col, row, text};
use rune_kit::syntax::{Highlight, Highlighter, Syntax, SyntaxTheme, builtin};

use super::fences::{original_fence, resolve_code_language};
use crate::app::State;
use crate::icons;
use crate::theme::colors::SyntaxColors;
use crate::theme::metrics::{CONTROL_SM, CONTROL_XS, RADIUS_CONTROL};
use crate::theme::typography::{REGULAR, TEXT_11};
use crate::theme::{Look, Theme};
use crate::ui::icon_button;

/// `MAX_HIGHLIGHT_CHARS` in `highlighter.ts`, in UTF-16 units as JavaScript counts a string.
pub const MAX_HIGHLIGHT_CHARS: usize = 40_000;
/// The code block's header: `h-7`.
pub const HEADER_HEIGHT: f32 = CONTROL_SM;
/// The header's `pl-3` and `pr-1.5`.
const HEADER_PAD: [f32; 2] = [12.0, 6.0];
/// `px-3`: the code's inset from the block's sides.
pub const CODE_PAD_X: f32 = 12.0;
/// The hairline under the header and around the block (`border`).
pub const FRAME_BORDER: f32 = 1.0;

/// Shiki's CSS-variables buckets, the ones `theme-sheet.ts` fills.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Bucket {
    /// `--shiki-foreground`: unscoped text, and `markup.inserted/deleted` (their variables are never set).
    Foreground,
    Comment,
    Keyword,
    /// `--shiki-token-string` and `--shiki-token-string-expression`.
    String,
    /// `--shiki-token-constant`: numbers, `constant.language`, `support.*`.
    Constant,
    /// `--shiki-token-function`: functions, `entity.name.type`, attribute names.
    Function,
    /// `--shiki-token-parameter`.
    Parameter,
    Punctuation,
    /// `--shiki-token-link`.
    Link,
}

impl Bucket {
    /// `theme-sheet.ts` `SHIKI`: which syntax colour fills the bucket.
    pub fn color(self, syntax: &SyntaxColors) -> rune::Color {
        match self {
            Bucket::Foreground => syntax.plain,
            Bucket::Comment => syntax.comment,
            Bucket::Keyword => syntax.keyword,
            Bucket::String => syntax.string,
            Bucket::Constant => syntax.number,
            Bucket::Function => syntax.function,
            Bucket::Parameter => syntax.property,
            Bucket::Punctuation => syntax.punctuation,
            Bucket::Link => syntax.type_,
        }
    }
}

/// Every kind Rune's highlighter names.
pub const KINDS: [Syntax; 17] = [
    Syntax::Keyword,
    Syntax::String,
    Syntax::Number,
    Syntax::Comment,
    Syntax::Type,
    Syntax::Function,
    Syntax::Property,
    Syntax::Punctuation,
    Syntax::Inserted,
    Syntax::Deleted,
    Syntax::Parameter,
    Syntax::Heading,
    Syntax::Link,
    Syntax::Operator,
    Syntax::Regex,
    Syntax::Attribute,
    Syntax::Variable,
];

/// The Shiki bucket of a Rune token kind. Where a kind lumps scopes Shiki colours apart, the scope most frequent in
/// agent replies (TypeScript, shell, Rust) decides: types are `support.type` (constant), properties are
/// `variable.other.property` (unscoped), operators are `keyword.operator`, attributes `entity.other.attribute-name`
/// (function), and a heading has no Shiki colour.
pub fn bucket(kind: Syntax) -> Bucket {
    match kind {
        Syntax::Keyword | Syntax::Operator => Bucket::Keyword,
        Syntax::String | Syntax::Regex => Bucket::String,
        Syntax::Number | Syntax::Type => Bucket::Constant,
        Syntax::Comment => Bucket::Comment,
        Syntax::Function | Syntax::Attribute => Bucket::Function,
        Syntax::Punctuation => Bucket::Punctuation,
        Syntax::Parameter => Bucket::Parameter,
        Syntax::Link => Bucket::Link,
        _ => Bucket::Foreground,
    }
}

/// Rune's syntax theme in the theme's Shiki colours.
pub fn syntax_theme(t: &Theme) -> SyntaxTheme {
    KINDS.iter().fold(SyntaxTheme::neutral(t.is_dark()), |theme, kind| theme.with(*kind, bucket(*kind).color(&t.syntax)))
}

/// The fenced code a settled snapshot of a block holds, in order, without the newline before a closing fence.
fn settled_fences(block: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut current: Option<String> = None;
    for event in Parser::new(block) {
        match event {
            Event::Start(Tag::CodeBlock(CodeBlockKind::Fenced(_))) => current = Some(String::new()),
            Event::Text(text) => {
                if let Some(code) = current.as_mut() {
                    code.push_str(&text);
                }
            }
            Event::End(TagEnd::CodeBlock) => {
                if let Some(mut code) = current.take() {
                    if code.ends_with('\n') {
                        code.pop();
                    }
                    out.push(code);
                }
            }
            _ => {}
        }
    }
    out
}

/// What of `code` is highlighted while its reply streams (`CodeBlock`'s `settled` and `tail`): all of it once it
/// has held still, else the complete lines of the version it last held still at, or nothing (`None`) when that
/// version has no complete line or is not where `code` starts.
pub fn settled_part<'a>(code: &'a str, settled_block: &str) -> Option<&'a str> {
    let target = settled_fences(settled_block).into_iter().filter(|fence| code.starts_with(fence.as_str())).max_by_key(String::len)?;
    if target == code {
        return Some(code);
    }
    target.rfind('\n').map(|complete| &code[..complete])
}

/// The highlights of a code block: none for a language the desktop leaves plain or over [`MAX_HIGHLIGHT_CHARS`];
/// while streaming (`settled_block` set), only [`settled_part`].
pub fn highlights(lang: Option<&str>, code: &str, settled_block: Option<&str>) -> Vec<Highlight> {
    let Some(name) = resolve_code_language(lang.map(original_fence)) else { return Vec::new() };
    let target = match settled_block {
        Some(block) => match settled_part(code, block) {
            Some(target) => target,
            None => return Vec::new(),
        },
        None => code,
    };
    if target.encode_utf16().count() > MAX_HIGHLIGHT_CHARS {
        return Vec::new();
    }
    match name {
        "ini" => super::fence_colors::ini(target),
        "diff" => super::fence_colors::diff(target),
        _ => builtin(Some(name), target),
    }
}

/// The highlighter for a block of a reply: [`highlights`] with the block's settled snapshot while it streams.
pub fn highlighter(settled_block: Option<Rc<str>>) -> Highlighter {
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    settled_block.as_deref().hash(&mut hasher);
    let key = hasher.finish();
    Highlighter::new(move |lang, code| highlights(lang, code, settled_block.as_deref())).key(key)
}

/// The header's label: the fence in mono at 11.
fn label_font(look: Look) -> TextStyle {
    let code = look.ap.code();
    TextStyle { size: TEXT_11.size, line_height: TEXT_11.line_height, weight: REGULAR, ..code }
}

/// A Copy button that ticks for a moment after it copies `source`.
pub fn copy_button(look: Look, key: &str, source: &str, copied: bool, label: &str) -> El {
    let (icon, help) = if copied { (&icons::TICK_02, "Copied") } else { (&icons::COPY_01, label) };
    let (key_owned, source) = (key.to_string(), source.to_string());
    icon_button(look, &format!("{key}/copy"), icon, help, CONTROL_XS)
        .on_press_tx(move |s: &mut State, tx| s.markdown.copy(&key_owned, &source, tx))
}

/// The 28 px header row of a code block or diagram, its hairline below.
pub fn header(look: Look, key: &str, pad: [f32; 2]) -> El {
    row()
        .key(format!("{key}/header"))
        .w_full()
        .h(HEADER_HEIGHT)
        .items_center()
        .gap(4.0)
        .pl(pad[0])
        .pr(pad[1])
        .border_sides([0.0, 0.0, FRAME_BORDER, 0.0], look.t.line)
}

/// The rounded `border-line bg-inset` box around a code block or diagram.
pub fn shell(look: Look, key: &str) -> El {
    let t = look.t;
    col().key(key.to_string()).w_full().radius(RADIUS_CONTROL).border(FRAME_BORDER, t.line).fill(t.inset).clip_corners([RADIUS_CONTROL; 4])
}

/// The header's label in `font`, `ink3`, cut short when the header is narrow.
pub fn label(look: Look, key: &str, text_: &str, mono: bool) -> El {
    let font = if mono { label_font(look) } else { look.ui(TEXT_11) };
    text(text_.to_string()).key(format!("{key}/label")).font(font).color(look.t.ink3).truncate()
}

/// `CodeBlock`'s frame: the fence's name in mono and `header_end` over `body` (the kit's card, or whatever stands
/// in for it).
pub fn frame(look: Look, key: &str, name: &str, header_end: El, body: El) -> El {
    shell(look, key)
        .child(header(look, key, HEADER_PAD).justify_between().child(label(look, key, name, true)).child(header_end))
        .child(body)
}

/// A code block with its Copy: `label` over `card`.
pub fn code_block(look: Look, key: &str, label: &str, source: &str, copied: bool, card: El) -> El {
    frame(look, key, label, copy_button(look, key, source, copied, "Copy code"), card)
}

/// A shell code block's Run in Terminal: types `command` into a new Terminal in the open Chat. A failure stays on
/// its label, `error` ("Couldn't run in Terminal: …"), until the next press.
pub fn run_button(look: Look, key: &str, command: &str, error: Option<&str>) -> El {
    let (block, command) = (key.to_string(), command.to_string());
    icon_button(look, &format!("{key}/run"), &icons::PLAY, error.unwrap_or(RUN_LABEL), CONTROL_XS).on_press(move |s: &mut State| {
        s.terminals.run_error = None;
        crate::workspace::panel::terminal::open_new(s, Some(command.clone()), Some(block.clone()));
    })
}

/// The Run button's label while nothing failed.
pub const RUN_LABEL: &str = "Run in Terminal";

/// A shell code block: Run in Terminal before Copy, as `CodeBlock` puts them.
pub fn shell_block(look: Look, key: &str, label: &str, source: &str, copied: bool, run: (&str, Option<&str>), card: El) -> El {
    let buttons =
        row().items_center().child(run_button(look, key, run.0, run.1)).child(copy_button(look, key, source, copied, "Copy code"));
    frame(look, key, label, buttons, card)
}

#[cfg(test)]
mod tests {
    use super::*;
    use rune_kit::syntax::Paint;

    #[test]
    fn every_kind_takes_its_bucket_colour_in_both_schemes() {
        for t in [Theme::dark(), Theme::light()] {
            let theme = syntax_theme(t);
            for kind in KINDS {
                assert_eq!(theme.color(kind), bucket(kind).color(&t.syntax), "{kind:?}");
            }
        }
    }

    #[test]
    fn buckets_follow_theme_sheet() {
        let t = Theme::dark();
        assert_eq!(Bucket::Constant.color(&t.syntax), t.syntax.number, "--shiki-token-constant is `number`");
        assert_eq!(Bucket::Parameter.color(&t.syntax), t.syntax.property);
        assert_eq!(Bucket::Link.color(&t.syntax), t.syntax.type_);
        assert_eq!(bucket(Syntax::Keyword), Bucket::Keyword);
        assert_eq!(bucket(Syntax::Type), Bucket::Constant);
        assert_eq!(bucket(Syntax::Variable), Bucket::Foreground);
        assert_eq!(bucket(Syntax::Inserted), Bucket::Foreground, "a diff's lines are in the text colour");
    }

    #[test]
    fn only_languages_the_desktop_colours_are_highlighted() {
        assert!(!highlights(Some("ts"), "const a = 1;", None).is_empty());
        assert!(highlights(Some("cobol"), "MOVE A TO B.", None).is_empty());
        assert!(highlights(None, "const a = 1;", None).is_empty());
        assert!(highlights(Some("prisma"), "model User { id Int }", None).is_empty(), "no grammar");
        let long = "let a = 1;\n".repeat(MAX_HIGHLIGHT_CHARS / 10);
        assert!(highlights(Some("rust"), &long, None).is_empty(), "over the cap stays plain");
    }

    #[test]
    fn ini_and_diff_fences_use_desktop_token_colors() {
        let ini = "[server]\nport = 8080 ; the dev port\nname = 'Café'\n";
        let lit = highlights(Some("properties"), ini, None);
        let in_color =
            |syntax| lit.iter().filter(|(_, kind)| *kind == Paint::Kind(syntax)).map(|(range, _)| &ini[range.clone()]).collect::<Vec<_>>();
        assert_eq!(in_color(Syntax::Keyword), ["port", "=", "name", "="]);
        assert_eq!(in_color(Syntax::Comment), ["; the dev port"]);
        assert_eq!(in_color(Syntax::String), ["'Café'"]);
        assert!(!lit.iter().any(|(_, kind)| *kind == Paint::Kind(Syntax::Number)));

        let diff = "@@ -1 +1 @@\n-old\n+new\n# note";
        assert_eq!(
            highlights(Some("milagre-code-patch"), diff, None),
            [(0..11, Paint::Kind(Syntax::Variable)), (22..28, Paint::Kind(Syntax::Comment))]
        );
    }

    #[test]
    fn a_streaming_block_highlights_the_lines_it_paused_at() {
        let code = "let a = 1;\nlet b = 2;\nlet c";
        assert_eq!(settled_part(code, &format!("```ts\n{code}")), Some(code), "held still: all of it");
        assert_eq!(settled_part(code, "Intro\n\n```ts\nlet a = 1;\nlet b"), Some("let a = 1;"), "complete lines of the pause");
        assert_eq!(settled_part(code, "```ts\nlet a"), None, "no complete line yet");
        assert_eq!(settled_part(code, "```ts\nlet z = 0;\n"), None, "not where the code starts");
        let lit = highlights(Some("ts"), code, Some("```ts\nlet a = 1;\nlet b"));
        assert!(lit.iter().all(|(range, _)| range.end <= "let a = 1;".len()), "the tail is plain: {lit:?}");
        assert!(!lit.is_empty());
    }
}
