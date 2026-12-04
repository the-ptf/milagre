//! Message search (`message-search.mjs`, `message-commands.ts`): a word index over the messages, prefix, substring
//! and typo matches per query word, the exact phrase ranked first, and a snippet around the match. Offsets count
//! characters.

use std::collections::{BTreeMap, HashMap, HashSet};

use super::commands::{Action, Glyph, Item};

/// Hits from one Chat (`PER_CHAT`) and in all (`TOTAL`) for the fallback rows.
pub const PER_CHAT: usize = 3;
pub const TOTAL: usize = 30;
/// A snippet's width in characters.
pub const SNIPPET_WIDTH: usize = 90;

/// A message search can find: its id, its Chat's key and its text.
#[derive(Clone, Debug, PartialEq)]
pub struct Searchable {
    pub id: u64,
    pub chat: String,
    pub body: String,
}

/// One message that matched.
#[derive(Clone, Debug, PartialEq)]
pub struct Match {
    pub id: u64,
    pub chat: String,
    pub score: f64,
    /// The text that matched, as the message writes it, for Find in Chat.
    pub term: String,
    pub snippet: String,
    pub highlight: (usize, usize),
}

fn is_word(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

fn words_of(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut word = String::new();
    for c in text.chars() {
        if is_word(c) {
            word.push(c);
        } else if !word.is_empty() {
            out.push(std::mem::take(&mut word));
        }
    }
    if !word.is_empty() {
        out.push(word);
    }
    out
}

fn typos(length: usize) -> usize {
    match length {
        8.. => 2,
        4.. => 1,
        _ => 0,
    }
}

/// Damerau-Levenshtein distance between `a` and `b` (or the closest prefix of `b`), or `None` past `max`.
pub fn edit_distance(a: &str, b: &str, max: usize, prefix: bool) -> Option<usize> {
    let a: Vec<char> = a.chars().collect();
    let mut b: Vec<char> = b.chars().collect();
    if prefix {
        b.truncate(a.len() + max);
    }
    if a.len().abs_diff(b.len()) > max && !(prefix && b.len() > a.len()) {
        return None;
    }
    let mut before = vec![0usize; b.len() + 1];
    let mut previous: Vec<usize> = (0..=b.len()).collect();
    for i in 1..=a.len() {
        let mut current = vec![i];
        let mut best = i;
        for j in 1..=b.len() {
            let cost = usize::from(a[i - 1] != b[j - 1]);
            let mut value = (previous[j] + 1).min(current[j - 1] + 1).min(previous[j - 1] + cost);
            if i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1] {
                value = value.min(before[j - 2] + 1);
            }
            current.push(value);
            best = best.min(value);
        }
        if best > max {
            return None;
        }
        before = previous;
        previous = current;
    }
    let distance = if prefix { previous[a.len().saturating_sub(max)..].iter().copied().min().unwrap_or(0) } else { previous[b.len()] };
    (distance <= max).then_some(distance)
}

struct Index {
    lowered: Vec<String>,
    words: HashMap<String, Vec<usize>>,
}

fn index_of(messages: &[Searchable]) -> Index {
    let mut lowered = Vec::with_capacity(messages.len());
    let mut words: HashMap<String, Vec<usize>> = HashMap::new();
    for (position, message) in messages.iter().enumerate() {
        let text = message.body.to_lowercase();
        let unique: HashSet<String> = words_of(&text).into_iter().collect();
        for word in unique {
            words.entry(word).or_default().push(position);
        }
        lowered.push(text);
    }
    Index { lowered, words }
}

fn word_matches(index: &Index, term: &str) -> Vec<(String, f64)> {
    let allowed = typos(term.chars().count());
    let mut found = Vec::new();
    for word in index.words.keys() {
        let score = if word == term {
            Some(4.0)
        } else if word.starts_with(term) {
            Some(3.0)
        } else if term.chars().count() >= 3 && word.contains(term) {
            Some(2.0)
        } else if allowed > 0 {
            edit_distance(term, word, allowed, true).map(|distance| 1.5 - distance as f64 / 2.0)
        } else {
            None
        };
        if let Some(score) = score {
            found.push((word.clone(), score));
        }
    }
    found
}

fn collapse(chars: &[char]) -> String {
    let mut out = String::new();
    let mut space = false;
    for &c in chars {
        if c.is_whitespace() {
            if !space {
                out.push(' ');
            }
            space = true;
        } else {
            out.push(c);
            space = false;
        }
    }
    out
}

/// `snippetAround`: about `width` characters of `text` around `start..end`, cut at spaces, whitespace collapsed,
/// with the match's range in the snippet.
pub fn snippet_around(text: &str, start: usize, end: usize, width: usize) -> (String, (usize, usize)) {
    let chars: Vec<char> = text.chars().collect();
    let len = chars.len();
    let lead = start.min(width.saturating_sub(end - start) / 3);
    let mut from = start - lead;
    let mut to = len.min(from + width);
    if from > 0
        && let Some(space) = chars[..=from.min(len.saturating_sub(1))].iter().rposition(|&c| c == ' ')
        && (start - space) * 2 < width
    {
        from = space + 1;
    }
    if to < len
        && let Some(offset) = chars[to..].iter().position(|&c| c == ' ')
        && offset < 12
    {
        to += offset;
    }
    let before = format!("{}{}", if from > 0 { "…" } else { "" }, collapse(&chars[from..start]).trim_start());
    let matched = collapse(&chars[start..end]);
    let after = format!("{}{}", collapse(&chars[end..to]).trim_end(), if to < len { "…" } else { "" });
    let at = before.chars().count();
    let highlight = (at, at + matched.chars().count());
    (format!("{before}{matched}{after}"), highlight)
}

fn find_word(text: &[char], word: &[char]) -> Option<usize> {
    (0..text.len().saturating_sub(word.len() - 1)).find(|&at| text[at..at + word.len()] == *word && (at == 0 || !is_word(text[at - 1])))
}

fn find_phrase(text: &[char], phrase: &[char]) -> Option<usize> {
    if phrase.is_empty() || phrase.len() > text.len() {
        return None;
    }
    (0..=text.len() - phrase.len()).find(|&at| text[at..at + phrase.len()] == *phrase)
}

/// `searchMessages`: best first; ties go to the newest message.
pub fn search_messages(messages: &[Searchable], query: &str, limit: usize) -> Vec<Match> {
    let phrase = query.trim().to_lowercase().split_whitespace().collect::<Vec<_>>().join(" ");
    let mut terms: Vec<String> = Vec::new();
    for term in words_of(&phrase) {
        if !terms.contains(&term) {
            terms.push(term);
        }
    }
    if terms.is_empty() || phrase.chars().count() < 2 {
        return Vec::new();
    }
    let index = index_of(messages);
    let mut scores: Option<BTreeMap<usize, f64>> = None;
    let mut first_word: HashMap<usize, String> = HashMap::new();
    for (position, term) in terms.iter().enumerate() {
        let mut next: BTreeMap<usize, f64> = BTreeMap::new();
        for (word, score) in word_matches(&index, term) {
            for &message in &index.words[&word] {
                if scores.as_ref().is_some_and(|scores| !scores.contains_key(&message)) {
                    continue;
                }
                if next.get(&message).is_none_or(|&had| had < score) {
                    next.insert(message, score);
                    if position == 0 {
                        first_word.insert(message, word.clone());
                    }
                }
            }
        }
        for (message, score) in next.iter_mut() {
            *score += scores.as_ref().and_then(|scores| scores.get(message)).copied().unwrap_or(0.0);
        }
        if next.is_empty() {
            return Vec::new();
        }
        scores = Some(next);
    }
    let phrase_chars: Vec<char> = phrase.chars().collect();
    let mut matches: Vec<Match> = scores
        .unwrap_or_default()
        .into_iter()
        .map(|(position, score)| {
            let text: Vec<char> = index.lowered[position].chars().collect();
            let body = &messages[position].body;
            let body_chars: Vec<char> = body.chars().collect();
            let exact = find_phrase(&text, &phrase_chars);
            let aligned = text.len() == body_chars.len();
            let (start, end) = match (exact, aligned) {
                (Some(at), true) => (at, at + phrase_chars.len()),
                (_, true) => {
                    let word: Vec<char> = first_word.get(&position).map(|w| w.chars().collect()).unwrap_or_default();
                    if word.is_empty() { (0, 0) } else { find_word(&text, &word).map_or((0, 0), |at| (at, at + word.len())) }
                }
                _ => (0, 0),
            };
            let (snippet, highlight) = snippet_around(body, start, end, SNIPPET_WIDTH);
            Match {
                id: messages[position].id,
                chat: messages[position].chat.clone(),
                score: score + if exact.is_some() { terms.len() as f64 * 4.0 } else { 0.0 },
                term: body_chars[start..end].iter().collect(),
                snippet,
                highlight,
            }
        })
        .collect();
    matches.sort_by(|a, b| b.score.total_cmp(&a.score).then(b.id.cmp(&a.id)));
    matches.truncate(limit);
    matches
}

/// `messageCommandsFrom`: a row per hit under "Messages", at most [`PER_CHAT`] from a Chat and [`TOTAL`] in all;
/// `title` names a hit's Chat, and a Chat it can't name is left out.
pub fn message_items(matches: &[Match], title: impl Fn(&str) -> Option<String>) -> Vec<Item> {
    let mut per_chat: HashMap<&str, usize> = HashMap::new();
    let mut items = Vec::new();
    for hit in matches {
        let Some(name) = title(&hit.chat) else { continue };
        let count = per_chat.entry(hit.chat.as_str()).or_default();
        if *count >= PER_CHAT {
            continue;
        }
        *count += 1;
        let mut item = Item::new(
            format!("message:{}", hit.id),
            hit.snippet.clone(),
            "Messages",
            Glyph::Message,
            Action::Message(hit.chat.clone(), hit.term.clone()),
        )
        .detail(name);
        item.highlight = Some(hit.highlight);
        items.push(item);
        if items.len() >= TOTAL {
            break;
        }
    }
    items
}
