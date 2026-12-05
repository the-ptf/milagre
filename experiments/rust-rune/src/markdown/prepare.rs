//! What the desktop's `react-markdown` components do to the text before the kit draws it, as source edits:
//! `InlineCode` naming a file becomes a link the chip look and the file opener catch, `img` becomes `ImageLink`,
//! raw HTML shows as text (no `rehype-raw`) unless the text is a PR's (`html`), and a ```` ```mermaid ```` fence
//! that should not draw as a diagram (the block still being written, a diagram showing its Source, one Pele
//! cannot draw) gets an info string the code frame routes.

use std::cell::RefCell;
use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::ops::Range;

use pulldown_cmark::{CodeBlockKind, Event, Options, Parser, Tag, TagEnd};
use rune_kit::MarkdownStyle;

use super::fences::{DIFF_FENCE_PREFIX, FenceKind};
use super::files::file_link_target;
use crate::logic::files::github_markdown::github_html_to_markdown;

/// The link scheme a file chip's destination carries: `milagre-chip:` and the code's text, percent-escaped.
pub const CHIP_SCHEME: &str = "milagre-chip:";
/// The room a file chip's label keeps either side of its code, as the kit pads inline code outside a link (its
/// `PAD`): code inside a link gets none, and a background's own pad draws past the text column at a line's start.
pub const CHIP_PAD: &str = "\u{202f}\u{202f}";
/// The info string of a diagram fence in the block still being written: a code block until it closes.
pub const MERMAID_LIVE: &str = "mermaid-live";
/// The info string of a diagram showing its Source.
pub const MERMAID_SOURCE: &str = "mermaid-source";
/// The info string of a diagram that did not draw.
pub const MERMAID_ERROR: &str = "mermaid-error";

/// The parser options the kit reads replies with.
fn options() -> Options {
    Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TABLES | Options::ENABLE_TASKLISTS
}

/// How a message's text is read.
pub struct Reading<'a> {
    /// A PR's description or comment: GitHub's HTML subset is formatting, not text.
    pub html: bool,
    /// The block still being written.
    pub streaming: bool,
    /// Whether the diagram with this source shows its Source.
    pub shows_source: &'a dyn Fn(&str) -> bool,
    /// The style the diagrams draw with.
    pub style: &'a MarkdownStyle,
}

/// A diagram's identity within a message: the hash of its source without trailing newlines.
pub fn diagram_id(source: &str) -> u64 {
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    source.trim_end_matches('\n').hash(&mut hasher);
    hasher.finish()
}

thread_local! {
    static ERRORS: RefCell<HashMap<u64, Option<String>>> = RefCell::new(HashMap::new());
}

/// How many diagram checks are kept; more clears them all.
const ERROR_CACHE_LIMIT: usize = 128;

/// Why `source` does not draw as a diagram (Pele's error), or `None` when it draws. Checked once per source.
pub fn diagram_error(source: &str, style: &MarkdownStyle) -> Option<String> {
    let key = diagram_id(source);
    if let Some(found) = ERRORS.with(|cache| cache.borrow().get(&key).cloned()) {
        return found;
    }
    let found = rune_kit::mermaid::try_render(source.trim_end_matches('\n'), style).err().map(|error| error.to_string());
    ERRORS.with(|cache| {
        let mut cache = cache.borrow_mut();
        if cache.len() >= ERROR_CACHE_LIMIT {
            cache.clear();
        }
        cache.insert(key, found.clone());
    });
    found
}

/// `text` with every edit applied; edits do not overlap.
fn apply(text: &str, mut edits: Vec<(Range<usize>, String)>) -> String {
    edits.sort_by_key(|(range, _)| range.start);
    let mut out = String::with_capacity(text.len() + edits.len() * 16);
    let mut at = 0;
    for (range, with) in edits {
        if range.start < at {
            continue;
        }
        out.push_str(&text[at..range.start]);
        out.push_str(&with);
        at = range.end;
    }
    out.push_str(&text[at..]);
    out
}

/// `text` with ASCII punctuation backslash-escaped and line breaks as spaces, to stand as a link's label.
fn escape_label(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '\n' | '\r' => out.push(' '),
            c if c.is_ascii_punctuation() => {
                out.push('\\');
                out.push(c);
            }
            c => out.push(c),
        }
    }
    out
}

/// A destination inside `<…>`: the characters that would end or break it, percent-escaped.
pub fn escape_destination(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '%' | '<' | '>' | '\\' | '\n' | '\r' => out.push_str(&format!("%{:02X}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

/// [`escape_destination`] undone.
pub fn unescape_destination(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('%') {
        out.push_str(&rest[..at]);
        let code = rest.get(at + 1..at + 3).and_then(|hex| u8::from_str_radix(hex, 16).ok()).filter(|byte| byte.is_ascii());
        match code {
            Some(byte) => {
                out.push(byte as char);
                rest = &rest[at + 3..];
            }
            None => {
                out.push('%');
                rest = &rest[at + 1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// Raw HTML shown as text: its `<` escaped so the kit keeps it.
fn as_text(html: &str) -> String {
    html.replace('<', "&lt;")
}

/// A tag's name and whether it closes: `</b>` is `("b", true)`.
fn tag_name(tag: &str) -> Option<(String, bool)> {
    let inner = tag.trim().strip_prefix('<')?;
    let (closing, inner) = match inner.strip_prefix('/') {
        Some(rest) => (true, rest),
        None => (false, inner),
    };
    let name: String = inner.chars().take_while(|c| c.is_ascii_alphanumeric()).collect();
    (!name.is_empty()).then(|| (name.to_ascii_lowercase(), closing))
}

/// GitHub's inline formatting tags as Markdown markers; any other tag goes, as the sanitized page shows no tag.
fn inline_tag(tag: &str) -> String {
    let Some((name, _)) = tag_name(tag) else { return as_text(tag) };
    match name.as_str() {
        "strong" | "b" => "**".into(),
        "em" | "i" => "_".into(),
        "code" | "kbd" => "`".into(),
        "del" | "s" | "strike" => "~~".into(),
        "br" => "\\\n".into(),
        _ => String::new(),
    }
}

/// An HTML block's text without its tags.
fn block_text(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut depth = false;
    for c in html.chars() {
        match c {
            '<' => depth = true,
            '>' if depth => depth = false,
            c if !depth => out.push(c),
            _ => {}
        }
    }
    out
}

/// The first byte of the info string on the opening line of a fence.
fn info_start(text: &str, start: usize) -> Option<usize> {
    let line_end = text[start..].find('\n').map_or(text.len(), |end| start + end);
    let line = &text[start..line_end];
    let fence_at = line.find(['`', '~'])?;
    let marker = line[fence_at..].chars().next()?;
    let after = fence_at + line[fence_at..].find(|c| c != marker).unwrap_or(line.len() - fence_at);
    let lead = line[after..].len() - line[after..].trim_start().len();
    Some(start + after + lead)
}

/// The byte range of a fence's info string in its opening line, starting at `start`.
fn info_range(text: &str, start: usize, info: &str) -> Option<Range<usize>> {
    let from = info_start(text, start)?;
    let to = from + info.len();
    (text.get(from..to) == Some(info)).then_some(from..to)
}

/// GitHub's inline formatting tags in a PR's text as Markdown markers, before `githubHtmlToMarkdown` drops every
/// wrapper tag it does not know.
fn format_tags(text: &str) -> String {
    let edits = Parser::new_ext(text, options())
        .into_offset_iter()
        .filter_map(|(event, range)| match event {
            Event::InlineHtml(tag) => Some((range, inline_tag(&tag))),
            _ => None,
        })
        .collect();
    apply(text, edits)
}

/// The text the kit draws for one block of a message.
pub fn prepare(text: &str, reading: &Reading<'_>) -> String {
    let text = if reading.html { github_html_to_markdown(&format_tags(text)) } else { text.to_string() };
    let mut edits: Vec<(Range<usize>, String)> = Vec::new();
    let mut links = 0usize;
    let mut image: Option<(Range<usize>, String, String)> = None;
    let mut fence: Option<(usize, String, String)> = None;
    for (event, range) in Parser::new_ext(&text, options()).into_offset_iter() {
        if let Some((_, alt, _)) = image.as_mut() {
            match event {
                Event::End(TagEnd::Image) => {
                    let (whole, alt, src) = image.take().unwrap_or_default();
                    let label = if !alt.is_empty() {
                        alt
                    } else if !src.is_empty() {
                        src.clone()
                    } else {
                        "image".into()
                    };
                    edits.push((whole, format!("[{}](<{}>)", escape_label(&label), escape_destination(&src))));
                }
                Event::Text(t) | Event::Code(t) => alt.push_str(&t),
                _ => {}
            }
            continue;
        }
        if let Some((_, _, code)) = fence.as_mut() {
            match event {
                Event::Text(t) => code.push_str(&t),
                Event::End(TagEnd::CodeBlock) => {
                    let (start, info, code) = fence.take().unwrap_or_default();
                    let next = if reading.streaming {
                        Some(MERMAID_LIVE)
                    } else if (reading.shows_source)(&code) {
                        Some(MERMAID_SOURCE)
                    } else if diagram_error(&code, reading.style).is_some() {
                        Some(MERMAID_ERROR)
                    } else {
                        None
                    };
                    if let (Some(next), Some(at)) = (next, info_range(&text, start, &info)) {
                        edits.push((at, next.into()));
                    }
                }
                _ => {}
            }
            continue;
        }
        match event {
            Event::Start(Tag::Link { .. }) => links += 1,
            Event::End(TagEnd::Link) => links = links.saturating_sub(1),
            Event::Start(Tag::Image { dest_url, .. }) => image = Some((range, String::new(), dest_url.to_string())),
            Event::Start(Tag::CodeBlock(CodeBlockKind::Fenced(info))) if FenceKind::of(Some(&info)) == FenceKind::Mermaid => {
                fence = Some((range.start, info.trim().to_string(), String::new()));
            }
            // The kit reserves diff and patch for tinted rows. MarkdownPre uses the ordinary code frame.
            Event::Start(Tag::CodeBlock(CodeBlockKind::Fenced(info))) => {
                let word = info.split(|c: char| c.is_whitespace() || c == ',').next().unwrap_or_default();
                let name = word.to_ascii_lowercase();
                if matches!(name.as_str(), "diff" | "patch")
                    && let Some(start) = info_start(&text, range.start)
                {
                    let end = text[start..].find(|c: char| c.is_whitespace() || c == ',').map_or(text.len(), |n| start + n);
                    edits.push((start..end, format!("{DIFF_FENCE_PREFIX}{name}")));
                }
            }
            Event::Code(code) if links == 0 && file_link_target(&code).is_some() => {
                edits
                    .push((range.clone(), format!("[{CHIP_PAD}{}{CHIP_PAD}](<{CHIP_SCHEME}{}>)", &text[range], escape_destination(&code))));
            }
            Event::InlineHtml(tag) => edits.push((range, if reading.html { inline_tag(&tag) } else { as_text(&tag) })),
            Event::Html(html) => edits.push((range, if reading.html { block_text(&html) } else { as_text(&html) })),
            _ => {}
        }
    }
    apply(&text, edits)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(text: &str, html: bool, streaming: bool, source: bool) -> String {
        let style = MarkdownStyle::neutral(true);
        let shows = move |_: &str| source;
        prepare(text, &Reading { html, streaming, shows_source: &shows, style: &style })
    }

    #[test]
    fn inline_code_naming_a_file_becomes_a_chip_link_outside_links() {
        assert_eq!(
            read("See `src/main.rs:12` now", false, false, false),
            "See [\u{202f}\u{202f}`src/main.rs:12`\u{202f}\u{202f}](<milagre-chip:src/main.rs:12>) now"
        );
        assert_eq!(read("Run `npm test` now", false, false, false), "Run `npm test` now", "not a file");
        assert_eq!(read("[`src/a.ts`](https://x.dev)", false, false, false), "[`src/a.ts`](https://x.dev)", "already a link");
    }

    #[test]
    fn images_are_links_named_by_their_alt_text_or_address() {
        assert_eq!(read("![a chart](https://x.dev/c.png)", false, false, false), "[a chart](<https://x.dev/c.png>)");
        assert_eq!(read("![](https://x.dev/c.png)", false, false, false), "[https\\:\\/\\/x\\.dev\\/c\\.png](<https://x.dev/c.png>)");
    }

    #[test]
    fn raw_html_is_text_except_in_a_pull_request() {
        assert_eq!(read("a <b>bold</b> word", false, false, false), "a &lt;b>bold&lt;/b> word");
        assert_eq!(read("a <b>bold</b> word", true, false, false), "a **bold** word");
        assert_eq!(read("<details>\n<summary>More</summary>\n</details>\n\nok", true, false, false), "\nMore\n\n\nok");
    }

    #[test]
    fn diff_fences_use_regular_code_without_changing_the_source() {
        let patch = "> ~~~PATCH\n> -old\n> +new\n> ~~~";
        assert_eq!(read(patch, false, false, false), "> ~~~milagre-code-patch\n> -old\n> +new\n> ~~~");
    }

    #[test]
    fn a_diagram_fence_is_routed_by_what_it_shows() {
        let fence = "```mermaid\nflowchart LR\n  A --> B\n```";
        assert_eq!(read(fence, false, false, false), fence, "draws");
        assert!(read(fence, false, true, false).starts_with("```mermaid-live\n"));
        assert!(read(fence, false, false, true).starts_with("```mermaid-source\n"));
        assert!(read("```mermaid\nnot a diagram at all\n```", false, false, false).starts_with("```mermaid-error\n"));
    }

    #[test]
    fn destinations_round_trip() {
        for text in ["src/a b.rs:3", "100%<x>\\y"] {
            assert_eq!(unescape_destination(&escape_destination(text)), text);
        }
    }
}
