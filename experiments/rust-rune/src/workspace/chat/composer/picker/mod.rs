//! The model picker (`ModelPicker.tsx`): one list of models with their thinking effort. A 360-wide card over the
//! composer, placed as `anchorTo` does: a search field, a row of tiles (Favorites, one per provider, "+" to add one),
//! the shown provider's models (starred first; grouped where a provider has several sources) and a footer with Fast
//! mode, the Project's account and the agent permissions. A row shows its effort bars while it is highlighted or
//! picked, and a star to pin it. Up and Down in the search move through the rows, Left and Right change the effort
//! shown on the row (Enter takes it), Tab reaches the row's controls and Escape closes the picker.

mod cli;
mod footer;
mod keys;
mod notice;
mod rows;
mod state;
mod tiles;

#[cfg(test)]
mod tests;

/// A CLI status for a scene: `(provider, state, message)`.
pub fn cli_fixture(entries: &[(&str, &str, Option<&str>)]) -> cli::Statuses {
    let all = entries.iter().map(|(provider, state, message)| (*provider, serde_json::json!({ "state": state, "message": message })));
    cli::read(&serde_json::Value::Object(all.map(|(provider, status)| (provider.to_owned(), status)).collect()))
}

use rune::{Tx, col, row, text, text_input};
use rune_kit::{Placement, popover, scrim_tx};

use super::bar::MODEL_CHIP;
use super::{Anchors, Composer, catalog};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::logic::identity::providers::picker_providers;
use crate::logic::model_pins::{pin_key, pinned_first};
use crate::theme::Look;
use crate::theme::elevation::{shadow_raised, with_shadows};
use crate::theme::metrics::{CONTROL_MD, RADIUS_CARD};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_11, TEXT_13, weight};
use crate::ui::overlay::popover::{GAP, trigger_key};
use crate::ui::overlay::{Layer, Spot, overlay_kit};
pub use state::PickerState;

/// `w-[360px]`.
const WIDTH: f32 = 360.0;
/// The list's `max-h-[300px]`.
const LIST_MAX: f32 = 300.0;
/// `POPOVER_GAP` above the composer, `POPOVER_EDGE` inside the Chat card, `POPOVER_TOP_INSET` from the window's top.
const ROOT_GAP: f32 = 12.0;
const EDGE: f32 = 8.0;
const TOP_INSET: f32 = 48.0;
pub const SEARCH: &str = "composer/picker/search";

/// The provider tab the picker shows: the one picked in it, else the Chat's.
pub fn shown_provider(c: &Composer) -> &'static str {
    c.picker.provider.unwrap_or(c.provider)
}

/// `pickerProviders(cliStatus, selectedModel.provider, provider)`: the tabs.
pub fn providers(c: &Composer) -> Vec<&'static str> {
    let status = c.picker.cli.as_ref().map(|all| {
        all.iter().map(|(provider, status)| (provider.as_str(), cli::state_name(status.state))).collect::<std::collections::HashMap<_, _>>()
    });
    picker_providers(status.as_ref(), &[c.provider, shown_provider(c)])
}

/// What the list shows.
pub struct Rows {
    pub models: Vec<catalog::ModelOption>,
    /// How many lead as starred.
    pub pinned: usize,
    /// Rows from several providers (searching, or Favorites): each names its own.
    pub mixed: bool,
    pub grouped: bool,
}

fn matches(model: &catalog::ModelOption, query: &str) -> bool {
    format!("{} {} {}", model.name, model.id, model.group.unwrap_or_default()).to_lowercase().contains(&query.trim().to_lowercase())
}

pub fn rows(c: &Composer) -> Rows {
    let picker = &c.picker;
    let searching = !picker.search.text.trim().is_empty();
    let tabs = providers(c);
    let matching: Vec<catalog::ModelOption> =
        c.models.iter().filter(|model| tabs.contains(&model.provider) && matches(model, &picker.search.text)).copied().collect();
    let shown = shown_provider(c);
    let scoped: Vec<catalog::ModelOption> = if searching {
        matching
    } else if picker.favorites {
        picker.pins.iter().flat_map(|key| matching.iter().filter(move |model| pin_key(model) == *key)).copied().collect()
    } else {
        matching.into_iter().filter(|model| model.provider == shown).collect()
    };
    let mixed = searching || picker.favorites;
    let (pinned, rest) = if mixed { (Vec::new(), scoped) } else { pinned_first(&scoped, &picker.pins) };
    let groups: std::collections::HashSet<&str> = rest.iter().filter_map(|model| model.group).collect();
    let grouped = !mixed && groups.len() > 1;
    let count = pinned.len();
    Rows { models: pinned.into_iter().chain(rest).collect(), pinned: count, mixed, grouped }
}

fn search_field(c: &Composer, look: Look) -> rune::El {
    let t = look.t;
    let input = text_input(&c.picker.search, look.ui(weight(TEXT_13, REGULAR)))
        .key(SEARCH)
        .label("Search models")
        .single_line()
        .color(t.ink)
        .placeholder("Search models\u{2026}", t.ink3)
        .on_edit(|s: &mut State| &mut s.composer.picker.search)
        .on_input_change(|s: &mut State, _| {
            s.composer.picker.active = None;
            s.composer.picker.preview = None;
        })
        .on_input_key(|s: &mut State, key, tx| s.composer_picker_key(key, tx));
    col().w_full().px(8.0).pt(6.0).child(
        row()
            .h(CONTROL_MD)
            .pl(7.0)
            .gap(8.0)
            .items_center()
            .child(icons::glyph(&icons::SEARCH_01, IconSize::S14, t.ink3))
            .child(input.grow(1.0)),
    )
}

fn section_label(look: Look, label: &str) -> rune::El {
    text(label.to_owned()).font(look.ui(weight(TEXT_11, MEDIUM))).color(look.t.ink3).px(16.0).pt(8.0).pb(4.0)
}

/// The picker's card, `max_h` high at most.
fn card(s: &State, look: Look, max_h: f32, layer: &mut Layer) -> rune::El {
    let t = look.t;
    let c = &s.composer;
    let picker = &c.picker;
    let searching = !picker.search.text.trim().is_empty();
    let mut body = col()
        .key("composer/picker/body")
        .w_full()
        .min_h(0.0)
        .shrink()
        .child(search_field(c, look))
        .child(tiles::view(s, look));
    if picker.adding {
        body = body.child(notice::offers(s, look));
    } else {
        let shown = shown_provider(c);
        if !picker.favorites && !searching {
            body = body.children(notice::provider(s, look, shown));
        }
        if picker.favorites || searching {
            body = body.child(section_label(look, if searching { "All providers" } else { "Favorites" }));
        } else {
            body = body.child(rune::el().h(6.0));
        }
        body = body.child(rows::list(s, look, &rows(c)));
    }
    let panel = col()
        .key(format!("{MODEL_CHIP}-content"))
        .role("dialog")
        .label("Model")
        .w(WIDTH)
        .max_h(max_h)
        .radius(RADIUS_CARD)
        .clip_rounded(RADIUS_CARD)
        .fill(t.surface)
        .child(body)
        .child(footer::view(s, look, layer))
        .on_escape(|s: &mut State, _: &mut Tx| s.surfaces.close())
        .focus_return(trigger_key(MODEL_CHIP));
    with_shadows(panel, shadow_raised(t))
}

/// Where the card goes, in window points (`anchorTo`): its left edge and the y its bottom sits at. It is right-aligned
/// to the chip, else left-aligned to it. A card that fits the composer stays over the composer; a wider one stays
/// inside the Chat card, 8 from its edges. Its bottom sits 12 above the composer and its top is at least 48 below the
/// window's top.
pub(super) fn place(anchors: &Anchors) -> Option<(f32, f32)> {
    let [rx, ry, rw, _] = anchors.card;
    let [bx, _, bw, _] = anchors.model_chip;
    if rw <= 0.0 || bw <= 0.0 {
        return None;
    }
    let [kx, _, kw, _] = if anchors.chat[2] > 0.0 { anchors.chat } else { anchors.card };
    let min = kx + EDGE - rx;
    let max = kx + kw - EDGE - rx - WIDTH;
    let fits = WIDTH <= rw;
    let right = bx + bw - WIDTH - rx;
    let align_right = right >= if fits { 0.0 } else { min };
    let lowest = if fits { 0.0 } else { min.min(0.0) };
    let highest = if fits { rw - WIDTH } else { max.max(rw - WIDTH) };
    let left = (if align_right { right } else { bx - rx }).min(highest).max(lowest);
    Some((rx + left, ry - ROOT_GAP))
}

/// The model chip opening the picker above it.
pub fn view(s: &State, look: Look, chip: rune::El, layer: &mut Layer) -> rune::El {
    let spot = Spot::of(&s.surfaces, MODEL_CHIP, "Model");
    let anchor = trigger_key(MODEL_CHIP);
    let trigger = row().key(anchor.clone()).shrink().child(
        chip.expanded(spot.open)
            .has_popup(rune::HasPopup::Dialog)
            .focusable(true)
            .on_press_tx(|s: &mut State, tx: &mut Tx| s.composer_toggle_picker(tx)),
    );
    if !spot.open {
        return trigger;
    }
    layer.push(scrim_tx(format!("{MODEL_CHIP}-scrim"), |s: &mut State, _: &mut Tx| s.surfaces.close()));
    let mut menus = Layer::new();
    match place(&s.composer_anchors) {
        Some((x, edge)) => {
            let height = (edge - TOP_INSET).max(CONTROL_MD);
            let card = card(s, look, height, &mut menus);
            layer.push(col().key("composer/picker/slot").w(WIDTH).h(height).justify_end().child(card).absolute(x, TOP_INSET));
        }
        None => {
            let surface = card(s, look, LIST_MAX + 200.0, &mut menus);
            layer.push(popover::anchored(&overlay_kit(look), surface, &anchor, Placement::TopEnd, GAP));
        }
    }
    layer.extend(menus);
    trigger
}
