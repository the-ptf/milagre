//! Node's `path.matchesGlob` on macOS (minimatch with `nocase`, `nocaseMagicOnly`, `nonegate`, `nocomment` and
//! `windowsPathsNoEscape`), for `.milagre/checkpoint-ignore`: braces, `**`, `*`, `?`, `[...]` classes and the
//! `@(a|b)`, `?(..)`, `+(..)`, `*(..)` and `!(..)` groups inside one path segment.

#[derive(Clone, Debug)]
enum Token {
    Unit(u16),
    Any,
    Star,
    Class {
        negated: bool,
        ranges: Vec<(u16, u16)>,
    },
    Group {
        kind: u16,
        alternatives: Vec<Vec<Token>>,
    },
}

enum Segment {
    Literal(Vec<u16>),
    Magic(Vec<Token>),
    GlobStar,
}

/// `path.matchesGlob(name, pattern)`.
pub fn matches(name: &str, pattern: &str) -> bool {
    let pattern = pattern.replace('\\', "/");
    let name = parts(name);
    expand(&pattern)
        .iter()
        .any(|alternative| match_segments(&segments(alternative), &name))
}

/// A path's segments, empty ones between others dropped as minimatch does (`a//b` is `a/b`).
fn parts(path: &str) -> Vec<Vec<u16>> {
    let parts: Vec<&str> = path.split('/').collect();
    let last = parts.len() - 1;
    parts
        .iter()
        .enumerate()
        .filter(|(index, part)| !part.is_empty() || *index == 0 || *index == last)
        .map(|(_, part)| part.encode_utf16().collect())
        .collect()
}

fn segments(pattern: &str) -> Vec<Segment> {
    parts(pattern).iter().map(|part| segment(part)).collect()
}

fn segment(units: &[u16]) -> Segment {
    if units == [0x2a, 0x2a] {
        return Segment::GlobStar;
    }
    let (tokens, _) = tokens(units, 0, false);
    if tokens.iter().any(|token| !matches!(token, Token::Unit(_))) {
        Segment::Magic(tokens)
    } else {
        Segment::Literal(units.to_vec())
    }
}

/// The tokens from `start`, up to a `|` or `)` of the group being read when `nested`; and where they stopped.
fn tokens(units: &[u16], start: usize, nested: bool) -> (Vec<Token>, usize) {
    let mut tokens = Vec::new();
    let mut index = start;
    while index < units.len() {
        let unit = units[index];
        if nested && matches!(unit, 0x7c | 0x29) {
            return (tokens, index);
        }
        if matches!(unit, 0x40 | 0x3f | 0x2b | 0x2a | 0x21) && units.get(index + 1) == Some(&0x28) {
            if let Some((group, end)) = group(units, index) {
                tokens.push(group);
                index = end + 1;
                continue;
            }
        }
        match unit {
            0x2a => tokens.push(Token::Star),
            0x3f => tokens.push(Token::Any),
            0x5b => match class(units, index) {
                Some((token, end)) => {
                    tokens.push(token);
                    index = end;
                }
                None => tokens.push(Token::Unit(unit)),
            },
            _ => tokens.push(Token::Unit(unit)),
        }
        index += 1;
    }
    (tokens, index)
}

/// An extglob group `k(a|b)` at `start`: the token and the index of its `)`.
fn group(units: &[u16], start: usize) -> Option<(Token, usize)> {
    let mut alternatives = Vec::new();
    let mut index = start + 2;
    loop {
        let (alternative, end) = tokens(units, index, true);
        alternatives.push(alternative);
        match units.get(end) {
            Some(0x7c) => index = end + 1,
            Some(0x29) => {
                return Some((
                    Token::Group {
                        kind: units[start],
                        alternatives,
                    },
                    end,
                ));
            }
            _ => return None,
        }
    }
}

/// A `[...]` class starting at `start`: the token and the index of its `]`.
fn class(units: &[u16], start: usize) -> Option<(Token, usize)> {
    let mut index = start + 1;
    let negated = matches!(units.get(index), Some(0x21 | 0x5e));
    if negated {
        index += 1;
    }
    let first = index;
    let mut ranges = Vec::new();
    while index < units.len() {
        let unit = units[index];
        if unit == 0x5d && index > first {
            return (!ranges.is_empty()).then_some((Token::Class { negated, ranges }, index));
        }
        if units.get(index + 1) == Some(&0x2d)
            && units.get(index + 2).is_some_and(|end| *end != 0x5d)
        {
            ranges.push((unit, units[index + 2]));
            index += 3;
        } else {
            ranges.push((unit, unit));
            index += 1;
        }
    }
    None
}

fn match_segments(pattern: &[Segment], name: &[Vec<u16>]) -> bool {
    match pattern.split_first() {
        None => name.is_empty() || (name.len() == 1 && name[0].is_empty()),
        Some((Segment::GlobStar, rest)) => {
            let least = usize::from(rest.is_empty());
            (least..=name.len()).any(|taken| {
                name[..taken].iter().all(|part| part.first() != Some(&0x2e))
                    && match_segments(rest, &name[taken..])
            })
        }
        Some((segment, rest)) => {
            let Some((part, others)) = name.split_first() else {
                return false;
            };
            let matched = match segment {
                Segment::Literal(units) => units == part,
                Segment::Magic(tokens) => {
                    !part.is_empty()
                        && (part.first() != Some(&0x2e)
                            || matches!(tokens.first(), Some(Token::Unit(0x2e))))
                        && match_tokens(tokens, part)
                }
                Segment::GlobStar => unreachable!(),
            };
            matched && match_segments(rest, others)
        }
    }
}

fn match_tokens(tokens: &[Token], units: &[u16]) -> bool {
    match tokens.split_first() {
        None => units.is_empty(),
        Some((Token::Star, rest)) => {
            (0..=units.len()).any(|taken| match_tokens(rest, &units[taken..]))
        }
        Some((Token::Group { kind, alternatives }, rest)) => {
            let one = |taken: usize| {
                alternatives
                    .iter()
                    .any(|alternative| match_tokens(alternative, &units[..taken]))
            };
            match kind {
                0x21 => (0..=units.len())
                    .any(|taken| !one(taken) && match_tokens(rest, &units[taken..])),
                _ => {
                    let again = matches!(kind, 0x2b | 0x2a);
                    (matches!(kind, 0x3f | 0x2a) && match_tokens(rest, units))
                        || (usize::from(again)..=units.len()).any(|taken| {
                            one(taken)
                                && (match_tokens(rest, &units[taken..])
                                    || (again
                                        && match_tokens(
                                            tokens_from(kind, alternatives, rest).as_slice(),
                                            &units[taken..],
                                        )))
                        })
                }
            }
        }
        Some((token, rest)) => {
            let Some((unit, others)) = units.split_first() else {
                return false;
            };
            let matched = match token {
                Token::Unit(expected) => fold(*expected) == fold(*unit),
                Token::Any => true,
                Token::Class { negated, ranges } => {
                    let inside = ranges.iter().any(|(low, high)| {
                        [*unit, fold(*unit), lower(*unit)]
                            .iter()
                            .any(|candidate| (*low..=*high).contains(candidate))
                    });
                    inside != *negated
                }
                Token::Star | Token::Group { .. } => unreachable!(),
            };
            matched && match_tokens(rest, others)
        }
    }
}

/// The ECMAScript `/i` canonical form of one UTF-16 unit: its simple upper case, unless that leaves the BMP or turns a
/// non-ASCII unit into an ASCII one.
fn fold(unit: u16) -> u16 {
    let Some(c) = char::from_u32(u32::from(unit)) else {
        return unit;
    };
    let mut upper = c.to_uppercase();
    match (upper.next(), upper.next()) {
        (Some(single), None)
            if (single as u32) <= 0xffff && !(unit >= 128 && (single as u32) < 128) =>
        {
            single as u16
        }
        _ => unit,
    }
}

fn lower(unit: u16) -> u16 {
    let Some(c) = char::from_u32(u32::from(unit)) else {
        return unit;
    };
    let mut lower = c.to_lowercase();
    match (lower.next(), lower.next()) {
        (Some(single), None) if (single as u32) <= 0xffff => single as u16,
        _ => unit,
    }
}

/// brace-expansion: `{a,b}` alternatives (nested) and `{1..3}` / `{a..c}` sequences; other braces stay literal.
fn expand(pattern: &str) -> Vec<String> {
    let chars: Vec<char> = pattern.chars().collect();
    for open in 0..chars.len() {
        if chars[open] != '{' {
            continue;
        }
        let mut depth = 0;
        let mut close = None;
        let mut commas = Vec::new();
        for (index, c) in chars.iter().enumerate().skip(open) {
            match c {
                '{' => depth += 1,
                '}' => {
                    depth -= 1;
                    if depth == 0 {
                        close = Some(index);
                        break;
                    }
                }
                ',' if depth == 1 => commas.push(index),
                _ => {}
            }
        }
        let Some(close) = close else {
            continue;
        };
        let before: String = chars[..open].iter().collect();
        let after: String = chars[close + 1..].iter().collect();
        let body: String = chars[open + 1..close].iter().collect();
        let options: Vec<String> = if commas.is_empty() {
            match sequence(&body) {
                Some(items) => items,
                None => continue,
            }
        } else {
            let mut options = Vec::new();
            let mut start = open + 1;
            for comma in commas.iter().copied().chain(std::iter::once(close)) {
                options.push(chars[start..comma].iter().collect());
                start = comma + 1;
            }
            options
        };
        return options
            .iter()
            .flat_map(|option| expand(&format!("{before}{option}{after}")))
            .collect();
    }
    vec![pattern.to_string()]
}

fn sequence(body: &str) -> Option<Vec<String>> {
    let parts: Vec<&str> = body.split("..").collect();
    if !(2..=3).contains(&parts.len()) {
        return None;
    }
    let step = match parts.get(2) {
        Some(step) => step.parse::<i64>().ok()?.unsigned_abs().max(1),
        None => 1,
    };
    if let (Ok(from), Ok(to)) = (parts[0].parse::<i64>(), parts[1].parse::<i64>()) {
        let width = [parts[0], parts[1]]
            .iter()
            .filter(|text| {
                let digits = text.trim_start_matches('-');
                digits.len() > 1 && digits.starts_with('0')
            })
            .map(|text| text.len())
            .max();
        let mut items = Vec::new();
        let mut value = from;
        loop {
            let text = match width {
                Some(width) if value < 0 => format!("-{:0>1$}", value.unsigned_abs(), width - 1),
                Some(width) => format!("{value:0>width$}"),
                None => value.to_string(),
            };
            items.push(text);
            if value == to || items.len() > 10_000 {
                break;
            }
            value += if to > from {
                step as i64
            } else {
                -(step as i64)
            };
            if (to > from && value > to) || (to < from && value < to) {
                break;
            }
        }
        return Some(items);
    }
    let (from, to) = (single(parts[0])?, single(parts[1])?);
    let range: Vec<u32> = if from <= to {
        (from as u32..=to as u32).step_by(step as usize).collect()
    } else {
        (to as u32..=from as u32)
            .rev()
            .step_by(step as usize)
            .collect()
    };
    Some(
        range
            .into_iter()
            .filter_map(char::from_u32)
            .map(String::from)
            .collect(),
    )
}

fn single(text: &str) -> Option<char> {
    let mut chars = text.chars();
    match (chars.next(), chars.next()) {
        (Some(c), None) => Some(c),
        _ => None,
    }
}

fn tokens_from(kind: &u16, alternatives: &[Vec<Token>], rest: &[Token]) -> Vec<Token> {
    let mut out = vec![Token::Group {
        kind: *kind,
        alternatives: alternatives.to_vec(),
    }];
    out.extend_from_slice(rest);
    out
}
