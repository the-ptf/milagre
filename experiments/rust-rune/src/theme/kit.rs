//! The bridge to rune-kit: a [`Kit`] whose palette, type, radii and elevation are Milagre's, so kit components
//! (Button, Switch, Select, Menu, Dialog, Tooltip, Toast, TextInput, Markdown, DiffView) draw in Milagre Blue
//! without per-call styling. It starts from [`Kit::neutral`] for the fields Milagre has no token for.

use rune::{Anim, Color, Shadow, Spring, TextStyle};
use rune_kit::kit::{Elevation, Kit, Motion, Palette, Radius, StateColors, Type};

use super::metrics::{RADIUS_CARD, RADIUS_CHIP, RADIUS_CONTROL, RADIUS_INLINE, RADIUS_WINDOW};
use super::typography::{MEDIUM, REGULAR, TEXT_11, TEXT_12, TEXT_13};
use super::{Look, Theme, elevation};

fn state(fg: Color, ink: Color, tint: Color) -> StateColors {
    StateColors { bg: tint, fg: ink, border: fg, icon: fg }
}

fn palette(t: &Theme, base: Palette) -> Palette {
    Palette {
        page: t.page,
        bg_base: t.surface,
        bg_deep: t.page,
        layer_01: t.canvas,
        layer_02: t.field,
        layer_03: t.hover2,
        layer_04: t.line_strong,
        bg_inverse: t.ink,
        bg_contrast: t.ink,
        bg_button_neutral: t.surface,
        bg_icon_button_contrast: t.ink,
        bg_accent: t.accent,
        submit_fg: t.on_accent,
        submit_icon: t.on_accent,
        text_base: t.ink,
        text_muted: t.ink3,
        text_faint: t.ink4,
        text_inverse: t.on_ink,
        text_contrast: t.on_ink,
        text_accent: t.accent_ink,
        icon_base: t.ink2,
        icon_muted: t.ink3,
        icon_faint: t.ink4,
        icon_inverse: t.on_ink,
        icon_contrast: t.on_ink,
        icon_accent: t.accent,
        border_muted: t.line,
        border_base: t.line,
        border_strong: t.line_strong,
        border_focus: t.accent,
        hover: t.hover,
        pressed: t.hover2,
        scrim: t.scrim,
        success: state(t.green, t.green_ink, t.green_tint),
        warning: state(t.orange, t.orange_ink, t.orange_tint),
        danger: state(t.red, t.red_ink, t.red_tint),
        info: state(t.accent, t.accent_ink, t.accent_tint),
        surface_base: t.field,
        surface_weak: t.inset,
        surface_hover: t.hover,
        surface_raised: t.surface,
        surface_raised_base: t.surface,
        surface_raised_hover: t.hover,
        surface_float: t.ink,
        surface_disabled: t.field,
        border_weak: t.line,
        border_hover: t.line_strong,
        border_active: t.accent,
        border_disabled: t.line,
        text_strong: t.ink,
        text_weak: t.ink3,
        text_invert_strong: t.on_ink,
        icon_weaker: t.ink4,
        std_border: t.line,
        std_icon: t.ink3,
        std_icon_invert: t.on_ink,
        std_icon_strong: t.ink,
        std_text: t.ink,
        ..base
    }
}

fn types(look: Look) -> Type {
    let ap = look.ap;
    let at = |style: TextStyle, weight: f32| ap.ui(TextStyle { weight, ..style });
    Type {
        ui: at(TEXT_13, REGULAR),
        ui_medium: at(TEXT_13, MEDIUM),
        ui_compact: at(TEXT_13, REGULAR).lh(16.0),
        small: at(TEXT_11, REGULAR),
        small_medium: at(TEXT_11, MEDIUM),
        body: ap.chat(),
        body_medium: TextStyle { weight: MEDIUM, ..ap.chat() },
        text_small: at(TEXT_13, REGULAR),
        text_small_medium: at(TEXT_13, MEDIUM),
        text_xsmall: at(TEXT_12, REGULAR),
        text_xsmall_medium: at(TEXT_12, MEDIUM),
        mono: ap.code(),
    }
}

fn elevations(t: &Theme, mut e: Elevation) -> Elevation {
    let raised: Vec<Shadow> = elevation::shadow_raised(t);
    e.floating = raised.clone();
    e.overlay = raised.clone();
    e.raised = raised;
    e.button_neutral = elevation::shadow_btn(t);
    e
}

/// rune-kit's tokens in Milagre's look.
pub fn kit(look: Look) -> Kit {
    let t = look.t;
    let base = Kit::neutral(t.is_dark());
    Kit {
        c: palette(t, base.c),
        ty: types(look),
        radius: Radius { xs: RADIUS_INLINE, sm: RADIUS_CHIP, md: RADIUS_CONTROL, lg: RADIUS_CARD, xl: RADIUS_WINDOW },
        elevation: elevations(t, base.elevation.clone()),
        motion: STILL,
        ..base
    }
}

/// Kit controls change, open and fold at once: Milagre keeps motion for work in progress only.
const STILL: Motion = Motion {
    control: Spring::NONE,
    overlay: Spring::NONE,
    disclosure: Spring::NONE,
    hover: Some((Anim::INSTANT, Anim::INSTANT)),
    press: Some((Anim::INSTANT, Anim::INSTANT)),
};
