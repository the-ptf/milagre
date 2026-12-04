//! The Dawn intro (`OnboardingIntro.tsx` and its `styles.css` keyframes): night turns to dawn and day, a star falls
//! onto the mark, clouds rise, the name and Begin come in. Begin, Skip, Enter or Escape fade it out to the steps.

use std::cell::RefCell;
use std::collections::HashMap;
use std::f32::consts::PI;

use rune::{Beat, Color, Easing, El, Family, Sequence, Shape, Span, Transition, Tx, canvas, el, row, text};

use super::sky::rgb;
use crate::app::State;
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_13, TEXT_15, weight};

const MARK_LEFT: &str = "M49.6983 66.5562L21.6836 116.174C19.802 119.507 22.2098 123.632 26.0372 123.632H39.9727L54.9727 100.132L66.9727 119.632L51.9727 144.132H26.0372C6.24066 144.132 -6.29344 122.89 3.27837 105.561L30.9405 55.4819L49.6983 66.5562Z";
const MARK_RIGHT: &str = "M142.666 105.561C152.238 122.89 139.704 144.132 119.907 144.132H93.9728L78.9728 119.632L90.9728 100.132L105.973 123.632H119.907C123.735 123.632 126.143 119.507 124.261 116.174L96.2462 66.5562L115.004 55.4819L142.666 105.561Z";
const MARK_STAR: &str = "M69.528 1.96636C71.0759 -0.655453 74.869 -0.655453 76.4169 1.96636L91.0103 26.6837C91.3538 27.2656 91.8392 27.751 92.4211 28.0945L117.138 42.6879C119.76 44.2358 119.76 48.0289 117.138 49.5768L92.4211 64.1702C91.8392 64.5137 91.3538 64.9991 91.0103 65.581L76.4169 90.2983C74.869 92.9201 71.0759 92.9201 69.528 90.2983L54.9347 65.581C54.5911 64.9991 54.1057 64.5137 53.5238 64.1702L28.8065 49.5768C26.1847 48.0289 26.1847 44.2358 28.8065 42.6879L53.5238 28.0945C54.1057 27.751 54.5911 27.2656 54.9347 26.6837L69.528 1.96636Z";

const LOGO: f32 = 120.0;
const SKY_W: f32 = 1280.0;
const SKY_H: f32 = 800.0;
const FALL_FROM: [f32; 2] = [0.34, -0.62];
const HORIZON: f32 = 0.42;
const SERIF: Family = Family::Named("New York, Georgia");

const RISE: Easing = Easing::cubic(0.22, 1.0, 0.36, 1.0);
const FALL: Easing = Easing::cubic(0.45, 0.0, 0.15, 1.0);
const CLOUD: Easing = Easing::cubic(0.16, 1.0, 0.3, 1.0);
const SWAY: Easing = Easing::cubic(0.65, 0.0, 0.35, 1.0);

const DAWN: &[Beat] = &[Beat::new(0.0).opacity(0.0), Beat::new(1.5).easing(Easing::EASE_IN_OUT)];
const DAY: &[Beat] = &[Beat::new(0.0).opacity(0.0), Beat::new(1.7).easing(Easing::EASE_IN_OUT)];
const STARS_OUT: &[Beat] = &[Beat::new(0.0), Beat::new(1.4).opacity(0.0).easing(Easing::EASE_IN)];
const TAIL_OUT: &[Beat] = &[Beat::new(0.0), Beat::new(0.5).opacity(0.0).easing(Easing::EASE)];
const HALO_IN: &[Beat] = &[Beat::new(0.0).opacity(0.0).scale(0.4), Beat::new(1.2).easing(RISE)];
const BREATHE: &[Beat] =
    &[Beat::new(0.0), Beat::new(2.0).opacity(0.82).scale(1.06).easing(Easing::EASE_IN_OUT), Beat::new(4.0).easing(Easing::EASE_IN_OUT)];
const LEG_IN: &[Beat] = &[Beat::new(0.0).opacity(0.0).translate(0.0, 13.0), Beat::new(0.24).easing(RISE)];
const RUN_LEG: &[Beat] = &[
    Beat::new(0.0),
    Beat::new(0.192),
    Beat::new(0.624).opacity(0.55).easing(SWAY),
    Beat::new(1.92).opacity(0.55).easing(Easing::LINEAR),
    Beat::new(2.208).easing(SWAY),
    Beat::new(2.4),
];
const RUN_STAR: &[Beat] = &[
    Beat::new(0.0),
    Beat::new(0.72),
    Beat::new(1.2).scale(1.3).rotate(PI / 4.0).easing(SWAY),
    Beat::new(1.56).scale(1.12).rotate(PI * 80.0 / 180.0).easing(SWAY),
    Beat::new(1.92).rotate(PI / 2.0).easing(SWAY),
    Beat::new(2.4).rotate(PI / 2.0),
];
const WORDS_IN: &[Beat] = &[Beat::new(0.0).opacity(0.0).translate(0.0, 12.0), Beat::new(0.9).easing(RISE)];
const BEGIN_IN: &[Beat] = &[Beat::new(0.0).opacity(0.0).translate(0.0, 12.0), Beat::new(0.8).easing(RISE)];
const TONE_OUT: &[Beat] = &[Beat::new(0.0), Beat::new(1.6).opacity(0.0).easing(Easing::EASE)];
const TONE_IN: &[Beat] = &[Beat::new(0.0).opacity(0.0), Beat::new(1.6).easing(Easing::EASE)];

type Beats = &'static [Beat];

thread_local! {
    static SIZED: RefCell<HashMap<(&'static str, i32, i32), Beats>> = RefCell::new(HashMap::new());
}

fn sized(name: &'static str, window: [f32; 2], beats: impl FnOnce() -> Vec<Beat>) -> Beats {
    let key = (name, window[0].round() as i32, window[1].round() as i32);
    SIZED.with(|cache| *cache.borrow_mut().entry(key).or_insert_with(|| Box::leak(beats().into_boxed_slice())))
}

/// Plays `beats` after `delay` seconds, unless the intro is drawn still (a snapshot or a test), where it rests.
fn play(e: El, still: bool, beats: Beats, delay: f64) -> El {
    if still { e } else { e.sequence(Sequence::new(beats).delay(delay)) }
}

fn repeat(e: El, still: bool, beats: Beats, delay: f64) -> El {
    if still { e } else { e.sequence(Sequence::new(beats).repeating().delay(delay)) }
}

/// The intro's seeded random numbers (`seeded`).
pub fn seeded(seed: i32) -> impl FnMut() -> f32 {
    let mut seed = seed;
    move || {
        let mixed = (seed ^ ((seed as u32) >> 15) as i32).wrapping_mul(seed | 1);
        seed = mixed.wrapping_add(0x6d2b_79f5);
        (seed as u32) as f32 / 4_294_967_296.0
    }
}

fn layer(key: &str, [w, h]: [f32; 2]) -> El {
    el().key(format!("onboarding/intro/{key}")).absolute(0.0, 0.0).w(w).h(h).a11y_hidden()
}

fn sky(key: &str, window: [f32; 2], stops: [(f32, &str); 4]) -> El {
    layer(key, window).linear_gradient(PI, stops.map(|(at, hex)| (at, rgb(hex, 1.0))))
}

fn stars(window: [f32; 2]) -> El {
    let [w, h] = window;
    let mut random = seeded(11);
    let dots = (0..140).map(|_| {
        let (left, top, size, opacity) = (random() * w, random() * 0.7 * h, random() * 1.8 + 0.6, 0.35 + random() * 0.6);
        el().absolute(left, top).size(size, size).radius(size / 2.0).fill(Color::WHITE.alpha(opacity))
    });
    layer("stars", window).children(dots.collect::<Vec<_>>())
}

fn ellipse(cx: f32, cy: f32, rx: f32, ry: f32) -> String {
    format!("M{} {cy} A{rx} {ry} 0 1 0 {} {cy} A{rx} {ry} 0 1 0 {} {cy} Z", cx - rx, cx + rx, cx - rx)
}

/// `CloudBank`: a row of soft blobs, a shaded underside below a white face, white to the bottom.
fn cloud_bank(window: [f32; 2], seed: i32, count: usize, top: f32, bottom: f32, shade: &str, blur: f32) -> El {
    let mut random = seeded(seed);
    let blobs: Vec<[f32; 4]> = (0..count)
        .map(|index| {
            let x = (index as f32 / (count - 1) as f32) * SKY_W * 1.2 - SKY_W * 0.1 + (random() - 0.5) * SKY_W * 0.08;
            let y = top + (bottom - top) * random();
            let rx = SKY_W * 0.09 + random() * SKY_W * 0.12;
            let ry = rx * (0.42 + random() * 0.2);
            [x, y, rx, ry]
        })
        .collect();
    let shaded: String = blobs.iter().map(|[x, y, rx, ry]| ellipse(*x, y + ry * 0.35, *rx, *ry)).collect();
    let face: String = blobs.iter().map(|[x, y, rx, ry]| ellipse(x - rx * 0.08, *y, rx * 0.92, ry * 0.9)).collect();
    let ground = format!("M-50 {bottom} H{} V{} H-50 Z", SKY_W + 50.0, SKY_H + 50.0);
    let shape = Shape::new()
        .fill_svg(&shaded, rgb(shade, 1.0))
        .fill_svg(&face, Color::WHITE)
        .fill_svg(&ground, Color::WHITE)
        .view_box(SKY_W, SKY_H);
    canvas(shape).w(window[0]).h(window[1]).blur(blur)
}

fn clouds(window: [f32; 2], still: bool) -> El {
    let rise = sized("cloud-rise", window, || vec![Beat::new(0.0).translate(0.0, window[1] * 0.38), Beat::new(2.6).easing(CLOUD)]);
    let banks = layer("clouds", window)
        .child(el().absolute(0.0, 0.0).child(cloud_bank(window, 4, 9, SKY_H * 0.74, SKY_H * 0.9, "#e3d9ee", 14.0)))
        .child(el().absolute(0.0, 0.0).child(cloud_bank(window, 9, 10, SKY_H * 0.84, SKY_H * 0.97, "#efe2dc", 5.0)));
    play(banks, still, rise, 0.4)
}

fn halo(window: [f32; 2], still: bool) -> El {
    let side = LOGO * 4.2;
    let [cx, cy] = [window[0] / 2.0, window[1] * HORIZON];
    let glow = el().size(side, side).radial_gradient(
        [0.5, 0.5],
        side / 2.0,
        [(0.0, rgb("#fff4d4", 0.95)), (0.22, rgb("#ffe2a0", 0.55)), (0.45, rgb("#ffd68c", 0.18)), (0.68, rgb("#ffd68c", 0.0))],
    );
    let glow = repeat(glow, still, BREATHE, 3.0);
    play(el().key("onboarding/intro/halo").absolute(cx - side / 2.0, cy - side / 2.0).a11y_hidden().child(glow), still, HALO_IN, 1.75)
}

fn leg(path: &'static str, still: bool, delays: (f64, f64)) -> El {
    let shape = canvas(Shape::new().fill_svg(path, Color::WHITE).view_box(146.0, 148.0)).w(LOGO).h(LOGO * 148.0 / 146.0);
    let run = repeat(el().absolute(0.0, 0.0).child(shape), still, RUN_LEG, delays.1);
    play(el().absolute(0.0, 0.0).child(run), still, LEG_IN, delays.0)
}

fn mark(window: [f32; 2], still: bool) -> El {
    let [cx, cy] = [window[0] / 2.0, window[1] * HORIZON];
    el().key("onboarding/intro/mark")
        .absolute(cx - LOGO / 2.0, cy - LOGO / 2.0)
        .size(LOGO, LOGO)
        .a11y_hidden()
        .child(leg(MARK_LEFT, still, (1.75, 3.0)))
        .child(leg(MARK_RIGHT, still, (1.79, 3.24)))
}

fn comet(window: [f32; 2], still: bool) -> El {
    let [w, h] = window;
    let side = LOGO * 0.6;
    let [cx, cy] = [w / 2.0, h * HORIZON - LOGO * 0.175];
    let star_w = side * 120.0 / 94.0;
    let star = canvas(Shape::new().fill_svg(MARK_STAR, Color::WHITE).view_box(120.0, 93.0)).w(star_w).h(side * 93.0 / 94.0);
    let star = el().size(side, side).child(el().absolute(-side * 26.0 / 94.0, side / 94.0).child(star));
    let star = repeat(star, still, RUN_STAR, 3.0);
    let angle = tail_angle(window);
    let tail = el()
        .absolute(side / 2.0, side / 2.0 - 1.5)
        .w(h * 0.55)
        .h(3.0)
        .radius(9.0)
        .origin(0.0, 0.5)
        .rotate(angle)
        .linear_gradient(PI / 2.0, [(0.0, rgb("#fff4d6", 0.95)), (0.4, rgb("#ffd696", 0.35)), (1.0, rgb("#ffd696", 0.0))]);
    let tail = play(tail, still, TAIL_OUT, 1.6);
    let [fx, fy] = [FALL_FROM[0] * w, FALL_FROM[1] * h];
    let fall = sized("fall", window, || {
        vec![
            Beat::new(0.0).opacity(0.0).scale(0.35).translate(fx, fy),
            Beat::new(0.15).scale(0.43).translate(fx * 0.88, fy * 0.88).easing(FALL),
            Beat::new(1.25).easing(FALL),
        ]
    });
    let body = el()
        .key("onboarding/intro/comet")
        .absolute(cx - side / 2.0, cy - side / 2.0)
        .size(side, side)
        .a11y_hidden()
        .child(tail)
        .child(star);
    play(body, still, fall, 0.5)
}

fn words(window: [f32; 2], still: bool) -> El {
    let [w, h] = window;
    let title = text("Milagre")
        .key("onboarding/intro/title")
        .role("heading")
        .font(rune::TextStyle::new(LOGO * 0.46, REGULAR).lh(LOGO * 0.46 * 1.2).family(SERIF).tracking(LOGO * 0.46 * 0.01))
        .color(rgb("#33291a", 1.0));
    let line = "Portuguese for miracle. Let’s make one.";
    let start = line.find("miracle").unwrap_or(0);
    let tag = text(line)
        .font(rune::TextStyle::new(15.0, REGULAR).lh(15.0 * 1.45))
        .color(rgb("#7d6c53", 1.0))
        .spans(vec![Span::new(start, start + "miracle".len()).italic().color(rgb("#5c4a2f", 1.0)).size(15.0 * 1.08)])
        .mt(6.0);
    el().absolute(0.0, h * HORIZON + LOGO * 0.78).w(w).child(
        rune::col().w_full().items_center().child(play(row().child(title), still, WORDS_IN, 2.55)).child(play(
            row().child(tag),
            still,
            WORDS_IN,
            2.85,
        )),
    )
}

fn begin(window: [f32; 2], still: bool) -> El {
    let [w, h] = window;
    let button = row()
        .key("onboarding/intro/begin")
        .role("button")
        .label("Begin")
        .focusable(true)
        .no_window_drag()
        .px(30.0)
        .py(13.0)
        .radius(999.0)
        .fill(rgb("#2a2116", 1.0))
        .hover_fill(rgb("#3a2e1f", 1.0))
        .box_shadow(rune::Shadow { x: 0.0, y: 10.0, blur: 34.0, color: rgb("#c49234", 0.38), ..rune::Shadow::default() })
        .on_press(|s: &mut State| s.onboarding_begin())
        .child(text("Begin").font(weight(TEXT_15, SEMIBOLD)).color(rgb("#fffaf0", 1.0)));
    el().absolute(0.0, h * 0.87 - 46.0).w(w).child(row().w_full().center().child(play(button, still, BEGIN_IN, 3.4)))
}

fn skip(window: [f32; 2], still: bool) -> El {
    let label = |ink: Color| text("Skip").font(weight(TEXT_13, MEDIUM)).color(ink);
    let night = play(el().absolute(8.0, 4.0).child(label(Color::WHITE.alpha(0.6))), still, TONE_OUT, 1.9);
    let day = play(el().child(label(rgb("#3c301e", 0.6))), still, TONE_IN, 1.9);
    let night = if still { night.opacity(0.0) } else { night };
    row()
        .key("onboarding/intro/skip")
        .role("button")
        .label("Skip")
        .focusable(true)
        .no_window_drag()
        .absolute(window[0] - 18.0 - 46.0, 14.0)
        .px(8.0)
        .py(4.0)
        .radius(6.0)
        .on_press(|s: &mut State| s.onboarding_begin())
        .child(day)
        .child(night)
}

/// The intro over the whole window. `still` draws where it comes to rest, without motion.
pub fn view(window: [f32; 2], still: bool) -> El {
    let leave = Transition::asymmetric(
        Transition::none(),
        Transition::opacity().combined(Transition::scale(1.08)).combined(Transition::blur(10.0)),
    );
    el().key("onboarding/intro")
        .role("region")
        .label("Milagre")
        .absolute(0.0, 0.0)
        .w(window[0])
        .h(window[1])
        .clip_rounded(0.0)
        .transition(leave)
        .on_press(|_: &mut State| {})
        .child(sky("night", window, [(0.0, "#070b1f"), (0.55, "#141c45"), (0.55, "#141c45"), (1.0, "#252a5c")]))
        .child(play(sky("dawn", window, [(0.0, "#262c66"), (0.36, "#7b62a3"), (0.64, "#e29a9a"), (1.0, "#f8cf98")]), still, DAWN, 0.5))
        .child(play(sky("day", window, [(0.0, "#c3dbf3"), (0.36, "#e9f0f8"), (0.72, "#fff2dd"), (1.0, "#fffaf0")]), still, DAY, 1.9))
        .child(if still { stars(window).opacity(0.0) } else { play(stars(window), still, STARS_OUT, 1.3) })
        .child(clouds(window, still))
        .child(halo(window, still))
        .child(mark(window, still))
        .child(comet(window, still))
        .child(words(window, still))
        .child(begin(window, still))
        .child(skip(window, still))
}

/// Enter and Escape begin, as the intro's window listener does.
pub fn key(s: &mut State, ev: &rune::KeyEvent, _: &mut Tx) -> bool {
    if !(s.onboarding.active && s.onboarding.intro) {
        return false;
    }
    if matches!(ev.key, rune::Key::Enter | rune::Key::Escape) {
        s.onboarding_begin();
        return true;
    }
    false
}

/// The comet's tail turns back toward where the star fell from.
pub(super) fn tail_angle(window: [f32; 2]) -> f32 {
    -(-FALL_FROM[1] * window[1]).atan2(FALL_FROM[0] * window[0])
}
