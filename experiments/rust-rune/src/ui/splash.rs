//! The startup splash (`StartupSplash.tsx`, `.startup-splash*` in `styles.css`): the Milagre mark centred on the page
//! while the window waits for the host's first snapshot, its star twinkling while it waits. Once the snapshot lands
//! the splash goes at once.

use rune::{Beat, Easing, El, Sequence, el};

use crate::icons;
use crate::theme::{Look, MotionSpeed};

/// `LoadingMark`'s size.
pub const MARK: f32 = 64.0;
/// Where the star turns about, in its own box (`transform-origin: center` on its fill box).
pub const STAR_ORIGIN: (f32, f32) = (0.5, 0.325);

const TURN: Easing = Easing::cubic(0.65, 0.0, 0.35, 1.0);
const QUARTER: f32 = std::f32::consts::FRAC_PI_2;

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

/// The splash over the whole window while `boot` waits; nothing once it doesn't.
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
            .child(mark(look, MARK, boot.still || look.ap.motion == MotionSpeed::Off))
    })
}

/// `LoadingMark`: the two legs and the star in `ink`.
pub fn mark(look: Look, size: f32, still: bool) -> El {
    let glyph = |icon: &'static rune::Icon| rune::icon(icon, size).color(look.t.ink).absolute(0.0, 0.0);
    let (left, right, star) = (glyph(&icons::UI_RUNNING_LEG_LEFT), glyph(&icons::UI_RUNNING_LEG_RIGHT), glyph(&icons::UI_SPLASH_STAR));
    let star = star.key("splash/star").origin(STAR_ORIGIN.0, STAR_ORIGIN.1);
    let star = if still { star } else { star.sequence(Sequence::new(TWINKLE).repeating()) };
    el().key("splash/mark").size(size, size).a11y_hidden().child(left).child(right).child(star)
}
