//! The Dawn intro (`OnboardingIntro.tsx`) where its keyframes come to rest: the day sky, the clouds, the halo, the
//! mark with its star, the name and Begin. Begin, Skip, Enter or Escape go on to the steps.

use std::f32::consts::PI;

use rune::{Color, El, Family, Shape, Span, Tx, canvas, el, row, text};

use super::sky::rgb;
use crate::app::State;
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_13, TEXT_15, weight};

const MARK_LEFT: &str = "M49.6983 66.5562L21.6836 116.174C19.802 119.507 22.2098 123.632 26.0372 123.632H39.9727L54.9727 100.132L66.9727 119.632L51.9727 144.132H26.0372C6.24066 144.132 -6.29344 122.89 3.27837 105.561L30.9405 55.4819L49.6983 66.5562Z";
const MARK_RIGHT: &str = "M142.666 105.561C152.238 122.89 139.704 144.132 119.907 144.132H93.9728L78.9728 119.632L90.9728 100.132L105.973 123.632H119.907C123.735 123.632 126.143 119.507 124.261 116.174L96.2462 66.5562L115.004 55.4819L142.666 105.561Z";
const MARK_STAR: &str = "M69.528 1.96636C71.0759 -0.655453 74.869 -0.655453 76.4169 1.96636L91.0103 26.6837C91.3538 27.2656 91.8392 27.751 92.4211 28.0945L117.138 42.6879C119.76 44.2358 119.76 48.0289 117.138 49.5768L92.4211 64.1702C91.8392 64.5137 91.3538 64.9991 91.0103 65.581L76.4169 90.2983C74.869 92.9201 71.0759 92.9201 69.528 90.2983L54.9347 65.581C54.5911 64.9991 54.1057 64.5137 53.5238 64.1702L28.8065 49.5768C26.1847 48.0289 26.1847 44.2358 28.8065 42.6879L53.5238 28.0945C54.1057 27.751 54.5911 27.2656 54.9347 26.6837L69.528 1.96636Z";

const LOGO: f32 = 120.0;
const SKY_W: f32 = 1280.0;
const SKY_H: f32 = 800.0;
const HORIZON: f32 = 0.42;
const SERIF: Family = Family::Named("New York, Georgia");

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

fn clouds(window: [f32; 2]) -> El {
    layer("clouds", window)
        .child(el().absolute(0.0, 0.0).child(cloud_bank(window, 4, 9, SKY_H * 0.74, SKY_H * 0.9, "#e3d9ee", 14.0)))
        .child(el().absolute(0.0, 0.0).child(cloud_bank(window, 9, 10, SKY_H * 0.84, SKY_H * 0.97, "#efe2dc", 5.0)))
}

fn halo(window: [f32; 2]) -> El {
    let side = LOGO * 4.2;
    let [cx, cy] = [window[0] / 2.0, window[1] * HORIZON];
    let glow = el().size(side, side).radial_gradient(
        [0.5, 0.5],
        side / 2.0,
        [(0.0, rgb("#fff4d4", 0.95)), (0.22, rgb("#ffe2a0", 0.55)), (0.45, rgb("#ffd68c", 0.18)), (0.68, rgb("#ffd68c", 0.0))],
    );
    el().key("onboarding/intro/halo").absolute(cx - side / 2.0, cy - side / 2.0).a11y_hidden().child(glow)
}

fn leg(path: &'static str) -> El {
    el().absolute(0.0, 0.0).child(canvas(Shape::new().fill_svg(path, Color::WHITE).view_box(146.0, 148.0)).w(LOGO).h(LOGO * 148.0 / 146.0))
}

fn mark(window: [f32; 2]) -> El {
    let [cx, cy] = [window[0] / 2.0, window[1] * HORIZON];
    el().key("onboarding/intro/mark")
        .absolute(cx - LOGO / 2.0, cy - LOGO / 2.0)
        .size(LOGO, LOGO)
        .a11y_hidden()
        .child(leg(MARK_LEFT))
        .child(leg(MARK_RIGHT))
}

fn star(window: [f32; 2]) -> El {
    let [w, h] = window;
    let side = LOGO * 0.6;
    let [cx, cy] = [w / 2.0, h * HORIZON - LOGO * 0.175];
    let star_w = side * 120.0 / 94.0;
    let star = canvas(Shape::new().fill_svg(MARK_STAR, Color::WHITE).view_box(120.0, 93.0)).w(star_w).h(side * 93.0 / 94.0);
    el().key("onboarding/intro/comet")
        .absolute(cx - side / 2.0, cy - side / 2.0)
        .size(side, side)
        .a11y_hidden()
        .child(el().absolute(-side * 26.0 / 94.0, side / 94.0).child(star))
}

fn words(window: [f32; 2]) -> El {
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
    el().absolute(0.0, h * HORIZON + LOGO * 0.78)
        .w(w)
        .child(rune::col().w_full().items_center().child(row().child(title)).child(row().child(tag)))
}

fn begin(window: [f32; 2]) -> El {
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
    el().absolute(0.0, h * 0.87 - 46.0).w(w).child(row().w_full().center().child(button))
}

fn skip(window: [f32; 2]) -> El {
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
        .child(text("Skip").font(weight(TEXT_13, MEDIUM)).color(rgb("#3c301e", 0.6)))
}

/// The intro over the whole window.
pub fn view(window: [f32; 2]) -> El {
    el().key("onboarding/intro")
        .role("region")
        .label("Milagre")
        .absolute(0.0, 0.0)
        .w(window[0])
        .h(window[1])
        .clip_rounded(0.0)
        .on_press(|_: &mut State| {})
        .child(sky("day", window, [(0.0, "#c3dbf3"), (0.36, "#e9f0f8"), (0.72, "#fff2dd"), (1.0, "#fffaf0")]))
        .child(clouds(window))
        .child(halo(window))
        .child(mark(window))
        .child(star(window))
        .child(words(window))
        .child(begin(window))
        .child(skip(window))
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
