//! Generative UI in the transcript (WP-38): an ```` ```openui ```` fence drawn from Rune elements.
//! `apps/desktop/app/src/components/genui/*`, `packages/shared/src/{genui,genui-renderer}.ts(x)`, after the GPUI
//! port in `experiments/rust-gpui/src/genui`.
//!
//! [`lang`] is the part of `@openuidev/lang-core` a reply can reach (lexer, statement splitter, Pratt parser,
//! `autoClose`, the walk from `root`); [`contract`] holds the ten components and the checks that follow it.
//!
//! Streaming, as `GenerativeUI.tsx`: the block being written draws whatever parses so far with its buttons off; a
//! finished block with no root, or cut short, or over the cap, is shown as code.

pub mod contract;
pub mod lang;
pub mod view;

#[cfg(test)]
mod tests;

use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

use rune::{El, col};

use crate::theme::Look;
use contract::{Block, parse_block, text_over_limit};
pub use view::Surface;

thread_local! {
    static PARSED: RefCell<HashMap<String, Rc<Block>>> = RefCell::new(HashMap::new());
}

/// How many parses are kept; more clears them all. A streaming block parses again on every flush, so this is mostly
/// its previous texts.
const PARSE_CACHE_LIMIT: usize = 128;

/// `parseGenui`, once per text.
pub fn parse_cached(code: &str) -> Rc<Block> {
    if let Some(found) = PARSED.with(|cache| cache.borrow().get(code).cloned()) {
        return found;
    }
    let block = Rc::new(parse_block(code));
    PARSED.with(|cache| {
        let mut cache = cache.borrow_mut();
        if cache.len() >= PARSE_CACHE_LIMIT {
            cache.clear();
        }
        cache.insert(code.to_string(), block.clone());
    });
    block
}

/// Forgets every parse, for a window at rest: a block drawn again parses again.
pub fn forget_parses() {
    PARSED.with(|cache| *cache.borrow_mut() = HashMap::new());
}

/// Whether an `openui` fence draws as components (`false`: it shows as code).
pub fn draws(code: &str, streaming: bool) -> bool {
    if text_over_limit(code) {
        return false;
    }
    let block = parse_cached(code);
    streaming || (block.root.is_some() && !block.incomplete)
}

/// An `openui` fence that [`draws`]: its components, `my-2` around them.
pub fn block(look: Look, surface: &Surface, code: &str) -> El {
    let parsed = parse_cached(code);
    col().key(surface.key.clone()).w_full().my(crate::markdown::style::BLOCK_MARGIN).child(view::render(look, &parsed, surface))
}
