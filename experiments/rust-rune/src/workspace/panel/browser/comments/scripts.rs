//! The scripts that run inside a page to pick, draw, pin and write comments. The picker, the box drawing, the
//! description of an area and the pins layer are main's own (`page-picker.mjs`, `page-area-draw.ts`), unchanged
//! but for the colour placeholders; the comment card is Rune's, because a native page covers anything Rune draws
//! over it.

use rune::{Color, Shadow};
use serde_json::{Value, json};

use crate::logic::page_comments::Rect;
use crate::theme::Theme;
use crate::theme::elevation::shadow_raised;

const PICK: &str = include_str!("js/pick.js");
const AREA: &str = include_str!("js/area.js");
const DESCRIBE_AREA: &str = include_str!("js/describe_area.js");
const PINS: &str = include_str!("js/pins.js");
const CARD: &str = include_str!("js/card.js");

/// `PAGE_PICK_CANCEL`.
pub const PICK_CANCEL: &str = "window.__milagrePick?.cancel(); true";
/// `PAGE_AREA_CANCEL`.
pub const AREA_CANCEL: &str = "window.__milagreArea?.cancel(); true";
/// Ends the open comment card as a close, keeping what was typed.
pub const CARD_CANCEL: &str = "window.__milagreCard?.cancel(); true";
/// Resolves to the id of the next pin pressed, or `null` once cancelled.
pub const TAP_ARM: &str = "(() => new Promise((resolve) => { window.__milagrePinWait?.(null); window.__milagrePinWait = resolve; window.__milagrePinTap = (id) => { const wait = window.__milagrePinWait; window.__milagrePinWait = null; if (wait) wait(id); }; }))()";
pub const TAP_CANCEL: &str = "window.__milagrePinWait?.(null); window.__milagrePinWait = null; true";

/// `pagePinsHidden`.
pub fn pins_hidden(hidden: bool) -> String {
    format!("window.__milagrePins?.hide({}); true", if hidden { "true" } else { "false" })
}

/// `pagePinsHidden(true)` and two frames' wait, so a capture is of the page alone.
pub fn hide_pins_for_capture() -> String {
    format!("{}; new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))", pins_hidden(true))
}

/// The theme's colours as the scripts draw them.
#[derive(Clone, Debug, PartialEq)]
pub struct Palette {
    pub orange: String,
    pub green: String,
    pub ink: String,
    pub on_ink: String,
    pub surface: String,
    pub ink3: String,
    pub ink4: String,
    pub hover: String,
    pub field: String,
    pub red: String,
    pub shadow: String,
}

fn css(color: Color) -> String {
    color.hex()
}

fn shadows(list: &[Shadow]) -> String {
    list.iter()
        .map(|s| format!("{}{}px {}px {}px {}px {}", if s.inset { "inset " } else { "" }, s.x, s.y, s.blur, s.spread, css(s.color)))
        .collect::<Vec<_>>()
        .join(",")
}

impl Palette {
    pub fn of(t: &Theme) -> Palette {
        Palette {
            orange: css(t.orange),
            green: css(t.green_ink),
            ink: css(t.ink),
            on_ink: css(t.on_ink),
            surface: css(t.surface),
            ink3: css(t.ink3),
            ink4: css(t.ink4),
            hover: css(t.hover),
            field: css(t.field),
            red: css(t.red_ink),
            shadow: shadows(&shadow_raised(t)),
        }
    }
}

/// How a pin shows: `pending` for a draft, `open` once sent, `resolved` when the agent resolved it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PinState {
    Pending,
    Open,
    Resolved,
}

impl PinState {
    fn name(self) -> &'static str {
        match self {
            PinState::Pending => "pending",
            PinState::Open => "open",
            PinState::Resolved => "resolved",
        }
    }
}

/// A pin on the page (`PagePin`).
#[derive(Clone, Debug, PartialEq)]
pub struct Pin {
    pub id: String,
    pub n: usize,
    pub selector: String,
    pub point: Option<(f64, f64)>,
    pub text: String,
    pub state: PinState,
    pub note: Option<String>,
}

impl Pin {
    fn to_json(&self) -> Value {
        let mut pin = json!({ "id": self.id, "n": self.n, "selector": self.selector, "text": self.text, "state": self.state.name() });
        if let Some((x, y)) = self.point {
            pin["point"] = json!({ "x": x, "y": y });
        }
        if let Some(note) = &self.note {
            pin["note"] = json!(note);
        }
        pin
    }
}

/// `pagePickScript`: evaluates to the picked element, `null` when cancelled, `undefined` when replaced.
pub fn pick(p: &Palette) -> String {
    PICK.replace("__ACCENT__", &p.orange)
}

/// `pageAreaDrawScript`: evaluates to the box drawn, as fractions of the viewport, or `null`.
pub fn area(p: &Palette) -> String {
    AREA.replace("__COLOR__", &p.orange)
}

/// `pageDescribeAreaScript` for a box in fractions of the viewport.
pub fn describe_area(area: Rect) -> String {
    let fraction = |value: f64| if value.is_finite() { value.clamp(0.0, 1.0) } else { 0.0 };
    DESCRIBE_AREA
        .replace("__X__", &fraction(area.x).to_string())
        .replace("__Y__", &fraction(area.y).to_string())
        .replace("__W__", &fraction(area.width).to_string())
        .replace("__H__", &fraction(area.height).to_string())
}

/// `pagePinsScript`: puts `pins` on the page, replacing the ones there; none removes the layer's pins.
pub fn pins(list: &[Pin], p: &Palette) -> String {
    let json = Value::Array(list.iter().map(Pin::to_json).collect()).to_string();
    PINS.replace("const pins = [];", &format!("const pins = {json};"))
        .replace("__ACCENT__", &p.orange)
        .replace("__GREEN__", &p.green)
        .replace("__INK__", &p.ink)
        .replace("__ON_INK__", &p.on_ink)
}

/// What the card shows: a draft to write, or a sent comment.
#[derive(Clone, Debug, PartialEq)]
pub struct Card {
    pub id: String,
    pub label: String,
    pub text: String,
    pub selector: String,
    pub point: Option<(f64, f64)>,
    pub area: Option<Rect>,
    pub sent: bool,
    pub ago: String,
    pub note: Option<String>,
    pub error: Option<String>,
}

/// The comment card, written in the page: evaluates to `{ id, action, text }` once the card is kept, sent, closed or
/// cancelled.
pub fn card(card: &Card, p: &Palette) -> String {
    let mut args = json!({
        "id": card.id,
        "label": card.label,
        "text": card.text,
        "selector": card.selector,
        "sent": card.sent,
        "ago": card.ago,
        "colors": {
            "surface": p.surface, "ink": p.ink, "ink3": p.ink3, "ink4": p.ink4, "onInk": p.on_ink, "hover": p.hover,
            "field": p.field, "green": p.green, "red": p.red, "shadow": p.shadow,
        },
    });
    if let Some((x, y)) = card.point {
        args["point"] = json!({ "x": x, "y": y });
    }
    if let Some(area) = card.area {
        args["area"] = json!({ "x": area.x, "y": area.y, "width": area.width, "height": area.height });
    }
    if let Some(note) = &card.note {
        args["note"] = json!(note);
    }
    if let Some(error) = &card.error {
        args["error"] = json!(error);
    }
    CARD.replace("__ARGS__", &args.to_string())
}

/// Asks the open card to finish as `action` (`"send"`).
pub fn card_submit(action: &str) -> String {
    format!("window.__milagreCard?.submit({}); true", json!(action))
}
