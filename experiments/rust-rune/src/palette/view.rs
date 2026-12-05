//! The palette's dialog: 640 wide at most, `min(14vh, 100px)` from the window's top, a 15-point field under a line,
//! the rows by group, and the key hints at its foot.

use rune::{El, Icon, Transition, Tx, col, el, row, text};

use super::commands::Item;
use super::corpus::copy;
use super::{INPUT, Mode};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::elevation::{BLUR_OVERLAY, shadow_overlay, with_shadows};
use crate::theme::metrics::{RADIUS_INLINE, RADIUS_WINDOW};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_11, TEXT_12, TEXT_13, TEXT_15, weight};
use crate::ui::chip::{Chip, ChipKind};
use crate::ui::choice::{Check, Checkbox};
use crate::ui::field::entry;
use crate::ui::motion::{SWAP, spring};
use crate::ui::overlay::Layer;
use crate::ui::scroll::scroll_area;

const MAX_WIDTH: f32 = 640.0;
const MAX_HEIGHT: f32 = 560.0;
/// The input and filter bars: `py-3` round a 20 px line, or `py-2` round a 28 px chip, and a 1 px rule.
const BAR: f32 = 45.0;
/// The key hints: `py-2` round a 16 px line and a 1 px rule.
const BAR_FOOT: f32 = 33.0;
/// A bar's 1 px rule, which takes room in main (`box-sizing: border-box`) and only paints in Rune.
const RULE: f32 = 1.0;

/// A row's element key.
pub fn row_key(id: &str) -> String {
    format!("palette/row/{id}")
}

static SHIFT: Icon = Icon::svg(
    "palette/shift",
    r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.5 14 8H10.5V13.5H5.5V8H2Z"/></svg>"#,
);
static ENTER: Icon = Icon::svg(
    "palette/enter",
    r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12.5 3V8H3M7 4 3 8 7 12"/></svg>"#,
);
static UP: Icon = Icon::svg(
    "palette/up",
    r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 13V3M3.5 7.5 8 3 12.5 7.5"/></svg>"#,
);
static DOWN: Icon = Icon::svg(
    "palette/down",
    r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3V13M3.5 8.5 8 13 12.5 8.5"/></svg>"#,
);

const NAMES: [&str; 18] = [
    "Control", "Ctrl", "Shift", "Alt", "Meta", "Enter", "Escape", "Esc", "Tab", "Space", "Del", "Home", "End", "PgUp", "PgDn", "Fn", "esc",
    "↵",
];

/// `ShortcutKeys`' split of a label into keys: modifier names and named keys whole, anything else a character.
pub fn shortcut_tokens(label: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = label;
    while let Some(c) = rest.chars().next() {
        if c.is_whitespace() || c == '+' && rest.len() > 1 {
            rest = &rest[c.len_utf8()..];
            continue;
        }
        let named = NAMES.iter().find(|name| rest.get(..name.len()).is_some_and(|head| head.eq_ignore_ascii_case(name)));
        let function = (c == 'F').then(|| rest[1..].chars().take_while(char::is_ascii_digit).count()).filter(|n| (1..=2).contains(n));
        let take = named.map(|name| name.len()).or(function.map(|n| n + 1)).unwrap_or(c.len_utf8());
        out.push(rest[..take].to_string());
        rest = &rest[take..];
    }
    out
}

fn key_glyph(look: Look, key: &str, color: rune::Color) -> El {
    let icon = |icon: &'static Icon| rune::icon(icon, 12.0).icon_stroke_scale(1.6 / 1.8).color(color);
    match key {
        "⌘" | "Meta" => icon(&icons::COMMAND),
        "⌥" if cfg!(target_os = "macos") => icon(&icons::OPTION),
        "⇧" => icon(&SHIFT),
        "↵" => icon(&ENTER),
        "↑" => icon(&UP),
        "↓" => icon(&DOWN),
        other => {
            let shown = match other {
                "Escape" | "esc" | "Esc" => "Esc",
                "Control" => "Ctrl",
                key => key,
            };
            text(shown.to_string()).font(look.ui(weight(TEXT_11, SEMIBOLD))).color(color).nowrap()
        }
    }
}

/// `ShortcutKeys plain`: the keys alone, set tight, in `color`.
pub fn plain_keys(look: Look, label: &str, color: rune::Color) -> El {
    row().gap(1.0).center_y().a11y_hidden().children(shortcut_tokens(label).iter().map(|key| key_glyph(look, key, color)))
}

fn label_line(look: Look, item: &Item) -> El {
    let t = look.t;
    let label = text(item.label.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).nowrap().truncate().min_w(0.0);
    let Some((start, end)) = item.highlight else { return label };
    let byte = |at: usize| item.label.char_indices().nth(at).map_or(item.label.len(), |(i, _)| i);
    label.spans(vec![rune::Span::new(byte(start), byte(end)).weight(SEMIBOLD)])
}

fn item_row(s: &State, look: Look, item: &Item, selected: bool) -> El {
    let t = look.t;
    let lines = col()
        .grow(1.0)
        .min_w(0.0)
        .child(row().min_w(0.0).gap(6.0).center_y().child(label_line(look, item)).children(item.badge.clone().map(|badge| {
            row().px(6.0).radius(999.0).fill(t.field).child(text(badge).font(look.ui(weight(TEXT_11, MEDIUM))).color(t.ink3).nowrap())
        })))
        .children(
            item.hint
                .clone()
                .filter(|_| selected)
                .map(|hint| text(hint).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).nowrap().truncate()),
        );
    let keys = item
        .keybinding
        .and_then(|id| super::chord_label(s, id))
        .map(|label| row().min_w(48.0).justify_end().child(plain_keys(look, &label, t.ink3)));
    let detail = item
        .detail
        .clone()
        .map(|detail| text(detail).font(look.ui(weight(TEXT_11, MEDIUM))).color(t.ink3).nowrap().truncate().max_w(MAX_WIDTH * 0.45));
    let id = item.id.clone();
    let run = item.clone();
    row()
        .key(row_key(&item.id))
        .role("option")
        .label(item.label.clone())
        .checked(selected)
        .w_full()
        .min_h(32.0)
        .px(8.0)
        .py(if selected && item.hint.is_some() { 6.0 } else { 0.0 })
        .gap(8.0)
        .center_y()
        .radius(RADIUS_INLINE)
        .fill(if selected { t.hover2 } else { rune::Color::TRANSPARENT })
        .on_hover(move |s: &mut State| s.palette_select(&id))
        .on_press_tx(move |s: &mut State, tx: &mut Tx| s.palette_run(run.clone(), tx))
        .child(el().size(20.0, 20.0).center().child(icons::glyph(item.glyph.icon(), IconSize::S16, t.ink2)))
        .child(lines)
        .children(detail)
        .children(keys)
}

fn group(s: &State, look: Look, name: &str, items: &[Item], selected: Option<&str>) -> El {
    let t = look.t;
    col()
        .role("group")
        .label(name.to_string())
        .w_full()
        .pb(6.0)
        .child(
            row().pl(10.0).pt(8.0).pb(4.0).a11y_hidden().child(text(name.to_string()).font(look.ui(weight(TEXT_11, MEDIUM))).color(t.ink3)),
        )
        .children(items.iter().map(|item| item_row(s, look, item, selected == Some(item.id.as_str()))))
}

const FAILED_LINE: f32 = 20.0;

fn failed(look: Look, line: String) -> El {
    col()
        .role("status")
        .w_full()
        .px(10.0)
        .pt(4.0)
        .child(text(line.clone()).font(look.ui(weight(TEXT_12, REGULAR))).color(look.t.ink3).truncate().label(line))
}

fn empty(look: Look, words: String) -> El {
    col().role("status").w_full().px(12.0).py(24.0).center().child(text(words).font(look.ui(weight(TEXT_12, REGULAR))).color(look.t.ink3))
}

fn header(s: &State, look: Look) -> El {
    let t = look.t;
    let messages = s.palette.mode == Mode::Messages;
    let (icon, placeholder, label) = if messages {
        (&icons::BUBBLE_CHAT_SEARCH, copy::PLACEHOLDER, "Search messages")
    } else {
        (&icons::SEARCH_01, "Search commands, Chats and Projects…", "Search commands, Chats, Projects and messages")
    };
    let input = entry(look, &s.palette.query, look.ui(weight(TEXT_15, REGULAR)), placeholder)
        .key(INPUT)
        .role("combobox")
        .label(label)
        .single_line()
        .grow(1.0)
        .min_w(0.0)
        .autofocus()
        .on_edit(|s: &mut State| &mut s.palette.query);
    row()
        .w_full()
        .px(16.0)
        .pt(12.0)
        .pb(12.0 + RULE)
        .gap(8.0)
        .center_y()
        .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
        .child(icons::glyph(icon, IconSize::S18, t.ink3))
        .child(input)
}

fn filter_bar(s: &State, look: Look) -> El {
    let t = look.t;
    let filters = s.palette.filters;
    let here = s.palette.corpus.here_label();
    let chip = |key: &str, label: &str, on: bool, value: bool| {
        Chip::new(format!("palette/scope/{key}"), label)
            .kind(ChipKind::Filter)
            .checked(on)
            .on_press(move |s: &mut State, tx: &mut Tx| {
                s.palette.filters.here = value;
                tx.focus(INPUT, false);
            })
            .build(look)
    };
    row()
        .w_full()
        .px(16.0)
        .pt(8.0)
        .pb(8.0 + RULE)
        .gap(12.0)
        .center_y()
        .border_sides([0.0, 0.0, 1.0, 0.0], t.line)
        .child(row().role("radiogroup").label("Where to search").gap(6.0).child(chip("here", here, filters.here, true)).child(chip(
            "all",
            copy::ALL,
            !filters.here,
            false,
        )))
        .child(
            Checkbox::new("palette/archived", copy::ARCHIVED, if filters.archived { Check::On } else { Check::Off })
                .on_toggle(|s: &mut State, tx: &mut Tx| {
                    s.palette.filters.archived = !s.palette.filters.archived;
                    tx.focus(INPUT, false);
                })
                .build(look),
        )
}

fn footer(look: Look) -> El {
    let t = look.t;
    let hint = |keys: &str, words: &str| {
        row()
            .gap(6.0)
            .center_y()
            .child(text(keys.to_string()).font(look.ui(weight(TEXT_11, MEDIUM))).color(t.ink3))
            .child(text(words.to_string()).font(look.ui(weight(TEXT_11, MEDIUM))).color(t.ink3))
    };
    row()
        .w_full()
        .px(16.0)
        .pt(8.0 + RULE)
        .pb(8.0)
        .gap(16.0)
        .border_sides([1.0, 0.0, 0.0, 0.0], t.line)
        .opacity(0.0)
        .a11y_hidden()
        .child(hint("↑ ↓", "Navigate"))
        .child(hint("↵", "Run"))
        .child(el().grow(1.0))
        .child(hint("esc", "Close"))
}

fn list_height(groups: &[(String, Vec<Item>)], selected: Option<&str>, empty: bool) -> f32 {
    let rows: f32 = groups
        .iter()
        .map(|(_, items)| {
            34.0 + items.iter().map(|item| if selected == Some(item.id.as_str()) && item.hint.is_some() { 46.0 } else { 32.0 }).sum::<f32>()
        })
        .sum();
    14.0 + rows + if empty { 64.0 } else { 0.0 }
}

fn list(s: &State, look: Look, room: f32) -> El {
    let groups = s.palette_groups();
    let (rows, index) = s.palette_results();
    let selected = index.and_then(|i| rows.get(i)).map(|item| item.id.clone());
    let query = s.palette.text().trim().to_string();
    let status = s.palette_search_status();
    let state = if s.palette.mode == Mode::Messages {
        if query.chars().count() < 2 {
            Some(copy::TOO_SHORT.to_string())
        } else if let Some(error) = &status.error {
            Some(format!("Couldn't search: {error}"))
        } else {
            (rows.is_empty() && !status.searching).then(|| copy::none(&query))
        }
    } else {
        rows.is_empty().then(|| format!("No results for “{}”", s.palette.text()))
    };
    let natural = list_height(&groups, selected.as_deref(), state.is_some()) + FAILED_LINE * status.failed.len() as f32;
    let height = natural.min(room);
    let content = col()
        .key("palette/list")
        .role("listbox")
        .label("Commands")
        .w_full()
        .pt(6.0)
        .pl(6.0)
        .pr(if natural > room { SCROLLBAR_WIDTH } else { 0.0 })
        .pb(8.0)
        .children(groups.iter().map(|(name, items)| group(s, look, name, items, selected.as_deref())))
        .children(state.map(|words| empty(look, words)))
        .children(status.failed.into_iter().map(|line| failed(look, line)));
    scroll_area(look, "palette/scroll", content, 16.0).h(height)
}

/// The width WebKit's classic scrollbar takes from an overflowing list (`::-webkit-scrollbar` in styles.css).
const SCROLLBAR_WIDTH: f32 = 10.0;

/// The palette and its scrim, for the window's overlay layer.
pub fn overlay(s: &State, look: Look, layer: &mut Layer) {
    if !s.palette.open {
        return;
    }
    let t = look.t;
    let [w, h] = s.window();
    let width = MAX_WIDTH.min(w - 32.0);
    let messages = s.palette.mode == Mode::Messages;
    let room = MAX_HEIGHT.min(h * 0.8) - BAR - BAR_FOOT - if messages { BAR } else { 0.0 };
    let surface = col()
        .key("palette")
        .role("dialog")
        .label("Command palette")
        .w(width)
        .max_h(MAX_HEIGHT.min(h * 0.8))
        .radius(RADIUS_WINDOW)
        .fill(t.surface)
        .clip_rounded(RADIUS_WINDOW)
        .on_key_preview(super::keys)
        .child(header(s, look))
        .children(messages.then(|| filter_bar(s, look)))
        .child(list(s, look, room.max(64.0)))
        .child(footer(look))
        .transition(Transition::offset(0.0, 6.0).combined(Transition::opacity()))
        .token_motion(spring(SWAP, look.ap.motion));
    let surface = with_shadows(surface, shadow_overlay(t)).modal_tx(true, |s: &mut State, _: &mut Tx| s.palette_close());
    layer.push(
        el().key("palette-scrim")
            .absolute(0.0, 0.0)
            .w_full()
            .h_full()
            .fill(t.scrim)
            .backdrop_blur(BLUR_OVERLAY)
            .a11y_hidden()
            .transition(Transition::opacity())
            .token_motion(spring(SWAP, look.ap.motion)),
    );
    layer.push(col().absolute(0.0, 0.0).w_full().h_full().items_center().pt((h * 0.14).min(100.0)).child(surface));
}
