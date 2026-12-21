//! The list (`ModelPickerRow.tsx`, `PickerHeading`): a model's name and window, on hover its effort bars and a star,
//! a tick on the picked one. Clicking a bar picks the model at that effort; clicking the row picks it at the effort
//! it shows.

use rune::{El, Tx, col, el, row, text};

use super::keys::{effort_key, pin_button, row_key};
use super::{LIST_MAX, Rows, catalog};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::logic::copy::model_copy::effort_copy;
use crate::logic::model_pins::{picker_efforts, pin_key};
use crate::logic::usage::tokens::format_tokens;
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CHIP, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_10, TEXT_11, TEXT_13, weight};

/// `h-8` and the effort bars' column (`h-6`, `w-[9px]` buttons, the shortest bar 5 high and the tallest 14).
const ROW: f32 = 32.0;
const BAR_BUTTON: f32 = 24.0;
const BAR_WIDTH: f32 = 9.0;
const BAR_MIN: f32 = 5.0;
const BAR_SPAN: f32 = 9.0;
const NAME_MIN: f32 = 58.0;
const PIN_BUTTON: f32 = 24.0;

fn meta_label(model: &catalog::ModelOption) -> Option<String> {
    model.credits.map(catalog::credits_label).or_else(|| model.context.filter(|size| *size > 0.0).map(format_tokens))
}

fn model_tip(model: &catalog::ModelOption) -> String {
    let credits = model.credits.map(|credits| format!("Uses {} the credits Auto would", catalog::credits_label(credits)));
    [Some(model.description.to_owned()).filter(|d| !d.is_empty()), credits].into_iter().flatten().collect::<Vec<_>>().join(". ")
}

fn heading(look: Look, title: &str, separated: bool) -> El {
    let t = look.t;
    let label = text(title.to_owned()).font(look.ui(weight(TEXT_11, MEDIUM))).color(t.ink3);
    let block = col().w_full().px(8.0).pb(4.0);
    if separated { block.mt(4.0).pt(8.0).border_sides([1.0, 0.0, 0.0, 0.0], t.line).child(label) } else { block.pt(4.0).child(label) }
}

fn effort_bars(s: &State, look: Look, model: &catalog::ModelOption, levels: &[&'static str], level: &'static str) -> El {
    let t = look.t;
    let id = pin_key(model);
    let picked = levels.iter().position(|item| *item == level).unwrap_or(0);
    let peek = s.composer.picker.peek.as_ref().filter(|(key, _)| *key == id).map(|(_, at)| *at);
    let at = peek.unwrap_or(picked);
    let shown = levels.get(at).copied().unwrap_or(level);
    let name = effort_copy(shown).name;
    let ink = if shown == "ultra" { t.purple_ink } else { t.ink3 };
    let span = (levels.len().max(2) - 1) as f32;
    let mut bars = row().h(BAR_BUTTON).px(2.0).items_center();
    for (index, item) in levels.iter().copied().enumerate() {
        let (provider, model_id) = (model.provider, model.id);
        let lit = index <= at;
        let fill = if !lit {
            t.ink4
        } else if item == "ultra" {
            t.purple
        } else {
            t.ink
        };
        let height = BAR_MIN + (index as f32 * BAR_SPAN / span).round();
        let key = id.clone();
        bars = bars.child(
            col()
                .key(effort_key(&id, item))
                .role("button")
                .label(format!("{}, {} effort", model.name, effort_copy(item).name))
                .checked(item == level)
                .focusable(true)
                .w(BAR_WIDTH)
                .h(BAR_BUTTON)
                .justify_end()
                .items_center()
                .pb(5.0)
                .no_window_drag()
                .on_hover_change(move |s: &mut State, on: bool, _: &mut Tx| {
                    let peek = &mut s.composer.picker.peek;
                    if on {
                        *peek = Some((key.clone(), index));
                    } else if peek.as_ref().is_some_and(|(held, at)| *held == key && *at == index) {
                        *peek = None;
                    }
                })
                .on_press(move |s: &mut State| s.composer_pick_model(provider, model_id, Some(item)))
                .child(el().w(3.0).h(height).radius(1.5).fill(fill)),
        );
    }
    row()
        .key(format!("composer/picker/bars/{id}"))
        .gap(6.0)
        .items_center()
        .child(row().min_w(NAME_MIN).justify_end().child(text(name).font(look.ui(weight(TEXT_11, REGULAR))).color(ink)))
        .child(bars)
}

fn pin(look: Look, model: &catalog::ModelOption, pinned: bool) -> El {
    let t = look.t;
    let (provider, id) = (model.provider, model.id);
    let ink = if pinned { t.ink } else { t.ink3 };
    let star =
        if pinned { icons::glyph(&icons::UI_STAR_FILLED, IconSize::S14, ink) } else { icons::glyph(&icons::STAR, IconSize::S14, ink) };
    let name = model.name;
    el().key(pin_button(&pin_key(model)))
        .role("button")
        .label(if pinned { format!("Unpin {name}") } else { format!("Pin {name}") })
        .checked(pinned)
        .focusable(true)
        .size(PIN_BUTTON, PIN_BUTTON)
        .center()
        .radius(RADIUS_CHIP)
        .hover(t.hover)
        .no_window_drag()
        .on_press(move |s: &mut State| s.picker_toggle_pin(provider, id))
        .child(star.group_color(t.ink))
        .hover_group_pointer()
}

fn model_row(s: &State, look: Look, model: &catalog::ModelOption, mixed: bool) -> El {
    let t = look.t;
    let c = &s.composer;
    let id = pin_key(model);
    let (provider, model_id) = (model.provider, model.id);
    let selected = model.provider == c.provider && model.id == c.model;
    let highlighted = c.picker.active.as_deref() == Some(id.as_str());
    let pinned = c.picker.pins.contains(&id);
    let levels = picker_efforts(model, true);
    let level = c.picker_level(model);
    let meta = meta_label(model).map(|meta| {
        text(meta).font(look.ui(weight(TEXT_10, MEDIUM)).features("'tnum' 1")).color(t.ink3).px(4.0).radius(RADIUS_INLINE).fill(t.field)
    });
    let tip = model_tip(model);
    let hover_key = id.clone();
    let mut left = row()
        .gap(8.0)
        .items_center()
        .min_w(0.0)
        .grow(1.0)
        .shrink()
        .children(mixed.then(|| catalog::logo(provider, 16.0, t.ink2)))
        .child(text(model.name).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).truncate().shrink())
        .children(meta);
    if !tip.is_empty() {
        left = left.help(tip);
    }
    let bars = level.filter(|_| !levels.is_empty() && (highlighted || selected)).map(|level| effort_bars(s, look, model, &levels, level));
    let trailing = if highlighted {
        Some(pin(look, model, pinned))
    } else {
        pinned.then(|| el().center().child(icons::glyph(&icons::UI_STAR_FILLED, IconSize::S12, t.ink3)))
    };
    let right = row()
        .gap(6.0)
        .items_center()
        .children(bars)
        .children(trailing)
        .children((selected && !highlighted).then(|| icons::glyph(&icons::TICK_02, IconSize::S14, t.ink)));
    let row = row()
        .key(row_key(&id))
        .role("button")
        .label(model.name)
        .checked(selected)
        .w_full()
        .h(ROW)
        .pl(8.0)
        .pr(6.0)
        .gap(8.0)
        .items_center()
        .radius(RADIUS_INLINE)
        .no_window_drag()
        .on_hover(move |s: &mut State| s.picker_hover(&hover_key))
        .on_press(move |s: &mut State| s.composer_pick_model(provider, model_id, None))
        .child(left)
        .child(right);
    if highlighted { row.fill(t.hover2) } else { row }
}

/// The scrolling list under the tiles.
pub fn list(s: &State, look: Look, rows: &Rows) -> El {
    let t = look.t;
    let c = &s.composer;
    let mut list = col()
        .key("composer/picker/models")
        .role("listbox")
        .label("Models")
        .w_full()
        .min_h(0.0)
        .max_h(LIST_MAX)
        .shrink()
        .gap(2.0)
        .px(8.0)
        .pt(2.0)
        .pb(8.0)
        .scroll(rune::ScrollSpec::default());
    for (index, model) in rows.models.iter().enumerate() {
        let title = if rows.pinned > 0 && index == 0 {
            Some("Pinned")
        } else if rows.pinned > 0 && index == rows.pinned {
            Some("All models")
        } else if rows.grouped
            && index >= rows.pinned
            && model.group != rows.models.get(index.wrapping_sub(1)).and_then(|previous| previous.group)
        {
            model.group
        } else {
            None
        };
        if let Some(title) = title {
            list = list.child(heading(look, title, index > 0));
        }
        list = list.child(model_row(s, look, model, rows.mixed));
    }
    if rows.models.is_empty() {
        let empty =
            if c.picker.favorites && c.picker.search.text.trim().is_empty() { "Star a model to keep it here" } else { "No models found" };
        list = list.child(col().w_full().py(24.0).center().child(text(empty).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink2)));
    }
    list
}
