//! `Select` with `searchable` (`PickerPanel` over `PickerRow`s): a raised panel under its trigger with a Search
//! field above a list that keeps the options' order and headings and shows the ones whose label holds the typed
//! words, case-insensitive. Enter in the field picks the first enabled row shown, Down moves into the list, arrows
//! rove its rows, and an empty result reads "No matches". The query lives on [`Surfaces`] and empties whenever a
//! surface opens.

use std::rc::Rc;

use rune::{El, HasPopup, Key, KeyEvent, TextEdit, Tx, col, el, row, text, text_input};
use rune_kit::{Placement, popover, scrim_tx};

use super::popover::{GAP, trigger_key};
use super::{Access, Layer, Spot, Surfaces, overlay_kit, raised};
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::RADIUS_INLINE;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::button::DISABLED_OPACITY;

/// The list's tallest height before it scrolls (`max-h-64`).
pub const LIST_MAX_HEIGHT: f32 = 256.0;

/// One option: its label, the line under it, the heading it sits under and whether it can be picked.
#[derive(Clone, Debug, Default)]
pub struct Entry {
    pub label: String,
    pub description: Option<String>,
    pub group: Option<String>,
    pub disabled: bool,
}

/// The options shown for `query`, by index, in their order: every one when it is blank.
pub fn matches(entries: &[Entry], query: &str) -> Vec<usize> {
    let words = query.trim().to_lowercase();
    entries
        .iter()
        .enumerate()
        .filter(|(_, entry)| words.is_empty() || entry.label.to_lowercase().contains(&words))
        .map(|(i, _)| i)
        .collect()
}

/// The search field's key inside the picker keyed `key`.
pub fn search_key(key: &str) -> String {
    format!("{key}/search")
}

fn query_of<S: 'static>(access: Access<S>) -> impl for<'a> Fn(&'a mut S) -> &'a mut TextEdit + 'static {
    move |s| &mut access(s).query
}

type Chosen<S> = Rc<dyn Fn(&mut S, usize, &mut Tx)>;

fn choose<S: 'static>(access: Access<S>, pick: &Chosen<S>, i: usize, s: &mut S, tx: &mut Tx) {
    access(s).close();
    pick(s, i, tx);
}

fn option_row<S: 'static>(look: Look, key: &str, i: usize, entry: &Entry, selected: bool, access: Access<S>, pick: Chosen<S>) -> El {
    let t = look.t;
    let label = text(entry.label.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).truncate().min_w(0.0);
    let words = match &entry.description {
        Some(description) => col()
            .grow(1.0)
            .min_w(0.0)
            .child(label)
            .child(text(description.clone()).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3).truncate().min_w(0.0)),
        None => row().grow(1.0).min_w(0.0).items_center().child(label),
    };
    let mut e = row()
        .key(format!("{key}/{i}"))
        .role("option")
        .label(entry.label.clone())
        .checked(selected)
        .w_full()
        .h(if entry.description.is_some() { 48.0 } else { 32.0 })
        .px(8.0)
        .gap(8.0)
        .items_center()
        .radius(RADIUS_INLINE)
        .no_window_drag()
        .child(words)
        .children(selected.then(|| icons::glyph(&icons::TICK_02, IconSize::S14, t.ink)));
    if entry.disabled {
        e = e.layer_opacity(DISABLED_OPACITY).disabled(true);
    } else {
        e = e.focusable(true).hover_fill(t.hover2).on_press_tx(move |s: &mut S, tx: &mut Tx| choose(access, &pick, i, s, tx));
    }
    e
}

/// The panel's content: the Search field over the list of `entries` matching `query`, `selected` ticked.
fn panel<S: 'static>(
    look: Look,
    key: &str,
    query: &TextEdit,
    entries: &[Entry],
    selected: usize,
    access: Access<S>,
    pick: Chosen<S>,
) -> El {
    let t = look.t;
    let shown = matches(entries, &query.text);
    let first = shown.iter().copied().find(|i| !entries[*i].disabled);
    let enter_pick = pick.clone();
    let first_key = first.map(|i| format!("{key}/{i}"));
    let search = text_input(query, look.ui(weight(TEXT_13, REGULAR)))
        .key(search_key(key))
        .label("Search")
        .single_line()
        .color(t.ink)
        .placeholder("Search", t.ink3)
        .on_edit(query_of(access))
        .on_input_key(move |s: &mut S, ev: &KeyEvent, tx: &mut Tx| match ev.key {
            Key::Enter => {
                if let Some(i) = first {
                    choose(access, &enter_pick, i, s, tx);
                }
                true
            }
            Key::Down => {
                if let Some(row) = &first_key {
                    tx.focus(row, true);
                }
                true
            }
            _ => false,
        });
    let field = row()
        .h(32.0)
        .pl(7.0)
        .gap(8.0)
        .mb(4.0)
        .items_center()
        .child(icons::glyph(&icons::SEARCH_01, IconSize::S14, t.ink3))
        .child(search.grow(1.0));
    let mut list = col()
        .key(format!("{key}/list"))
        .role("listbox")
        .label("Options")
        .focus_group()
        .w_full()
        .min_h(0.0)
        .max_h(LIST_MAX_HEIGHT)
        .gap(1.0)
        .scroll(rune::ScrollSpec::default());
    let mut group: Option<&str> = None;
    for (n, i) in shown.iter().copied().enumerate() {
        let entry = &entries[i];
        let heading = entry.group.as_deref();
        if heading.is_some() && (n == 0 || heading != group) {
            list = list.child(
                text(heading.unwrap_or_default().to_owned()).font(look.ui(weight(TEXT_11, MEDIUM))).color(t.ink3).px(8.0).pt(8.0).pb(4.0),
            );
        }
        group = heading;
        list = list.child(option_row(look, key, i, entry, i == selected, access, pick.clone()));
    }
    if shown.is_empty() {
        list = list.child(
            el().key(format!("{key}/empty"))
                .w_full()
                .px(8.0)
                .py(20.0)
                .center()
                .child(text("No matches").font(look.ui(TEXT_12)).color(t.ink3)),
        );
    }
    col().child(field).child(list)
}

/// A searchable select: `trigger` opens the picker panel, `width` wide, over `entries` with `selected` ticked;
/// a pick closes it and runs `on_select` with the option's index.
#[allow(clippy::too_many_arguments)]
pub fn searchable<S: 'static>(
    look: Look,
    spot: Spot,
    surfaces: &Surfaces,
    trigger: El,
    entries: &[Entry],
    selected: usize,
    width: f32,
    access: Access<S>,
    on_select: impl Fn(&mut S, usize, &mut Tx) + 'static,
    layer: &mut Layer,
) -> El {
    let Spot { key, label, open } = spot;
    let anchor = trigger_key(key);
    let toggle = key.to_owned();
    let search = search_key(key);
    let trigger = row().key(anchor.clone()).child(
        trigger.expanded(open).has_popup(HasPopup::Listbox).controls(format!("{key}-content")).focusable(true).on_press_tx(
            move |s: &mut S, tx: &mut Tx| {
                access(s).toggle(&toggle);
                if access(s).is_open(&toggle) {
                    tx.focus(&search, true);
                }
            },
        ),
    );
    if !open {
        return trigger;
    }
    let pick: Chosen<S> = Rc::new(on_select);
    layer.push(scrim_tx(format!("{key}-scrim"), move |s: &mut S, _: &mut Tx| access(s).close()));
    let surface = raised(look, panel(look, key, &surfaces.query, entries, selected, access, pick))
        .w(width)
        .key(format!("{key}-content"))
        .role("dialog")
        .label(label)
        .on_escape(move |s: &mut S, _: &mut Tx| access(s).close())
        .focus_return(anchor.clone());
    layer.push(popover::anchored(&overlay_kit(look), surface, &anchor, Placement::BottomStart, GAP));
    trigger
}
