//! `snapTerms` in `packages/shared/src/dictation.mjs`: the Project's terms spelled as the Project spells them where
//! the recognizer heard their sounds but wrote other words ("code X" > "Codex", "voice dictation dot ts" >
//! "voice-dictation.ts", "N P M" > "npm", "Milliger" > "Milagre"). A name that is no English word also matches by
//! its sound; anything else needs its exact letters. A two-word code name needs a word nearby that says it is code.

use std::collections::HashMap;

use super::text::{is_code_name, key_of};

const BRANDS: [&str; 21] = [
    "Milagre",
    "Claude",
    "Claude Code",
    "Codex",
    "Antigravity",
    "Kiro",
    "GitHub",
    "OpenAI",
    "Gemini",
    "Anthropic",
    "TypeScript",
    "JavaScript",
    "Supabase",
    "Vercel",
    "Cloudflare",
    "TestFlight",
    "Xcode",
    "iPad",
    "iOS",
    "Android",
    "npm",
];
const CODE_CUES: &str = "function functions hook hooks component components method methods class type interface module variable prop props screen helper constant struct enum endpoint command tool test file função funções componente componentes arquivo método classe tela";
const DOT_WORDS: [&str; 4] = ["dot", "ponto", "punto", "point"];
const MAX_WINDOW: usize = 7;
const NEAR_WINDOW: usize = 3;

fn skeleton(text: &str) -> String {
    let key = key_of(text).replace("ph", "f").replace("ck", "k").replace('q', "k").replace('x', "ks").replace('c', "k");
    let key = key.replace('z', "s").replace('v', "f");
    let mut out = String::new();
    for c in key.chars().filter(|c| !"aeiouhwy".contains(*c)) {
        if !out.ends_with(c) {
            out.push(c);
        }
    }
    out
}

#[derive(Clone, Debug)]
struct Shape {
    term: String,
    brand: bool,
    file: bool,
    marked: bool,
    parts: usize,
    code: bool,
}

fn parts_of(term: &str) -> usize {
    let chars: Vec<char> = term.chars().collect();
    let mut parts = 0;
    let mut open = false;
    for (i, &c) in chars.iter().enumerate() {
        if !c.is_ascii_alphanumeric() {
            open = false;
            continue;
        }
        let split = i > 0 && c.is_ascii_uppercase() && (chars[i - 1].is_ascii_lowercase() || chars[i - 1].is_ascii_digit());
        if !open || split {
            parts += 1;
        }
        open = true;
    }
    parts
}

fn shape_of(term: &str) -> (String, Shape) {
    let key = key_of(term);
    let brand = BRANDS.iter().any(|brand| key_of(brand) == key);
    let ext = term.rsplit_once('.').map(|(_, ext)| ext).unwrap_or_default();
    let spaced = term.chars().any(char::is_whitespace);
    let file = term.contains('.') && (1..=5).contains(&ext.len()) && ext.chars().all(|c| c.is_ascii_alphanumeric()) && !spaced;
    let upper_inside = term.chars().skip(1).any(|c| c.is_ascii_uppercase());
    let all_caps = term.chars().count() >= 2 && term.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit());
    let marked = upper_inside || all_caps || term.contains(['.', '_', '-']) || brand;
    let shape = Shape { term: term.into(), brand, file, marked, parts: parts_of(term), code: is_code_name(term) && !spaced };
    (key, shape)
}

#[derive(Clone, Debug)]
struct Token {
    text: String,
    start: usize,
    end: usize,
}

fn mark(c: char) -> bool {
    ('\u{300}'..='\u{36f}').contains(&c)
}

fn tokens_of(source: &str) -> Vec<Token> {
    let chars: Vec<(usize, char)> = source.char_indices().collect();
    let mut tokens = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        if !chars[i].1.is_alphanumeric() {
            i += 1;
            continue;
        }
        let mut j = i + 1;
        while j < chars.len() {
            let c = chars[j].1;
            let inner = c.is_alphanumeric() || mark(c) || "_'\u{2019}-".contains(c);
            let dot = c == '.' && chars.get(j + 1).is_some_and(|(_, next)| next.is_alphanumeric());
            if !(inner || dot) {
                break;
            }
            j += 1;
        }
        let (start, end) = (chars[i].0, chars.get(j).map_or(source.len(), |(at, _)| *at));
        tokens.push(Token { text: source[start..end].into(), start, end });
        i = j;
    }
    tokens
}

struct Matched {
    start: usize,
    end: usize,
    term: String,
    size: usize,
}

/// `snapTerms`.
pub fn snap_terms(text: &str, terms: &[String]) -> String {
    if text.is_empty() || terms.is_empty() {
        return text.into();
    }
    let mut shapes: HashMap<String, Shape> = HashMap::new();
    let mut sounds: HashMap<String, Shape> = HashMap::new();
    for term in terms {
        let (key, shape) = shape_of(term);
        if key.chars().count() < 2 || shapes.contains_key(&key) {
            continue;
        }
        let sound = skeleton(&shape.term);
        if shape.brand && sound.chars().count() >= 4 {
            sounds.entry(sound).or_insert_with(|| shape.clone());
        }
        shapes.insert(key, shape);
    }
    let tokens = tokens_of(text);
    let joinable = |left: &Token, right: &Token| text[left.end..right.start].chars().all(|c| c.is_whitespace() || c == '.' || c == '-');
    let cue = |at: Option<usize>| {
        at.and_then(|at| tokens.get(at)).is_some_and(|token| CODE_CUES.split(' ').any(|cue| cue == token.text.to_lowercase()))
    };
    let cue_near = |from: usize, to: usize| cue(from.checked_sub(1)) || cue(from.checked_sub(2)) || cue(Some(to + 1)) || cue(Some(to + 2));
    let trusted = |shape: &Shape, from: usize, size: usize| {
        if shape.file || shape.brand {
            return true;
        }
        if size == 1 {
            return shape.marked;
        }
        if tokens[from..from + size].iter().all(|token| token.text.chars().count() == 1) {
            return true;
        }
        if shape.code {
            return shape.parts >= 3 || cue_near(from, from + size - 1);
        }
        if shape.term.chars().any(char::is_whitespace) {
            let chars: Vec<char> = shape.term.chars().collect();
            return chars.windows(2).any(|pair| pair[0].is_whitespace() && pair[1].is_ascii_uppercase());
        }
        shape.marked
    };
    let glued = |token: &Token| {
        let chars: Vec<(usize, char)> = token.text.char_indices().collect();
        for at in 1..chars.len().saturating_sub(2) {
            if !chars[at - 1].1.is_ascii_lowercase() || !chars[at].1.is_ascii_uppercase() {
                continue;
            }
            let split = chars[at].0;
            if let Some(shape) = shapes.get(&key_of(&token.text[split..]))
                && (shape.file || (shape.code && shape.parts >= 2))
            {
                return Some(format!("{} {}", &token.text[..split], shape.term));
            }
        }
        None
    };
    let mut edits: Vec<Matched> = Vec::new();
    let mut i = 0;
    while i < tokens.len() {
        let mut matched: Option<Matched> = None;
        let mut size = MAX_WINDOW.min(tokens.len() - i);
        while size >= 1 && matched.is_none() {
            let window = &tokens[i..i + size];
            let fits = window.windows(2).all(|pair| joinable(&pair[0], &pair[1]));
            if fits {
                let dot = |token: &Token| DOT_WORDS.contains(&token.text.to_lowercase().as_str());
                let spoken_dot = size > 2 && window[1..size - 1].iter().any(dot);
                let letters: String = window.iter().map(|token| token.text.as_str()).collect();
                let mut candidates = vec![key_of(&letters)];
                if spoken_dot {
                    candidates
                        .push(key_of(&window.iter().filter(|token| !dot(token)).map(|token| token.text.as_str()).collect::<String>()));
                }
                for (index, key) in candidates.iter().enumerate() {
                    let Some(shape) = shapes.get(key) else { continue };
                    if (index > 0 && !shape.file) || !trusted(shape, i, size) {
                        continue;
                    }
                    matched = Some(Matched { start: window[0].start, end: window[size - 1].end, term: shape.term.clone(), size });
                    break;
                }
                if matched.is_none()
                    && size <= NEAR_WINDOW
                    && let Some(near) = sounds.get(&skeleton(&letters))
                    && skeleton(&near.term).chars().next() == skeleton(&window[0].text).chars().next()
                {
                    matched = Some(Matched { start: window[0].start, end: window[size - 1].end, term: near.term.clone(), size });
                }
            }
            size -= 1;
        }
        if matched.is_none()
            && let Some(term) = glued(&tokens[i])
        {
            matched = Some(Matched { start: tokens[i].start, end: tokens[i].end, term, size: 1 });
        }
        match matched {
            Some(found) => {
                i += found.size;
                if text[found.start..found.end] != found.term {
                    edits.push(found);
                }
            }
            None => i += 1,
        }
    }
    let mut result = text.to_string();
    for edit in edits.iter().rev() {
        result.replace_range(edit.start..edit.end, &edit.term);
    }
    result
}
