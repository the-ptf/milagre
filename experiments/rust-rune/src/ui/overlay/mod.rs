//! Overlays in DESIGN.md's look with `useDismiss`'s rules (docs/agents/ui.md): one transient surface open at a
//! time ([`Surfaces`]); an outside press, Escape or the window losing focus closes it; Escape returns focus to the
//! trigger; the trigger toggles it; an anchored surface follows its trigger while a context menu stays at its
//! point. Dialogs and sheets are modal and close on a scrim press.
//!
//! Every overlay pushes its surface into the frame's overlay layer, which [`mount`] puts above the window with
//! `rune_kit::root`. Menus, the select's list, context menus and hover cards are rune-kit's, drawn through
//! [`overlay_kit`]; the popover, dialog, sheet and toast are Milagre's; tooltips are Rune's `help` text in
//! [`help_look`].

pub mod dialog;
pub mod menu;
pub mod picker;
pub mod popover;
pub mod toast;

#[cfg(test)]
mod tests;

use rune::{Cx, El, HelpLook, Tx};
use rune_kit::{Kit, MenuMetrics, PopoverMetrics, PopupRowMetrics};

use crate::icons;
use crate::theme::elevation::{painted, shadow_overlay, shadow_raised, with_shadows};
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CHIP, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::theme::{Look, kit};
use crate::ui::motion::{SWAP, spring};

/// The one transient surface open in a window (a popover, a menu, a select's list, a context menu), by key, with
/// the point a context menu opened at, and what is typed in a searchable select's field ([`picker`]).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Surfaces {
    open: Option<(String, Option<(f32, f32)>)>,
    pub query: rune::TextEdit,
}

/// How a view reaches its window's [`Surfaces`] from handlers.
pub type Access<S> = fn(&mut S) -> &mut Surfaces;

impl Surfaces {
    pub fn is_open(&self, key: &str) -> bool {
        self.open.as_ref().is_some_and(|(open, _)| open == key)
    }

    /// The window point the surface `key` opened at, for a context menu.
    pub fn point(&self, key: &str) -> Option<(f32, f32)> {
        self.open.as_ref().filter(|(open, _)| open == key).and_then(|(_, at)| *at)
    }

    pub fn any_open(&self) -> bool {
        self.open.is_some()
    }

    /// Opens `key`, closing whatever else was open.
    pub fn open(&mut self, key: &str) {
        self.open = Some((key.to_owned(), None));
        self.query = rune::TextEdit::default();
    }

    /// Opens `key` at a window point, as a context menu opens.
    pub fn open_at(&mut self, key: &str, x: f32, y: f32) {
        self.open = Some((key.to_owned(), Some((x, y))));
        self.query = rune::TextEdit::default();
    }

    /// A trigger's press: opens `key`, or closes it when it is the one open.
    pub fn toggle(&mut self, key: &str) {
        if self.is_open(key) { self.close() } else { self.open(key) }
    }

    pub fn close(&mut self) {
        self.open = None;
    }

    /// The window's focus changed: losing it closes the open surface.
    pub fn window_focus(&mut self, focused: bool) {
        if !focused {
            self.close();
        }
    }
}

/// A transient surface as its view sees it: its key, its accessible name and whether it is open.
#[derive(Clone, Copy, Debug)]
pub struct Spot<'a> {
    pub key: &'a str,
    pub label: &'a str,
    pub open: bool,
}

impl<'a> Spot<'a> {
    /// The surface `key` in `surfaces`.
    pub fn of(surfaces: &Surfaces, key: &'a str, label: &'a str) -> Spot<'a> {
        Spot { key, label, open: surfaces.is_open(key) }
    }
}

/// The overlay layer of a frame: what [`mount`] draws above the window.
pub type Layer = Vec<El>;

/// `base` with the frame's overlays above it, closing the open surface when the window loses focus.
pub fn mount<S: 'static>(base: El, layer: Layer, access: Access<S>) -> El {
    rune_kit::root(base, layer).on_window_focus(move |s: &mut S, focused: bool, _: &mut Tx| access(s).window_focus(focused))
}

/// rune-kit's tokens for menus, the select's list and hover cards: `surface` at `rounded-card`, 6 padding,
/// `shadow-raised`, 32-high rows at `rounded-inline` with the `hover-2` highlight, 13 medium labels, `ink-3`
/// shortcuts and section labels, a 14px tick for checked rows.
pub fn overlay_kit(look: Look) -> Kit {
    let t = look.t;
    let mut k = kit(look);
    k.c.layer_01 = t.surface;
    k.c.hover = t.hover2;
    k.c.text_base = t.ink;
    k.c.text_faint = t.ink3;
    k.c.icon_base = t.ink2;
    k.c.border_muted = t.line;
    k.c.danger.fg = t.red_ink;
    k.ty.ui_compact = look.ui(TEXT_13);
    k.ty.small = look.ui(weight(TEXT_12, MEDIUM));
    k.ty.small_medium = look.ui(TEXT_11);
    k.radius.md = RADIUS_CARD;
    k.radius.lg = RADIUS_CARD;
    k.glyph.check_small = &icons::TICK_02;
    k.glyph.caret_right = &icons::ARROW_RIGHT_01;
    k.elevation.floating = painted(shadow_raised(t));
    k.motion.overlay = spring(SWAP, look.ap.motion);
    k.popover_escape = true;
    k.metrics.popup_row = Some(PopupRowMetrics { height: 32.0, radius: RADIUS_INLINE });
    k.metrics.menu = Some(MenuMetrics { padding: 6.0, separator_above: 4.0, separator_below: 4.0, ..MenuMetrics::kit(&k) });
    k.metrics.popover = Some(PopoverMetrics { min_width: MENU_MIN_WIDTH, max_width: 320.0 });
    k
}

/// A menu's narrowest width.
pub const MENU_MIN_WIDTH: f32 = 192.0;
/// The tallest a menu or popover grows before it scrolls.
pub const MENU_MAX_HEIGHT: f32 = 420.0;

/// DESIGN.md's popover surface: `surface` at `rounded-card` with 6 padding and `shadow-raised`.
pub fn raised(look: Look, content: El) -> El {
    let t = look.t;
    with_shadows(content.fill(t.surface).radius(RADIUS_CARD).padding(6.0), shadow_raised(t))
}

/// DESIGN.md's tooltip: `ink` at `rounded-chip`, 8 by 4, 12 medium `on-ink`, `shadow-overlay`, after 400ms, at
/// most 280 wide.
pub fn help_look(look: Look) -> HelpLook {
    let t = look.t;
    HelpLook::system(look.dark())
        .fill(t.ink)
        .ink(t.on_ink)
        .radius(RADIUS_CHIP)
        .padding(8.0, 4.0)
        .font(look.ui(TEXT_12))
        .max_width(Some(280.0))
        .delay(0.4)
        .shadows(painted(shadow_overlay(t)))
}

/// Sets this frame's tooltip look, focus ring and motion speed.
pub fn install<S>(cx: &mut Cx<S>, look: Look) {
    cx.help_look(help_look(look));
    cx.focus_ring(2.0, 2.0, look.t.accent);
    crate::ui::motion::install(cx, look.ap);
}
