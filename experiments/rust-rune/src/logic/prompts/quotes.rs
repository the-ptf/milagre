//! The composer's `[Quote #N]` tokens: `formatQuoteMention`, `appendQuoteMentions`, `quoteTokens` and the
//! token-placed `quotedMessage` in `packages/shared/src/prompt-parts.mjs`. A quoted passage waits in the draft as a
//! token; sending puts each named passage, as a blockquote paragraph, where its token stands.

use super::parts::quote_markdown;
use super::text::prose_prompt;
use crate::logic::copy::js;

const OPEN: &str = "[Quote #";

/// `formatQuoteMention`: `[Quote #N]`.
pub fn format_quote_mention(index: usize) -> String {
    format!("{OPEN}{index}]")
}

/// `appendQuoteMentions`: the draft with tokens for `count` quotes after the `existing` ones, on a new line and a
/// space after, ready for the comment on them.
pub fn append_quote_mentions(draft: &str, existing: usize, count: usize) -> String {
    if count < 1 {
        return draft.to_owned();
    }
    let tokens: Vec<String> = (1..=count).map(|n| format_quote_mention(existing + n)).collect();
    let kept = js::trim_end_js(draft);
    let lead = if kept.is_empty() { String::new() } else { format!("{kept}\n") };
    format!("{lead}{} ", tokens.join(" "))
}

/// `quoteTokens`: each `[Quote #N]` in the prompt's prose whose N names one of `quotes` passages, as (start, end,
/// N) in byte offsets.
pub fn quote_tokens(prompt: &str, quotes: usize) -> Vec<(usize, usize, usize)> {
    if quotes == 0 {
        return Vec::new();
    }
    let prose = prose_prompt(prompt);
    let mut found = Vec::new();
    let mut at = 0;
    while let Some(open) = prose[at..].find(OPEN) {
        let start = at + open;
        let digits_at = start + OPEN.len();
        let rest = &prose[digits_at..];
        let digits = rest.bytes().take_while(u8::is_ascii_digit).count();
        let index = rest[..digits].parse::<usize>().ok().filter(|n| (1..=quotes).contains(n));
        match index {
            Some(index) if !rest.starts_with('0') && rest[digits..].starts_with(']') => {
                let end = digits_at + digits + 1;
                found.push((start, end, index));
                at = end;
            }
            _ => at = start + 1,
        }
    }
    found
}

/// `quotedMessage`: what the composer sends. Each `[Quote #N]` becomes `quotes[N - 1]` as its own blockquote
/// paragraph at that spot, so the text after it reads as the comment on it. A passage no token names stays out.
pub fn quoted_message<S: AsRef<str>>(quotes: &[S], text: &str) -> String {
    enum Piece<'a> {
        Typed(&'a str),
        Block(String),
    }
    let mut pieces = Vec::new();
    let mut end = 0;
    for (start, stop, index) in quote_tokens(text, quotes.len()) {
        pieces.push(Piece::Typed(&text[end..start]));
        let block = quote_markdown(quotes[index - 1].as_ref());
        if !block.is_empty() {
            pieces.push(Piece::Block(block));
        }
        end = stop;
    }
    pieces.push(Piece::Typed(&text[end..]));
    if !pieces.iter().any(|piece| matches!(piece, Piece::Block(_))) {
        return text.to_owned();
    }
    let mut message = String::new();
    let mut after_block = false;
    for piece in pieces {
        match piece {
            Piece::Block(block) => {
                message.truncate(js::trim_end_js(&message).len());
                if !message.is_empty() {
                    message.push_str("\n\n");
                }
                message.push_str(&block);
                message.push_str("\n\n");
                after_block = true;
            }
            Piece::Typed(typed) => {
                let typed = if after_block { typed.trim_start_matches(js::is_space) } else { typed };
                if !typed.is_empty() {
                    after_block = false;
                }
                message.push_str(typed);
            }
        }
    }
    if after_block { js::trim_end_js(&message).to_owned() } else { message }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_go_on_a_new_line_after_the_draft() {
        assert_eq!(append_quote_mentions("", 0, 1), "[Quote #1] ");
        assert_eq!(append_quote_mentions("Look at this  ", 1, 2), "Look at this\n[Quote #2] [Quote #3] ");
        assert_eq!(append_quote_mentions("kept", 0, 0), "kept");
    }

    #[test]
    fn only_named_tokens_in_prose_count() {
        assert_eq!(quote_tokens("[Quote #1] and [Quote #2]", 1), vec![(0, 10, 1)]);
        assert_eq!(quote_tokens("`[Quote #1]` [Quote #01]", 2), vec![]);
        assert!(quote_tokens("[Quote #1]", 0).is_empty());
    }

    #[test]
    fn each_token_becomes_its_passage_where_it_stands() {
        assert_eq!(quoted_message(&["Is it logged?"], "[Quote #1] Yes, at warn."), "> Is it logged?\n\nYes, at warn.");
        assert_eq!(quoted_message(&["a", "b"], "First\n[Quote #2] about b"), "First\n\n> b\n\nabout b");
        assert_eq!(quoted_message(&["gone"], "No token left"), "No token left");
        assert_eq!(quoted_message(&["only"], "[Quote #1] "), "> only");
    }
}
