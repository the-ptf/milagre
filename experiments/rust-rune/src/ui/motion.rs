//! DESIGN.md "Motion": the three durations, the two easings, the press scale and the named springs of
//! `@milagre/shared/motion`, all moved by Settings › Appearance › Animations ([`MotionSpeed`]).
//!
//! [`install`] sets the speed for the whole window once per frame: Fast runs the animation clock 1 / 0.6 times
//! as fast, Off turns on Reduce Motion. Views that build a spring or a curve themselves call [`spring`] or
//! [`curve`] with the speed so a value read outside the window clock (a timer, a test) agrees.

use rune::{Curve, Cx, Easing, Spring};

use crate::theme::{Appearance, MotionSpeed};

/// `--duration-fast`: hover colours, a press.
pub const FAST: f32 = 0.12;
/// `--duration-base`: a popover or menu opening, a row's highlight.
pub const BASE: f32 = 0.18;
/// `--duration-slow`: a panel or dialog arriving.
pub const SLOW: f32 = 0.28;

/// `--ease-enter`: something arriving.
pub const EASE_ENTER: Easing = Easing::cubic(0.23, 1.0, 0.32, 1.0);
/// `--ease-slide`: something travelling across the window.
pub const EASE_SLIDE: Easing = Easing::cubic(0.32, 0.72, 0.0, 1.0);

/// `active:scale-[0.97]` on buttons and tiles.
pub const PRESS_SCALE: f32 = 0.97;

/// A spring by its physics, as the desktop's `{ stiffness, damping, mass }` objects.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Physics {
    pub stiffness: f32,
    pub damping: f32,
    pub mass: f32,
}

/// `LAYOUT_SPRING`: rows and panels moving to a new place.
pub const LAYOUT: Physics = Physics { stiffness: 360.0, damping: 32.0, mass: 0.6 };
/// `SWAP_SPRING`: one thing replacing another in place.
pub const SWAP: Physics = Physics { stiffness: 460.0, damping: 30.0, mass: 0.55 };
/// `GLIDE_SPRING`: a highlight sliding between siblings (tabs, segments).
pub const GLIDE: Physics = Physics { stiffness: 400.0, damping: 28.0, mass: 0.5 };
/// The range slider's handle growing under the pointer.
pub const HANDLE: Physics = Physics { stiffness: 500.0, damping: 14.0, mass: 0.7 };

/// `physics` at `speed`: `scaledSpring`, stiffness over s² and damping over s, so the motion takes s times as
/// long. Off is [`Spring::NONE`].
pub fn spring(physics: Physics, speed: MotionSpeed) -> Spring {
    let s = speed.scale();
    if s <= 0.0 {
        return Spring::NONE;
    }
    Spring::from_stiffness_damping(physics.stiffness / (s * s), physics.damping / s, physics.mass)
}

/// A tween of `duration` seconds on `easing` at `speed`; Off lasts no time.
pub fn curve(duration: f32, easing: Easing, speed: MotionSpeed) -> Curve {
    Curve::tween((duration * speed.scale()).max(1e-6), easing)
}

/// Applies the Appearance's motion speed to this frame.
pub fn install<S>(cx: &mut Cx<S>, ap: Appearance) {
    match ap.motion {
        MotionSpeed::Normal => {}
        MotionSpeed::Fast => cx.time_scale(1.0 / MotionSpeed::Fast.scale()),
        MotionSpeed::Off => cx.reduced_motion(true),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fast_springs_take_six_tenths_as_long() {
        let normal = spring(LAYOUT, MotionSpeed::Normal);
        let fast = spring(LAYOUT, MotionSpeed::Fast);
        assert!((fast.duration / normal.duration - 0.6).abs() < 1e-3, "{normal:?} {fast:?}");
        assert!((fast.bounce - normal.bounce).abs() < 1e-4);
    }

    #[test]
    fn off_is_instant() {
        assert_eq!(spring(SWAP, MotionSpeed::Off), Spring::NONE);
        assert!(curve(SLOW, EASE_ENTER, MotionSpeed::Off).logical_duration() < 1e-5);
    }

    #[test]
    fn only_the_handle_overshoots() {
        assert!(spring(HANDLE, MotionSpeed::Normal).bounce > 0.0);
        assert!(spring(LAYOUT, MotionSpeed::Normal).bounce <= 0.0, "layout settles without overshoot");
    }
}
