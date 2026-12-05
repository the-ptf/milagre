//! The model picker (`ModelPicker.tsx`): a card up to 380 high, 12 above the composer, placed as `anchorTo` does,
//! 580 wide when the model has settings and 300 without. Down its left side an `inset` rail of provider tiles; then
//! "Search models…" over the shown provider's models (grouped where a provider has several sources, each with its
//! context window or Kiro's rate); then Thinking effort on a slider with its caption, and the Fast mode and Ultracode
//! cards. A footer holds the agent permissions menu, which opens above it. Choosing another provider's model
//! switches the Chat's provider, as `selectModel` does. Up and Down in the search move through the rows, Enter takes
//! the row they reached (else the first), Escape closes the picker and hands focus back to the chip.

use rune::{Color, El, Icon, Tx, col, el, row, text, text_input};
use rune_kit::{Menu, MenuItem, Placement, popover, scrim_tx};

use super::bar::{MODEL_CHIP, mode};
use super::{Anchors, Composer, catalog};
use crate::app::State;
use crate::data::PermissionMode;
use crate::icons::{self, IconSize};
use crate::logic::copy::model_copy::{PermissionIcon, PermissionMode as Mode, effort_copy};
use crate::logic::usage::tokens::format_tokens;
use crate::theme::Look;
use crate::theme::elevation::{shadow_raised, with_shadows};
use crate::theme::metrics::{CONTROL_MD, CONTROL_SM, RADIUS_CARD, RADIUS_CONTROL, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_10, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::overlay::popover::{GAP, trigger_key};
use crate::ui::overlay::{Layer, Spot, overlay_kit};
use crate::ui::slider::{Range, range_slider};

/// `h-[380px]`, `w-[580px]` with settings and `w-[300px]` without, the rail's `w-[45px]`, the list's `w-[240px]`.
const HEIGHT: f32 = 380.0;
const WIDE: f32 = 580.0;
const NARROW: f32 = 300.0;
const RAIL: f32 = 45.0;
const LIST: f32 = 240.0;
const TILE: f32 = 32.0;
/// The settings column's `px-3`, and the slider that fills it.
const SETTINGS_PAD: f32 = 12.0;
const SLIDER: f32 = WIDE - RAIL - LIST - 2.0 * SETTINGS_PAD;
/// `POPOVER_GAP` above the composer, `POPOVER_EDGE` inside the Chat card, `POPOVER_TOP_INSET` from the window's top.
const ROOT_GAP: f32 = 12.0;
const EDGE: f32 = 8.0;
const TOP_INSET: f32 = 48.0;
/// The permissions menu's `width={220}`.
const PERMISSIONS_WIDTH: f32 = 220.0;
pub const SEARCH: &str = "composer/picker/search";
const PERMISSIONS: &str = "composer/picker/permissions";

/// The provider tab the picker shows: the one picked in it, else the Chat's.
pub fn shown_provider(c: &Composer) -> &'static str {
    c.picker.provider.unwrap_or(c.provider)
}

/// The models the picker lists now.
pub fn shown_models(c: &Composer) -> Vec<catalog::ModelOption> {
    catalog::search(&c.models, shown_provider(c), &c.picker.search.text).into_iter().copied().collect()
}

/// Whether the settings column shows: the chosen model has effort levels, Fast mode or Ultracode.
fn has_settings(c: &Composer) -> bool {
    let model = c.model_option();
    !model.efforts.is_empty() || model.fast_mode || model.ultracode
}

fn permission_icon(permission: Mode) -> &'static Icon {
    match permission.presentation().icon {
        PermissionIcon::Shield => &icons::SHIELD_01,
        PermissionIcon::SecurityCheck => &icons::SECURITY_CHECK,
        PermissionIcon::ShieldAlert => &icons::SHIELD_ALERT,
    }
}

fn provider_tile(look: Look, id: &'static str, shown: &str) -> El {
    let t = look.t;
    let on = id == shown;
    let ink = if on { t.ink } else { t.ink3 };
    let mark = if id == "codex" { icons::glyph(&icons::CHAT_GPT, IconSize::S18, ink) } else { catalog::logo_mono(id, 18.0, ink) };
    let tile = el()
        .key(format!("composer/picker/provider/{id}"))
        .role("button")
        .label(catalog::provider_name(id))
        .help(catalog::provider_name(id))
        .checked(on)
        .size(TILE, TILE)
        .center()
        .radius(RADIUS_CONTROL)
        .no_window_drag()
        .on_press(move |s: &mut State| {
            s.composer.picker.provider = Some(id);
            s.composer.picker.active = None;
        })
        .child(if on { mark } else { mark.group_color(t.ink2) });
    if on { tile.fill(t.hover2) } else { tile.hover(t.hover).hover_group_pointer() }
}

/// `metaLabel`: Kiro's rate, else the context window.
fn meta_label(model: &catalog::ModelOption) -> Option<String> {
    model.credits.map(catalog::credits_label).or_else(|| model.context.filter(|size| *size > 0.0).map(format_tokens))
}

fn model_tip(model: &catalog::ModelOption) -> String {
    let credits = model.credits.map(|credits| format!("Uses {} the credits Auto would", catalog::credits_label(credits)));
    [Some(model.description.to_owned()).filter(|d| !d.is_empty()), credits].into_iter().flatten().collect::<Vec<_>>().join(". ")
}

fn model_row(look: Look, i: usize, model: &catalog::ModelOption, mixed: bool, chosen: bool, active: bool) -> El {
    let t = look.t;
    let (provider, id) = (model.provider, model.id);
    let meta = meta_label(model).map(|meta| {
        text(meta).font(look.ui(weight(TEXT_10, MEDIUM)).features("'tnum' 1")).color(t.ink3).px(4.0).radius(RADIUS_INLINE).fill(t.field)
    });
    let tip = model_tip(model);
    let mut row = row()
        .key(format!("composer/picker/model/{i}"))
        .role("button")
        .label(model.name)
        .checked(chosen)
        .w_full()
        .h(CONTROL_MD)
        .px(8.0)
        .gap(8.0)
        .items_center()
        .radius(RADIUS_INLINE)
        .hover_fill(t.hover2)
        .no_window_drag()
        .on_press(move |s: &mut State| s.composer_choose_model(provider, id))
        .children(mixed.then(|| el().min_w(20.0).center().child(catalog::logo(provider, 16.0, t.ink2))))
        .child(
            row()
                .grow(1.0)
                .shrink()
                .min_w(0.0)
                .gap(6.0)
                .items_center()
                .child(text(model.name).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).truncate().shrink())
                .children(meta),
        )
        .children(chosen.then(|| icons::glyph(&icons::TICK_02, IconSize::S14, t.ink)));
    if active {
        row = row.fill(t.hover2);
    }
    if !tip.is_empty() {
        row = row.help(tip);
    }
    row
}

fn models_column(c: &Composer, look: Look, settings: bool) -> El {
    let t = look.t;
    let models = shown_models(c);
    let mixed = models.iter().map(|model| model.provider).collect::<std::collections::HashSet<_>>().len() > 1;
    let grouped = models.iter().filter_map(|model| model.group).collect::<std::collections::HashSet<_>>().len() > 1;
    let search = text_input(&c.picker.search, look.ui(weight(TEXT_13, REGULAR)))
        .key(SEARCH)
        .label("Search models")
        .single_line()
        .color(t.ink)
        .placeholder("Search models\u{2026}", t.ink3)
        .on_edit(|s: &mut State| &mut s.composer.picker.search)
        .on_input_change(|s: &mut State, _| s.composer.picker.active = None)
        .on_input_key(|s: &mut State, key, tx| s.composer_picker_key(key, tx));
    let field = row()
        .h(CONTROL_MD)
        .pl(7.0)
        .gap(8.0)
        .items_center()
        .mr(18.0)
        .mb(4.0)
        .child(icons::glyph(&icons::SEARCH_01, IconSize::S14, t.ink3))
        .child(search.grow(1.0));
    let mut list = col()
        .key("composer/picker/models")
        .role("listbox")
        .label("Models")
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .gap(2.0)
        .pr(8.0)
        .pb(8.0)
        .scroll(rune::ScrollSpec::default());
    for (i, model) in models.iter().enumerate() {
        if grouped && (i == 0 || models[i - 1].group != model.group) {
            let label = text(model.group.unwrap_or_default()).font(look.ui(weight(TEXT_11, MEDIUM))).color(t.ink3).px(8.0).pb(4.0);
            list = list.child(if i > 0 { label.pt(8.0) } else { label });
        }
        let chosen = model.id == c.model && model.provider == c.provider;
        list = list.child(model_row(look, i, model, mixed, chosen, c.picker.active == Some(i)));
    }
    if models.is_empty() {
        list = list
            .child(col().w_full().py(24.0).center().child(text("No models found").font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink2)));
    }
    let column = col().pt(8.0).pl(8.0).h_full().min_w(0.0).child(field).child(list);
    if settings { column.w(LIST).border_sides([0.0, 1.0, 0.0, 0.0], t.line) } else { column.grow(1.0) }
}

fn effort_section(c: &Composer, look: Look) -> Option<El> {
    let t = look.t;
    let model = c.model_option();
    let levels = model.efforts;
    let index = c.effort.and_then(|effort| levels.iter().position(|level| *level == effort)).unwrap_or(0);
    let current = *levels.get(index)?;
    let copy = effort_copy(current);
    let caption_font = look.ui(weight(TEXT_11, REGULAR));
    let slider = (levels.len() > 1).then(|| {
        let range = Range { value: index as f64, min: 0.0, max: (levels.len() - 1) as f64, step: 1.0 };
        let ends = row()
            .w_full()
            .pt(6.0)
            .justify_between()
            .child(text(effort_copy(levels[0]).name).font(caption_font).color(t.ink3))
            .child(text(effort_copy(levels[levels.len() - 1]).name).font(caption_font).color(t.ink3));
        col()
            .w_full()
            .child(range_slider(
                look,
                "composer/picker/effort",
                "Thinking effort",
                range,
                c.picker.dragging,
                SLIDER,
                |s: &mut State, value, held, _: &mut Tx| {
                    let model = s.composer.model_option();
                    s.composer.effort = model.efforts.get(value.round() as usize).copied().or(s.composer.effort);
                    s.composer.picker.dragging = held;
                },
            ))
            .child(ends)
    });
    let name_ink = if current == "ultra" { t.purple_ink } else { t.ink };
    let caption = row()
        .key("composer/picker/effort-caption")
        .pt(6.0)
        .child(text(copy.name).font(look.ui(weight(TEXT_11, SEMIBOLD))).color(name_ink))
        .children(
            (!copy.description.is_empty())
                .then(|| text(format!(" \u{b7} {}", copy.description)).font(caption_font).color(t.ink3).truncate().shrink()),
        );
    Some(col().child(text("Thinking effort").font(look.ui(weight(TEXT_11, MEDIUM))).color(t.ink3).pb(8.0)).children(slider).child(caption))
}

/// A settings card (`SettingRow`): an icon, a title over a line, tinted while on.
#[allow(clippy::too_many_arguments)]
fn setting_row(
    look: Look,
    key: &str,
    icon: &'static Icon,
    title: &str,
    detail: &str,
    on: bool,
    purple: bool,
    toggle: fn(&mut State),
) -> El {
    let t = look.t;
    let (ink, fill, tint) = if purple { (t.purple_ink, t.purple, t.purple_tint) } else { (t.orange_ink, t.orange, t.orange_tint) };
    let card = row()
        .key(format!("composer/picker/{key}"))
        .role("checkbox")
        .label(title)
        .checked(on)
        .w_full()
        .px(10.0)
        .py(8.0)
        .gap(8.0)
        .items_center()
        .radius(RADIUS_CONTROL)
        .no_window_drag()
        .on_press(move |s: &mut State| toggle(s))
        .child(icons::glyph(icon, IconSize::S16, if on { fill } else { t.ink2 }))
        .child(
            col()
                .grow(1.0)
                .shrink()
                .min_w(0.0)
                .child(text(title.to_owned()).font(look.ui(weight(TEXT_12, SEMIBOLD))).color(if on { ink } else { t.ink }))
                .child(text(detail.to_owned()).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3).truncate()),
        );
    if on { card.fill(tint).border(1.0, Color::TRANSPARENT) } else { card.border(1.0, t.line).hover(t.hover) }
}

fn settings_column(c: &Composer, look: Look) -> El {
    let model = c.model_option();
    let fast = model.fast_mode.then(|| {
        setting_row(look, "fast", &icons::FLASH, "Fast", "Quicker replies, higher usage", c.fast, false, |s| {
            s.composer.fast = !s.composer.fast
        })
    });
    let ultracode = model.ultracode.then(|| {
        setting_row(look, "ultracode", &icons::USER_MULTIPLE, "Ultracode", "Parallel agents for big work", c.ultracode, true, |s| {
            s.composer.ultracode = !s.composer.ultracode
        })
    });
    let toggles = (fast.is_some() || ultracode.is_some()).then(|| col().gap(6.0).children(fast).children(ultracode));
    col()
        .key("composer/picker/settings")
        .grow(1.0)
        .min_w(0.0)
        .gap(12.0)
        .px(SETTINGS_PAD)
        .pt(10.0)
        .pb(12.0)
        .children(effort_section(c, look))
        .children(toggles)
}

/// The footer's agent permissions menu (`Select variant="text" compact`), opening above, right-aligned.
fn permissions(s: &State, look: Look, layer: &mut Layer) -> El {
    let t = look.t;
    let c = &s.composer;
    let current = mode(c.permission);
    let ink = if current == Mode::Full { t.orange_ink } else { t.ink2 };
    let trigger = row()
        .key(format!("{PERMISSIONS}-value"))
        .role("button")
        .label(format!("Agent permissions: {}", current.name()))
        .focusable(true)
        .h(CONTROL_SM)
        .px(8.0)
        .gap(6.0)
        .items_center()
        .radius(RADIUS_CONTROL)
        .hover(t.hover)
        .no_window_drag()
        .on_press(|s: &mut State| s.composer.picker.permissions = !s.composer.picker.permissions)
        .child(icons::glyph(permission_icon(current), IconSize::S14, ink))
        .child(text(current.name()).font(look.ui(weight(TEXT_12, MEDIUM))).color(ink))
        .child(icons::glyph(&icons::UNFOLD_MORE, IconSize::S12, t.ink3));
    let mut menu = Menu::new(PERMISSIONS)
        .label("Agent permissions")
        .trigger(trigger)
        .open(c.picker.permissions)
        .placement(Placement::TopEnd)
        .min_width(PERMISSIONS_WIDTH)
        .on_close(|s: &mut State| s.composer.picker.permissions = false);
    for (i, permission) in [PermissionMode::Ask, PermissionMode::Auto, PermissionMode::Full].into_iter().enumerate() {
        let shown = mode(permission);
        let icon_ink = if shown == Mode::Full { t.orange_ink } else { t.ink2 };
        menu = menu.item(
            MenuItem::new(shown.name())
                .key(format!("{PERMISSIONS}/{i}"))
                .checked(permission == c.permission)
                .lead(el().size(20.0, 20.0).center().child(icons::glyph(permission_icon(shown), IconSize::S16, icon_ink)))
                .on_select(move |s: &mut State| {
                    s.composer.permission = permission;
                    s.composer.picker.permissions = false;
                }),
        );
    }
    menu.build(&overlay_kit(look), layer)
}

/// The picker's card.
fn card(s: &State, look: Look, height: f32, layer: &mut Layer) -> El {
    let t = look.t;
    let c = &s.composer;
    let settings = has_settings(c);
    let shown = shown_provider(c);
    let rail = col()
        .key("composer/picker/providers")
        .role("group")
        .label("Providers")
        .w(RAIL)
        .h_full()
        .py(8.0)
        .gap(4.0)
        .items_center()
        .fill(t.inset)
        .border_sides([0.0, 1.0, 0.0, 0.0], t.line)
        .children(catalog::PROVIDERS.into_iter().map(|id| provider_tile(look, id, shown)));
    let body = row()
        .w_full()
        .grow(1.0)
        .min_h(0.0)
        .child(rail)
        .child(models_column(c, look, settings))
        .children(settings.then(|| settings_column(c, look)));
    let footer = row()
        .key("composer/picker/footer")
        .w_full()
        .py(4.0)
        .pl(8.0)
        .pr(10.0)
        .justify_end()
        .items_center()
        .border_sides([1.0, 0.0, 0.0, 0.0], t.line)
        .child(permissions(s, look, layer));
    let panel = col()
        .key(format!("{MODEL_CHIP}-content"))
        .role("dialog")
        .label("Model")
        .w(if settings { WIDE } else { NARROW })
        .h(height)
        .radius(RADIUS_CARD)
        .clip_rounded(RADIUS_CARD)
        .fill(t.surface)
        .child(body)
        .child(footer)
        .on_escape(|s: &mut State, _: &mut Tx| s.surfaces.close())
        .focus_return(trigger_key(MODEL_CHIP));
    with_shadows(panel, shadow_raised(t))
}

/// Where the card goes and how high it is, in window points (`anchorTo`). It is right-aligned to the chip, else
/// left-aligned to it. A card that fits the composer stays over the composer; a wider one stays inside the Chat card,
/// 8 from its edges. Its bottom sits 12 above the composer and its top at least 48 below the window's top.
pub(super) fn place(c: &Composer, anchors: &Anchors) -> Option<(f32, f32, f32)> {
    let [rx, ry, rw, _] = anchors.card;
    let [bx, _, bw, _] = anchors.model_chip;
    if rw <= 0.0 || bw <= 0.0 {
        return None;
    }
    let [kx, _, kw, _] = if anchors.chat[2] > 0.0 { anchors.chat } else { anchors.card };
    let width = if has_settings(c) { WIDE } else { NARROW };
    let min = kx + EDGE - rx;
    let max = kx + kw - EDGE - rx - width;
    let fits = width <= rw;
    let right = bx + bw - width - rx;
    let align_right = right >= if fits { 0.0 } else { min };
    let lowest = if fits { 0.0 } else { min.min(0.0) };
    let highest = if fits { rw - width } else { max.max(rw - width) };
    let left = (if align_right { right } else { bx - rx }).min(highest).max(lowest);
    let edge = ry - ROOT_GAP;
    let height = HEIGHT.min(edge - TOP_INSET).max(CONTROL_MD);
    Some((rx + left, edge - height, height))
}

/// The model chip opening the picker above it.
pub fn view(s: &State, look: Look, chip: El, layer: &mut Layer) -> El {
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
    match place(&s.composer, &s.composer_anchors) {
        Some((x, y, height)) => layer.push(card(s, look, height, &mut menus).absolute(x, y)),
        None => {
            let surface = card(s, look, HEIGHT, &mut menus);
            layer.push(popover::anchored(&overlay_kit(look), surface, &anchor, Placement::TopEnd, GAP));
        }
    }
    layer.extend(menus);
    trigger
}
