//! DESIGN.md "Chips and badges": the `Chip` in its four uses, the neutral badge, the PR state pill and the glass
//! status pill.

use rune::{Color, El, Icon, Tx, row, text};

use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::elevation::{shadow_btn, with_shadows};
use crate::theme::metrics::{CONTROL_SM, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, SEMIBOLD, TEXT_10, TEXT_11, TEXT_12, weight};
use crate::ui::button::{Bind, enable, press};
use crate::ui::motion::PRESS_SCALE;

/// What a chip is for.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum ChipKind {
    /// A composer trigger (Run on, Isolation, model, permission): transparent `ink-2`, `hover-2` while open.
    #[default]
    Trigger,
    /// A value on `field`.
    Field,
    /// A filter: a surface with `shadow-btn`, an ink fill with a semibold `on-ink` label when checked.
    Filter,
    /// Not a control: a value shown as a chip.
    Static,
}

/// The desktop `Chip`.
pub struct Chip {
    key: String,
    label: String,
    kind: ChipKind,
    icon: Option<&'static Icon>,
    chevron: bool,
    open: bool,
    checked: bool,
    disabled: bool,
    bind: Option<Bind>,
}

impl Chip {
    pub fn new(key: impl Into<String>, label: impl Into<String>) -> Chip {
        Chip {
            key: key.into(),
            label: label.into(),
            kind: ChipKind::Trigger,
            icon: None,
            chevron: false,
            open: false,
            checked: false,
            disabled: false,
            bind: None,
        }
    }

    pub fn kind(mut self, kind: ChipKind) -> Self {
        self.kind = kind;
        self
    }

    pub fn icon(mut self, icon: &'static Icon) -> Self {
        self.icon = Some(icon);
        self
    }

    /// A trailing chevron: the chip opens a menu, open or not.
    pub fn menu(mut self, open: bool) -> Self {
        self.chevron = true;
        self.open = open;
        self
    }

    /// A filter chip's state.
    pub fn checked(mut self, checked: bool) -> Self {
        self.checked = checked;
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
        let checked = self.kind == ChipKind::Filter && self.checked;
        let ink = match self.kind {
            ChipKind::Trigger | ChipKind::Static => t.ink2,
            ChipKind::Field => t.ink,
            ChipKind::Filter if checked => t.on_ink,
            ChipKind::Filter => t.ink,
        };
        let font = look.ui(weight(TEXT_12, if checked { SEMIBOLD } else { MEDIUM }));
        let mut e = row()
            .key(self.key)
            .h(CONTROL_SM)
            .pl(10.0)
            .pr(if self.chevron { 8.0 } else { 10.0 })
            .gap(6.0)
            .center_y()
            .radius(CONTROL_SM / 2.0)
            .no_window_drag()
            .children(self.icon.map(|icon| icons::glyph(icon, IconSize::S14, ink)))
            .child(text(self.label.clone()).font(font).color(ink).nowrap())
            .children(self.chevron.then(|| icons::glyph(&icons::ARROW_DOWN_01, IconSize::S12, t.ink3)));
        e = match self.kind {
            ChipKind::Trigger if self.open => e.fill(t.hover2),
            ChipKind::Trigger => e.hover(t.hover).press(t.hover2),
            ChipKind::Field => e.fill(t.field).hover(t.hover).press(t.hover2),
            ChipKind::Filter if checked => e.fill(t.ink).hover_fill(t.ink.alpha(t.ink.a * 0.9)),
            ChipKind::Filter => with_shadows(e.fill(t.surface).hover(t.hover).press(t.hover2), shadow_btn(t)),
            ChipKind::Static => e.fill(t.field),
        };
        if self.kind == ChipKind::Static {
            return e.label(self.label);
        }
        e = e.role("button").label(self.label).press_scale(PRESS_SCALE);
        if self.chevron {
            e = e.expanded(self.open).has_popup(rune::HasPopup::Menu);
        }
        if self.kind == ChipKind::Filter {
            e = e.checked(self.checked);
        }
        enable(e, self.disabled, self.bind)
    }
}

/// A neutral badge (Recommended, New): `field` with an `ink-2` label, the one place 10px text appears.
pub fn badge(look: Look, label: &str) -> El {
    let t = look.t;
    row()
        .h(16.0)
        .px(6.0)
        .center()
        .radius(RADIUS_INLINE)
        .fill(t.field)
        .label(label)
        .child(text(label).font(look.ui(TEXT_10)).color(t.ink2).nowrap())
}

/// A pull request's state, as its pill shows it. An open PR shows none.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PrState {
    Merged,
    Closed,
    Draft,
}

impl PrState {
    pub const ALL: [PrState; 3] = [PrState::Merged, PrState::Closed, PrState::Draft];

    pub fn label(self) -> &'static str {
        match self {
            PrState::Merged => "Merged",
            PrState::Closed => "Closed",
            PrState::Draft => "Draft",
        }
    }

    fn icon(self) -> &'static Icon {
        match self {
            PrState::Merged => &icons::GIT_MERGE,
            PrState::Closed => &icons::GIT_PULL_REQUEST_CLOSED,
            PrState::Draft => &icons::GIT_PULL_REQUEST_DRAFT,
        }
    }
}

/// `pullRequestStatePill`: a tint with its label in the `-ink` shade; Draft is neutral.
pub fn pr_state_pill(look: Look, state: PrState) -> El {
    let t = look.t;
    let (fill, ink) = match state {
        PrState::Merged => (t.purple_tint, t.purple_ink),
        PrState::Closed => (t.red_tint, t.red_ink),
        PrState::Draft => (t.hover, t.ink2),
    };
    row()
        .key(format!("pr-state/{}", state.label()))
        .h(20.0)
        .px(8.0)
        .gap(4.0)
        .center_y()
        .radius(10.0)
        .fill(fill)
        .role("status")
        .label(state.label())
        .child(icons::glyph(state.icon(), IconSize::S12, ink))
        .child(text(state.label()).font(look.ui(TEXT_11)).color(ink).nowrap())
}

/// A status pill's tone.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum PillTone {
    #[default]
    Ink,
    Orange,
    Green,
    Red,
}

impl PillTone {
    pub const ALL: [PillTone; 4] = [PillTone::Ink, PillTone::Orange, PillTone::Green, PillTone::Red];
}

/// A pill tone's text, glass tint and ring.
pub fn tone_colors(look: Look, tone: PillTone) -> (Color, Color, Color) {
    let t = look.t;
    match tone {
        PillTone::Ink => (t.ink2, t.surface, t.line),
        PillTone::Orange => (t.orange_ink, t.orange, t.orange.alpha(0.25)),
        PillTone::Green => (t.green_ink, t.green, t.green.alpha(0.25)),
        PillTone::Red => (t.red_ink, t.red, t.red.alpha(0.25)),
    }
}

/// `.status-pill`: the glass behind a pill, tinted 9% by its tone at 68%, ringed in the tone at 25%.
pub fn glass(look: Look, base: El, tone: PillTone) -> El {
    let t = look.t;
    let (_, tint, ring) = tone_colors(look, tone);
    let fill = t.surface.mix(tint, 0.09);
    let (highlight, drop) = if t.is_dark() {
        (Color::WHITE.alpha(0.08), Color::BLACK.alpha(0.24))
    } else {
        (Color::WHITE.alpha(0.55), Color::BLACK.alpha(0.05))
    };
    base.fill(fill)
        .hover(t.hover)
        .box_shadow(rune::Shadow { x: 0.0, y: 0.0, blur: 0.0, spread: 1.0, color: ring, inset: false })
        .box_shadow(rune::Shadow { x: 0.0, y: 1.0, blur: 0.0, spread: 0.0, color: highlight, inset: true })
        .box_shadow(rune::Shadow { x: 0.0, y: 1.0, blur: 2.0, spread: 0.0, color: drop, inset: false })
}

/// `StatusPill`: a glass pill floating over content (the transcript's "Working", "Needs you"): `h-7 gap-1.5 px-2.5
/// text-12 rounded-full`, a 12 px icon, then the label in its tone.
pub fn status_pill(look: Look, key: &str, tone: PillTone, icon: Option<&'static Icon>, label: &str) -> El {
    let (ink, _, _) = tone_colors(look, tone);
    let base = row()
        .key(key)
        .h(CONTROL_SM)
        .px(10.0)
        .gap(6.0)
        .center_y()
        .radius(CONTROL_SM / 2.0)
        .role("status")
        .label(label)
        .children(icon.map(|icon| icons::glyph(icon, IconSize::S12, ink)))
        .child(text(label).font(look.ui(TEXT_12)).color(ink).nowrap());
    glass(look, base, tone)
}

#[cfg(test)]
mod tests {
    use crate::test_support::light_look as look;
    use rune::{Env, Runtime, col};

    use super::*;

    #[derive(Default)]
    struct Filters {
        on: bool,
    }

    fn view(s: &Filters, _: &mut rune::Cx<Filters>) -> El {
        col()
            .gap(4.0)
            .child(
                Chip::new("filter", "Unread")
                    .kind(ChipKind::Filter)
                    .checked(s.on)
                    .on_press(|s: &mut Filters, _| s.on = !s.on)
                    .build(look()),
            )
            .child(Chip::new("model", "Opus").menu(false).build(look()))
            .child(badge(look(), "New"))
            .child(pr_state_pill(look(), PrState::Merged))
            .child(status_pill(look(), "working", PillTone::Orange, None, "Needs you"))
    }

    #[test]
    fn a_filter_chip_toggles_and_says_so() {
        let mut rt = Runtime::new(Filters::default(), view, (300.0, 300.0), Env::new(false, 2.0));
        rt.frame(0.0);
        let (rect, _) = rt.presented("filter").expect("drawn");
        assert_eq!(rect[3], CONTROL_SM);
        let (x, y) = rt.find("filter").expect("drawn");
        rt.pointer_down(x, y);
        rt.pointer_up(x, y);
        rt.frame(0.016);
        assert!(rt.state.on);
        let tree = format!("{:?}", rt.accessibility_tree());
        for name in ["Unread", "Opus", "New", "Merged", "Needs you"] {
            assert!(tree.contains(name), "{name} missing");
        }
    }
}
