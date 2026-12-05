//! The choice controls DESIGN.md allows instead of switches: tabs, the segmented control, the checkbox and the
//! radio group. Tabs, segments and radios are one Tab stop each; the arrow keys move the choice and select it.

use std::rc::Rc;

use rune::{El, Icon, Tx, col, el, row, text};

use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::elevation::{shadow_btn, with_shadows};
use crate::theme::metrics::{CONTROL_SM, CONTROL_XS, RADIUS_CHIP, RADIUS_CONTROL, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, TEXT_12, TEXT_13, UI_TABULAR, weight};
use crate::ui::button::{Bind, enable, press};
use crate::ui::motion::Press;

type Select<S> = Rc<dyn Fn(&mut S, usize, &mut Tx)>;

fn chooser<S: 'static>(e: El, on_select: &Select<S>, index: usize, selected: bool) -> El {
    let pressed = on_select.clone();
    let focused = on_select.clone();
    e.focusable(true)
        .focus_selected(selected)
        .checked(selected)
        .on_press_tx(move |s: &mut S, tx: &mut Tx| pressed(s, index, tx))
        .on_focus_change(move |s: &mut S, focus: bool, tx: &mut Tx| {
            if focus && !selected {
                focused(s, index, tx);
            }
        })
}

/// One tab: its key, label and optional 14px glyph.
pub struct Tab<'a> {
    pub key: &'a str,
    pub label: &'a str,
    pub icon: Option<&'static Icon>,
}

/// `Tabs`: 28 high, `rounded-control`, the active one `hover-2` with ink, the rest `ink-2` that hover.
pub fn tabs<S: 'static>(
    look: Look,
    key: &str,
    label: &str,
    items: &[Tab],
    selected: usize,
    on_select: impl Fn(&mut S, usize, &mut Tx) + 'static,
) -> El {
    let t = look.t;
    let on_select: Select<S> = Rc::new(on_select);
    let mut list = row().key(key).role("tablist").label(label).focus_group().gap(2.0).center_y();
    for (i, item) in items.iter().enumerate() {
        let active = i == selected;
        let ink = if active { t.ink } else { t.ink2 };
        let mut tab = row()
            .key(item.key)
            .role("tab")
            .label(item.label)
            .h(CONTROL_SM)
            .px(10.0)
            .gap(6.0)
            .center_y()
            .radius(RADIUS_CONTROL)
            .no_window_drag()
            .children(item.icon.map(|icon| icons::glyph(icon, IconSize::S14, ink)))
            .child(text(item.label).font(look.ui(weight(TEXT_12, MEDIUM))).color(ink).nowrap());
        tab = if active { tab.fill(t.hover2) } else { tab.hover(t.hover).press_now(t.hover2) };
        list = list.child(chooser(tab, &on_select, i, active));
    }
    list
}

/// A segmented control's height.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum SegmentSize {
    /// 24 high, 12 text.
    #[default]
    Small,
    /// 28 high, 13 text.
    Large,
}

/// A segment: its label and the count after it.
#[derive(Clone, Copy, Debug)]
pub struct Segment<'a> {
    pub label: &'a str,
    pub count: Option<usize>,
}

/// `Segmented` with plain labels, as wide as they are.
pub fn segmented<S: 'static>(
    look: Look,
    key: &str,
    label: &str,
    items: &[&str],
    selected: usize,
    size: SegmentSize,
    on_select: impl Fn(&mut S, usize, &mut Tx) + 'static,
) -> El {
    let options: Vec<Segment> = items.iter().map(|label| Segment { label, count: None }).collect();
    segmented_with(look, key, label, &options, selected, size, false, on_select)
}

/// `Segmented`: a `field` track with 2 padding and 2 gaps; segments `rounded-chip`, medium, `ink-2` that turn ink
/// under the pointer; the chosen one `ink` on [`crate::theme::Theme::segment_on`] with `shadow-btn`; counts in
/// tabular `ink-3` (`ink-2` on the chosen one). `full` stretches the track and shares it out equally.
#[allow(clippy::too_many_arguments)]
pub fn segmented_with<S: 'static>(
    look: Look,
    key: &str,
    label: &str,
    options: &[Segment],
    selected: usize,
    size: SegmentSize,
    full: bool,
    on_select: impl Fn(&mut S, usize, &mut Tx) + 'static,
) -> El {
    let t = look.t;
    let on_select: Select<S> = Rc::new(on_select);
    let (height, font, px) = match size {
        SegmentSize::Small => (CONTROL_XS, TEXT_12, 10.0),
        SegmentSize::Large => (CONTROL_SM, TEXT_13, 12.0),
    };
    let font = look.ui(weight(font, MEDIUM));
    let mut track = row().key(key).role("radiogroup").label(label).focus_group().padding(2.0).gap(2.0).radius(RADIUS_CONTROL).fill(t.field);
    if full {
        track = track.w_full();
    }
    for (i, option) in options.iter().enumerate() {
        let on = i == selected;
        let mut segment = row()
            .key(format!("{key}/{i}"))
            .role("radio")
            .label(option.label)
            .h(height)
            .px(px)
            .gap(6.0)
            .center()
            .radius(RADIUS_CHIP)
            .no_window_drag()
            .hover_group()
            .child(text(option.label).font(font).color(if on { t.ink } else { t.ink2 }).group_color(t.ink).nowrap())
            .children(
                option.count.map(|n| text(n.to_string()).font(font.features(UI_TABULAR)).color(if on { t.ink2 } else { t.ink3 }).nowrap()),
            );
        if full {
            segment = segment.w(0.0).grow(1.0);
        }
        if on {
            segment = with_shadows(segment.fill(t.segment_on()), shadow_btn(t));
        }
        track = track.child(chooser(segment, &on_select, i, on));
    }
    track
}

/// A checkbox's state.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Check {
    #[default]
    Off,
    On,
    /// Some of what it controls is on.
    Mixed,
}

impl From<bool> for Check {
    fn from(on: bool) -> Check {
        if on { Check::On } else { Check::Off }
    }
}

/// The 16px box: an `ink-3` border on `surface`, filled ink with an `on-ink` tick when on.
pub fn check_box(look: Look, state: Check, round: bool) -> El {
    let t = look.t;
    let radius = if round { 8.0 } else { RADIUS_INLINE };
    let b = el().size(16.0, 16.0).radius(radius).center().a11y_hidden();
    match (state, round) {
        (Check::Off, _) => b.fill(t.surface).border(1.0, t.ink3),
        (Check::On, true) => b.fill(t.ink).child(el().size(8.0, 8.0).radius(4.0).fill(t.on_ink)),
        (Check::On, false) => b.fill(t.ink).child(icons::glyph(&icons::TICK_02, IconSize::S14, t.on_ink)),
        (Check::Mixed, _) => b.fill(t.ink).child(el().size(8.0, 2.0).radius(1.0).fill(t.on_ink)),
    }
}

/// `Checkbox` with its label beside it; a press anywhere on the row toggles it.
pub struct Checkbox {
    key: String,
    label: String,
    state: Check,
    disabled: bool,
    bind: Option<Bind>,
}

impl Checkbox {
    pub fn new(key: impl Into<String>, label: impl Into<String>, state: Check) -> Checkbox {
        Checkbox { key: key.into(), label: label.into(), state, disabled: false, bind: None }
    }

    pub fn disabled(mut self, disabled: bool) -> Self {
        self.disabled = disabled;
        self
    }

    pub fn on_toggle<S: 'static>(mut self, f: impl Fn(&mut S, &mut Tx) + 'static) -> Self {
        self.bind = Some(press(f));
        self
    }

    pub fn build(self, look: Look) -> El {
        let t = look.t;
        let mut e = row()
            .key(self.key)
            .role("checkbox")
            .label(self.label.clone())
            .focusable(true)
            .gap(8.0)
            .center_y()
            .radius(RADIUS_INLINE)
            .no_window_drag()
            .child(check_box(look, self.state, false))
            .child(text(self.label).font(look.ui(TEXT_13)).color(t.ink).nowrap());
        e = match self.state {
            Check::Mixed => e.checked_mixed(),
            state => e.checked(state == Check::On),
        };
        enable(e, self.disabled, self.bind)
    }
}

/// A radio group: one choice out of a few, as round checkboxes, one under another.
pub fn radio_group<S: 'static>(
    look: Look,
    key: &str,
    label: &str,
    items: &[&str],
    selected: usize,
    on_select: impl Fn(&mut S, usize, &mut Tx) + 'static,
) -> El {
    radios(look, col().gap(8.0), key, label, items, selected, on_select)
}

/// [`radio_group`] with `orientation="horizontal"`: the choices side by side, 16 apart.
pub fn radio_row<S: 'static>(
    look: Look,
    key: &str,
    label: &str,
    items: &[&str],
    selected: usize,
    on_select: impl Fn(&mut S, usize, &mut Tx) + 'static,
) -> El {
    radios(look, row().gap(16.0).center_y(), key, label, items, selected, on_select)
}

fn radios<S: 'static>(
    look: Look,
    group: El,
    key: &str,
    label: &str,
    items: &[&str],
    selected: usize,
    on_select: impl Fn(&mut S, usize, &mut Tx) + 'static,
) -> El {
    let t = look.t;
    let on_select: Select<S> = Rc::new(on_select);
    let mut group = group.key(key).role("radiogroup").label(label).focus_group();
    for (i, item) in items.iter().enumerate() {
        let on = i == selected;
        let radio = row()
            .key(format!("{key}/{i}"))
            .role("radio")
            .label(*item)
            .gap(8.0)
            .center_y()
            .no_window_drag()
            .child(check_box(look, if on { Check::On } else { Check::Off }, true))
            .child(text(*item).font(look.ui(TEXT_13)).color(t.ink).nowrap());
        group = group.child(chooser(radio, &on_select, i, on));
    }
    group
}

#[cfg(test)]
mod tests {
    use crate::test_support::dark_look as look;
    use rune::{Env, Key, KeyEvent, Mods, Runtime};

    use super::*;

    #[derive(Default)]
    struct Picks {
        tab: usize,
        segment: usize,
        radio: usize,
        check: Check,
    }

    const TABS: [Tab<'static>; 3] = [
        Tab { key: "t/details", label: "Details", icon: None },
        Tab { key: "t/pr", label: "PR", icon: None },
        Tab { key: "t/designs", label: "Designs", icon: None },
    ];

    fn view(s: &Picks, _: &mut rune::Cx<Picks>) -> El {
        col()
            .gap(8.0)
            .child(tabs(look(), "tabs", "Panel", &TABS, s.tab, |s: &mut Picks, i, _| s.tab = i))
            .child(segmented(look(), "seg", "Diff", &["Unified", "Split"], s.segment, SegmentSize::Small, |s: &mut Picks, i, _| {
                s.segment = i
            }))
            .child(radio_group(look(), "radio", "Run on", &["This computer", "Studio"], s.radio, |s: &mut Picks, i, _| s.radio = i))
            .child(
                Checkbox::new("check", "Show stats", s.check)
                    .on_toggle(|s: &mut Picks, _| s.check = if s.check == Check::On { Check::Off } else { Check::On })
                    .build(look()),
            )
    }

    fn runtime() -> Runtime<Picks> {
        let mut rt = Runtime::new(Picks::default(), view, (400.0, 300.0), Env::new(true, 2.0));
        rt.frame(0.0);
        rt
    }

    fn click(rt: &mut Runtime<Picks>, key: &str) {
        let (x, y) = rt.find(key).unwrap_or_else(|| panic!("{key} drawn"));
        rt.pointer_down(x, y);
        rt.pointer_up(x, y);
        rt.frame(0.016);
    }

    fn arrow(rt: &mut Runtime<Picks>, key: Key) {
        rt.key(KeyEvent { key, mods: Mods::default() });
        rt.frame(0.016);
    }

    #[test]
    fn pressing_picks() {
        let mut rt = runtime();
        click(&mut rt, "t/designs");
        click(&mut rt, "seg/1");
        click(&mut rt, "radio/1");
        click(&mut rt, "check");
        assert_eq!((rt.state.tab, rt.state.segment, rt.state.radio, rt.state.check), (2, 1, 1, Check::On));
        assert_eq!(rt.presented("t/pr").expect("drawn").0[3], CONTROL_SM);
    }

    #[test]
    fn arrows_move_the_selected_tab() {
        let mut rt = runtime();
        rt.update(|_, tx| tx.focus("t/details", true));
        rt.frame(0.016);
        arrow(&mut rt, Key::Right);
        assert_eq!(rt.state.tab, 1);
        arrow(&mut rt, Key::Right);
        assert_eq!(rt.state.tab, 2);
        arrow(&mut rt, Key::Left);
        assert_eq!(rt.state.tab, 1);
    }

    #[test]
    fn choices_have_roles() {
        let rt = runtime();
        let tree = format!("{:?}", rt.accessibility_tree());
        for role in ["TabList", "Tab", "RadioGroup", "RadioButton", "CheckBox"] {
            assert!(tree.contains(role), "{role} missing from {tree}");
        }
    }
}
