//! The prompt as the editor holds it (`editor-model.ts`, `PromptEditor.tsx`): plain text with one rune-edit
//! [`Mark::Pill`] per chip. A pill's text is the label the chip shows ("app.rs", "Frontend Design", "Image #1") and its
//! id carries the prompt's own source text (`file:@src/app.rs`), so the editor's atomic pills give `editor-model.ts`'s
//! rules (the caret steps over a chip, Backspace and Delete take it whole, a selection that touches it covers it,
//! typing never extends it) and [`source_of`] turns the editor back into the prompt the daemon gets.
//!
//! Chips come from `promptParts` (`logic::prompts`) wherever text enters as a whole: a draft or a history entry
//! ([`edit_from`]), a paste or a menu pick ([`insert_source`]).

use std::ops::Range;
use std::sync::Arc;

use rune::{Color, Icon, Mark, MarkRange, PillStyle, TextEdit};

use crate::icons;
use crate::logic::copy::js;
use crate::logic::prompts::mentions::{MentionChat, MentionComputer};
use crate::logic::prompts::parts::{ComposerQuote, Images, PromptPart, PromptPartsOptions, image_label, prompt_parts, skill_label};
use crate::logic::prompts::quotes::quote_tokens;
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CHIP;

/// What a chip stands for, by the kind its pill id starts with.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ChipKind {
    Skill,
    File,
    Chat,
    Computer,
    OfflineComputer,
    Image,
    Quote,
}

const KINDS: [ChipKind; 7] =
    [ChipKind::Skill, ChipKind::File, ChipKind::Chat, ChipKind::Computer, ChipKind::OfflineComputer, ChipKind::Image, ChipKind::Quote];

impl ChipKind {
    pub fn name(self) -> &'static str {
        match self {
            ChipKind::Skill => "skill",
            ChipKind::File => "file",
            ChipKind::Chat => "chat",
            ChipKind::Computer => "computer",
            ChipKind::OfflineComputer => "computer-offline",
            ChipKind::Image => "image",
            ChipKind::Quote => "quote",
        }
    }

    fn from_name(name: &str) -> Option<ChipKind> {
        KINDS.into_iter().find(|kind| kind.name() == name)
    }

    fn icon(self) -> &'static Icon {
        match self {
            ChipKind::Skill => &icons::MAGIC_WAND_01,
            ChipKind::File => &icons::FILE_01,
            ChipKind::Chat => &icons::BUBBLE_CHAT,
            ChipKind::Computer | ChipKind::OfflineComputer => &icons::COMPUTER,
            ChipKind::Image => &icons::IMAGE_01,
            ChipKind::Quote => &icons::MESSAGE_SQUARE_QUOTE,
        }
    }
}

/// `max-w-[min(14rem,100%)]` with `truncate`: the characters a quote chip shows before its ellipsis.
const QUOTE_CHARS: usize = 30;

/// `QuoteChip`'s label: an opening quote mark and the passage on one line, cut short with an ellipsis.
fn quote_label(text: &str) -> String {
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut label: String = std::iter::once('\u{201C}').chain(line.chars().take(QUOTE_CHARS)).collect();
    if line.chars().count() > QUOTE_CHARS {
        label.push('\u{2026}');
    }
    label
}

/// The pill id of a chip: its kind and the source text it stands for.
pub fn pill_id(kind: ChipKind, source: &str) -> String {
    format!("{}:{source}", kind.name())
}

/// A pill id's kind and source text.
pub fn parse_pill(id: &str) -> Option<(ChipKind, &str)> {
    let (kind, source) = id.split_once(':')?;
    Some((ChipKind::from_name(kind)?, source))
}

/// What names in a prompt become chips: the Project's files, the `/` names, the Chats and computers `@` offers, how
/// many images are attached and the quoted passages.
#[derive(Clone, Copy)]
pub struct Known<'a> {
    pub files: &'a [Arc<str>],
    pub skills: &'a [String],
    pub chats: &'a [MentionChat],
    pub computers: &'a [MentionComputer],
    pub images: usize,
    pub quotes: &'a [ComposerQuote],
}

/// A run of the prompt: its source text, and its chip's label and pill id when it is one.
type Piece = (String, Option<(String, String)>);

impl Known<'_> {
    /// The prompt as text runs and chips: `promptParts`, with each `[Quote #N]` naming a passage as a quote chip.
    fn pieces(&self, prompt: &str) -> Vec<Piece> {
        let tokens = quote_tokens(prompt, self.quotes.len());
        let mut pieces = Vec::new();
        let mut at = 0;
        for part in self.parts(prompt) {
            let end = at + part.text().len();
            if !matches!(part, PromptPart::Text { .. }) {
                pieces.push((part.text().to_owned(), self.chip(&part)));
                at = end;
                continue;
            }
            let mut from = at;
            for &(start, stop, index) in tokens.iter().filter(|(start, stop, _)| *start >= at && *stop <= end) {
                if start > from {
                    pieces.push((prompt[from..start].to_owned(), None));
                }
                let source = &prompt[start..stop];
                pieces.push((source.to_owned(), Some((quote_label(&self.quotes[index - 1].text), pill_id(ChipKind::Quote, source)))));
                from = stop;
            }
            if end > from {
                pieces.push((prompt[from..end].to_owned(), None));
            }
            at = end;
        }
        pieces
    }

    fn parts(&self, prompt: &str) -> Vec<PromptPart> {
        let skills: Vec<&str> = self.skills.iter().map(String::as_str).collect();
        let files = |path: &str| self.files.iter().any(|file| &**file == path);
        let chats = |id: u64| self.chats.iter().any(|chat| chat.id == id);
        let computers = |name: &str, end: usize| {
            end < prompt.len() || self.computers.iter().any(|computer| computer.name.eq_ignore_ascii_case(name))
        };
        prompt_parts(
            prompt,
            &PromptPartsOptions {
                skills: &skills,
                files: &files,
                images: Images::Count(self.images),
                chats: &chats,
                computers: &computers,
                projects: &|_| false,
            },
        )
    }

    /// A prompt part's chip, `None` for text: the label `PromptEditor.tsx` draws (a skill's title-cased name, a
    /// file's last segment, the Chat's title or "Chat", the computer's name, "Image #N") and the pill id.
    pub fn chip(&self, part: &PromptPart) -> Option<(String, String)> {
        let (kind, label) = match part {
            PromptPart::Text { .. } | PromptPart::Project { .. } => return None,
            PromptPart::Skill { name, .. } => (ChipKind::Skill, skill_label(name)),
            PromptPart::File { path, .. } => {
                (ChipKind::File, path.rsplit('/').find(|segment| !segment.is_empty()).unwrap_or(path).to_owned())
            }
            PromptPart::Chat { id, .. } => {
                let title = self.chats.iter().find(|chat| chat.id == *id).map(|chat| chat.title.clone());
                (ChipKind::Chat, title.filter(|title| !js::trim(title).is_empty()).unwrap_or_else(|| "Chat".into()))
            }
            PromptPart::Computer { name, .. } => {
                let known = self.computers.iter().find(|computer| computer.name.eq_ignore_ascii_case(name));
                let kind = if known.is_none_or(|computer| computer.online) { ChipKind::Computer } else { ChipKind::OfflineComputer };
                (kind, name.clone())
            }
            PromptPart::Image { index, .. } => (ChipKind::Image, image_label(*index)),
        };
        let label: String = label.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
        Some((label, pill_id(kind, part.text())))
    }
}

/// The prompt the editor holds: its text with each pill replaced by the source text in its id.
pub fn source_of(edit: &TextEdit) -> String {
    source_upto(edit, edit.text.len())
}

/// [`source_of`] for the editor's text up to byte `end`, which a chip never straddles.
fn source_upto(edit: &TextEdit, end: usize) -> String {
    let text = &edit.text[..end.min(edit.text.len())];
    let mut pills: Vec<(Range<usize>, &str)> = edit.pills().collect();
    pills.sort_by_key(|(range, _)| range.start);
    let mut out = String::with_capacity(text.len());
    let mut at = 0;
    for (range, id) in pills {
        if range.start < at || range.end > text.len() {
            continue;
        }
        out.push_str(&text[at..range.start]);
        out.push_str(parse_pill(id).map_or(&text[range.clone()], |(_, source)| source));
        at = range.end;
    }
    out.push_str(&text[at..]);
    out
}

/// Where byte `at` of the editor's text falls in its prompt.
pub fn source_offset(edit: &TextEdit, at: usize) -> usize {
    source_upto(edit, at).len()
}

/// Where byte `at` of the prompt `source` falls in the editor that [`edit_from`] makes of it.
pub fn edit_offset(source: &str, at: usize, known: Known) -> usize {
    let mut at = at.min(source.len());
    while !source.is_char_boundary(at) {
        at -= 1;
    }
    labelled(&source[..at], known).0.len()
}

/// The editor's text and pills for `source`.
fn labelled(source: &str, known: Known) -> (String, Vec<MarkRange>) {
    let mut text = String::with_capacity(source.len());
    let mut marks = Vec::new();
    for (piece, chip) in known.pieces(source) {
        match chip {
            Some((label, id)) => {
                marks.push(MarkRange { start: text.len(), end: text.len() + label.len(), mark: Mark::Pill(id) });
                text.push_str(&label);
            }
            None => text.push_str(&piece),
        }
    }
    (text, marks)
}

/// A fresh editor holding `source`, its names as chips and the caret at the end.
pub fn edit_from(source: &str, known: Known) -> TextEdit {
    let (text, marks) = labelled(source, known);
    let mut edit = TextEdit::new(text);
    edit.set_marks(marks);
    edit
}

/// Replaces the editor's `range` with `source`, its names as chips, in one undo step; the caret lands after it.
pub fn insert_source(edit: &mut TextEdit, range: Range<usize>, source: &str, known: Known) {
    let pieces = known.pieces(source);
    edit.undo_group(|edit| {
        edit.set_selection(range.start, range.end);
        for (piece, chip) in &pieces {
            match chip {
                Some((label, id)) => edit.insert_pill(id.clone(), label),
                None if piece.is_empty() => {}
                None => edit.insert(piece),
            }
        }
        if pieces.is_empty() {
            edit.insert("");
        }
    });
}

/// Rebuilds the editor from its prompt, keeping the caret's place by source offset: after the attachments changed
/// and an image's chip must go or renumber.
pub fn rebuild(edit: &mut TextEdit, source: &str, known: Known) {
    let before = source_upto(edit, edit.range().1);
    let fresh = edit_from(source, known);
    let at = labelled(&source[..before.len().min(source.len())], known).0.len();
    let focused = edit.focused;
    *edit = fresh;
    edit.focused = focused;
    edit.set_caret(at.min(edit.text.len()));
}

/// Turns names typed into the prompt into chips, and chips edited into text back into text, as `promptParts` reads
/// the draft on every change: one undo step, the caret kept at its place in the prompt. `false` when nothing changed.
pub fn rechip(edit: &mut TextEdit, known: Known) -> bool {
    if edit.is_composing() {
        return false;
    }
    let source = source_of(edit);
    let (text, marks) = labelled(&source, known);
    let mut pills: Vec<(Range<usize>, &str)> = edit.pills().collect();
    pills.sort_by_key(|(range, _)| range.start);
    let same = text == edit.text
        && marks.len() == pills.len()
        && marks.iter().zip(&pills).all(|(mark, (range, id))| {
            mark.start == range.start && mark.end == range.end && matches!(&mark.mark, Mark::Pill(pill) if pill == id)
        });
    if same {
        return false;
    }
    let before = source_upto(edit, edit.range().1);
    let at = labelled(&source[..before.len().min(source.len())], known).0.len();
    replace_all(edit, &source, known);
    edit.set_caret(at.min(edit.text.len()));
    true
}

/// Replaces the whole prompt with `source` in one undo step, the caret at its end.
pub fn replace_all(edit: &mut TextEdit, source: &str, known: Known) {
    let end = edit.text.len();
    insert_source(edit, 0..end, source, known);
}

/// The chip look by pill id (`PromptChip.tsx` `CHIP`): `hover` with a `line-strong` ring and `ink`; a skill on
/// `accent-tint` with an accent ring; an offline computer dimmed.
pub fn pill_style(look: Look) -> impl Fn(&str) -> PillStyle + 'static {
    let t = look.t;
    move |id: &str| {
        let kind = parse_pill(id).map_or(ChipKind::File, |(kind, _)| kind);
        let (fill, ring, ink): (Color, Color, Color) = match kind {
            ChipKind::Skill => (t.accent_tint, t.accent.alpha(0.4), t.accent_ink),
            ChipKind::OfflineComputer => (t.hover, t.line_strong, t.ink3),
            _ => (t.hover, t.line_strong, t.ink),
        };
        PillStyle::new().bg(fill).fg(ink).icon(kind.icon()).ring(ring, 1.0).radius(RADIUS_CHIP).pad_x(6.0)
    }
}

/// What copying a chip gives: its source text.
pub fn pill_copy(id: &str) -> Option<String> {
    parse_pill(id).map(|(_, source)| source.to_owned())
}

/// Which menu a token opens.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MenuKind {
    At,
    Slash,
}

/// The `@` or `/` word the caret ends (`promptToken`): `start` is the trigger's byte offset in the editor's text,
/// `end` the caret, `query` what follows the trigger, lower-cased.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PromptToken {
    pub kind: MenuKind,
    pub query: String,
    pub start: usize,
    pub end: usize,
}

/// `promptToken`: `/(^|\s)([@/])([^\s@"]*)$/` on the text up to the caret, outside any chip.
pub fn prompt_token(edit: &TextEdit) -> Option<PromptToken> {
    let (anchor, caret) = edit.range();
    if anchor != caret || edit.is_composing() {
        return None;
    }
    let head = edit.text.get(..caret)?;
    let start = head.char_indices().rev().find(|(_, c)| js::is_space(*c)).map_or(0, |(at, c)| at + c.len_utf8());
    if edit.pills().any(|(range, _)| range.start < caret && range.end > start) {
        return None;
    }
    let word = &head[start..];
    let kind = match word.chars().next()? {
        '@' => MenuKind::At,
        '/' => MenuKind::Slash,
        _ => return None,
    };
    let query = &word[1..];
    if query.contains(['@', '"']) {
        return None;
    }
    Some(PromptToken { kind, query: query.to_lowercase(), start, end: caret })
}

/// `insertPromptToken`: the picked mention in place of the token, then a space unless one follows.
pub fn insert_mention(edit: &mut TextEdit, token: &PromptToken, mention: &str, known: Known) {
    let space = if edit.text[token.end..].starts_with(' ') { "" } else { " " };
    insert_source(edit, token.start..token.end, &format!("{mention}{space}"), known);
    if space.is_empty() {
        let caret = edit.range().1;
        edit.set_caret(caret + 1);
    }
}

/// `insertImageMentions`: `[Image #N]` chips at the caret, with a space before when the text before does not end in
/// one and after unless a space follows.
pub fn insert_images(edit: &mut TextEdit, indices: &[u64], known: Known) {
    if indices.is_empty() {
        return;
    }
    let (a, b) = edit.range();
    let lead = if a > 0 && !edit.text[..a].ends_with(js::is_space) { " " } else { "" };
    let trail = if edit.text[b..].starts_with(' ') { "" } else { " " };
    let mentions: Vec<String> = indices.iter().map(|index| format!("[Image #{index}]")).collect();
    insert_source(edit, a..b, &format!("{lead}{}{trail}", mentions.join(" ")), known);
}

/// The prompts sent from this composer, oldest first, and where Up and Down have walked (`recall` in
/// `PromptComposer.tsx`): Up on the first line steps back, Down on the last steps forward, and walking past the
/// newest brings back what was typed before the walk began.
#[derive(Clone, Debug, Default)]
pub struct History {
    pub entries: Vec<String>,
    at: Option<usize>,
    stash: Option<String>,
}

/// History keeps the last 200 prompts, as the editor's undo keeps 200 steps.
const HISTORY_LIMIT: usize = 200;

impl History {
    pub fn push(&mut self, prompt: &str) {
        if js::trim(prompt).is_empty() {
            return;
        }
        if self.entries.last().map(String::as_str) != Some(prompt) {
            self.entries.push(prompt.to_owned());
        }
        if self.entries.len() > HISTORY_LIMIT {
            self.entries.remove(0);
        }
        self.reset();
    }

    /// Typing ends a walk.
    pub fn reset(&mut self) {
        self.at = None;
        self.stash = None;
    }

    pub fn walking(&self) -> bool {
        self.at.is_some()
    }

    /// Whether the walk shows `prompt` now, so the editor's change is the recall and not typing.
    pub fn shows(&self, prompt: &str) -> bool {
        self.at.and_then(|at| self.entries.get(at)).is_some_and(|entry| entry == prompt)
    }

    /// The prompt Up (`back`) or Down shows instead of `current`, or `None` when there is nowhere to go.
    pub fn step(&mut self, back: bool, current: &str) -> Option<String> {
        match (self.at, back) {
            (None, true) => {
                let last = self.entries.len().checked_sub(1)?;
                self.stash = Some(current.to_owned());
                self.at = Some(last);
                Some(self.entries[last].clone())
            }
            (None, false) => None,
            (Some(at), true) => {
                let previous = at.checked_sub(1)?;
                self.at = Some(previous);
                Some(self.entries[previous].clone())
            }
            (Some(at), false) if at + 1 < self.entries.len() => {
                self.at = Some(at + 1);
                Some(self.entries[at + 1].clone())
            }
            (Some(_), false) => {
                self.at = None;
                Some(self.stash.take().unwrap_or_default())
            }
        }
    }
}

/// Whether the caret is on the editor's first line (Up recalls) or last line (Down recalls).
pub fn on_edge_line(edit: &TextEdit, first: bool) -> bool {
    let (a, b) = edit.range();
    if a != b {
        return false;
    }
    if first { !edit.text[..a].contains('\n') } else { !edit.text[b..].contains('\n') }
}
