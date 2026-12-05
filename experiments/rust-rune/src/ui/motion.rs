//! DESIGN.md "Motion", as Milagre Rune keeps it: only what shows work in progress moves (spinners, shimmers, the
//! dictation meter, download rings, the splash's waiting star). Panels, Chats, menus, dialogs, folds and hover change
//! in the frame that asks for them, which [`still`] sets once on each window's root and [`Press`] on each pressable.
//!
//! Settings › Appearance › Animations ([`MotionSpeed`]) still paces what moves: [`install`] runs the animation clock
//! 1 / 0.6 times as fast on Fast, and turns on Reduce Motion on Off.

use rune::{Anim, Color, Cx, El, Spring};

use crate::theme::{Appearance, MotionSpeed};

/// `root` with every change inside it landing at once: layout, colours, hover highlights, and what mounts or
/// unmounts. Loops keep running.
pub fn still(root: El) -> El {
    root.instant_changes().motion(Spring::NONE).hover_motion_within(Anim::INSTANT, Anim::INSTANT)
}

/// A press highlight that lands and leaves at once. Rune gives press curves per element only, so [`still`] can't.
pub trait Press {
    /// [`El::press`] without its release fade.
    fn press_now(self, c: Color) -> Self;
    /// [`El::press_color`] without its release fade.
    fn press_color_now(self, c: Color) -> Self;
}

impl Press for El {
    fn press_now(self, c: Color) -> El {
        self.press(c).press_motion(Anim::INSTANT, Anim::INSTANT)
    }

    fn press_color_now(self, c: Color) -> El {
        self.press_color(c).press_motion(Anim::INSTANT, Anim::INSTANT)
    }
}

/// Applies the Appearance's motion speed to this frame.
pub fn install<S>(cx: &mut Cx<S>, ap: Appearance) {
    match ap.motion {
        MotionSpeed::Normal => {}
        MotionSpeed::Fast => cx.time_scale(1.0 / MotionSpeed::Fast.scale()),
        MotionSpeed::Off => cx.reduced_motion(true),
    }
}
