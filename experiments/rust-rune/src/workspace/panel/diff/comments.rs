//! Draft comments on a diff (main's `lib/diff-comments.ts` and `useDiffComments.ts`): a comment remembers its side,
//! its line numbers and the rows it was written on, so it finds its place again in a newer patch or shows as
//! outdated; [`format_message`] is what "Send N comments" sends to the Chat. They persist per Chat under
//! `milagre:diff-comments:<chat>`, in main's JSON shape.

use serde_json::{Map, Value, json};

use crate::data::review::pr::{Side, Thread};
use crate::logic::diff::parse::{DiffHunk, DiffLine, LineKind};
use crate::workspace::panel::changes::Mode;

/// `DiffSide`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DiffSide {
    Old,
    New,
}

impl DiffSide {
    pub fn key(self) -> &'static str {
        match self {
            DiffSide::Old => "old",
            DiffSide::New => "new",
        }
    }
}

/// `DiffComment`.
#[derive(Clone, Debug, PartialEq)]
pub struct DiffComment {
    pub id: String,
    pub path: String,
    pub side: DiffSide,
    pub start: u32,
    pub end: u32,
    pub snippet: Vec<String>,
    pub body: String,
    pub created_at: i64,
    pub mode: Option<String>,
}

impl DiffComment {
    /// `modeOf`: the list it was written on, `uncommitted` for comments saved before modes.
    pub fn mode(&self) -> Mode {
        match self.mode.as_deref() {
            Some("committed") => Mode::Committed,
            Some("pr") => Mode::Pr,
            _ => Mode::Uncommitted,
        }
    }
}

/// `DiffSelection`.
#[derive(Clone, Debug, PartialEq)]
pub struct Selection {
    pub side: DiffSide,
    pub start: u32,
    pub end: u32,
    pub snippet: Vec<String>,
}

const MAX_SNIPPET_LINES: usize = 40;

fn row_text(line: &DiffLine) -> String {
    let marker = match line.kind {
        LineKind::Add => '+',
        LineKind::Remove => '-',
        LineKind::Context => ' ',
    };
    format!("{marker}{}", line.text)
}

/// `onSide`.
pub fn on_side(line: &DiffLine, side: DiffSide) -> bool {
    line.kind == LineKind::Context || line.kind == if side == DiffSide::Old { LineKind::Remove } else { LineKind::Add }
}

fn number_on(line: &DiffLine, side: DiffSide) -> Option<u32> {
    if side == DiffSide::Old { line.old_number } else { line.new_number }
}

/// `extensionOf`.
pub fn extension_of(path: &str) -> &str {
    let name = path.rsplit('/').next().unwrap_or(path);
    match name.rfind('.') {
        Some(dot) if dot > 0 => &name[dot + 1..],
        _ => name,
    }
}

/// `selectionFromRows`: the rows `from..=to` of a hunk (on one side in the split view) as a selection.
pub fn selection_from_rows(hunk: &DiffHunk, from: usize, to: usize, side: Option<DiffSide>) -> Option<Selection> {
    let (lo, hi) = (from.min(to), from.max(to));
    let lines: Vec<&DiffLine> =
        hunk.lines.iter().skip(lo).take(hi + 1 - lo).filter(|line| side.is_none_or(|side| on_side(line, side))).collect();
    if lines.is_empty() {
        return None;
    }
    let resolved = side.unwrap_or(if lines.iter().any(|line| line.new_number.is_some()) { DiffSide::New } else { DiffSide::Old });
    let numbers: Vec<u32> = lines.iter().filter_map(|line| number_on(line, resolved)).collect();
    let (start, end) = (*numbers.iter().min()?, *numbers.iter().max()?);
    Some(Selection { side: resolved, start, end, snippet: lines.iter().map(|line| row_text(line)).collect() })
}

/// `locateComment`: the hunk and row indexes a comment sits on in `hunks`, when its rows are still there.
pub fn locate(comment: &DiffComment, hunks: &[DiffHunk]) -> Option<(usize, Vec<usize>)> {
    let size = comment.snippet.len();
    for (h, hunk) in hunks.iter().enumerate() {
        let all: Vec<(usize, &DiffLine)> = hunk.lines.iter().enumerate().collect();
        let sided: Vec<(usize, &DiffLine)> = all.iter().copied().filter(|(_, line)| on_side(line, comment.side)).collect();
        for indexes in [&all, &sided] {
            if size > indexes.len() {
                continue;
            }
            for i in 0..=indexes.len() - size {
                let window = &indexes[i..i + size];
                if !window.iter().zip(&comment.snippet).all(|((_, line), text)| row_text(line) == *text) {
                    continue;
                }
                let numbers: Vec<u32> = window.iter().filter_map(|(_, line)| number_on(line, comment.side)).collect();
                if numbers.iter().min() == Some(&comment.start) && numbers.iter().max() == Some(&comment.end) {
                    return Some((h, window.iter().map(|(index, _)| *index).collect()));
                }
            }
        }
    }
    None
}

/// `labelFor`: "L12" or "L12–14".
pub fn label_for(start: u32, end: u32) -> String {
    if start == end { format!("L{start}") } else { format!("L{start}\u{2013}{end}") }
}

fn fenced(rows: &[String], language: Option<&str>) -> String {
    let mut shown: Vec<String> = rows.iter().take(MAX_SNIPPET_LINES).cloned().collect();
    if rows.len() > MAX_SNIPPET_LINES {
        shown.push(format!("\u{2026} ({} more lines)", rows.len() - MAX_SNIPPET_LINES));
    }
    let longest = rows
        .iter()
        .flat_map(|row| {
            let mut runs = Vec::new();
            let mut run = 0;
            for c in row.chars().chain(std::iter::once('\0')) {
                if c == '`' {
                    run += 1;
                } else {
                    if run >= 3 {
                        runs.push(run);
                    }
                    run = 0;
                }
            }
            runs
        })
        .max()
        .unwrap_or(0);
    let fence = "`".repeat((longest + 1).max(3));
    let mut out = vec![format!("{fence}{}", language.unwrap_or(""))];
    out.extend(shown);
    out.push(fence);
    out.join("\n")
}

/// `formatCommentsMessage`.
pub fn format_message(comments: &[DiffComment], committed: bool, base: Option<&str>) -> String {
    let scope = match (committed, base) {
        (false, _) => "uncommitted changes".to_string(),
        (true, Some(base)) => format!("committed changes against {base}"),
        (true, None) => "committed changes".to_string(),
    };
    let entries: Vec<String> = comments
        .iter()
        .enumerate()
        .map(|(index, comment)| {
            let lines = if comment.start == comment.end {
                format!("line {}", comment.start)
            } else {
                format!("lines {}\u{2013}{}", comment.start, comment.end)
            };
            let language = crate::markdown::fences::resolve_code_language(Some(extension_of(&comment.path)));
            format!(
                "{}. {}, {lines} ({}):\n{}\n{}",
                index + 1,
                comment.path,
                comment.side.key(),
                fenced(&comment.snippet, language),
                comment.body
            )
        })
        .collect();
    format!("Review comments on the diff ({scope}):\n\n{}", entries.join("\n\n"))
}

/// `threadsOnLine`.
pub fn threads_on_line<'a>(threads: &[&'a Thread], line: &DiffLine) -> Vec<&'a Thread> {
    threads
        .iter()
        .copied()
        .filter(|thread| match (thread.line, thread.side) {
            (Some(at), Side::Right) => line.kind != LineKind::Remove && line.new_number == Some(at),
            (Some(at), Side::Left) => line.kind != LineKind::Add && line.old_number == Some(at),
            (None, _) => false,
        })
        .collect()
}

/// `unplacedThreads`.
pub fn unplaced_threads<'a>(threads: &[&'a Thread], hunks: &[DiffHunk]) -> Vec<&'a Thread> {
    threads
        .iter()
        .copied()
        .filter(|thread| !hunks.iter().flat_map(|hunk| &hunk.lines).any(|line| !threads_on_line(&[thread], line).is_empty()))
        .collect()
}

impl DiffComment {
    fn from_json(item: &Map<String, Value>) -> Option<DiffComment> {
        let text = |key: &str| item.get(key).and_then(Value::as_str).map(str::to_owned);
        let number = |key: &str| item.get(key).and_then(Value::as_u64).map(|n| n as u32);
        Some(DiffComment {
            id: text("id")?,
            path: text("path")?,
            side: if text("side").as_deref() == Some("old") { DiffSide::Old } else { DiffSide::New },
            start: number("start")?,
            end: number("end")?,
            snippet: item.get("snippet")?.as_array()?.iter().filter_map(|row| row.as_str().map(str::to_owned)).collect(),
            body: text("body").unwrap_or_default(),
            created_at: item.get("createdAt").and_then(Value::as_i64).unwrap_or(0),
            mode: text("mode"),
        })
    }

    fn to_json(&self) -> Value {
        let mut value = json!({
            "id": self.id,
            "path": self.path,
            "side": self.side.key(),
            "start": self.start,
            "end": self.end,
            "snippet": self.snippet,
            "body": self.body,
            "createdAt": self.created_at,
        });
        if let (Some(mode), Some(map)) = (&self.mode, value.as_object_mut()) {
            map.insert("mode".into(), Value::String(mode.clone()));
        }
        value
    }
}

/// The saved comments of a Chat: the items with an id and a snippet, as `read` keeps them.
pub fn read(text: Option<&str>) -> Vec<DiffComment> {
    text.and_then(|text| serde_json::from_str::<Vec<Value>>(text).ok())
        .map(|items| items.iter().filter_map(Value::as_object).filter_map(DiffComment::from_json).collect())
        .unwrap_or_default()
}

/// The comments as they are saved.
pub fn write(comments: &[DiffComment]) -> String {
    Value::Array(comments.iter().map(DiffComment::to_json).collect()).to_string()
}
