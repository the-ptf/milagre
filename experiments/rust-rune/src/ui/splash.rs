//! The startup splash (`StartupSplash.tsx`, `.startup-splash*` in `styles.css`): the Milagre mark centred on the page
//! while the window waits for the host's first snapshot. The legs rise in, the star pops in and then twinkles; once
//! the snapshot lands the splash fades out over the workspace drawn under it.

use rune::{Beat, Curve, Easing, El, Sequence, Transition, el};

use crate::icons;
use crate::theme::{Look, MotionSpeed};

/// `LoadingMark`'s size.
pub const MARK: f32 = 64.0;
/// `splash-leave`: how long the splash takes to fade once the workspace is ready.
pub const LEAVE: f32 = 0.32;
/// How far `splash-leg` lifts a leg from: 18% of the leg's own height (88.65 of the mark's 154 units).
pub const LEG_RISE: f32 = 0.18 * 88.65 / 154.0 * MARK;
/// Where the star turns about, in its own box (`transform-origin: center` on its fill box).
pub const STAR_ORIGIN: (f32, f32) = (0.5, 0.325);

const LEAVE_EASING: Easing = Easing::cubic(0.4, 0.0, 0.2, 1.0);
const RISE: Easing = Easing::cubic(0.22, 1.0, 0.36, 1.0);
const POP: Easing = Easing::cubic(0.34, 1.56, 0.64, 1.0);
const TURN: Easing = Easing::cubic(0.65, 0.0, 0.35, 1.0);
const QUARTER: f32 = std::f32::consts::FRAC_PI_2;

const LEG: &[Beat] = &[Beat::new(0.0).opacity(0.0).translate(0.0, LEG_RISE), Beat::new(0.24).easing(RISE)];
const STAR_IN: &[Beat] = &[Beat::new(0.0).opacity(0.0).scale(0.0).rotate(-QUARTER), Beat::new(0.3).easing(POP)];
const TWINKLE: &[Beat] = &[
    Beat::new(0.0),
    Beat::new(1.32).easing(TURN),
    Beat::new(1.8).scale(0.82).rotate(QUARTER / 2.0).easing(TURN),
    Beat::new(2.4).rotate(QUARTER).easing(TURN),
];

/// Whether the window is waiting for its first snapshot, and whether the mark is drawn at rest (snapshots).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Boot {
    pub waiting: bool,
    pub still: bool,
}

/// The splash over the whole window while `boot` waits; nothing once it doesn't, so it fades out.
pub fn overlay(boot: Boot, look: Look) -> Option<El> {
    boot.waiting.then(|| {
        el().key("splash")
            .absolute(0.0, 0.0)
            .w_full()
            .h_full()
            .center()
            .fill(look.t.page)
            .role("status")
            .label("Loading workspace")
            .on_press(|_: &mut crate::app::State| {})
            .transition(Transition::opacity())
            .transition_motion(rune::Anim::INSTANT, Curve::tween(LEAVE, LEAVE_EASING))
            .child(mark(look, boot.still || look.ap.motion == MotionSpeed::Off))
    })
}

/// `LoadingMark`: the two legs and the star in `ink`, 64 px.
pub fn mark(look: Look, still: bool) -> El {
    let glyph = |icon: &'static rune::Icon| rune::icon(icon, MARK).color(look.t.ink).absolute(0.0, 0.0);
    let (left, right, star) = (glyph(&icons::UI_RUNNING_LEG_LEFT), glyph(&icons::UI_RUNNING_LEG_RIGHT), glyph(&icons::UI_SPLASH_STAR));
    let star = star.key("splash/star").origin(STAR_ORIGIN.0, STAR_ORIGIN.1);
    let mark = el().key("splash/mark").size(MARK, MARK).a11y_hidden();
    if still {
        return mark.child(left).child(right).child(star);
    }
    let star = el()
        .size(MARK, MARK)
        .absolute(0.0, 0.0)
        .origin(STAR_ORIGIN.0, STAR_ORIGIN.1)
        .sequence(Sequence::new(STAR_IN).delay(0.1))
        .child(star.sequence(Sequence::new(TWINKLE).repeating().delay(0.64)));
    mark.child(left.sequence(Sequence::new(LEG))).child(right.sequence(Sequence::new(LEG).delay(0.04))).child(star)
}
