//! Find in Chat (⌘F, WP-28): a bar over the transcript that counts the query's matches across the messages,
//! highlights them all and the current one stronger, and steps through them with Return and ⇧Return (Escape
//! closes). And quoting: a selection in the transcript offers Quote, and ⌘⇧' or the button records the passage,
//! with the message it came from, for the composer to put above the draft. Sources: `FindBar`, `useChatFind` and
//! `QuoteSelection` in `apps/desktop/app/src/chat/`.

use rune::{Color, El, Key, KeyEvent, SelectionChange, TextEdit, TextHighlight, Tx, el, row, text, text_input};

use crate::app::State;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::{CONTROL_SM, RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{REGULAR, TEXT_12, weight};
use crate::workspace::model::TranscriptItem;

#[cfg(test)]
mod tests;

const BAR_WIDTH: f32 = 340.0;
const BAR_INSET: f32 = 12.0;
/// The Quote button's offset over the end of the selection.
const QUOTE_LIFT: f32 = 34.0;

/// A passage quoted from the transcript, waiting for the composer: the text and the row it came from.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Quote {
    pub text: String,
    /// The transcript row's element key (`chat/item/<i>`), when the selection named one.
    pub from: Option<String>,
}

/// The find bar's and quoting's state.
#[derive(Default)]
pub struct FindState {
    pub open: bool,
    pub query: TextEdit,
    /// The current match, an index into [`matches`].
    pub current: usize,
    /// The transcript's selection, while there is one.
    pub selection: Option<Quote>,
    /// Quotes recorded for the composer, oldest first.
    pub quotes: Vec<Quote>,
}

fn searchable(item: &TranscriptItem) -> Option<&str> {
    match item {
        TranscriptItem::User(body) | TranscriptItem::Assistant(body) => Some(body),
        _ => None,
    }
}

fn occurrences(haystack: &str, needle: &str) -> Vec<std::ops::Range<usize>> {
    if needle.is_empty() {
        return Vec::new();
    }
    let (hay, pin) = (haystack.to_lowercase(), needle.to_lowercase());
    if hay.len() != haystack.len() {
        return Vec::new();
    }
    let mut found = Vec::new();
    let mut from = 0;
    while let Some(at) = hay[from..].find(&pin) {
        found.push(from + at..from + at + pin.len());
        from += at + pin.len().max(1);
    }
    found
}

/// Every match of the query, as (row, nth match in that row), in reading order.
pub fn matches(s: &State) -> Vec<(usize, usize)> {
    let query = s.chat_column.find.query.text.trim();
    if !s.chat_column.find.open || query.is_empty() {
        return Vec::new();
    }
    s.model
        .chat
        .items
        .iter()
        .enumerate()
        .filter_map(|(i, item)| searchable(item).map(|body| (i, occurrences(body, query).len())))
        .flat_map(|(i, n)| (0..n).map(move |k| (i, k)))
        .collect()
}

/// Paints the query's matches in row `i`'s texts; the current match stronger.
pub fn highlight(s: &State, look: Look, i: usize, built: El) -> El {
    let find = &s.chat_column.find;
    let query = find.query.text.trim().to_owned();
    if !find.open || query.is_empty() || searchable(&s.model.chat.items[i]).is_none() {
        return built;
    }
    let current = matches(s).get(find.current).copied().filter(|(row, _)| *row == i).map(|(_, nth)| nth);
    let t = look.t;
    let (all, strong) = (Color { a: 0.28, ..t.orange }, t.orange);
    let mut seen = 0;
    built.highlight_texts(move |content: &str| {
        occurrences(content, &query)
            .into_iter()
            .map(|range| {
                let hit = Some(seen) == current;
                seen += 1;
                if hit { TextHighlight::new(range, strong).color(t.on_ink) } else { TextHighlight::new(range, all) }
            })
            .collect::<Vec<_>>()
    })
}

/// Opens the bar (⌘F) and focuses its field, or closes it when open.
pub fn toggle(s: &mut State, tx: &mut Tx) {
    let find = &mut s.chat_column.find;
    find.open = !find.open;
    if find.open {
        find.current = 0;
        tx.focus("find/field", false);
    }
}

/// Moves the current match by `by`, wrapping, and scrolls its row into view.
pub fn step(s: &mut State, by: isize, tx: &mut Tx) {
    let found = matches(s);
    if found.is_empty() {
        return;
    }
    let n = found.len() as isize;
    let next = ((s.chat_column.find.current as isize + by).rem_euclid(n)) as usize;
    s.chat_column.find.current = next;
    let row = found[next].0;
    if let Some(key) = s.model.chat.thread.keys.get(row).filter(|_| s.model.chat.thread.keys.len() == s.model.chat.items.len()) {
        tx.scroll_into_view(format!("chat/row/{key}"));
    } else {
        tx.scroll_into_view(format!("chat/row/i{row}"));
    }
}

fn close(s: &mut State) {
    s.chat_column.find.open = false;
    s.chat_column.find.current = 0;
}

fn keys(s: &mut State, key: &KeyEvent, tx: &mut Tx) -> bool {
    match key.key {
        Key::Enter => {
            step(s, if key.mods.shift { -1 } else { 1 }, tx);
            true
        }
        Key::Escape => {
            close(s);
            true
        }
        _ => false,
    }
}

fn query_field(look: Look, query: &TextEdit) -> El {
    let t = look.t;
    let input = text_input(query, look.ui(weight(TEXT_12, REGULAR)))
        .key("find/field")
        .label("Find in Chat")
        .placeholder("Find in Chat", t.ink3)
        .caret(t.ink, t.accent.alpha(0.25))
        .color(t.ink)
        .grow(1.0)
        .min_w(0.0)
        .single_line()
        .on_edit(|s: &mut State| &mut s.chat_column.find.query)
        .on_input_change(|s: &mut State, _: &mut Tx| s.chat_column.find.current = 0)
        .on_input_key(keys);
    row()
        .key("find/field-box")
        .grow(1.0)
        .h(CONTROL_SM)
        .px(8.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .fill(t.field)
        .border(1.0, t.line_strong)
        .child(input)
}

/// The find bar, over the transcript's top right, while open.
pub fn bar(s: &State, look: Look) -> Option<El> {
    let find = &s.chat_column.find;
    if !find.open {
        return None;
    }
    let t = look.t;
    let found = matches(s);
    let count = match (found.len(), find.query.text.trim().is_empty()) {
        (_, true) => String::new(),
        (0, false) => "No matches".into(),
        (n, false) => format!("{} of {n}", find.current.min(n - 1) + 1),
    };
    let icon = |key: &str, icon: &'static rune::Icon, label: &str| crate::ui::icon_button(look, key, icon, label, CONTROL_SM);
    Some(
        row()
            .key("find/bar")
            .absolute(0.0, 0.0)
            .w(BAR_WIDTH)
            .gap(4.0)
            .items_center()
            .padding(6.0)
            .radius(RADIUS_CARD)
            .fill(t.surface)
            .border(1.0, t.line_strong)
            .role("search")
            .label("Find in Chat")
            .on_key(keys)
            .child(query_field(look, &find.query))
            .child(text(count).key("find/count").font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).nowrap())
            .child(icon("find/prev", &icons::ARROW_UP_01, "Previous match").on_press_tx(|s: &mut State, tx| step(s, -1, tx)))
            .child(icon("find/next", &icons::ARROW_DOWN_01, "Next match").on_press_tx(|s: &mut State, tx| step(s, 1, tx)))
            .child(icon("find/close", &icons::CANCEL_01, "Close").on_press(close)),
    )
    .map(|bar| el().key("find/anchor").absolute(0.0, BAR_INSET).w_full().justify_end().pr(BAR_INSET).child(bar))
}

/// Remembers the transcript's selection for Quote.
pub fn on_selection(s: &mut State, change: &SelectionChange, _tx: &mut Tx) {
    s.chat_column.find.selection = change.selection().filter(|selection| !selection.text().trim().is_empty()).map(|selection| Quote {
        text: selection.text().trim().to_owned(),
        from: selection.texts().iter().find_map(|piece| piece.key().filter(|key| key.starts_with("chat/item/")).map(str::to_owned)),
    });
}

/// ⌘⇧' or the Quote button: records the selection for the composer.
pub fn quote(s: &mut State) {
    if let Some(quote) = s.chat_column.find.selection.take() {
        s.chat_column.find.quotes.push(quote);
    }
}

/// The Quote button, over the transcript's bottom right, while text is selected.
pub fn quote_button(s: &State, look: Look) -> Option<El> {
    s.chat_column.find.selection.as_ref()?;
    let t = look.t;
    Some(
        el().key("quote/anchor").absolute(0.0, 0.0).w_full().h_full().justify_end().items_end().pr(BAR_INSET).pb(QUOTE_LIFT).child(
            row()
                .key("quote/button")
                .gap(6.0)
                .items_center()
                .px(10.0)
                .h(CONTROL_SM)
                .radius(RADIUS_CARD)
                .fill(t.ink)
                .role("button")
                .label("Quote")
                .help("Quote in the composer (⌘⇧')")
                .on_press(quote)
                .child(icons::glyph(&icons::LEFT_TO_RIGHT_BLOCK_QUOTE, IconSize::S14, t.on_ink))
                .child(text("Quote").font(look.ui(weight(TEXT_12, REGULAR))).color(t.on_ink)),
        ),
    )
}
