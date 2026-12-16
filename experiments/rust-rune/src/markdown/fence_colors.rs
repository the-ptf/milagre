use std::sync::LazyLock;

use regex::Regex;
use rune_kit::syntax::{Highlight, Paint, Syntax};

static INI: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?m)^\[[^\r\n]*?\]|(?<comment>[#;][^\r\n]*)|(?<key>\b[-.0-9A-Z_a-z]+\b)[^\S\r\n]*(?<equals>=)|(?<string>'(?:\\[^\r\n]|\\(?:\r?\n|\z)|[^'\\])*(?:'|\z)|"[^"]*(?:"|\z))"#)
        .expect("INI tokens")
});

pub(super) fn ini(code: &str) -> Vec<Highlight> {
    let mut tokens = Vec::new();
    let mut end = 0;
    for captures in INI.captures_iter(code) {
        for (group, syntax) in
            [("key", Syntax::Keyword), ("equals", Syntax::Keyword), ("comment", Syntax::Comment), ("string", Syntax::String)]
        {
            if let Some(token) = captures.name(group) {
                if end < token.start() {
                    tokens.push((end..token.start(), Paint::Kind(Syntax::Variable)));
                }
                end = token.end();
                tokens.push((token.range(), Paint::Kind(syntax)));
            }
        }
    }
    if end < code.len() {
        tokens.push((end..code.len(), Paint::Kind(Syntax::Variable)));
    }
    tokens
}

pub(super) fn diff(code: &str) -> Vec<Highlight> {
    let mut tokens = Vec::new();
    let mut start = 0;
    for raw_line in code.split_inclusive('\n') {
        let line = raw_line.trim_end_matches(['\r', '\n']);
        let end = start + line.len();
        let plain = Paint::Kind(Syntax::Variable);
        if line.strip_prefix("Index: ").is_some_and(|path| !path.is_empty()) {
            let colon = start + "Index".len();
            tokens.extend([(start..colon, plain), (colon..colon + 1, Paint::Kind(Syntax::Keyword)), (colon + 1..end, plain)]);
        } else if line.starts_with('#') {
            tokens.push((start..end, Paint::Kind(Syntax::Comment)));
        } else if !line.is_empty() && !inherits_diff_ink(line) {
            tokens.push((start..end, plain));
        }
        start += raw_line.len();
    }
    tokens
}

fn inherits_diff_ink(line: &str) -> bool {
    match line.as_bytes() {
        [b'!' | b'+', ..] | [b'<' | b'>'] | [b'<' | b'>', b' ', ..] => true,
        [b'-', ..] => line != "---" && !(line.starts_with("--- ") && line.ends_with(" ----")),
        _ => line.starts_with("==== ") && line.ends_with(" ====") && line.contains(" - "),
    }
}
