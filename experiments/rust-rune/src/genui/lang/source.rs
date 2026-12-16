//! `preprocess` and `autoClose`: what happens to a block's text before it is tokenized.

/// `autoClose`: an unterminated string and unclosed brackets are closed so a half-written block parses.
pub fn auto_close(input: &str) -> (String, bool) {
    let mut stack: Vec<char> = Vec::new();
    let mut in_str: Option<char> = None;
    let mut escaped = false;
    for c in input.chars() {
        if escaped {
            escaped = false;
            continue;
        }
        if c == '\\' && in_str.is_some() {
            escaped = true;
            continue;
        }
        if let Some(quote) = in_str {
            if c == quote {
                in_str = None;
            }
            continue;
        }
        match c {
            '"' | '\'' => in_str = Some(c),
            '(' | '[' | '{' => stack.push(c),
            ')' if stack.last() == Some(&'(') => {
                stack.pop();
            }
            ']' if stack.last() == Some(&'[') => {
                stack.pop();
            }
            '}' if stack.last() == Some(&'{') => {
                stack.pop();
            }
            _ => {}
        }
    }
    if in_str.is_none() && stack.is_empty() {
        return (input.to_string(), false);
    }
    let mut out = input.to_string();
    if let Some(quote) = in_str {
        if escaped {
            out.push('\\');
        }
        out.push(quote);
    }
    for open in stack.iter().rev() {
        out.push(match open {
            '(' => ')',
            '[' => ']',
            _ => '}',
        });
    }
    (out, true)
}

/// `skipString`: past a double-quoted string starting at `start`, or `start` when none starts there.
fn skip_string(chars: &[char], start: usize) -> usize {
    if chars.get(start) != Some(&'"') {
        return start;
    }
    let mut i = start + 1;
    while i < chars.len() {
        match chars[i] {
            '\\' => i += 2,
            '"' => return i + 1,
            _ => i += 1,
        }
    }
    i
}

fn is_fence_at(chars: &[char], i: usize) -> bool {
    chars.get(i) == Some(&'`') && chars.get(i + 1) == Some(&'`') && chars.get(i + 2) == Some(&'`')
}

/// `stripFences`: the code inside Markdown fences, or the input when it has none. String-aware.
pub fn strip_fences(input: &str) -> String {
    let chars: Vec<char> = input.chars().collect();
    let n = chars.len();
    let mut blocks: Vec<String> = Vec::new();
    let mut i = 0;
    while i < n {
        let mut fence_start = None;
        while i < n {
            let next = skip_string(&chars, i);
            if next > i {
                i = next;
                continue;
            }
            if is_fence_at(&chars, i) {
                fence_start = Some(i);
                break;
            }
            i += 1;
        }
        let Some(fence_start) = fence_start else { break };
        let mut j = fence_start + 3;
        while j < n && chars[j] != '\n' {
            j += 1;
        }
        if j >= n {
            blocks.push(String::new());
            break;
        }
        j += 1;
        let mut close = None;
        let mut k = j;
        while k < n {
            let next = skip_string(&chars, k);
            if next > k {
                k = next;
                continue;
            }
            if is_fence_at(&chars, k) {
                close = Some(k);
                break;
            }
            k += 1;
        }
        match close {
            Some(close) => {
                blocks.push(chars[j..close].iter().collect());
                i = close + 3;
            }
            None => {
                blocks.push(chars[j..].iter().collect());
                i = n;
            }
        }
    }
    if !blocks.is_empty() {
        return blocks.join("\n");
    }
    input.to_string()
}

/// `stripComments`: `//` and `#` to the end of a line, outside strings. As in lang-core, an unterminated string
/// carries into the next line.
pub fn strip_comments(input: &str) -> String {
    let mut in_str: Option<char> = None;
    input
        .split('\n')
        .map(|line| {
            let chars: Vec<char> = line.chars().collect();
            let mut i = 0;
            while i < chars.len() {
                let c = chars[i];
                if let Some(quote) = in_str {
                    if c == '\\' && i + 1 < chars.len() {
                        i += 2;
                        continue;
                    }
                    if c == quote {
                        in_str = None;
                    }
                    i += 1;
                    continue;
                }
                if c == '"' || c == '\'' {
                    in_str = Some(c);
                } else if (c == '/' && chars.get(i + 1) == Some(&'/')) || c == '#' {
                    return chars[..i].iter().collect::<String>().trim_end().to_string();
                }
                i += 1;
            }
            line.to_string()
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// `preprocess`: fences, comments and surrounding whitespace off.
pub fn preprocess(input: &str) -> String {
    strip_comments(&strip_fences(input.trim())).trim().to_string()
}
