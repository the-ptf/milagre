//! DESIGN.md "Buttons": `Button` in seven variants at 24, 28 and 32, and `IconButton` at 20, 24, 28 and 32 with
//! its pressed and armed states. Both take their press handler through the builder so a disabled control never
//! gets one.

use rune::{Color, El, Icon, Tx, row, text};

use crate::icons::{self, IconSize};
use crate::theme::elevation::{shadow_btn, with_shadows};
use crate::theme::metrics::{CONTROL_MD, CONTROL_SM, CONTROL_XS, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, TEXT_12, TEXT_13, weight};
use crate::theme::{Look, Theme};
use crate::ui::motion::PRESS_SCALE;

/// A control's press handler, attached when the control is built and enabled.
pub type Bind = Box<dyn FnOnce(El) -> El>;

/// `f` as a press handler.
pub fn press<S: 'static>(f: impl Fn(&mut S, &mut Tx) + 'static) -> Bind {
    Box::new(move |e: El| e.on_press_tx(f))
}

/// DESIGN.md's opacity for a disabled control.
pub const DISABLED_OPACITY: f32 = 0.4;

/// A disabled control floating over content, dimmed over an opaque backing of the page so what scrolls under it
/// stays hidden (main dims it over a blur).
pub fn dimmed_floating(t: &Theme, e: El, radius: f32) -> El {
    rune::el().shrink().radius(radius).fill(t.page).child(e.disabled(true).opacity(DISABLED_OPACITY))
}

/// Attaches `bind` to `e` and makes it a Tab stop, or dims and disables it.
pub fn enable(e: El, disabled: bool, bind: Option<Bind>) -> El {
    match (disabled, bind) {
        (true, _) => e.disabled(true).opacity(DISABLED_OPACITY),
        (false, Some(bind)) => bind(e.focusable(true)),
        (false, None) => e,
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Variant {
    /// The ink fill with an `on-ink` label: one per surface.
    #[default]
    Primary,
    /// A surface with `shadow-btn`.
    Secondary,
    Ghost,
    /// `ink-2`, ink under the pointer.
    Quiet,
    /// `accent-ink` text: an inline action.
    Link,
    /// A `red-ink` fill: the confirm of a destructive action.
    Danger,
    /// `red-ink` text on a `red-tint` hover: the first step of a destructive action.
    DangerGhost,
}

impl Variant {
    pub const ALL: [Variant; 7] =
        [Variant::Primary, Variant::Secondary, Variant::Ghost, Variant::Quiet, Variant::Link, Variant::Danger, Variant::DangerGhost];

    pub fn name(self) -> &'static str {
        match self {
            Variant::Primary => "Primary",
            Variant::Secondary => "Secondary",
            Variant::Ghost => "Ghost",
            Variant::Quiet => "Quiet",
            Variant::Link => "Link",
            Variant::Danger => "Danger",
            Variant::DangerGhost => "Danger ghost",
        }
    }

    fn filled(self) -> bool {
        matches!(self, Variant::Primary | Variant::Danger)
    }
}

/// A button height: 24 inline, 28 in compact rows and chips, 32 by default.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Size {
    Xs,
    Sm,
    #[default]
    Md,
}

impl Size {
    pub const ALL: [Size; 3] = [Size::Xs, Size::Sm, Size::Md];

    pub fn height(self) -> f32 {
        match self {
            Size::Xs => CONTROL_XS,
            Size::Sm => CONTROL_SM,
            Size::Md => CONTROL_MD,
        }
    }

    fn padding(self) -> f32 {
        match self {
            Size::Xs => 8.0,
            Size::Sm => 10.0,
            Size::Md => 12.0,
        }
    }

    fn text(self) -> rune::TextStyle {
        weight(if self == Size::Md { TEXT_13 } else { TEXT_12 }, MEDIUM)
    }
}

/// The desktop `Button`.
pub struct Button {
    key: String,
    label: String,
    variant: Variant,
    size: Size,
    icon: Option<&'static Icon>,
    disabled: bool,
    busy: bool,
    bind: Option<Bind>,
}

impl Button {
    pub fn new(key: impl Into<String>, label: impl Into<String>) -> Button {
        Button {
            key: key.into(),
            label: label.into(),
            variant: Variant::Primary,
            size: Size::Md,
            icon: None,
            disabled: false,
            busy: false,
            bind: None,
        }
    }

    /// A `SpinnerRing` before the label while its work runs.
    pub fn busy(mut self, busy: bool) -> Self {
        self.busy = busy;
        self
    }

    pub fn variant(mut self, variant: Variant) -> Self {
        self.variant = variant;
        self
    }

    pub fn size(mut self, size: Size) -> Self {
        self.size = size;
        self
    }

    /// A 14px glyph before the label.
    pub fn icon(mut self, icon: &'static Icon) -> Self {
        self.icon = Some(icon);
        self
    }

    pub fn disabled(mut self, disabled: bool) -> Self {
        self.disabled = disabled;
        self
    }

    pub fn on_press<S: 'static>(mut self, f: impl Fn(&mut S, &mut Tx) + 'static) -> Self {
        self.bind = Some(press(f));
        self
    }

    pub fn build(self, look: Look) -> El {
        let t = look.t;
        let (fill, ink) = colors(t, self.variant);
        let mut e = row()
            .key(self.key)
            .h(self.size.height())
            .px(self.size.padding())
            .gap(6.0)
            .center()
            .radius(RADIUS_CONTROL)
            .no_window_drag()
            .role(if self.variant == Variant::Link { "link" } else { "button" })
            .label(self.label.clone())
            .children(self.busy.then(|| super::spinner(t, 12.0)))
            .children(self.icon.map(|icon| icons::glyph(icon, IconSize::S14, ink)))
            .child(text(self.label).font(look.ui(self.size.text())).color(ink).nowrap());
        if let Some(fill) = fill {
            e = e.fill(fill);
        }
        e = match self.variant {
            Variant::Primary => e.hover_fill(t.ink.alpha(t.ink.a * 0.9)),
            Variant::Danger => e.hover_fill(t.red_ink.alpha(t.red_ink.a * 0.9)),
            Variant::Secondary | Variant::Ghost => e.hover(t.hover).press(t.hover2),
            Variant::Quiet => e.hover(t.hover).press(t.hover2),
            Variant::Link => e,
            Variant::DangerGhost => e.hover(t.red_tint).press(t.red_tint),
        };
        if self.variant == Variant::Secondary {
            e = with_shadows(e, shadow_btn(t));
        }
        if self.variant.filled() {
            e = e.press_scale(PRESS_SCALE);
        }
        enable(e, self.disabled, self.bind)
    }
}

fn colors(t: &Theme, variant: Variant) -> (Option<Color>, Color) {
    match variant {
        Variant::Primary => (Some(t.ink), t.on_ink),
        Variant::Secondary => (Some(t.surface), t.ink),
        Variant::Ghost => (None, t.ink),
        Variant::Quiet => (None, t.ink2),
        Variant::Link => (None, t.accent_ink),
        Variant::Danger => (Some(t.red_ink), t.on_red),
        Variant::DangerGhost => (None, t.red_ink),
    }
}

/// An `IconButton` side: 20 reaches a 24 hit area, 24 inline, 28 in rows and the top bar, 32 in the footer.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum IconSide {
    S20,
    S24,
    #[default]
    S28,
    S32,
}

impl IconSide {
    pub const ALL: [IconSide; 4] = [IconSide::S20, IconSide::S24, IconSide::S28, IconSide::S32];

    pub fn side(self) -> f32 {
        match self {
            IconSide::S20 => 20.0,
            IconSide::S24 => CONTROL_XS,
            IconSide::S28 => CONTROL_SM,
            IconSide::S32 => CONTROL_MD,
        }
    }

    fn glyph(self) -> IconSize {
        match self {
            IconSide::S20 => IconSize::S12,
            IconSide::S24 => IconSize::S14,
            IconSide::S28 | IconSide::S32 => IconSize::S16,
        }
    }
}

/// An icon button's resting state.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Toggle {
    /// A plain button.
    #[default]
    Off,
    /// A pressed toggle or an open menu's trigger: `hover-2` with an ink glyph.
    On,
    /// An armed mode that changes what a click does (comment mode): `accent-tint` with `accent-ink`.
    Armed,
}

/// The desktop `IconButton`: `label` names it and is its tooltip unless [`IconButton::tooltip`] says otherwise. Its
/// glyph turns `ink` under the pointer, as `hover:text-ink` does.
pub struct IconButton {
    key: String,
    icon: &'static Icon,
    label: String,
    tooltip: Option<String>,
    shortcut: Option<String>,
    size: IconSide,
    toggle: Option<Toggle>,
    expanded: Option<bool>,
    inked: bool,
    disabled: bool,
    bind: Option<Bind>,
}

impl IconButton {
    pub fn new(key: impl Into<String>, icon: &'static Icon, label: impl Into<String>) -> IconButton {
        IconButton {
            key: key.into(),
            icon,
            label: label.into(),
            tooltip: None,
            shortcut: None,
            size: IconSide::S28,
            toggle: None,
            expanded: None,
            inked: false,
            disabled: false,
            bind: None,
        }
    }

    pub fn size(mut self, size: IconSide) -> Self {
        self.size = size;
        self
    }

    /// The tooltip, when it reads differently from the accessible label ("Show Details" on "Toggle details panel").
    pub fn tooltip(mut self, text: impl Into<String>) -> Self {
        self.tooltip = Some(text.into());
        self
    }

    /// The key hint after the tooltip ("⌘B"), as `Tooltip`'s `shortcut` draws it.
    pub fn shortcut(mut self, keys: Option<String>) -> Self {
        self.shortcut = keys;
        self
    }

    /// Makes it a toggle button (`aria-pressed`) in `state`.
    pub fn toggle(mut self, state: Toggle) -> Self {
        self.toggle = Some(state);
        self
    }

    /// Makes it a menu or popover trigger, open or not.
    pub fn expanded(mut self, open: bool) -> Self {
        self.expanded = Some(open);
        self
    }

    /// Draws the glyph in `ink` at rest, for a trigger whose menu is changing what shows (Filters while one hides
    /// something: `text-ink` without the open state's fill).
    pub fn inked(mut self, inked: bool) -> Self {
        self.inked = inked;
        self
    }

    pub fn disabled(mut self, disabled: bool) -> Self {
        self.disabled = disabled;
        self
    }

    pub fn on_press<S: 'static>(mut self, f: impl Fn(&mut S, &mut Tx) + 'static) -> Self {
        self.bind = Some(press(f));
        self
    }

    pub fn build(self, look: Look) -> El {
        let t = look.t;
        let state = match (self.toggle, self.expanded) {
            (Some(state), _) => state,
            (None, Some(true)) => Toggle::On,
            _ => Toggle::Off,
        };
        let (fill, ink) = match state {
            Toggle::Off => (None, if self.inked { t.ink } else { t.ink3 }),
            Toggle::On => (Some(t.hover2), t.ink),
            Toggle::Armed => (Some(t.accent_tint), t.accent_ink),
        };
        let side = self.size.side();
        let mut e = row()
            .key(self.key)
            .size(side, side)
            .center()
            .radius(RADIUS_CONTROL)
            .hover(t.hover)
            .press(t.hover2)
            .press_scale(PRESS_SCALE)
            .no_window_drag()
            .hover_group_pointer()
            .role("button")
            .label(self.label.clone())
            .help(self.tooltip.unwrap_or(self.label))
            .child(icons::glyph(self.icon, self.size.glyph(), ink).group_color(t.ink));
        if let Some(keys) = self.shortcut {
            e = e.help_keys([keys]);
        }
        if let Some(fill) = fill {
            e = e.fill(fill);
        }
        if let Some(state) = self.toggle {
            e = e.checked(state != Toggle::Off);
        }
        if let Some(open) = self.expanded {
            e = e.expanded(open);
        }
        enable(e, self.disabled, self.bind)
    }
}

#[cfg(test)]
mod tests {
    use crate::test_support::dark_look as look;
    use rune::{Env, Runtime, col};

    use super::*;

    #[derive(Default)]
    struct Hits {
        pressed: u32,
    }

    fn view(_: &Hits, _: &mut rune::Cx<Hits>) -> El {
        let mut c = col().gap(4.0);
        for size in Size::ALL {
            c = c.child(
                Button::new(format!("b{}", size.height()), "Send").size(size).on_press(|s: &mut Hits, _| s.pressed += 1).build(look()),
            );
        }
        c.child(Button::new("off", "Off").disabled(true).on_press(|s: &mut Hits, _| s.pressed += 100).build(look()))
            .child(IconButton::new("pin", &icons::PIN, "Pin").toggle(Toggle::On).on_press(|s: &mut Hits, _| s.pressed += 1).build(look()))
            .child(IconButton::new("more", &icons::MORE_HORIZONTAL, "More").size(IconSide::S20).expanded(false).build(look()))
    }

    fn runtime() -> Runtime<Hits> {
        let mut rt = Runtime::new(Hits::default(), view, (400.0, 400.0), Env::new(true, 2.0));
        rt.frame(0.0);
        rt
    }

    fn click(rt: &mut Runtime<Hits>, key: &str) {
        let (x, y) = rt.find(key).unwrap_or_else(|| panic!("{key} drawn"));
        rt.pointer_down(x, y);
        rt.pointer_up(x, y);
        rt.frame(0.016);
    }

    #[test]
    fn buttons_are_24_28_and_32_high() {
        let rt = runtime();
        for size in Size::ALL {
            let (rect, _) = rt.presented(&format!("b{}", size.height())).expect("drawn");
            assert_eq!(rect[3], size.height());
        }
        let (rect, _) = rt.presented("more").expect("drawn");
        assert_eq!([rect[2], rect[3]], [20.0, 20.0]);
    }

    #[test]
    fn a_disabled_button_does_nothing() {
        let mut rt = runtime();
        click(&mut rt, "b32");
        click(&mut rt, "off");
        assert_eq!(rt.state.pressed, 1);
        click(&mut rt, "pin");
        assert_eq!(rt.state.pressed, 2);
    }

    #[test]
    fn buttons_name_themselves() {
        let rt = runtime();
        let tree = format!("{:?}", rt.accessibility_tree());
        for name in ["Send", "Off", "Pin", "More"] {
            assert!(tree.contains(name), "{name} missing from {tree}");
        }
        assert!(tree.contains("Toggled") || tree.contains("toggled"), "{tree}");
    }
}
