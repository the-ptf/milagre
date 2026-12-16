//! `PickerPanel` over `PickerRow`s, inline (`primitives/Picker.tsx`): a bordered panel with a search field over a list
//! of rows, as the Projects row and the Add account dialog use it.

use rune::{El, TextEdit, col, el, row, text};

use super::State;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CARD, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_10, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::button::DISABLED_OPACITY;
use crate::ui::field::entry;

/// One row.
pub struct Item {
    pub key: String,
    pub icon: Option<El>,
    pub label: String,
    /// A chip after the label, accent-coloured when `true`.
    pub meta: Option<(String, bool)>,
    pub trailing: Option<String>,
    pub selected: bool,
    pub disabled: bool,
    pub press: Box<dyn Fn(&mut State)>,
}

fn search(look: Look, key: &str, edit: &TextEdit, placeholder: &str, access: fn(&mut State) -> &mut TextEdit) -> El {
    let t = look.t;
    row()
        .key(format!("{key}/search-box"))
        .h(32.0)
        .pl(7.0)
        .pr(8.0)
        .gap(6.0)
        .center_y()
        .mb(4.0)
        .child(icons::glyph(&icons::SEARCH_01, IconSize::S14, t.ink3))
        .child(
            entry(look, edit, look.ui(weight(TEXT_13, REGULAR)), placeholder)
                .key(format!("{key}/search"))
                .label(placeholder.to_string())
                .grow(1.0)
                .min_w(0.0)
                .single_line()
                .on_edit(access),
        )
}

fn item(look: Look, item: Item) -> El {
    let t = look.t;
    let chip = |words: String, accent: bool| {
        let (fill, ink) = if accent { (t.accent_tint, t.accent_ink) } else { (t.field, t.ink3) };
        row().px(4.0).radius(RADIUS_INLINE).fill(fill).child(text(words).font(look.ui(weight(TEXT_10, MEDIUM))).color(ink))
    };
    let mut label = row()
        .gap(6.0)
        .center_y()
        .grow(1.0)
        .min_w(0.0)
        .child(text(item.label.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).min_w(0.0).truncate());
    if let Some((words, accent)) = item.meta {
        label = label.child(chip(words, accent));
    }
    let mut r = row()
        .key(item.key)
        .role("button")
        .label(item.label)
        .checked(item.selected)
        .w_full()
        .h(32.0)
        .px(8.0)
        .gap(8.0)
        .center_y()
        .radius(RADIUS_INLINE)
        .no_window_drag()
        .children(item.icon.map(|icon| row().min_w(20.0).center().a11y_hidden().child(icon)))
        .child(label)
        .children(item.trailing.map(|words| text(words).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3).max_w(160.0).truncate()))
        .children(item.selected.then(|| icons::glyph(&icons::TICK_02, IconSize::S14, t.ink)));
    if item.disabled {
        r = r.layer_opacity(DISABLED_OPACITY).disabled(true);
    } else {
        let press = item.press;
        r = r.focusable(true).hover_fill(t.hover2).on_press(move |s: &mut State| press(s));
    }
    r
}

/// The panel: `items` under a search field over `query`, or `empty` when there are none.
pub fn inline(
    look: Look,
    key: &str,
    query: &TextEdit,
    placeholder: &str,
    access: fn(&mut State) -> &mut TextEdit,
    items: Vec<Item>,
    empty: &str,
) -> El {
    let t = look.t;
    let none = items.is_empty();
    col()
        .key(key.to_string())
        .w_full()
        .padding(6.0)
        .radius(RADIUS_CARD)
        .border(1.0, t.line)
        .fill(t.surface)
        .child(search(look, key, query, placeholder, access))
        .child(col().gap(1.0).w_full().children(items.into_iter().map(|i| item(look, i))))
        .children(
            none.then(|| {
                el().w_full().py(20.0).center().child(text(empty.to_string()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3))
            }),
        )
}
