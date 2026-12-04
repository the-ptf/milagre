//! Pieces the Connectors list, drawer and sheets share: the connector's tile and status, a labelled field, a masked
//! field, and the modal frame the drawer and the sheet sit in.

use rune::{El, TextEdit, Transition, Tx, col, el, row, text, text_input};

use super::Connector;
use super::catalog::state_line;
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::settings::rows::check_box;
use crate::theme::Look;
use crate::theme::elevation::{BLUR_OVERLAY, shadow_overlay, with_shadows};
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CHIP, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_10, TEXT_12, TEXT_13, TEXT_15, TEXT_17, weight};
use crate::ui::field::{FieldLook, FieldSize, field};
use crate::ui::motion::{SWAP, spring};
use crate::ui::overlay::Layer;

/// `ConnectorTile`: the brand mark, else a mail or command glyph, else the name's first letter, else a globe.
pub fn tile(
    look: Look,
    mark: Option<&'static rune::Icon>,
    letter: &str,
    glyph: Option<&'static rune::Icon>,
    warn: bool,
    large: bool,
) -> El {
    let t = look.t;
    let (side, radius) = if large { (40.0, RADIUS_CARD) } else { (32.0, RADIUS_CONTROL) };
    let ink = if warn { t.orange_ink } else { t.ink };
    let inner = match (mark, glyph, letter.trim().chars().next()) {
        (Some(mark), _, _) => rune::icon(mark, if large { 20.0 } else { 18.0 }).color(ink),
        (None, Some(g), _) => icons::glyph(g, if large { IconSize::S18 } else { IconSize::S16 }, ink),
        (None, None, Some(c)) => {
            text(c.to_uppercase().to_string()).font(look.ui(weight(if large { TEXT_17 } else { TEXT_15 }, SEMIBOLD))).color(ink)
        }
        _ => icons::glyph(&icons::GLOBE_02, if large { IconSize::S18 } else { IconSize::S16 }, ink),
    };
    row().size(side, side).radius(radius).fill(if warn { t.orange_tint } else { t.field }).center().a11y_hidden().child(inner)
}

/// A saved connector's tile.
pub fn connector_tile(look: Look, c: &Connector, warn: bool, large: bool) -> El {
    let glyph = match c.kind.as_str() {
        "command" => Some(&icons::COMMAND_LINE),
        "email" => Some(&icons::MAIL_01),
        _ => None,
    };
    tile(look, super::catalog::connector_icon(c), &c.name, glyph, warn, large)
}

/// A small chip: Built in, Milagre, Added.
pub fn chip(look: Look, words: &str, green: bool) -> El {
    let t = look.t;
    row()
        .px(6.0)
        .h(18.0)
        .center_y()
        .radius(RADIUS_CHIP)
        .fill(if green { t.green_tint } else { t.field })
        .child(text(words).font(look.ui(weight(TEXT_10, SEMIBOLD))).color(if green { t.green_ink } else { t.ink2 }).nowrap())
}

/// `ConnectorStatus`: a dot and words, orange when it needs you, red when it failed.
pub fn status(look: Look, c: &Connector) -> El {
    let t = look.t;
    let failed = c.state == "failed";
    let (tone, dot) = if c.needs_you() {
        (t.orange_ink, t.orange)
    } else if failed {
        (t.red_ink, t.red)
    } else {
        (t.ink3, if c.state == "connected" { t.green } else { t.ink4 })
    };
    let words = if failed { "Failed".to_string() } else { state_line(c) };
    row()
        .gap(6.0)
        .center_y()
        .min_w(0.0)
        .child(el().size(6.0, 6.0).radius(3.0).fill(dot).a11y_hidden())
        .child(text(words).font(look.ui(weight(TEXT_12, REGULAR))).color(tone).truncate())
}

/// The form label over a field (`text-12` medium `ink-2`).
pub fn labelled(look: Look, words: &str, body: El) -> El {
    col().w_full().gap(6.0).child(text(words).font(look.ui(weight(TEXT_12, MEDIUM))).color(look.t.ink2)).child(body)
}

/// A plain field.
pub fn line(
    look: Look,
    key: &str,
    value: &TextEdit,
    label: &str,
    placeholder: &str,
    edit: impl for<'a> Fn(&'a mut State) -> &'a mut TextEdit + 'static,
) -> El {
    field(look, key, value, FieldSize::Md, FieldLook { label, placeholder, invalid: false }, edit).w_full()
}

/// A masked field: the value is never drawn or read out.
pub fn secret(
    look: Look,
    key: &str,
    value: &TextEdit,
    label: &str,
    placeholder: &str,
    edit: impl for<'a> Fn(&'a mut State) -> &'a mut TextEdit + 'static,
) -> El {
    let t = look.t;
    let input = text_input(value, look.ui(weight(TEXT_13, REGULAR)))
        .key(key)
        .label(label)
        .placeholder(placeholder, t.ink3)
        .caret(t.ink, t.accent.alpha(0.25))
        .color(t.ink)
        .single_line()
        .on_edit(edit)
        .secure()
        .grow(1.0)
        .min_w(0.0);
    row()
        .key(format!("{key}-box"))
        .w_full()
        .h(FieldSize::Md.height())
        .px(10.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .fill(t.field)
        .border(1.0, t.line_strong)
        .child(input)
}

/// A muted line under a field.
pub fn hint(look: Look, words: &str) -> El {
    text(words).font(look.ui(weight(TEXT_12, REGULAR))).color(look.t.ink3).w_full().wrap()
}

/// A checkbox the whole box of which takes the press.
pub fn toggle(look: Look, key: String, label: &str, on: bool, then: impl Fn(&mut State) + 'static) -> El {
    row().key(key).role("checkbox").label(label).checked(on).focusable(true).no_window_drag().on_press(then).child(check_box(look, on))
}

/// A modal surface over a blurred scrim, closing on Escape and a press outside: the drawer and the sheet's frame.
pub fn modal(look: Look, key: &str, surface: El, close: impl Fn(&mut State, &mut Tx) + 'static, layer: &mut Layer, right: bool) {
    let t = look.t;
    let surface = with_shadows(surface, shadow_overlay(t)).modal_tx(true, close);
    layer.push(
        el().key(format!("{key}-scrim"))
            .absolute(0.0, 0.0)
            .w_full()
            .h_full()
            .fill(t.scrim)
            .backdrop_blur(BLUR_OVERLAY)
            .a11y_hidden()
            .transition(Transition::opacity())
            .token_motion(spring(SWAP, look.ap.motion)),
    );
    let holder = if right { row().justify_end().padding(12.0) } else { row().center() };
    layer.push(holder.absolute(0.0, 0.0).w_full().h_full().child(surface));
}

/// A section label inside the drawer or the sheet.
pub fn section(look: Look, words: &str) -> El {
    text(words).font(look.ui(weight(TEXT_12, MEDIUM))).color(look.t.ink3).role("heading").level(3)
}

/// Marks `e` as the current item of its set when `on`.
pub fn current(e: El, on: bool) -> El {
    if on { e.current(rune::Current::True) } else { e }
}
