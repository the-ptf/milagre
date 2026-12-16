//! The words of a reply that a short sign-off follows, and the live thought line. Sources: `signedOffAnswer`,
//! `keepRange` and `liveThoughtLine` in `packages/shared/src/reply-parts.ts`.

use std::sync::LazyLock;

use regex::Regex;

use super::build::Part;
use crate::data::{ChatStep, StepKind};

static RICH_STRUCTURE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)(?:^#{1,6}\s+\S|^```|^\|.+\|\s*$)").expect("a pattern"));
static LIST_ITEM: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)^\s*(?:[-*+]|\d+\.)\s+\S").expect("a pattern"));
static HOUSEKEEPING_TOOL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)(?:^|[._:/-])(?:phase_set|task_update|tasks_set|heartbeat_create|routine_delete|simulator_release|simulator_detach|browser_close|watch_pull_request|TaskStop|TodoWrite)$",
    )
    .expect("a pattern")
});
static NARRATION_START: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(?:i(?:'m| am| will|'ll)|let me|now|next|first|then|okay|ok|alright|checking|looking|running|reading|going to)\b")
        .expect("a pattern")
});
static HEADING: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)^(?:\*\*[^*\n]+\*\*|#{1,6}[ \t]+[^\n]+)[ \t]*$").expect("a pattern"));
static LINK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"!?\[([^\]]*)\]\([^)]*\)").expect("a pattern"));
static LIST_MARK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)^[ \t]*(?:#{1,6}|[-*+]|\d+\.)[ \t]+").expect("a pattern"));
static EMPHASIS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\*\*|__|`+|~~").expect("a pattern"));
static SPACES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s+").expect("a pattern"));

fn len16(text: &str) -> usize {
    text.encode_utf16().count()
}

fn is_thin(text: &str) -> bool {
    len16(text) <= 260 && !RICH_STRUCTURE.is_match(text) && LIST_ITEM.find_iter(text).count() < 2
}

fn is_narration(text: &str) -> bool {
    len16(text) < 320
        && !text.contains("\n\n")
        && !RICH_STRUCTURE.is_match(text)
        && !LIST_ITEM.is_match(text)
        && NARRATION_START.is_match(text)
}

/// Where each text part starts in the body (parts are its slices, in order).
fn text_starts(body: &str, parts: &[Part]) -> Vec<usize> {
    let mut cursor = 0;
    parts
        .iter()
        .map(|part| match part {
            Part::Text(text) => {
                let start = body[cursor..].find(text.as_str()).map_or(cursor, |at| cursor + at);
                cursor = start + text.len();
                start
            }
            Part::Steps(_) => cursor,
        })
        .collect()
}

/// The answer a short sign-off followed: walking back from the sign-off past thinking, a few housekeeping calls and
/// short lines, the first longer text, when it is half again as long and not narration. A byte range of the body.
pub fn signed_off_answer(body: &str, with_cards: &[Part], last: Option<&Part>) -> Option<(usize, usize)> {
    let sign_off = match last {
        Some(Part::Text(text)) => text.trim(),
        _ => "",
    };
    if sign_off.is_empty() || !is_thin(sign_off) {
        return None;
    }
    let starts = text_starts(body, with_cards);
    let mut housekeeping = 0;
    let last_text = with_cards.iter().rposition(|part| matches!(part, Part::Text(_)))?;
    for index in (0..last_text).rev() {
        match &with_cards[index] {
            Part::Steps(steps) => {
                for step in steps {
                    if step.kind == Some(StepKind::Thinking) {
                        continue;
                    }
                    let name = step.source_name.as_deref().unwrap_or("");
                    if !HOUSEKEEPING_TOOL.is_match(name) {
                        return None;
                    }
                    housekeeping += 1;
                    if housekeeping > 4 {
                        return None;
                    }
                }
            }
            Part::Text(text) => {
                let trimmed = text.trim();
                if len16(trimmed) < 180 {
                    continue;
                }
                if (len16(trimmed) as f64) < len16(sign_off) as f64 * 1.5 || is_narration(trimmed) {
                    return None;
                }
                return Some((starts[index], starts[index] + text.len()));
            }
        }
    }
    None
}

/// Splits the text part holding the kept range out on its own (cards left out of `parts` can merge texts around it);
/// the index of the kept part.
pub fn keep_range(body: &str, parts: &mut Vec<Part>, range: (usize, usize)) -> Option<usize> {
    let starts = text_starts(body, parts);
    let index = parts.iter().enumerate().position(|(at, part)| match part {
        Part::Text(text) => starts[at] <= range.0 && range.1 <= starts[at] + text.len(),
        Part::Steps(_) => false,
    })?;
    let start = starts[index];
    let Part::Text(whole) = &parts[index] else { return None };
    let end = start + whole.len();
    let before = &body[start..range.0];
    let pieces: Vec<Part> = [before, &body[range.0..range.1], &body[range.1..end]]
        .into_iter()
        .filter(|text| !text.trim().is_empty())
        .map(|text| Part::Text(text.to_owned()))
        .collect();
    parts.splice(index..=index, pieces);
    Some(if before.trim().is_empty() { index } else { index + 1 })
}

/// `shownAnswer`: a kept answer reads above the sign-off.
pub fn shown_answer(kept: &str, answer: &str) -> String {
    if kept.is_empty() { answer.to_owned() } else { format!("{}\n\n{}", kept.trim(), answer.trim()) }
}

/// The latest thought among the live calls: its first sentence after its last heading (the row's title shows that
/// heading while the thought is the latest call), or the bare heading once other calls follow it.
pub fn live_thought_line(steps: &[ChatStep]) -> String {
    let at = steps
        .iter()
        .rposition(|step| step.kind == Some(StepKind::Thinking) && step.detail.as_deref().is_some_and(|detail| !detail.trim().is_empty()));
    let detail = at.and_then(|at| steps[at].detail.as_deref()).unwrap_or("");
    let heading = HEADING.find_iter(detail).last();
    let body = heading.map_or(detail, |heading| &detail[heading.end()..]);
    if heading.is_some() && body.trim().is_empty() && at == Some(steps.len() - 1) {
        return String::new();
    }
    let section = if body.trim().is_empty() { heading.map_or(detail, |heading| heading.as_str()) } else { body };
    let text = LINK.replace_all(section, "$1");
    let text = LIST_MARK.replace_all(&text, "");
    let text = EMPHASIS.replace_all(&text, "");
    let text = SPACES.replace_all(&text, " ");
    let text = text.trim();
    first_sentence(text).to_owned()
}

fn first_sentence(text: &str) -> &str {
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    for (n, &(at, c)) in chars.iter().enumerate() {
        if matches!(c, '\u{3002}' | '\u{ff01}' | '\u{ff1f}') {
            return &text[..at + c.len_utf8()];
        }
        if !matches!(c, '.' | '?' | '!') {
            continue;
        }
        let mut next = n + 1;
        if chars.get(next).is_some_and(|&(_, c)| matches!(c, '"' | '\'' | '\u{201d}' | '\u{2019}' | ')')) {
            next += 1;
        }
        if chars.get(next).is_some_and(|&(_, c)| c.is_whitespace()) {
            let end = chars[next].0;
            return &text[..end];
        }
    }
    text
}

#[cfg(test)]
mod tests;
