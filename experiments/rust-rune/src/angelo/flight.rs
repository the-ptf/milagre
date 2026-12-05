//! The flight to Angelo (`SendFlight.tsx`): what was sent rides a note from where it left (a PR row's Review for me,
//! the quick box) to the sidebar's Angelo row, carried by the mascot. The mascot takes off from its row (or the quick
//! box's Pebble), hops over the note, lifts it, carries it over an arc and drops it on the row in 1.5 s; the note
//! fades as it lands and the mascot hops off and settles back in its row in 0.65 s. Every keyframe, offset and easing
//! is main's; Animations › Fast runs it at 0.6 times the length and Off skips it.
//!
//! It runs on the window's timers: one 60 Hz tick moves the clock the view samples, and stops when it lands.

use rune::{Easing, El, col, el, text};

use crate::app::State;
use crate::settings::angelo::look::mascot;
use crate::theme::Look;
use crate::theme::elevation::{shadow_raised, with_shadows};
use crate::theme::metrics::RADIUS_CARD;
use crate::theme::typography::{REGULAR, TEXT_13, weight};

pub const KEY: &str = "angelo/flight";
/// The mascot's size in flight.
pub const BOT: f32 = 36.0;
const CARRY: f64 = 1.5;
const RETURN: f64 = 0.65;
const RETURN_DELAY: f64 = 0.12;
const FADE: f64 = 0.18;
const FRAME: f64 = 1.0 / 60.0;
/// `NOTE_HEIGHT`: the note a PR row sends.
pub const NOTE_HEIGHT: f32 = 40.0;

const SLIDE: Easing = Easing::cubic(0.32, 0.72, 0.0, 1.0);
const LIFT: Easing = Easing::cubic(0.45, 0.0, 0.2, 1.0);
const LAND: Easing = Easing::cubic(0.3, 0.0, 0.2, 1.0);

/// A rect in window points: x, y, width, height.
pub type Rect = [f32; 4];

/// One flight (`Flight`): `rest` is where the mascot settles after the drop; without it, back to `bot`.
#[derive(Clone, Debug, PartialEq)]
pub struct Flight {
    pub id: String,
    pub text: String,
    pub from: Rect,
    pub bot: Rect,
    pub rest: Option<Rect>,
    pub to: Rect,
    /// When it took off, on the timers' clock.
    pub started: f64,
    pub now: f64,
    /// Animations' speed: 1, or 0.6 when Fast.
    pub scale: f64,
}

/// Where the mascot is: its top-left corner and scale.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bot {
    pub x: f32,
    pub y: f32,
    pub scale: f32,
}

/// One frame of a flight: the mascot, and the note with its opacity until it has faded.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Frame {
    pub bot: Bot,
    pub note: Option<(Rect, f32)>,
    pub done: bool,
}

fn bot_x(box_: Rect) -> f32 {
    box_[0] + box_[2] / 2.0 - BOT / 2.0
}

fn bot_y(box_: Rect) -> f32 {
    box_[1] - BOT + 12.0
}

fn at(x: f32, y: f32) -> Bot {
    Bot { x, y, scale: 1.0 }
}

fn home(rect: Rect) -> Bot {
    Bot { x: rect[0], y: rect[1], scale: rect[2] / BOT }
}

fn mix(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

/// Keyframes as main's Web Animations: each one's easing runs to the next.
fn sample<T: Copy>(frames: &[(f32, T, Easing)], t: f32, lerp: impl Fn(T, T, f32) -> T) -> T {
    let t = t.clamp(0.0, 1.0);
    for pair in frames.windows(2) {
        let ((a, from, easing), (b, to, _)) = (pair[0], pair[1]);
        if t <= b {
            let local = if b > a { (t - a) / (b - a) } else { 1.0 };
            return lerp(from, to, easing.eval(local));
        }
    }
    frames.last().map(|frame| frame.1).expect("keyframes")
}

fn lerp_bot(a: Bot, b: Bot, t: f32) -> Bot {
    Bot { x: mix(a.x, b.x, t), y: mix(a.y, b.y, t), scale: mix(a.scale, b.scale, t) }
}

fn lerp_rect(a: Rect, b: Rect, t: f32) -> Rect {
    [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t), mix(a[3], b[3], t)]
}

/// The arc's top between the two ends.
fn mid(from: Rect, to: Rect) -> Rect {
    [(from[0] + to[0]) / 2.0 + 40.0, BOT.max(from[1].min(to[1]) - 60.0), to[2], 60.0]
}

/// The flight at `elapsed` seconds after take-off.
pub fn frame(flight: &Flight, elapsed: f64) -> Frame {
    let scale = flight.scale.max(1e-6);
    let (from, to) = (flight.from, flight.to);
    let middle = mid(from, to);
    let carry = (elapsed / (CARRY * scale)) as f32;
    if carry < 1.0 {
        let linear = Easing::LINEAR;
        let bot = sample(
            &[
                (0.0, home(flight.bot), SLIDE),
                (0.28, at(bot_x(from), bot_y(from) - 24.0), Easing::EASE_IN_OUT),
                (0.36, at(bot_x(from), bot_y(from)), Easing::EASE_IN),
                (0.44, at(bot_x(from), bot_y(from) - 10.0), LIFT),
                (0.72, at(bot_x(middle), bot_y(middle)), LAND),
                (1.0, at(bot_x(to), bot_y(to)), linear),
            ],
            carry,
            lerp_bot,
        );
        let lifted = [from[0], from[1] - 10.0, from[2], from[3]];
        let note = sample(
            &[(0.0, from, linear), (0.36, from, Easing::EASE_OUT), (0.44, lifted, LIFT), (0.72, middle, LAND), (1.0, to, linear)],
            carry,
            lerp_rect,
        );
        return Frame { bot, note: Some((note, 1.0)), done: false };
    }
    let after = elapsed - CARRY * scale;
    let fade = (after / (FADE * scale)).clamp(0.0, 1.0) as f32;
    let note = (fade < 1.0).then_some((to, 1.0 - fade));
    let back = ((after - RETURN_DELAY * scale) / (RETURN * scale)).clamp(0.0, 1.0) as f32;
    let landed = at(bot_x(to), bot_y(to));
    let bot = sample(
        &[
            (0.0, landed, Easing::LINEAR),
            (0.25, at(landed.x, landed.y - 18.0), Easing::LINEAR),
            (1.0, home(flight.rest.unwrap_or(flight.bot)), Easing::LINEAR),
        ],
        SLIDE.eval(back),
        lerp_bot,
    );
    Frame { bot, note, done: back >= 1.0 }
}

fn tick(s: &mut State) -> bool {
    let now = s.timers.now();
    let Some(flight) = s.angelo.flight.as_mut() else { return false };
    flight.now = now;
    if frame(flight, now - flight.started).done {
        s.angelo.flight = None;
        return false;
    }
    true
}

/// `targetBox`: the sidebar's Angelo row, or the corner main falls back to without one.
fn target(s: &State) -> Rect {
    s.angelo.row_rect.filter(|rect| rect[2] > 0.0).unwrap_or_else(|| [24.0, s.window()[1] - 120.0, 240.0, 96.0])
}

impl State {
    /// Flies `text` from `from` to Angelo's row (`flyToOrchestrator`): the mascot leaves `bot`, or its row, and settles
    /// in its row.
    pub fn angelo_fly(&mut self, id: &str, text: &str, from: Rect, bot: Option<Rect>) {
        let scale = f64::from(self.ap.motion.scale());
        let Some(home) = bot.or(self.angelo.mascot_rect) else { return };
        if scale <= 0.0 {
            return;
        }
        let now = self.timers.now();
        self.angelo.flight = Some(Flight {
            id: id.to_string(),
            text: text.to_string(),
            from,
            bot: home,
            rest: self.angelo.mascot_rect,
            to: target(self),
            started: now,
            now,
            scale,
        });
        self.timers.every(KEY, FRAME, tick);
    }

    /// Review for me pressed in `source` (`noteFrom`): the note leaves from its left edge, at most 320 wide and
    /// `NOTE_HEIGHT` tall, centred on it.
    pub fn angelo_flight_from(&mut self, source: &str) {
        self.angelo.flight_from = self
            .angelo
            .flight_sources
            .get(source)
            .map(|row| [row[0], row[1] + (row[3] - NOTE_HEIGHT) / 2.0, row[2].min(320.0), NOTE_HEIGHT]);
    }

    /// Review for me's task was sent: "#12 Title" flies from where it was pressed.
    pub fn angelo_fly_review(&mut self, id: Option<&str>, text: &str) {
        let (Some(id), Some(from)) = (id, self.angelo.flight_from.take()) else { return };
        self.angelo_fly(id, text, from, None);
    }

    /// Where a PR row (`row:<url>`) or the PR panel's review line (`pane`) sits, kept while it shows.
    pub fn angelo_flight_source(&mut self, source: &str, rect: Rect) {
        if self.angelo.flight_sources.get(source) != Some(&rect) {
            self.angelo.flight_sources.insert(source.to_string(), rect);
        }
    }
}

/// The note and the mascot over the whole window, while one flies.
pub fn overlay(s: &State, look: Look) -> Option<El> {
    let flight = s.angelo.flight.as_ref()?;
    let t = look.t;
    let now = frame(flight, flight.now - flight.started);
    let mut layer = el().key(KEY).absolute(0.0, 0.0).w_full().h_full().a11y_hidden();
    if let Some((rect, opacity)) = now.note {
        let note = col()
            .key(format!("{KEY}/note"))
            .absolute(rect[0], rect[1])
            .size(rect[2], rect[3])
            .px(12.0)
            .py(10.0)
            .radius(RADIUS_CARD)
            .fill(t.surface)
            .opacity(opacity)
            .child(text(flight.text.clone()).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink).truncate().min_w(0.0));
        layer = layer.child(with_shadows(note, shadow_raised(t)));
    }
    let bot = now.bot;
    Some(layer.child(el().key(format!("{KEY}/bot")).absolute(bot.x, bot.y).size(BOT * bot.scale, BOT * bot.scale).child(mascot(
        look,
        BOT * bot.scale,
        &s.angelo.snapshot.color,
    ))))
}
