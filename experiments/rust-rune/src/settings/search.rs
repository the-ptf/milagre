//! ⌘F in Settings: every page, paired computer, recent Project and row (`entries` in `SettingsNav`), ranked by the
//! rules of `packages/shared/src/settings-search.ts`. The rows come from `settings-index.ts` (`index.json`, generated
//! from it with this computer's copy and without Voice).

use std::collections::HashSet;
use std::sync::LazyLock;

use serde_json::Value;

use super::Target;
use super::nav::Section;

/// One thing search can find.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Entry {
    pub page: Section,
    pub title: String,
    pub group: Option<String>,
    pub description: Option<String>,
    pub keywords: Option<String>,
    /// The computer or Project a Computer or Project page opens on.
    pub target: Target,
}

/// A ranked hit and the character ranges of its title that matched.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Hit {
    pub entry: Entry,
    pub ranges: Vec<(usize, usize)>,
}

/// The most hits shown.
pub const LIMIT: usize = 60;

struct Index {
    keywords: Vec<(Section, String)>,
    rows: Vec<Entry>,
}

static INDEX: LazyLock<Index> = LazyLock::new(|| {
    let json: Value = serde_json::from_str(include_str!("index.json")).unwrap_or_default();
    let text = |value: &Value, key: &str| value.get(key).and_then(Value::as_str).map(str::to_owned);
    let keywords = json
        .get("keywords")
        .and_then(Value::as_object)
        .map(|map| map.iter().filter_map(|(id, words)| Some((Section::from_id(id)?, words.as_str()?.to_owned()))).collect())
        .unwrap_or_default();
    let rows = json
        .get("index")
        .and_then(Value::as_array)
        .map(|rows| {
            rows.iter()
                .filter_map(|row| {
                    Some(Entry {
                        page: Section::from_id(row.get("page")?.as_str()?)?,
                        title: text(row, "title")?,
                        group: text(row, "group"),
                        description: text(row, "description"),
                        keywords: text(row, "keywords"),
                        target: Target::None,
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    Index { keywords, rows }
});

/// The rows of `settings-index.ts` on `page`.
pub fn rows_of(page: Section) -> impl Iterator<Item = &'static Entry> {
    INDEX.rows.iter().filter(move |row| row.page == page)
}

/// How many rows the index holds.
pub fn row_count() -> usize {
    INDEX.rows.len()
}

/// Everything search looks through: the pages, then paired computers (`(id, name)`), recent Projects
/// (`(path, name)`), then the rows.
pub fn entries(this_mac: &str, computers: &[(String, String)], projects: &[(String, String)]) -> Vec<Entry> {
    let mut out: Vec<Entry> = Section::FIXED
        .into_iter()
        .map(|page| {
            let mut words = INDEX.keywords.iter().find(|(s, _)| *s == page).map(|(_, w)| w.clone()).unwrap_or_default();
            if page == Section::ThisMac && !this_mac.is_empty() {
                words = format!("{words} {this_mac}");
            }
            Entry {
                page,
                title: page.title().into(),
                group: None,
                description: None,
                keywords: Some(words).filter(|w| !w.is_empty()),
                target: Target::None,
            }
        })
        .collect();
    out.extend(computers.iter().map(|(id, name)| Entry {
        page: Section::Computer,
        title: name.clone(),
        group: Some("Computers & devices".into()),
        description: None,
        keywords: Some("computer remote mac".into()),
        target: Target::Computer(id.clone()),
    }));
    out.extend(projects.iter().map(|(path, name)| Entry {
        page: Section::Project,
        title: name.clone(),
        group: Some("Projects".into()),
        description: Some(path.clone()),
        keywords: Some("project setup command instructions".into()),
        target: Target::Project(path.clone()),
    }));
    out.extend(INDEX.rows.iter().cloned());
    out
}

fn fold_char(ch: char, out: &mut String) {
    if ('\u{0300}'..='\u{036f}').contains(&ch) {
        return;
    }
    let base = match ch {
        'À'..='Å' | 'à'..='å' | 'Ā' | 'ā' | 'Ă' | 'ă' | 'Ą' | 'ą' => Some('a'),
        'Ç' | 'ç' | 'Ć' | 'ć' | 'Ĉ' | 'ĉ' | 'Ċ' | 'ċ' | 'Č' | 'č' => Some('c'),
        'Ď' | 'ď' => Some('d'),
        'È'..='Ë' | 'è'..='ë' | 'Ē' | 'ē' | 'Ĕ' | 'ĕ' | 'Ė' | 'ė' | 'Ę' | 'ę' | 'Ě' | 'ě' => Some('e'),
        'Ĝ' | 'ĝ' | 'Ğ' | 'ğ' | 'Ġ' | 'ġ' | 'Ģ' | 'ģ' => Some('g'),
        'Ĥ' | 'ĥ' => Some('h'),
        'Ì'..='Ï' | 'ì'..='ï' | 'Ĩ' | 'ĩ' | 'Ī' | 'ī' | 'Ĭ' | 'ĭ' | 'Į' | 'į' | 'İ' => Some('i'),
        'Ĵ' | 'ĵ' => Some('j'),
        'Ķ' | 'ķ' => Some('k'),
        'Ĺ' | 'ĺ' | 'Ļ' | 'ļ' | 'Ľ' | 'ľ' => Some('l'),
        'Ñ' | 'ñ' | 'Ń' | 'ń' | 'Ņ' | 'ņ' | 'Ň' | 'ň' => Some('n'),
        'Ò'..='Ö' | 'ò'..='ö' | 'Ō' | 'ō' | 'Ŏ' | 'ŏ' | 'Ő' | 'ő' => Some('o'),
        'Ŕ' | 'ŕ' | 'Ŗ' | 'ŗ' | 'Ř' | 'ř' => Some('r'),
        'Ś' | 'ś' | 'Ŝ' | 'ŝ' | 'Ş' | 'ş' | 'Š' | 'š' => Some('s'),
        'Ţ' | 'ţ' | 'Ť' | 'ť' => Some('t'),
        'Ù'..='Ü' | 'ù'..='ü' | 'Ũ' | 'ũ' | 'Ū' | 'ū' | 'Ŭ' | 'ŭ' | 'Ů' | 'ů' | 'Ű' | 'ű' | 'Ų' | 'ų' => Some('u'),
        'Ŵ' | 'ŵ' => Some('w'),
        'Ý' | 'ý' | 'ÿ' | 'Ÿ' | 'Ŷ' | 'ŷ' => Some('y'),
        'Ź' | 'ź' | 'Ż' | 'ż' | 'Ž' | 'ž' => Some('z'),
        _ => None,
    };
    match base {
        Some(mapped) => out.push(mapped),
        None => out.extend(ch.to_lowercase().filter(|lower| !('\u{0300}'..='\u{036f}').contains(lower))),
    }
}

/// Lowercase without accents, so "notificacoes" finds "Notificações".
pub fn fold(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.chars() {
        fold_char(ch, &mut out);
    }
    out
}

fn words(query: &str) -> Vec<String> {
    fold(query).split_whitespace().map(str::to_string).collect()
}

fn is_alnum(ch: char) -> bool {
    ch.is_ascii_lowercase() || ch.is_ascii_digit()
}

fn word_start(text: &[char], word: &[char]) -> Option<usize> {
    if word.is_empty() || word.len() > text.len() {
        return None;
    }
    let find_from = |start: usize| (start..=text.len() - word.len()).find(|&i| &text[i..i + word.len()] == word);
    let first = find_from(0)?;
    let mut at = first;
    loop {
        if at == 0 || !is_alnum(text[at - 1]) {
            return Some(at);
        }
        match find_from(at + 1) {
            Some(next) => at = next,
            None => return Some(first),
        }
    }
}

/// The `[start, end)` character spans of `text` the query's words match, merged and in order.
pub fn ranges(text: &str, query: &str) -> Vec<(usize, usize)> {
    let folded: Vec<char> = fold(text).chars().collect();
    if folded.len() != text.chars().count() {
        return Vec::new();
    }
    let mut spans: Vec<(usize, usize)> = words(query)
        .iter()
        .filter_map(|word| {
            let word: Vec<char> = word.chars().collect();
            word_start(&folded, &word).map(|at| (at, at + word.len()))
        })
        .collect();
    spans.sort_by_key(|&(start, _)| start);
    let mut merged: Vec<(usize, usize)> = Vec::new();
    for (start, end) in spans {
        match merged.last_mut() {
            Some(last) if start <= last.1 => last.1 = last.1.max(end),
            _ => merged.push((start, end)),
        }
    }
    merged
}

fn score_word(word: &str, title: &str, rest: &str) -> Option<i32> {
    if title == word {
        return Some(100);
    }
    if title.starts_with(word) {
        return Some(80);
    }
    if let Some(at) = title.find(word) {
        return Some(if title[..at].chars().next_back().is_some_and(is_alnum) { 40 } else { 60 });
    }
    rest.contains(word).then_some(15)
}

/// `searchSettings`: every word must match; titles outrank the rest; a multi-word query found whole in a title
/// gains 50; ties keep index order; a page, title, group and target appear once.
pub fn search(entries: &[Entry], query: &str, limit: usize) -> Vec<Hit> {
    let terms = words(query);
    if terms.is_empty() {
        return Vec::new();
    }
    let whole = terms.join(" ");
    let mut scored: Vec<(usize, i32)> = entries
        .iter()
        .enumerate()
        .filter_map(|(index, entry)| {
            let title = fold(&entry.title);
            let rest = [entry.group.as_deref(), Some(entry.page.title()), entry.description.as_deref(), entry.keywords.as_deref()]
                .into_iter()
                .flatten()
                .filter(|part| !part.is_empty())
                .collect::<Vec<_>>()
                .join(" ");
            let rest = fold(&rest);
            let mut score = terms.iter().map(|term| score_word(term, &title, &rest)).sum::<Option<i32>>()?;
            if terms.len() > 1 && title.contains(&whole) {
                score += 50;
            }
            Some((index, score))
        })
        .collect();
    scored.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    let mut seen = HashSet::new();
    scored
        .into_iter()
        .map(|(index, _)| &entries[index])
        .filter(|entry| seen.insert((entry.page, entry.title.clone(), entry.group.clone(), entry.target.clone())))
        .take(limit)
        .map(|entry| Hit { entry: entry.clone(), ranges: ranges(&entry.title, query) })
        .collect()
}

/// The line under a hit: the page it opens, then the card it sits in (`searchTrail`).
pub fn trail(entry: &Entry) -> String {
    let page = entry.page.title();
    match entry.group.as_deref() {
        Some(group) if !group.is_empty() && group != page => format!("{page} › {group}"),
        _ => page.to_string(),
    }
}
