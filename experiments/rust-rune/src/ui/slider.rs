//! `RangeSlider`: a 32-high `field` track filled with ink at 15% up to the value, a 4px tick per step, and a 4 by
//! 20 ink handle inset 10 from the ends that grows to 1.35 while dragged on the handle spring. Arrow keys step,
//! Home and End go to the ends, and assistive technology reads and sets it as a slider.

use std::rc::Rc;

use rune::{El, Phase, Tx, el, row};

use crate::theme::Look;
use crate::theme::metrics::{CONTROL_MD, RADIUS_CONTROL};
use crate::ui::motion::{HANDLE, spring};

/// The handle's distance from each end of the track.
pub const HANDLE_INSET: f32 = 10.0;
const HANDLE_GROWN: f32 = 1.35;
const MAX_TICKS: f64 = 24.0;

/// A slider's range and where it is.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Range {
    pub value: f64,
    pub min: f64,
    pub max: f64,
    pub step: f64,
}

impl Range {
    /// `value` stepped and clamped into the range.
    pub fn snap(self, value: f64) -> f64 {
        let stepped = if self.step > 0.0 { self.min + ((value - self.min) / self.step).round() * self.step } else { value };
        stepped.clamp(self.min, self.max)
    }

    fn fraction(self) -> f32 {
        if self.max > self.min { ((self.value - self.min) / (self.max - self.min)).clamp(0.0, 1.0) as f32 } else { 0.0 }
    }

    fn at(self, x: f32, width: f32) -> f64 {
        let travel = (width - 2.0 * HANDLE_INSET).max(1.0);
        let f = f64::from(((x - HANDLE_INSET) / travel).clamp(0.0, 1.0));
        self.snap(self.min + f * (self.max - self.min))
    }
}

type Change<S> = Rc<dyn Fn(&mut S, f64, bool, &mut Tx)>;

/// The slider. `on_change` hears each new value and whether a drag holds the handle; `dragging` is the last of
/// those, kept in the state.
pub fn range_slider<S: 'static>(
    look: Look,
    key: &str,
    label: &str,
    range: Range,
    dragging: bool,
    width: f32,
    on_change: impl Fn(&mut S, f64, bool, &mut Tx) + 'static,
) -> El {
    let t = look.t;
    let change: Change<S> = Rc::new(on_change);
    let travel = width - 2.0 * HANDLE_INSET;
    let x = HANDLE_INSET + travel * range.fraction();
    let mut track = el()
        .key(key)
        .role("slider")
        .label(label)
        .size(width, CONTROL_MD)
        .radius(RADIUS_CONTROL)
        .fill(t.field)
        .focusable(true)
        .no_window_drag()
        .range_value(range.value, range.min, range.max)
        .child(
            el().key(format!("{key}/fill"))
                .absolute(0.0, 0.0)
                .size(x, CONTROL_MD)
                .radius(RADIUS_CONTROL)
                .fill(t.ink.alpha(0.15))
                .a11y_hidden(),
        );
    if range.step > 0.0 {
        track = track.range_step(range.step);
        let steps = ((range.max - range.min) / range.step).round();
        if (1.0..=MAX_TICKS).contains(&steps) {
            let n = steps as usize;
            let ticks = (0..=n).fold(row().absolute(0.0, 0.0).size(width, CONTROL_MD).a11y_hidden(), |r, i| {
                let tx = HANDLE_INSET + travel * i as f32 / n as f32 - 2.0;
                r.child(el().absolute(tx, CONTROL_MD / 2.0 - 2.0).size(4.0, 4.0).radius(2.0).fill(t.ink.alpha(0.25)))
            });
            track = track.child(ticks);
        }
    }
    let handle = el()
        .key(format!("{key}/handle"))
        .absolute(x - 2.0, (CONTROL_MD - 20.0) / 2.0)
        .size(4.0, 20.0)
        .radius(2.0)
        .fill(t.ink)
        .scale(if dragging { HANDLE_GROWN } else { 1.0 })
        .motion(spring(HANDLE, look.ap.motion))
        .a11y_hidden();
    let (drag, step, limit, set) = (change.clone(), change.clone(), change.clone(), change);
    track
        .child(handle)
        .on_drag(move |s: &mut S, d: &mut rune::Drag, tx: &mut Tx| {
            let held = d.phase != Phase::Up && !d.cancelled();
            drag(s, range.at(d.x, d.w), held, tx);
        })
        .on_step(move |s: &mut S, by: i32, tx: &mut Tx| {
            step(s, range.snap(range.value + f64::from(by) * range.step.max(f64::EPSILON)), false, tx)
        })
        .on_step_limit(move |s: &mut S, end: bool, tx: &mut Tx| limit(s, if end { range.max } else { range.min }, false, tx))
        .on_set_value(move |s: &mut S, value: f64, tx: &mut Tx| set(s, range.snap(value), false, tx))
}

#[cfg(test)]
mod tests {
    use rune::{Env, Key, KeyEvent, Mods, Runtime, col};

    use super::*;
    use crate::theme::{Appearance, ColorMode};

    fn look() -> Look {
        Look::new(Appearance { mode: ColorMode::Dark, ..Appearance::default() }, true)
    }

    #[derive(Default)]
    struct Size {
        value: f64,
        dragging: bool,
    }

    fn view(s: &Size, _: &mut rune::Cx<Size>) -> El {
        let range = Range { value: s.value, min: 0.0, max: 10.0, step: 1.0 };
        col().padding(20.0).child(range_slider(look(), "size", "Chat text size", range, s.dragging, 220.0, |s: &mut Size, v, held, _| {
            s.value = v;
            s.dragging = held;
        }))
    }

    #[test]
    fn dragging_and_keys_move_the_value() {
        let mut rt = Runtime::new(Size::default(), view, (300.0, 100.0), Env::new(true, 2.0));
        rt.frame(0.0);
        let ([x, y, w, h], _) = rt.presented("size").expect("drawn");
        assert_eq!(h, CONTROL_MD);
        let cy = y + h / 2.0;
        rt.pointer_down(x + HANDLE_INSET, cy);
        rt.pointer_move(x + w - HANDLE_INSET, cy);
        rt.frame(0.016);
        assert_eq!(rt.state.value, 10.0);
        assert!(rt.state.dragging);
        rt.pointer_up(x + w - HANDLE_INSET, cy);
        rt.frame(0.016);
        assert!(!rt.state.dragging);
        rt.key(KeyEvent { key: Key::Left, mods: Mods::default() });
        rt.frame(0.016);
        assert_eq!(rt.state.value, 9.0);
        rt.key(KeyEvent { key: Key::Home, mods: Mods::default() });
        rt.frame(0.016);
        assert_eq!(rt.state.value, 0.0);
    }

    #[test]
    fn values_snap_to_steps() {
        let r = Range { value: 0.0, min: 0.0, max: 1.0, step: 0.25 };
        assert_eq!(r.snap(0.3), 0.25);
        assert_eq!(r.snap(2.0), 1.0);
        assert_eq!(r.at(HANDLE_INSET, 100.0), 0.0);
    }
}
