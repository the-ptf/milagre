//! What the steps share: the faint sky behind them (`OnboardingSky`), the step header (`Steps`, `Header`), the
//! inline error and the column that centres and scrolls them.

use rune::{Beat, Color, Easing, El, Sequence, col, el, row, text};

use super::Step;
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_11, TEXT_13, TEXT_15, TEXT_26, weight};

const STEPS: [&str; 3] = ["Agent", "Project", "First Chat"];
const RISE: Easing = Easing::cubic(0.22, 1.0, 0.36, 1.0);
const STEPS_ENTER: &[Beat] = &[Beat::new(0.0).opacity(0.0).translate(0.0, 12.0), Beat::new(0.7).easing(RISE)];

/// A CSS colour: `hex` (`"#c6dcf4"`) at `alpha`.
pub fn rgb(hex: &str, alpha: f32) -> Color {
    rune::color::hex(hex).unwrap_or(Color::BLACK).alpha(alpha)
}

/// The intro's day as a wash over the page, thinner on the Project step.
pub fn view(look: Look, step: Step, window: [f32; 2]) -> El {
    let t = look.t;
    let [w, h] = window;
    let (top, mid, glow) = if look.dark() {
        (rgb("#1d2d4a", 1.0), rgb("#15223a", 1.0), rgb("#ffe2b4", 0.1))
    } else {
        (rgb("#c6dcf4", 1.0), rgb("#e1edf9", 1.0), rgb("#fff0d6", 0.95))
    };
    let (gw, gh) = (w * 0.76, h * 0.72);
    el().key("onboarding/sky")
        .absolute(0.0, 0.0)
        .w(w)
        .h(h)
        .opacity(if step == Step::Project { 0.7 } else { 1.0 })
        .a11y_hidden()
        .child(el().absolute(0.0, 0.0).w(w).h(h).linear_gradient(std::f32::consts::PI, [(0.0, top), (0.34, mid), (0.64, t.page)]))
        .child(el().absolute(w * 0.12, -h * 0.34).w(gw).h(gh).radial_gradient(
            [0.5, 0.5],
            [gw / 2.0, gh / 2.0],
            [(0.0, glow), (1.0, glow.alpha(0.0))],
        ))
}

/// `Steps`: the three steps, `step` current.
fn steps(look: Look, step: Step) -> El {
    let t = look.t;
    let current = if step == Step::Agent { 1 } else { 2 };
    let mut line = row().key("onboarding/steps").role("list").label(format!("Step {current} of {}", STEPS.len())).gap(10.0).center_y();
    for (index, label) in STEPS.into_iter().enumerate() {
        let number = index + 1;
        if index > 0 {
            line = line.child(el().w(24.0).h(1.0).fill(t.line_strong));
        }
        let (border, fill, ink) = match number.cmp(&current) {
            std::cmp::Ordering::Equal => (t.ink, t.ink, t.on_ink),
            std::cmp::Ordering::Less => (t.ink, t.surface, t.ink),
            std::cmp::Ordering::Greater => (t.line_strong, t.surface, t.ink3),
        };
        let on = number == current;
        line = line.child(
            row()
                .gap(6.0)
                .center_y()
                .role("listitem")
                .child(
                    el().size(20.0, 20.0)
                        .center()
                        .radius(10.0)
                        .border(1.0, border)
                        .fill(fill)
                        .child(text(number.to_string()).font(look.ui(weight(TEXT_11, SEMIBOLD))).color(ink)),
                )
                .child(text(label).font(look.ui(weight(TEXT_13, if on { SEMIBOLD } else { MEDIUM }))).color(if on {
                    t.ink
                } else {
                    t.ink3
                })),
        );
    }
    line
}

/// `Header`: the steps, the title and what the step is for.
pub fn header(look: Look, step: Step, title: &str, words: &str) -> El {
    let t = look.t;
    col()
        .w_full()
        .gap(12.0)
        .child(steps(look, step))
        .child(text(title.to_string()).role("heading").font(look.ui(TEXT_26)).color(t.ink).mt(4.0))
        .child(text(words.to_string()).font(look.ui(weight(TEXT_15, REGULAR))).color(t.ink2).w_full().wrap())
}

/// `InlineError`: what went wrong, under what it was about.
pub fn inline_error(look: Look, error: Option<&str>) -> Option<El> {
    let t = look.t;
    error.map(|error| {
        row()
            .key("onboarding/error")
            .role("alert")
            .w_full()
            .mt(-12.0)
            .gap(6.0)
            .child(icons::glyph(&icons::ALERT_CIRCLE, IconSize::S14, t.red_ink))
            .child(text(error.to_string()).font(look.ui(weight(TEXT_13, REGULAR))).color(t.red_ink).grow(1.0).wrap())
    })
}

/// The steps' column, centred in the window and scrolling when it runs past it; it rises in after the intro.
pub fn steps_column(s: &State, look: Look, content: El) -> El {
    let column = col()
        .key(if s.onboarding.intro_shown { "onboarding/steps-after-intro" } else { "onboarding/steps-column" })
        .w_full()
        .items_center()
        .px(32.0)
        .py(56.0)
        .child(content);
    let column = if s.onboarding.intro_shown { column.sequence(Sequence::new(STEPS_ENTER).delay(0.35)) } else { column };
    el().absolute(0.0, 0.0).w(s.window()[0]).h(s.window()[1]).child(
        crate::ui::scroll::scroll_area(
            look,
            "onboarding/scroll",
            col().w(s.window()[0]).min_h(s.window()[1]).justify_center().child(column),
            0.0,
        )
        .w(s.window()[0])
        .h(s.window()[1]),
    )
}
