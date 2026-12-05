//! Milagre's markdown (WP-14, WP-15, WP-38's fences): Rune's kit `Markdown` styled from the theme, carrying the
//! rules of `apps/desktop/app/src/components/markdown`.
//!
//! | Desktop rule | Here |
//! | --- | --- |
//! | `.markdown` styles in `styles.css` | [`style`] |
//! | `InlineCode`: code naming a file is a chip that opens it | [`prepare`] (a link), [`files`], [`chip_look`] |
//! | `img` in a reply is a link, raw HTML is text, a PR's HTML is formatting | [`prepare`] |
//! | `MarkdownPre` fence routing (markdown, mermaid, openui, code) | [`fences`], the code frame in [`block`] |
//! | `CodeBlock`: label, Copy, Shiki colours, settle while streaming | [`code`], [`live`] |
//! | `MermaidBlock`: label, Diagram / Source, Copy, the reason it did not draw | [`diagram`] |
//! | `GenerativeUI` | `crate::genui` |
//! | `splitStreamingBlocks`, `closeOpenMarkdown`, the 50 ms throttle | [`stream`], [`live`], [`reply`] |
//! | `PromptText`: the user's message with its chips | [`prompt`] |
//!
//! Every block is selectable inside the transcript's selection group, so a drag runs across messages.

pub mod code;
pub mod corpus;
pub mod diagram;
pub mod fences;
pub mod files;
pub mod live;
pub mod prepare;
pub mod prompt;
pub mod stream;
pub mod style;

#[cfg(test)]
mod tests;

use std::collections::BTreeSet;
use std::hash::{Hash, Hasher};
use std::rc::Rc;

use rune::{El, LinkPaint, Span, Tx, col};
use rune_kit::{Markdown, MarkdownStyle};

use crate::app::State;
use crate::genui;
use crate::logic::files::file_link::{FileLink, local_file_link};
use crate::theme::Look;
use crate::workspace::model::TranscriptItem;
use fences::{FenceKind, code_label};
use files::{FileLinkTarget, file_link_target};
use live::Live;
use prepare::{
    CHIP_SCHEME, MERMAID_ERROR, MERMAID_LIVE, MERMAID_SOURCE, Reading, diagram_error, diagram_id, prepare, unescape_destination,
};
use stream::{close_open_markdown, split_streaming_blocks};

/// How long a Copy button shows its tick (`useCopied`'s 1500 ms).
pub const COPIED_FOR: f64 = 1.5;

/// Where a link in a reply goes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum LinkTarget {
    /// An `http(s)` link: the Browser panel or the user's browser.
    Web(String),
    /// A link to a file on the Chat's computer (`localFileLink`): the file viewer.
    File(FileLink),
    /// Inline code naming a file (`fileLinkTarget`): the editor, at its line.
    Chip(FileLinkTarget),
    /// Any other link (`mailto:` and the like): the system.
    Other(String),
}

impl LinkTarget {
    /// Classifies a link's destination. `root` is the Chat's folder, which relative file links resolve against.
    pub fn of(url: &str, root: Option<&str>) -> Self {
        if let Some(code) = url.strip_prefix(CHIP_SCHEME)
            && let Some(target) = file_link_target(&unescape_destination(code))
        {
            return LinkTarget::Chip(target);
        }
        if let Some(file) = local_file_link(url, root) {
            return LinkTarget::File(file);
        }
        let lower = url.trim_start().to_ascii_lowercase();
        if lower.starts_with("http://") || lower.starts_with("https://") {
            LinkTarget::Web(url.to_string())
        } else {
            LinkTarget::Other(url.to_string())
        }
    }
}

/// What the transcript's markdown remembers between frames.
#[derive(Clone, Debug, Default)]
pub struct MarkdownState {
    /// The Copy button showing its tick, and until when.
    pub copied: Option<(String, f64)>,
    /// The diagrams showing their Source, as `message key#diagram id`.
    pub sources: BTreeSet<String>,
    /// The reply being written.
    pub live: Option<Live>,
    /// The files and chips pressed: their viewers are not ported, so they wait here.
    pub opened: Vec<LinkTarget>,
    /// What generative UI buttons asked to send as the user's next message.
    pub sent: Vec<String>,
}

impl MarkdownState {
    /// Copies `text` and ticks the button `key`.
    pub fn copy(&mut self, key: &str, text: &str, tx: &mut Tx) {
        tx.copy(text.to_string());
        let until = tx.clock() + COPIED_FOR;
        self.copied = Some((key.to_string(), until));
        tx.wake_at(until);
    }

    /// Whether the button `key` shows its tick.
    pub fn is_copied(&self, key: &str) -> bool {
        self.copied.as_ref().is_some_and(|(copied, _)| copied == key)
    }

    /// Switches the diagram `id` between its picture and its source.
    pub fn show_source(&mut self, id: &str, on: bool) {
        if on {
            self.sources.insert(id.to_string());
        } else {
            self.sources.remove(id);
        }
    }

    /// A link pressed: web and other links open with the system, files and chips wait for their viewers.
    pub fn open_link(&mut self, url: &str, tx: &mut Tx) {
        let target = LinkTarget::of(url, None);
        if let LinkTarget::Web(url) | LinkTarget::Other(url) = &target {
            let _ = tx.open_url(url);
        }
        self.opened.push(target);
    }
}

/// The index of the reply being written: the last item, an answer, while the Chat runs.
pub fn streaming_item(items: &[TranscriptItem], running: bool) -> Option<usize> {
    let last = items.len().checked_sub(1)?;
    (running && matches!(items[last], TranscriptItem::Assistant(_))).then_some(last)
}

/// Clears an expired Copy tick and moves the reply being written along the clock.
pub fn poll(s: &mut State, now: f64, tx: &mut Tx) -> bool {
    let mut changed = false;
    if s.markdown.copied.as_ref().is_some_and(|(_, until)| now >= *until) {
        s.markdown.copied = None;
        changed = true;
    }
    let chat = &s.model.chat;
    if s.markdown.live.is_none() && streaming_item(&chat.items, chat.running).is_none() {
        return changed;
    }
    let writing = streaming_item(&chat.items, chat.running).and_then(|ix| match &chat.items[ix] {
        TranscriptItem::Assistant(body) => Some((ix, body.as_str())),
        _ => None,
    });
    match (writing, s.markdown.live.as_ref()) {
        (Some((ix, body)), Some(live)) if live.item == ix => match live.due(body) {
            Some(due) if now >= due => {
                let (moved, due) = s.markdown.live.as_mut().map_or((false, None), |live| live.step(body, now));
                changed |= moved;
                if let Some(due) = due {
                    tx.wake_at(due);
                }
            }
            Some(due) => tx.wake_at(due),
            None => {}
        },
        (Some((ix, body)), _) => {
            s.markdown.live = Some(Live::new(ix, body, now));
            changed = true;
        }
        (None, Some(_)) => {
            s.markdown.live = None;
            changed = true;
        }
        (None, None) => {}
    }
    changed
}

/// Whether code blocks can run here: the open Chat's computer isn't read-only. Read without tracking the sidebar, so a
/// sidebar change doesn't build the transcript again; the transcript's zone takes it as an input instead.
pub fn runs_here(s: &State) -> bool {
    let computers = &rune::Tracked::untracked(&s.sidebar).data.computers;
    s.open.as_deref().is_some_and(|chat| !computers.is_read_only(crate::logic::identity::scopes::computer_of_key(chat)))
}

/// Everything a saved reply reads of the state besides its text, for a row kept until one of them changes.
pub fn reply_reads(s: &State) -> impl Hash + '_ {
    (s.markdown.copied.as_ref().map(|(key, _)| key.as_str()), &s.markdown.sources, runs_here(s), run_error(s))
}

/// The code block whose Run failed, and why. Read without tracking the terminals, which their poll moves every frame:
/// the transcript's zone takes it as an input instead.
pub fn run_error(s: &State) -> &Option<(String, String)> {
    &rune::Tracked::untracked(&s.terminals).run_error
}

/// What every block of one message draws with.
struct Ctx {
    look: Look,
    key: String,
    style: MarkdownStyle,
    copied: Option<String>,
    sources: BTreeSet<u64>,
    html: bool,
    /// Shell blocks run in a Terminal of the open Chat (`TerminalRunContext`): a reply in the transcript of a Chat
    /// that isn't read-only.
    runs: bool,
    /// The Run button that failed, by its block's key, and what it says.
    run_error: Option<(String, String)>,
}

impl Ctx {
    fn new(s: &State, look: Look, key: &str, html: bool, runs: bool) -> Rc<Ctx> {
        let prefix = format!("{key}#");
        let sources =
            s.markdown.sources.iter().filter_map(|id| id.strip_prefix(&prefix)).filter_map(|id| u64::from_str_radix(id, 16).ok()).collect();
        let runs = runs && runs_here(s);
        Rc::new(Ctx {
            look,
            key: key.to_string(),
            style: style::markdown_style(look),
            copied: s.markdown.copied.as_ref().map(|(key, _)| key.clone()),
            sources,
            html,
            runs,
            run_error: run_error(s).clone().filter(|(block, _)| runs && block.starts_with(&format!("{key}/"))),
        })
    }

    /// What a code block's Run button types and says, when it has one: a shell fence, written in full.
    fn run<'a>(&'a self, key: &str, language: Option<&str>, source: &str, streaming: bool) -> Option<(String, Option<&'a str>)> {
        if !self.runs || streaming {
            return None;
        }
        let command = crate::workspace::panel::terminal::run::terminal_command(language, source)?;
        let error = self.run_error.as_ref().filter(|(block, _)| block == key).map(|(_, error)| error.as_str());
        Some((command, error))
    }

    fn diagram(&self, source: &str) -> String {
        format!("{}#{:x}", self.key, diagram_id(source))
    }

    fn copied(&self, key: &str) -> bool {
        self.copied.as_deref() == Some(key)
    }

    fn frame_key(&self, block: &str, streaming: bool) -> u64 {
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        (block, streaming, self.look.dark(), &self.copied, &self.sources, self.look.ap.chat().size.to_bits(), self.runs, &self.run_error)
            .hash(&mut hasher);
        hasher.finish()
    }
}

/// What copying markdown puts on the clipboard: the text as drawn without the room [`prepare::CHIP_PAD`] keeps
/// around a file chip's code, or `None` when it holds no chip.
pub fn without_chip_pads(selection: &rune::TextSelection) -> Option<String> {
    let text = selection.text();
    text.contains(prepare::CHIP_PAD).then(|| text.replace(prepare::CHIP_PAD, ""))
}

/// The look of a link by destination: chips keep `CODE_CHIP` (`hover-2`, `ink`) with an `ink3` underline under the
/// pointer, other links in `accent-ink` underlined at 40%, fully under the pointer.
pub fn chip_look(look: Look, url: &str) -> (Span, LinkPaint) {
    let t = look.t;
    if url.starts_with(CHIP_SCHEME) {
        (Span::new(0, 0).color(t.ink).bg(t.hover2, 0.0), LinkPaint::new().underline(t.ink3))
    } else {
        (Span::new(0, 0).color(t.accent_ink).underline(t.accent_ink.alpha(0.4)), LinkPaint::new().underline(t.accent_ink))
    }
}

/// What a fenced block draws as, given the kit's card for it.
fn fence(ctx: &Rc<Ctx>, block: &str, streaming: bool, card: El, f: &rune_kit::markdown::CodeFrame<'_>) -> El {
    let look = ctx.look;
    let key = format!("{}/{block}/code/{}", ctx.key, f.index);
    let copied = ctx.copied(&key);
    match f.language {
        Some(MERMAID_LIVE) => diagram::live(look, &key, f.source, copied, card),
        Some(MERMAID_SOURCE) => diagram::source_view(look, &key, &ctx.diagram(f.source), f.source, None, copied, card),
        Some(MERMAID_ERROR) => {
            let error = diagram_error(f.source, &ctx.style);
            diagram::source_view(look, &key, &ctx.diagram(f.source), f.source, error.as_deref(), copied, card)
        }
        language => match FenceKind::of(language) {
            FenceKind::GenerativeUi if genui::draws(f.source, streaming) => {
                genui::block(look, &genui::Surface { key: key.clone(), streaming }, f.source)
            }
            FenceKind::Markdown => {
                let source = if streaming { close_open_markdown(f.source) } else { f.source.to_string() };
                markdown(ctx, &source, &format!("{block}/md{}", f.index), streaming, None)
            }
            _ => match ctx.run(&key, language, f.source, streaming) {
                Some((command, error)) => code::shell_block(look, &key, &code_label(language), f.source, copied, (&command, error), card),
                None => code::code_block(look, &key, &code_label(language), f.source, copied, card),
            },
        },
    }
}

#[cfg(test)]
thread_local! {
    static BLOCK_BUILDS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// One kit `Markdown` of a message: `block` names it within the message, `streaming` marks the block being
/// written, highlighted as `settled` last held still.
fn markdown(ctx: &Rc<Ctx>, text: &str, block: &str, streaming: bool, settled: Option<Rc<str>>) -> El {
    #[cfg(test)]
    BLOCK_BUILDS.set(BLOCK_BUILDS.get() + 1);
    let look = ctx.look;
    let shows_source = |source: &str| ctx.sources.contains(&diagram_id(source));
    let prepared = prepare(text, &Reading { html: ctx.html, streaming, shows_source: &shows_source, style: &ctx.style });
    let frame_key = ctx.frame_key(block, streaming);
    let (code_ctx, diagram_ctx, diff_ctx) = (ctx.clone(), ctx.clone(), ctx.clone());
    let (code_block, diagram_block, diff_block) = (block.to_string(), block.to_string(), block.to_string());
    Markdown::new(prepared)
        .streaming(streaming)
        .selectable(true)
        .scroll_wide(true)
        .wrap_anywhere(true)
        .highlighter(code::highlighter(settled))
        .link_style(move |url| Some(chip_look(look, url)))
        .on_link_tx(|s: &mut State, url: &str, tx: &mut Tx| s.markdown.open_link(url, tx))
        .code_frame(move |card, f| fence(&code_ctx, &code_block, streaming, card, f))
        .code_frame_key(frame_key)
        .diff_frame(move |card, f| {
            let key = format!("{}/{diff_block}/diff/{}", diff_ctx.key, f.index);
            code::code_block(diff_ctx.look, &key, "diff", f.source, diff_ctx.copied(&key), card)
        })
        .diagram_frame(move |card, f| {
            let key = format!("{}/{diagram_block}/diagram/{}", diagram_ctx.key, f.index);
            let copied = diagram_ctx.copied(&key);
            diagram::drawn(diagram_ctx.look, &key, &diagram_ctx.diagram(f.source), f.source, copied, card)
        })
        .diagram_frame_key(frame_key)
        .render(&ctx.style)
        .selection_group(false)
        .selection_copy(without_chip_pads)
        .key(format!("{}/{block}", ctx.key))
}

/// An answer in the transcript, item `ix`. The reply being written splits into blocks: the finished ones draw as
/// written, the last closes its open markers and highlights as it last held still.
/// A finished block is kept until its text or what it reads changes, so each token builds only the block being
/// written however long the reply grows.
pub fn reply(s: &State, look: Look, ix: usize, body: &str) -> El {
    let key = format!("chat/item/{ix}");
    let ctx = Ctx::new(s, look, &key, false, true);
    let column = col().key(key.clone()).w_full();
    if streaming_item(&s.model.chat.items, s.model.chat.running) != Some(ix) {
        return column.child(markdown(&ctx, body, "b0", false, None));
    }
    let (shown, settled) = match s.markdown.live.as_ref().filter(|live| live.item == ix) {
        Some(live) => (live.shown.as_str(), live.settled.as_str()),
        None => (body, body),
    };
    let blocks = split_streaming_blocks(shown);
    let settled: Rc<str> = split_streaming_blocks(settled).pop().unwrap_or_default().into();
    let last = blocks.len().saturating_sub(1);
    let gap = look.ap.chat().size * 0.5;
    let reads = rune::memo::digest(&(look.stamp(), reply_reads(s)));
    column.gap(gap).children(blocks.iter().enumerate().map(|(at, text)| {
        let name = format!("b{at}");
        if at == last {
            markdown(&ctx, &close_open_markdown(text), &name, true, Some(settled.clone()))
        } else {
            rune::memo(format!("{key}/{name}"), (text, reads), || markdown(&ctx, text, &name, false, None))
        }
    }))
}

/// A side question's answer (`BtwOverlay`): `StreamingMarkdown` while it is written, `Markdown` once it ended.
pub fn side_answer(s: &State, look: Look, key: &str, body: &str, streaming: bool) -> El {
    let ctx = Ctx::new(s, look, key, false, false);
    let body = if streaming { close_open_markdown(body) } else { body.to_owned() };
    col().key(key.to_string()).w_full().child(markdown(&ctx, &body, "b0", streaming, None))
}

/// A PR's description or comment: GitHub's HTML subset as formatting.
pub fn pull_request_text(s: &State, look: Look, key: &str, body: &str) -> El {
    let ctx = Ctx::new(s, look, key, true, false);
    col().key(key.to_string()).w_full().child(markdown(&ctx, body, "b0", false, None))
}
