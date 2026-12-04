//! The model picker (`ModelPicker.tsx`): a popover over the model chip with the seven providers down its side, a
//! search over the shown provider's models, the models (grouped where a provider has several sources, Kiro's with
//! their rate), and under them the effort levels the model takes, Fast mode and Ultracode where it has them.
//! Choosing another provider's model switches the Chat's provider, as `selectModel` does. Up and Down in the search
//! move the highlight, Enter takes it, Escape closes the picker and hands focus back to the chip.

use rune::{El, Tx, col, el, row, text, text_input};
use rune_kit::{Placement, popover, scrim_tx};

use super::bar::MODEL_CHIP;
use super::{Composer, catalog};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::logic::copy::model_copy::effort_copy;
use crate::theme::Look;
use crate::theme::metrics::{CONTROL_MD, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::choice::{Check, Checkbox, SegmentSize, segmented};
use crate::ui::overlay::popover::{GAP, trigger_key};
use crate::ui::overlay::{Layer, Spot, overlay_kit, raised};

/// The rail's and the model list's widths, the list's cap.
const RAIL: f32 = 132.0;
const LIST: f32 = 300.0;
const LIST_MAX_HEIGHT: f32 = 300.0;
pub const SEARCH: &str = "composer/picker/search";

/// The provider tab the picker shows: the one picked in it, else the Chat's.
pub fn shown_provider(c: &Composer) -> &'static str {
    c.picker.provider.unwrap_or(c.provider)
}

/// The models the picker lists now.
pub fn shown_models(c: &Composer) -> Vec<&'static catalog::ModelOption> {
    catalog::search(shown_provider(c), &c.picker.search.text)
}

fn provider_tab(look: Look, id: &'static str, shown: &str, current: &str) -> El {
    let t = look.t;
    let on = id == shown;
    row()
        .key(format!("composer/picker/provider/{id}"))
        .role("tab")
        .label(catalog::provider_name(id))
        .checked(on)
        .h(CONTROL_MD)
        .px(8.0)
        .gap(8.0)
        .center_y()
        .radius(RADIUS_INLINE)
        .fill(if on { t.hover2 } else { t.surface })
        .hover_fill(t.hover2)
        .on_press(move |s: &mut State| {
            s.composer.picker.provider = Some(id);
            s.composer.picker.active = 0;
        })
        .child(catalog::logo(id, 14.0, t.ink2))
        .child(text(catalog::provider_name(id)).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).grow(1.0))
        .children((id == current).then(|| el().size(6.0, 6.0).radius(3.0).fill(t.accent)))
}

fn model_row(look: Look, i: usize, model: &catalog::ModelOption, chosen: bool, active: bool) -> El {
    let t = look.t;
    let id = model.id;
    let detail = match model.credits {
        Some(credits) => format!("{} \u{b7} {}", catalog::credits_label(credits), model.description),
        None => model.description.to_owned(),
    };
    row()
        .key(format!("composer/picker/model/{i}"))
        .role("option")
        .label(model.name)
        .checked(chosen)
        .w_full()
        .min_h(CONTROL_MD)
        .px(8.0)
        .py(4.0)
        .gap(8.0)
        .center_y()
        .radius(RADIUS_INLINE)
        .fill(if active { t.hover2 } else { t.surface })
        .hover_fill(t.hover2)
        .on_press(move |s: &mut State| s.composer_choose_model(id))
        .child(
            col()
                .grow(1.0)
                .shrink()
                .min_w(0.0)
                .child(text(model.name).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).truncate())
                .children((!detail.trim().is_empty()).then(|| text(detail).font(look.ui(TEXT_12)).color(t.ink3).truncate())),
        )
        .children(chosen.then(|| icons::glyph(&icons::TICK_02, IconSize::S14, t.ink)))
}

fn options(c: &Composer, look: Look) -> Option<El> {
    let model = c.model_option();
    let efforts: Vec<String> = model.efforts.iter().map(|effort| effort_copy(effort).name).collect();
    let names: Vec<&str> = efforts.iter().map(String::as_str).collect();
    let selected = c.effort.and_then(|effort| model.efforts.iter().position(|level| *level == effort)).unwrap_or(0);
    let effort = (!names.is_empty()).then(|| {
        segmented(look, "composer/picker/effort", "Effort", &names, selected, SegmentSize::Small, |s: &mut State, i, _: &mut Tx| {
            let model = s.composer.model_option();
            s.composer.effort = model.efforts.get(i).copied();
        })
    });
    let fast = model.fast_mode.then(|| {
        Checkbox::new("composer/picker/fast", "Fast mode", if c.fast { Check::On } else { Check::Off })
            .on_toggle(|s: &mut State, _| s.composer.fast = !s.composer.fast)
            .build(look)
    });
    let ultracode = model.ultracode.then(|| {
        Checkbox::new("composer/picker/ultracode", "Ultracode", if c.ultracode { Check::On } else { Check::Off })
            .on_toggle(|s: &mut State, _| s.composer.ultracode = !s.composer.ultracode)
            .build(look)
    });
    if effort.is_none() && fast.is_none() && ultracode.is_none() {
        return None;
    }
    let t = look.t;
    Some(
        col()
            .key("composer/picker/options")
            .w_full()
            .gap(8.0)
            .px(8.0)
            .pt(8.0)
            .pb(4.0)
            .children(
                effort
                    .map(|effort| col().gap(4.0).child(text("Effort").font(look.ui(weight(TEXT_11, MEDIUM))).color(t.ink3)).child(effort)),
            )
            .child(row().gap(16.0).children(fast).children(ultracode)),
    )
}

/// The picker's body.
fn content(c: &Composer, look: Look) -> El {
    let t = look.t;
    let shown = shown_provider(c);
    let models = shown_models(c);
    let rail = col()
        .key("composer/picker/providers")
        .role("tablist")
        .label("Providers")
        .w(RAIL)
        .gap(2.0)
        .pr(6.0)
        .children(catalog::PROVIDERS.into_iter().map(|id| provider_tab(look, id, shown, c.provider)));
    let search = text_input(&c.picker.search, look.ui(TEXT_13))
        .key(SEARCH)
        .label("Search models")
        .single_line()
        .color(t.ink)
        .placeholder(format!("Search {} models", catalog::provider_name(shown)), t.ink4)
        .on_edit(|s: &mut State| &mut s.composer.picker.search)
        .on_input_change(|s: &mut State, _| s.composer.picker.active = 0)
        .on_input_key(|s: &mut State, key, tx| s.composer_picker_key(key, tx));
    let mut list = col()
        .key("composer/picker/models")
        .role("listbox")
        .label("Models")
        .w_full()
        .max_h(LIST_MAX_HEIGHT)
        .scroll(rune::ScrollSpec::default());
    let mut group = None;
    let active = c.picker.active.min(models.len().saturating_sub(1));
    for (i, model) in models.iter().enumerate() {
        if model.group.is_some() && model.group != group {
            list = list
                .child(text(model.group.unwrap_or_default()).font(look.ui(weight(TEXT_11, MEDIUM))).color(t.ink3).px(8.0).pt(6.0).pb(2.0));
        }
        group = model.group;
        list = list.child(model_row(look, i, model, model.id == c.model, i == active));
    }
    if models.is_empty() {
        list = list.child(row().h(CONTROL_MD).px(8.0).center_y().child(text("No models match").font(look.ui(TEXT_12)).color(t.ink3)));
    }
    let models_col = col()
        .w(LIST)
        .gap(4.0)
        .child(
            row()
                .h(CONTROL_MD)
                .px(8.0)
                .gap(8.0)
                .center_y()
                .radius(RADIUS_INLINE)
                .fill(t.field)
                .child(icons::glyph(&icons::SEARCH_01, IconSize::S14, t.ink3))
                .child(search.grow(1.0)),
        )
        .child(list)
        .children(options(c, look));
    row().key("composer/picker").child(rail).child(el().w(1.0).h_full().fill(t.line)).child(models_col.pl(6.0))
}

/// The model chip opening the picker above it.
pub fn view(s: &State, look: Look, chip: El, layer: &mut Layer) -> El {
    let spot = Spot::of(&s.surfaces, MODEL_CHIP, "Model");
    let anchor = trigger_key(MODEL_CHIP);
    let trigger = row().key(anchor.clone()).child(
        chip.expanded(spot.open)
            .has_popup(rune::HasPopup::Dialog)
            .focusable(true)
            .on_press_tx(|s: &mut State, tx: &mut Tx| s.composer_toggle_picker(tx)),
    );
    if !spot.open {
        return trigger;
    }
    layer.push(scrim_tx(format!("{MODEL_CHIP}-scrim"), |s: &mut State, _: &mut Tx| s.surfaces.close()));
    let surface = raised(look, content(&s.composer, look))
        .key(format!("{MODEL_CHIP}-content"))
        .role("dialog")
        .label(spot.label)
        .on_escape(|s: &mut State, _: &mut Tx| s.surfaces.close())
        .focus_return(anchor.clone());
    layer.push(popover::anchored(&overlay_kit(look), surface, &anchor, Placement::TopStart, GAP));
    trigger
}
