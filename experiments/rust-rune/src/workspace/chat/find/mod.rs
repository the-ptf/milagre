//! Find in Chat (⌘F, WP-28): a bar at the Chat's top right that counts the query's matches across the messages,
//! highlights them all and the current one stronger, and steps through them with Return, ⇧Return and ⌘G (Escape
//! closes). And quoting: a selection in the transcript offers Quote under its end, and the `chat.quote` shortcut or
//! the button turns the passage into a composer quote. Sources: `FindBar.tsx`, `MessageSelection.tsx`,
//! `app/useFindInChat.ts` and `lib/find-in-chat.ts` in `apps/desktop/app/src/`.

use rune::{Align, Color, El, Key, KeyEvent, SelectionChange, Side, TextEdit, TextHighlight, Tx, el, row, text};

use crate::app::State;
use crate::icons;
use crate::logic::keybindings::key_label_for;
use crate::logic::prompts::parts::{QuoteFrom, composer_quote, quote_source};
use crate::platform::commands::Command;
use crate::theme::Look;
use crate::theme::elevation::{shadow_raised, with_shadows};
use crate::theme::metrics::{CONTROL_MD, RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, TEXT_13, weight};
use crate::ui::button::{IconButton, IconSide};
use crate::ui::field::entry;
use crate::workspace::model::TranscriptItem;

#[cfg(test)]
mod tests;

/// `top-11 right-4`: the bar's place in the Chat pane.
const BAR_TOP: f32 = 44.0;
const BAR_RIGHT: f32 = 16.0;
/// `w-44`.
const FIELD_WIDTH: f32 = 176.0;
/// `min-w-18`.
const COUNT_WIDTH: f32 = 72.0;
/// The Quote button's gap under the selection's end.
const QUOTE_GAP: f32 = 6.0;
const MATCH_ALPHA: f32 = 0.28;
const ACTIVE_ALPHA: f32 = 0.70;

/// The transcript's selection: the text, the row it came from and the last text it reaches, for Quote's place.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Quote {
    pub text: String,
    /// The transcript row's element key (`chat/item/<i>`), when the selection named one.
    pub from: Option<String>,
    /// The key of the last text the selection reaches.
    pub end: Option<String>,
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
    /// The message the last earlier page was asked before, while the bar reads the whole history.
    pub read_before: Option<crate::data::MessageId>,
    /// What had focus when the bar opened, which gets it back when the bar closes (the prompt when nothing had).
    pub return_to: Option<String>,
}

fn searchable(item: &TranscriptItem) -> Option<&str> {
    match item {
        TranscriptItem::User(body) | TranscriptItem::Assistant(body) => Some(body),
        _ => None,
    }
}

/// `matchOffsets`: case-insensitive, not overlapping, nothing when lowercasing changes the text's length.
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
    let query = s.chat_column.find.query.text.as_str();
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

/// `findLabel`: "2 of 5", "No results", or nothing before a query.
pub fn count_label(query: &str, current: usize, total: usize) -> String {
    match (query.is_empty(), total) {
        (true, _) => String::new(),
        (false, 0) => "No results".into(),
        (false, n) => format!("{} of {n}", current.min(n - 1) + 1),
    }
}

/// Paints the query's matches in row `i`'s texts (`find-match`), the current one stronger (`find-active`).
pub fn highlight(s: &State, look: Look, i: usize, built: El) -> El {
    let find = &s.chat_column.find;
    let query = find.query.text.clone();
    if !find.open || query.is_empty() || searchable(&s.model.chat.items[i]).is_none() {
        return built;
    }
    let current = matches(s).get(find.current).copied().filter(|(row, _)| *row == i).map(|(_, nth)| nth);
    let t = look.t;
    let (all, strong) = (Color { a: MATCH_ALPHA, ..t.orange }, Color { a: ACTIVE_ALPHA, ..t.orange });
    let mut seen = 0;
    built.highlight_texts(move |content: &str| {
        occurrences(content, &query)
            .into_iter()
            .map(|range| {
                let hit = Some(seen) == current;
                seen += 1;
                if hit { TextHighlight::new(range, strong).color(t.ink) } else { TextHighlight::new(range, all) }
            })
            .collect::<Vec<_>>()
    })
}

/// ⌘F: opens the bar on the whole history and focuses its field; open already, it selects the field's text.
pub fn toggle(s: &mut State, tx: &mut Tx) {
    if !s.chat_column.find.open {
        s.chat_column.find.open = true;
        s.chat_column.find.current = 0;
        s.chat_column.find.return_to = tx.focused().filter(|key| *key != "find/field").map(str::to_owned);
        while s.model.chat.thread.has_more && s.chat_column.error.is_none() {
            let before = s.model.chat.thread.messages.len();
            crate::workspace::chat::transcript::state::load_earlier(s);
            if s.model.chat.thread.messages.len() == before {
                break;
            }
        }
    }
    let query = &mut s.chat_column.find.query;
    query.set_selection(0, query.text.len());
    tx.focus("find/field", false);
}

fn reveal(s: &State, row: usize, tx: &mut Tx) {
    let thread = &s.model.chat.thread;
    match thread.keys.get(row).filter(|_| thread.keys.len() == s.model.chat.items.len()) {
        Some(key) => tx.scroll_into_view(format!("chat/row/{key}")),
        None => tx.scroll_into_view(format!("chat/row/i{row}")),
    }
}

/// `stepMatch`: moves the current match by `by`, wrapping, and scrolls its row into view.
pub fn step(s: &mut State, by: isize, tx: &mut Tx) {
    let found = matches(s);
    if found.is_empty() {
        return;
    }
    let n = found.len() as isize;
    let next = ((s.chat_column.find.current as isize + by).rem_euclid(n)) as usize;
    s.chat_column.find.current = next;
    reveal(s, found[next].0, tx);
}

/// Closes the bar, which opens empty next time, and hands focus back to what had it before, else to the prompt.
pub fn close(s: &mut State, tx: &mut Tx) {
    let find = &mut s.chat_column.find;
    find.open = false;
    find.current = 0;
    find.query = TextEdit::default();
    let back = find.return_to.take().unwrap_or_else(|| crate::workspace::chat::composer::INPUT.to_owned());
    tx.focus(back, false);
}

fn field_keys(s: &mut State, key: &KeyEvent, tx: &mut Tx) -> bool {
    match key.key {
        Key::Enter => {
            step(s, if key.mods.shift { -1 } else { 1 }, tx);
            true
        }
        Key::Escape => {
            close(s, tx);
            true
        }
        _ => false,
    }
}

/// The window's keys while the bar or a selection is up: ⌘G and ⇧⌘G step, Escape closes the bar or drops Quote.
pub fn window_key(s: &mut State, key: &KeyEvent, tx: &mut Tx) -> bool {
    let find = &s.chat_column.find;
    if find.open && key.mods.cmd && !key.mods.alt && matches!(&key.key, Key::Text(t) if t.eq_ignore_ascii_case("g")) {
        step(s, if key.mods.shift { -1 } else { 1 }, tx);
        return true;
    }
    if key.key == Key::Escape {
        if find.open {
            close(s, tx);
            return true;
        }
        if find.selection.is_some() {
            s.chat_column.find.selection = None;
            return true;
        }
    }
    false
}

fn query_field(look: Look, query: &TextEdit) -> El {
    let _t = look.t;
    entry(look, query, look.ui(weight(TEXT_13, REGULAR)), "Find in chat")
        .key("find/field")
        .label("Find in chat")
        .w(FIELD_WIDTH)
        .single_line()
        .on_edit(|s: &mut State| &mut s.chat_column.find.query)
        .on_input_change(|s: &mut State, _: &mut Tx| s.chat_column.find.current = 0)
        .on_input_key(field_keys)
}

/// `FindBar`, at the Chat pane's top right while open.
pub fn bar(s: &State, look: Look) -> Option<El> {
    let find = &s.chat_column.find;
    if !find.open {
        return None;
    }
    let t = look.t;
    let total = matches(s).len();
    let count = count_label(&find.query.text, find.current, total);
    let button = |key: &str, icon: &'static rune::Icon, label: &str| IconButton::new(key, icon, label).size(IconSide::S24);
    let bar = row()
        .key("find/bar")
        .gap(4.0)
        .items_center()
        .py(4.0)
        .pr(4.0)
        .pl(12.0)
        .radius(RADIUS_CARD)
        .fill(t.surface)
        .no_window_drag()
        .role("search")
        .label("Find in chat")
        .child(query_field(look, &find.query))
        .child(
            text(count)
                .key("find/count")
                .min_w(COUNT_WIDTH)
                .align(Align::End)
                .font(look.ui(weight(TEXT_12, REGULAR)))
                .color(t.ink3)
                .nowrap()
                .role("status"),
        )
        .child(
            button("find/prev", &icons::ARROW_UP_01, "Previous match")
                .disabled(total == 0)
                .on_press(|s: &mut State, tx| step(s, -1, tx))
                .build(look),
        )
        .child(
            button("find/next", &icons::ARROW_DOWN_01, "Next match")
                .disabled(total == 0)
                .on_press(|s: &mut State, tx| step(s, 1, tx))
                .build(look)
                .help("Next match ⌘G"),
        )
        .child(button("find/close", &icons::CANCEL_01, "Close find").on_press(close).build(look).help("Close"));
    Some(el().key("find/anchor").absolute(0.0, BAR_TOP).w_full().justify_end().pr(BAR_RIGHT).child(with_shadows(bar, shadow_raised(t))))
}

/// Remembers the transcript's selection for Quote.
pub fn on_selection(s: &mut State, change: &SelectionChange, _tx: &mut Tx) {
    s.chat_column.find.selection = change.selection().filter(|selection| !selection.text().trim().is_empty()).map(|selection| {
        let pieces = selection.texts();
        Quote {
            text: selection.text().to_owned(),
            from: pieces.iter().find_map(|piece| piece.key().filter(|key| key.starts_with("chat/item/")).map(str::to_owned)),
            end: pieces.iter().rev().find(|piece| piece.is_selected()).and_then(|piece| piece.key()).map(str::to_owned),
        }
    });
}

/// `quoteSource` for the row a quote came from: "Your message" or the provider's reply.
fn source(s: &State, from: Option<&str>) -> Option<String> {
    let row: usize = from?.strip_prefix("chat/item/")?.split('/').next()?.parse().ok()?;
    let provider = s.model.info.record.as_ref().map(crate::data::Chat::provider);
    match s.model.chat.items.get(row)? {
        TranscriptItem::User(_) => Some(quote_source(QuoteFrom::User, provider)),
        TranscriptItem::Assistant(_) => Some(quote_source(QuoteFrom::Assistant, provider)),
        _ => None,
    }
}

/// `chat.quote` or the Quote button: the selection becomes a quote in the composer's draft and the selection clears.
pub fn quote(s: &mut State, tx: &mut Tx) {
    let Some(selection) = s.chat_column.find.selection.take() else { return };
    let from = source(s, selection.from.as_deref());
    tx.clear_text_selection();
    let added: Vec<_> = composer_quote(&selection.text, from.as_deref()).into_iter().collect();
    s.composer_add_quotes(added, tx);
}

fn shortcut(s: &State) -> Option<String> {
    s.host.keymap.menu_chord(Command::QuoteSelection).and_then(|chord| key_label_for(chord, cfg!(target_os = "macos")))
}

/// The Quote button under the selection's end (above it when there's no room), while text is selected.
pub fn quote_button(s: &State, look: Look) -> Option<El> {
    let selection = s.chat_column.find.selection.as_ref()?;
    let t = look.t;
    let button = row()
        .key("quote/button")
        .h(CONTROL_MD)
        .gap(8.0)
        .items_center()
        .px(12.0)
        .radius(RADIUS_CONTROL)
        .fill(t.surface)
        .hover(t.hover)
        .role("button")
        .label("Quote selected text")
        .on_press_tx(quote)
        .child(text("Quote").font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).nowrap())
        .children(shortcut(s).map(|keys| text(keys).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).nowrap()));
    let button = with_shadows(button, shadow_raised(t));
    Some(match &selection.end {
        Some(end) => button.anchored(end.clone(), Side::Bottom, Align::End, QUOTE_GAP),
        None => {
            el().key("quote/anchor").absolute(0.0, 0.0).w_full().h_full().justify_end().items_end().pr(BAR_RIGHT).pb(BAR_TOP).child(button)
        }
    })
}
