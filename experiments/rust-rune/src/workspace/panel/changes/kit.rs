//! The pieces the Changes, PR and diff views share, at main's values: `Counts` and `StatusBox`
//! (`DiffIndicators.tsx`), the `Segmented` with counts (`primitives/Segmented.tsx`), the picker panel and its rows
//! (`primitives/Picker.tsx`), the notice line and the icon and mono helpers.

use rune::{Align, Color, El, Family, HasPopup, Icon, TextEdit, TextStyle, Tx, col, el, row, text};
use rune_kit::{Placement, scrim_tx};

use crate::icons::{self, IconSize};
use crate::logic::diff::git::DiffStatus;
use crate::theme::Look;
use crate::theme::elevation::{shadow_btn, with_shadows};
use crate::theme::metrics::{CONTROL_MD, CONTROL_SM, CONTROL_XS, RADIUS_CHIP, RADIUS_CONTROL, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_10, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::button::DISABLED_OPACITY;
use crate::ui::overlay::popover::{GAP, trigger_key};
use crate::ui::overlay::{Access, Layer, MENU_MAX_HEIGHT, Spot, overlay_kit, raised};

/// A Hugeicon at any of main's sizes (11, 13 and the like), in `color`.
pub fn ic(icon: &'static Icon, size: f32, color: Color) -> El {
    let stroke = if size <= 12.0 { 1.6 / 1.8 } else { 1.0 };
    rune::icon(icon, size).icon_stroke_scale(stroke).color(color)
}

/// `font-mono` at `size`, on main's line box for that step.
pub fn mono(look: Look, size: f32) -> TextStyle {
    let line = match size as u32 {
        10 => 14.0,
        11 => 16.0,
        _ => 18.0,
    };
    let family = look.ap.code().family;
    TextStyle::new(size, REGULAR).lh(line).family(if family == Family::default() { Family::SystemMono } else { family })
}

/// `text-{size}` in a weight.
pub fn ui(look: Look, step: TextStyle, w: f32) -> TextStyle {
    look.ui(weight(step, w))
}

/// `Counts`: `+N` in `diff-add` and `−N` in `diff-remove`, mono 11; `columns` keeps each in a 4ch column.
pub fn counts(look: Look, added: u32, removed: u32, columns: bool) -> El {
    let t = look.t;
    let font = mono(look, 11.0);
    if columns {
        let cell = |label: String, color: Color| text(label).font(font).color(color).nowrap().min_w(COUNT_COLUMN).align(Align::End);
        return row()
            .center_y()
            .child(cell(if added > 0 { format!("+{added}") } else { String::new() }, t.green_ink))
            .child(cell(if removed > 0 { format!("\u{2212}{removed}") } else { String::new() }, t.red_ink));
    }
    let none = added == 0 && removed == 0;
    row()
        .gap(6.0)
        .center_y()
        .children((added > 0 || none).then(|| text(format!("+{added}")).font(font).color(t.green_ink).nowrap()))
        .children((removed > 0 || none).then(|| text(format!("\u{2212}{removed}")).font(font).color(t.red_ink).nowrap()))
}

/// `min-w-[4ch]` in the mono 11 face.
pub const COUNT_COLUMN: f32 = 27.0;

/// `StatusBox`: a 16 square `rounded-inline` with the status letter, mono 10 semibold.
pub fn status_box(look: Look, status: DiffStatus) -> El {
    let t = look.t;
    let (letter, label, fill, ink) = match status {
        DiffStatus::Added => ("A", "Added", t.green_tint, t.green_ink),
        DiffStatus::Deleted => ("D", "Deleted", t.red_tint, t.red_ink),
        DiffStatus::Modified => ("M", "Modified", t.field, t.ink2),
        DiffStatus::Renamed => ("R", "Renamed", t.field, t.ink2),
    };
    el().size(16.0, 16.0)
        .center()
        .radius(RADIUS_INLINE)
        .fill(fill)
        .label(label)
        .child(text(letter).font(TextStyle { weight: SEMIBOLD, ..mono(look, 10.0) }).color(ink))
}

/// A `Segmented` option: its label and the count after it.
pub struct Segment<'a> {
    pub label: &'a str,
    pub count: Option<usize>,
}

/// `Segmented` (small, full width): a `field` track with 2 padding, 24-high segments in `rounded-chip`, the chosen
/// one on `surface` with `shadow-btn`, counts in `ink-3` (`ink-2` on the chosen one).
pub fn segmented<S: 'static>(
    look: Look,
    key: &str,
    label: &str,
    options: &[Segment],
    selected: usize,
    on_select: impl Fn(&mut S, usize, &mut Tx) + Clone + 'static,
) -> El {
    let t = look.t;
    let mut track =
        row().key(key).role("radiogroup").label(label).focus_group().w_full().padding(2.0).gap(2.0).radius(RADIUS_CONTROL).fill(t.field);
    for (i, option) in options.iter().enumerate() {
        let on = i == selected;
        let pick = on_select.clone();
        let mut segment = row()
            .key(format!("{key}/{i}"))
            .role("radio")
            .label(option.label)
            .checked(on)
            .focusable(true)
            .focus_selected(on)
            .w(0.0)
            .grow(1.0)
            .h(CONTROL_XS)
            .px(10.0)
            .gap(6.0)
            .center()
            .radius(RADIUS_CHIP)
            .no_window_drag()
            .on_press_tx(move |s: &mut S, tx: &mut Tx| pick(s, i, tx))
            .child(text(option.label).font(ui(look, TEXT_12, MEDIUM)).color(if on { t.ink } else { t.ink2 }).nowrap())
            .children(
                option.count.map(|n| text(n.to_string()).font(ui(look, TEXT_12, MEDIUM)).color(if on { t.ink2 } else { t.ink3 }).nowrap()),
            );
        segment = if on { with_shadows(segment.fill(t.surface), shadow_btn(t)) } else { segment };
        track = track.child(segment);
    }
    track
}

/// The notice line: `px-3 py-2`, 11 `ink-3`.
pub fn notice(look: Look, key: &str, message: &str) -> El {
    text(message.to_string()).key(key).font(ui(look, TEXT_11, REGULAR)).color(look.t.ink3).px(12.0).py(8.0).w_full()
}

/// A picker row (`PickerRow`): 32 high (48 with a description), 13 medium, a 14 tick when chosen, `hover-2`.
pub struct PickRow<'a> {
    pub key: String,
    pub lead: Option<El>,
    pub label: &'a str,
    pub description: Option<&'a str>,
    pub selected: bool,
    pub disabled: bool,
    pub danger: bool,
    /// `wrapLabel`: the label wraps instead of truncating, on the taller row.
    pub wrap: bool,
}

impl<'a> PickRow<'a> {
    pub fn new(key: impl Into<String>, label: &'a str) -> PickRow<'a> {
        PickRow { key: key.into(), lead: None, label, description: None, selected: false, disabled: false, danger: false, wrap: false }
    }

    pub fn build<S: 'static>(self, look: Look, option: bool, press: impl Fn(&mut S, &mut Tx) + 'static) -> El {
        let t = look.t;
        let tall = self.description.is_some() || self.wrap;
        let words = col()
            .grow(1.0)
            .min_w(0.0)
            .child({
                let label = text(self.label.to_string()).font(ui(look, TEXT_13, MEDIUM)).color(if self.danger { t.red_ink } else { t.ink });
                if self.wrap { label.wrap().w_full() } else { label.truncate() }
            })
            .children(self.description.map(|d| text(d.to_string()).font(ui(look, TEXT_11, REGULAR)).color(t.ink3).truncate()));
        let mut e = row()
            .key(self.key)
            .role(if option { "option" } else { "button" })
            .label(self.label)
            .w_full()
            .min_h(if tall { 48.0 } else { CONTROL_MD })
            .py(if tall { 6.0 } else { 0.0 })
            .px(8.0)
            .gap(8.0)
            .center_y()
            .radius(RADIUS_INLINE)
            .no_window_drag()
            .children(self.lead.map(|lead| row().min_w(20.0).center().child(lead)))
            .child(words)
            .children(self.selected.then(|| icons::glyph(&icons::TICK_02, IconSize::S14, t.ink)));
        if option {
            e = e.checked(self.selected);
        }
        if self.disabled {
            e.disabled(true).opacity(DISABLED_OPACITY)
        } else {
            e.hover(t.hover2).press(t.hover2).focusable(true).on_press_tx(press)
        }
    }
}

/// `MenuSeparator`: a hairline with 8 inset and 4 above and below.
pub fn separator(look: Look) -> El {
    el().h(1.0).mx(8.0).my(4.0).fill(look.t.line).role("separator")
}

/// `MenuLabel`: the uppercase section label, 10 semibold `ink-3`.
pub fn menu_label(look: Look, label: &str) -> El {
    text(label.to_uppercase()).font(ui(look, TEXT_10, SEMIBOLD).tracking(0.25)).color(look.t.ink3).px(8.0).pt(8.0).pb(4.0)
}

/// `PickerPanel`'s search field: 32 high and bare, a 14 search glyph, 13 text.
pub fn picker_search<S: 'static>(
    look: Look,
    key: &str,
    value: &TextEdit,
    placeholder: &str,
    edit: impl for<'a> Fn(&'a mut S) -> &'a mut TextEdit + 'static,
) -> El {
    let t = look.t;
    let input = rune::text_input(value, ui(look, TEXT_13, REGULAR))
        .key(key)
        .label(placeholder)
        .placeholder(placeholder, t.ink3)
        .caret(t.ink, t.accent.alpha(0.25))
        .color(t.ink)
        .single_line()
        .on_edit(edit)
        .grow(1.0)
        .min_w(0.0);
    row()
        .h(CONTROL_MD)
        .pl(7.0)
        .pr(8.0)
        .mb(4.0)
        .gap(8.0)
        .center_y()
        .child(icons::glyph(&icons::SEARCH_01, IconSize::S14, t.ink3))
        .child(input)
}

/// `PickerPanel`'s empty line: `px-2 py-5`, 12 `ink-3`, centred.
pub fn picker_empty(look: Look, label: &str) -> El {
    text(label.to_string()).font(ui(look, TEXT_12, REGULAR)).color(look.t.ink3).w_full().align(Align::Center).px(8.0).py(20.0)
}

/// A 28 square icon button in `rounded-chip` (`size-7`), `ink-3`, `hover` fill.
pub fn chip_button(look: Look, key: &str, icon: &'static Icon, size: f32, label: &str) -> El {
    let t = look.t;
    row()
        .key(key)
        .size(CONTROL_SM, CONTROL_SM)
        .center()
        .radius(RADIUS_CHIP)
        .hover(t.hover)
        .no_window_drag()
        .focusable(true)
        .role("button")
        .label(label)
        .help(label)
        .child(ic(icon, size, t.ink3))
}

/// `secondary` in the PR header: 28 high, a `line-strong` border, 12 medium ink, `px-2.5`.
pub fn outline_button(look: Look, key: &str, icon: Option<(&'static Icon, f32)>, label: &str, disabled: bool) -> El {
    let t = look.t;
    let e = row()
        .key(key)
        .h(CONTROL_SM)
        .px(10.0)
        .gap(6.0)
        .center()
        .radius(RADIUS_CONTROL)
        .border(1.0, t.line_strong)
        .no_window_drag()
        .role("button")
        .label(label)
        .children(icon.map(|(icon, size)| ic(icon, size, t.ink)))
        .child(text(label.to_string()).font(ui(look, TEXT_12, MEDIUM)).color(t.ink).nowrap());
    if disabled { e.disabled(true).opacity(DISABLED_OPACITY) } else { e.hover(t.hover).focusable(true) }
}

/// The initials avatar (`Avatar` once its image fails): a circle on `hover-2` with 10 semibold `ink-2` initials.
pub fn avatar(look: Look, initials: &str, size: f32) -> El {
    let t = look.t;
    el().size(size, size)
        .center()
        .radius(size / 2.0)
        .fill(t.hover2)
        .a11y_hidden()
        .child(text(initials.to_string()).font(TextStyle { line_height: 10.0, ..ui(look, TEXT_10, SEMIBOLD) }).color(t.ink2))
}

/// A thin `line` hairline across the panel.
pub fn hairline(look: Look) -> El {
    el().h(1.0).w_full().fill(look.t.line)
}

/// `SpinnerRing` in `color`.
pub fn spinner_ring(look: Look, size: f32, color: Color) -> El {
    el().size(size, size)
        .child(rune::icon(&icons::UI_SPINNER_TRACK, size).color(look.t.line_strong).absolute(0.0, 0.0))
        .child(rune::icon(&icons::UI_SPINNER_ARC, size).color(color).absolute(0.0, 0.0))
}

/// `PopoverButton`: `trigger` opening `content` (a `PickerPanel`, `width` wide, 4 padding) under it, at its start or
/// its end edge; `on_open` runs as it opens.
#[allow(clippy::too_many_arguments)]
pub fn picker_popover<S: 'static>(
    look: Look,
    spot: Spot,
    trigger: El,
    content: El,
    width: f32,
    end: bool,
    access: Access<S>,
    on_open: impl Fn(&mut S, &mut Tx) + 'static,
    layer: &mut Layer,
) -> El {
    let Spot { key, label, open } = spot;
    let anchor = trigger_key(key);
    let toggle = key.to_owned();
    let trigger = row().key(anchor.clone()).child(
        trigger.expanded(open).has_popup(HasPopup::Dialog).controls(format!("{key}-content")).focusable(true).on_press_tx(
            move |s: &mut S, tx: &mut Tx| {
                let opening = !access(s).is_open(&toggle);
                access(s).toggle(&toggle);
                if opening {
                    on_open(s, tx);
                }
            },
        ),
    );
    if !open {
        return trigger;
    }
    layer.push(scrim_tx(format!("{key}-scrim"), move |s: &mut S, _: &mut Tx| access(s).close()));
    let surface = raised(look, col().w(width).padding(4.0).child(content))
        .key(format!("{key}-content"))
        .role("dialog")
        .label(label)
        .max_h(MENU_MAX_HEIGHT)
        .on_escape(move |s: &mut S, _: &mut Tx| access(s).close())
        .focus_return(anchor.clone());
    let placement = if end { Placement::BottomEnd } else { Placement::BottomStart };
    layer.push(rune_kit::popover::anchored(&overlay_kit(look), surface, &anchor, placement, GAP));
    trigger
}

/// `oklch(from #hex l min(c, cap) h)`: a GitHub label colour at main's lightness and chroma cap.
pub fn label_tone(hex: &str, lightness: f32, cap: f32) -> Color {
    let base = rune::color::hex(&format!("#{hex}")).unwrap_or(Color { r: 0.5, g: 0.5, b: 0.5, a: 1.0 });
    let [_, a, b, _] = base.to_oklab();
    let chroma = (a * a + b * b).sqrt().min(cap);
    let hue = b.atan2(a).to_degrees();
    rune::oklch(lightness, chroma, hue)
}

/// A label chip (`.pr-label`): `rounded-chip px-1.5`, 11 medium on a 20 line, tinted from the label's colour.
pub fn label_chip(look: Look, key: String, name: &str, hex: &str) -> El {
    let (ink, fill) = if look.dark() {
        (label_tone(hex, 0.88, 0.1), label_tone(hex, 0.33, 0.06))
    } else {
        (label_tone(hex, 0.42, 0.14), label_tone(hex, 0.94, 0.05))
    };
    text(name.to_string())
        .key(key)
        .font(TextStyle { line_height: 20.0, ..ui(look, TEXT_11, MEDIUM) })
        .color(ink)
        .fill(fill)
        .radius(RADIUS_CHIP)
        .px(6.0)
        .truncate()
}
