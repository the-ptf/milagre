//! `tokenize` and `split`: a block's text to tokens, then to statements.

/// A token of the language (`tokenize`'s numbered kinds).
#[derive(Clone, Debug, PartialEq)]
pub enum Tok {
    Newline,
    LParen,
    RParen,
    LBracket,
    RBracket,
    LBrace,
    RBrace,
    Comma,
    Colon,
    Assign,
    Str(String),
    Num(f64),
    True,
    False,
    Null,
    /// A lower-case name: a reference or a field.
    Ident(String),
    /// A capitalised name: a component, a builtin or a reference.
    Type(String),
    /// `$name`, with the `$`.
    StateVar(String),
    /// `@Name`, without the `@`.
    At(String),
    Dot,
    Plus,
    Minus,
    Star,
    Slash,
    Percent,
    EqEq,
    NotEq,
    Gt,
    Lt,
    Ge,
    Le,
    And,
    Or,
    Not,
    Question,
    Eof,
}

/// `tokenize`: a source string to tokens. Strings may be unterminated (the rest of the text is the string).
pub fn tokenize(src: &str) -> Vec<Tok> {
    let chars: Vec<char> = src.chars().collect();
    let n = chars.len();
    let mut tokens: Vec<Tok> = Vec::new();
    let mut i = 0;
    let is_word = |c: char| c.is_ascii_alphanumeric() || c == '_';
    while i < n {
        while i < n && matches!(chars[i], ' ' | '\t' | '\r') {
            i += 1;
        }
        if i >= n {
            break;
        }
        let c = chars[i];
        let next = chars.get(i + 1).copied();
        let simple = match c {
            '\n' => Some(Tok::Newline),
            '(' => Some(Tok::LParen),
            ')' => Some(Tok::RParen),
            '[' => Some(Tok::LBracket),
            ']' => Some(Tok::RBracket),
            '{' => Some(Tok::LBrace),
            '}' => Some(Tok::RBrace),
            ',' => Some(Tok::Comma),
            ':' => Some(Tok::Colon),
            '.' => Some(Tok::Dot),
            '?' => Some(Tok::Question),
            '+' => Some(Tok::Plus),
            '*' => Some(Tok::Star),
            '/' => Some(Tok::Slash),
            '%' => Some(Tok::Percent),
            _ => None,
        };
        if let Some(token) = simple {
            tokens.push(token);
            i += 1;
            continue;
        }
        let two = |double: char, one: Tok, both: Tok, i: &mut usize, tokens: &mut Vec<Tok>| {
            if next == Some(double) {
                tokens.push(both);
                *i += 2;
            } else {
                tokens.push(one);
                *i += 1;
            }
        };
        match c {
            '=' => {
                two('=', Tok::Assign, Tok::EqEq, &mut i, &mut tokens);
                continue;
            }
            '!' => {
                two('=', Tok::Not, Tok::NotEq, &mut i, &mut tokens);
                continue;
            }
            '>' => {
                two('=', Tok::Gt, Tok::Ge, &mut i, &mut tokens);
                continue;
            }
            '<' => {
                two('=', Tok::Lt, Tok::Le, &mut i, &mut tokens);
                continue;
            }
            '&' => {
                two('&', Tok::And, Tok::And, &mut i, &mut tokens);
                continue;
            }
            '|' => {
                two('|', Tok::Or, Tok::Or, &mut i, &mut tokens);
                continue;
            }
            _ => {}
        }
        if c == '"' {
            let start = i;
            i += 1;
            let mut closed = false;
            while i < n {
                if chars[i] == '\\' {
                    i += 2;
                } else if chars[i] == '"' {
                    i += 1;
                    closed = true;
                    break;
                } else {
                    i += 1;
                }
            }
            let raw: String = chars[start..i.min(n)].iter().collect();
            let json = if closed { raw.clone() } else { format!("{raw}\"") };
            let value = match serde_json::from_str::<String>(&json) {
                Ok(value) => value,
                Err(_) => {
                    let stripped = raw.strip_prefix('"').unwrap_or(&raw);
                    stripped.strip_suffix('"').unwrap_or(stripped).to_string()
                }
            };
            tokens.push(Tok::Str(value));
            continue;
        }
        if c == '\'' {
            i += 1;
            let mut out = String::new();
            while i < n {
                if chars[i] == '\\' {
                    i += 1;
                    if i < n {
                        out.push(match chars[i] {
                            'n' => '\n',
                            't' => '\t',
                            other => other,
                        });
                        i += 1;
                    }
                } else if chars[i] == '\'' {
                    i += 1;
                    break;
                } else {
                    out.push(chars[i]);
                    i += 1;
                }
            }
            tokens.push(Tok::Str(out));
            continue;
        }
        if c == '-' {
            let after_value = matches!(
                tokens.last(),
                Some(
                    Tok::Num(_)
                        | Tok::Str(_)
                        | Tok::Ident(_)
                        | Tok::Type(_)
                        | Tok::RParen
                        | Tok::RBracket
                        | Tok::True
                        | Tok::False
                        | Tok::Null
                        | Tok::StateVar(_)
                        | Tok::At(_)
                )
            );
            let digit_next = next.is_some_and(|d| d.is_ascii_digit());
            if after_value || !digit_next {
                tokens.push(Tok::Minus);
                i += 1;
                continue;
            }
        }
        if c.is_ascii_digit() || (c == '-' && next.is_some_and(|d| d.is_ascii_digit())) {
            let start = i;
            if chars[i] == '-' {
                i += 1;
            }
            while i < n && chars[i].is_ascii_digit() {
                i += 1;
            }
            if i < n && chars[i] == '.' && chars.get(i + 1).is_some_and(|d| d.is_ascii_digit()) {
                i += 1;
                while i < n && chars[i].is_ascii_digit() {
                    i += 1;
                }
            }
            if i < n && (chars[i] == 'e' || chars[i] == 'E') {
                i += 1;
                if i < n && (chars[i] == '+' || chars[i] == '-') {
                    i += 1;
                }
                while i < n && chars[i].is_ascii_digit() {
                    i += 1;
                }
            }
            let text: String = chars[start..i].iter().collect();
            tokens.push(Tok::Num(text.parse::<f64>().unwrap_or(f64::NAN)));
            continue;
        }
        if c == '$' && next.is_some_and(|d| d.is_ascii_alphabetic() || d == '_') {
            let start = i;
            i += 1;
            while i < n && is_word(chars[i]) {
                i += 1;
            }
            tokens.push(Tok::StateVar(chars[start..i].iter().collect()));
            continue;
        }
        if c.is_ascii_alphabetic() || c == '_' {
            let start = i;
            while i < n && is_word(chars[i]) {
                i += 1;
            }
            let word: String = chars[start..i].iter().collect();
            tokens.push(match word.as_str() {
                "true" => Tok::True,
                "false" => Tok::False,
                "null" => Tok::Null,
                _ if c.is_ascii_uppercase() => Tok::Type(word),
                _ => Tok::Ident(word),
            });
            continue;
        }
        if c == '@' && next.is_some_and(|d| d.is_ascii_alphabetic() || d == '_') {
            i += 1;
            let start = i;
            while i < n && is_word(chars[i]) {
                i += 1;
            }
            tokens.push(Tok::At(chars[start..i].iter().collect()));
            continue;
        }
        i += 1;
    }
    tokens.push(Tok::Eof);
    tokens
}

/// One statement: `id = expression`, its expression as tokens.
#[derive(Clone, Debug)]
pub struct RawStatement {
    pub id: String,
    pub is_state: bool,
    pub tokens: Vec<Tok>,
}

/// `split`: tokens to statements, separated by newlines outside brackets. A line without `identifier =` is skipped.
pub fn split(tokens: &[Tok]) -> Vec<RawStatement> {
    let mut out = Vec::new();
    let mut pos = 0;
    while pos < tokens.len() {
        while pos < tokens.len() && tokens[pos] == Tok::Newline {
            pos += 1;
        }
        if pos >= tokens.len() || tokens[pos] == Tok::Eof {
            break;
        }
        let (id, is_state) = match &tokens[pos] {
            Tok::Ident(name) | Tok::Type(name) => (name.clone(), false),
            Tok::StateVar(name) => (name.clone(), true),
            _ => {
                while pos < tokens.len() && !matches!(tokens[pos], Tok::Newline | Tok::Eof) {
                    pos += 1;
                }
                continue;
            }
        };
        pos += 1;
        if pos >= tokens.len() || tokens[pos] != Tok::Assign {
            while pos < tokens.len() && !matches!(tokens[pos], Tok::Newline | Tok::Eof) {
                pos += 1;
            }
            continue;
        }
        pos += 1;
        let mut expr = Vec::new();
        let mut depth = 0i32;
        let mut ternary = 0i32;
        while pos < tokens.len() && tokens[pos] != Tok::Eof {
            let token = &tokens[pos];
            if *token == Tok::Newline && depth <= 0 && ternary <= 0 {
                let mut peek = pos + 1;
                while peek < tokens.len() && tokens[peek] == Tok::Newline {
                    peek += 1;
                }
                let next = tokens.get(peek).unwrap_or(&Tok::Eof);
                if *next == Tok::Question || (*next == Tok::Colon && ternary > 0) {
                    pos += 1;
                    continue;
                }
                break;
            }
            if *token == Tok::Newline {
                pos += 1;
                continue;
            }
            match token {
                Tok::LParen | Tok::LBracket | Tok::LBrace => depth += 1,
                Tok::RParen | Tok::RBracket | Tok::RBrace if depth > 0 => depth -= 1,
                Tok::Question if depth == 0 => ternary += 1,
                Tok::Colon if depth == 0 && ternary > 0 => ternary -= 1,
                _ => {}
            }
            expr.push(token.clone());
            pos += 1;
        }
        if !expr.is_empty() {
            out.push(RawStatement { id, is_state, tokens: expr });
        }
    }
    out
}

