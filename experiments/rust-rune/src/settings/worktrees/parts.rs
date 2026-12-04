//! What the Worktrees and Project pages share: the window's clock and zone, plurals, the tri-state checkbox, the
//! secondary and danger buttons rows carry, a select shown disabled and a save mark.

use rune::{El, TextEdit, TextStyle, Tx, el, row, text, text_input};

use crate::app::State;
use crate::icons::{self, IconSize};
use crate::logic::usage::time::{FixedZone, LocalTime, SystemZone, local_time};
use crate::theme::Look;
use crate::theme::elevation::{shadow_btn, with_shadows};
use crate::theme::metrics::{CONTROL_MD, RADIUS_CONTROL, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::choice::Check;

/// Now, in ms since the epoch: the clock Settings was given, else the system's.
pub fn now(s: &State) -> i64 {
    s.settings
        .clock
        .unwrap_or_else(|| std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64))
}

/// `at` on the wall clock of the zone Settings was given, else the system's.
pub fn local(s: &State, at: i64) -> LocalTime {
    match s.settings.zone {
        Some(offset) => local_time(at, &FixedZone(offset)),
        None => local_time(at, &SystemZone),
    }
}

/// "1 worktree", "3 worktrees".
pub fn plural(count: u64, word: &str) -> String {
    format!("{count} {word}{}", if count == 1 { "" } else { "s" })
}

/// The 16px checkbox square, with a bar when some of what it controls is on.
pub fn tri_box(look: Look, state: Check) -> El {
    let t = look.t;
    match state {
        Check::Mixed => el()
            .size(16.0, 16.0)
            .radius(RADIUS_INLINE)
            .center()
            .a11y_hidden()
            .fill(t.ink)
            .child(el().size(8.0, 2.0).radius(1.0).fill(t.on_ink)),
        state => crate::settings::rows::check_box(look, state == Check::On),
    }
}

/// `SECONDARY_BUTTON` in a row's control spot.
pub fn secondary(key: &str, label: &str, disabled: bool) -> Button {
    Button::new(key, label).variant(Variant::Secondary).size(Size::Sm).disabled(disabled)
}

/// `DANGER_BUTTON` in a row's control spot: red text on a faint red fill inside a red line.
pub fn danger<S: 'static>(look: Look, key: &str, label: &str, press: impl Fn(&mut S, &mut rune::Tx) + 'static) -> El {
    let t = look.t;
    Button::new(key, label)
        .variant(Variant::DangerGhost)
        .size(Size::Sm)
        .on_press(press)
        .build(look)
        .fill(t.red.alpha(t.red.a * 0.05))
        .border(1.0, t.red.alpha(t.red.a * 0.3))
}

/// A select's trigger, dimmed and inert, for a select whose row is off.
pub fn disabled_select(look: Look, key: &str, label: &str, value: &str) -> El {
    let t = look.t;
    let trigger = row()
        .key(format!("{key}-value"))
        .role("button")
        .label(format!("{label}: {value}"))
        .disabled(true)
        .h(CONTROL_MD)
        .pl(12.0)
        .pr(8.0)
        .gap(8.0)
        .center_y()
        .radius(RADIUS_CONTROL)
        .fill(t.surface)
        .opacity(0.4)
        .child(text(value.to_string()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).nowrap())
        .child(icons::glyph(&icons::ARROW_DOWN_01, IconSize::S14, t.ink3));
    with_shadows(trigger, shadow_btn(t))
}

/// An autosaved text's state after its last save.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum SaveState {
    #[default]
    Idle,
    Saved,
    Error,
}

/// `SaveMark`: "Saved" with a tick, "Not saved", or nothing.
pub fn save_mark(look: Look, key: &str, state: SaveState) -> Option<El> {
    let t = look.t;
    match state {
        SaveState::Idle => None,
        SaveState::Error => Some(text("Not saved").key(key).font(look.ui(TEXT_12)).color(t.red_ink).role("alert")),
        SaveState::Saved => Some(
            row()
                .key(key)
                .gap(4.0)
                .center_y()
                .child(icons::glyph(&icons::TICK_02, IconSize::S12, t.ink3))
                .child(text("Saved").font(look.ui(TEXT_12)).color(t.ink3)),
        ),
    }
}

/// Mono text at 12, as the Project page's patterns and commands show.
pub fn mono12(look: Look) -> TextStyle {
    TextStyle { size: 12.0, line_height: 18.0, ..look.ap.code() }
}

/// What a text field shows besides its text.
#[derive(Clone, Copy, Debug, Default)]
pub struct Field<'a> {
    pub key: &'a str,
    pub label: &'a str,
    pub placeholder: &'a str,
    pub mono: bool,
    /// A text area this many lines tall, rather than one line.
    pub rows: Option<usize>,
    pub max_len: Option<usize>,
    /// Read only, on the `field` fill.
    pub locked: bool,
    pub invalid: bool,
    /// Its width; the row's when unset.
    pub width: Option<f32>,
    /// One line's height when not [`CONTROL_MD`].
    pub height: Option<f32>,
    /// A text area's line height when not the font's.
    pub line: Option<f32>,
    /// On the surface inside a faint line, padded 12, as the Project page's own fields are; the `field` fill when locked.
    pub plain: bool,
    /// Runs after each keystroke, to arm an autosave for when typing pauses.
    pub on_type: Option<fn(&mut State)>,
}

/// A field that saves when it loses focus and, on one line, on Return: `access` routes typing into the state and
/// `commit` saves what changed.
pub fn field(
    look: Look,
    spec: Field,
    edit: &TextEdit,
    access: impl for<'a> Fn(&'a mut State) -> &'a mut TextEdit + 'static,
    commit: impl Fn(&mut State) + Clone + 'static,
) -> El {
    let t = look.t;
    let font = if spec.mono { mono12(look) } else { look.ui(weight(TEXT_13, REGULAR)) };
    let font = match spec.line {
        Some(line_height) => TextStyle { line_height, ..font },
        None => font,
    };
    let blur = commit.clone();
    let mut input = text_input(edit, font)
        .key(spec.key)
        .label(spec.label)
        .placeholder(spec.placeholder, t.ink3)
        .caret(t.ink, t.accent.alpha(0.25))
        .color(if spec.locked { t.ink2 } else { t.ink })
        .grow(1.0)
        .min_w(0.0);
    if let Some(n) = spec.max_len {
        input = input.max_len(n);
    }
    if !spec.locked {
        input = input.on_edit(access).on_focus_change(move |s: &mut State, focused, _: &mut Tx| {
            if !focused {
                blur(s);
            }
        });
        if let Some(typed) = spec.on_type {
            input = input.on_input_change(move |s: &mut State, _: &mut Tx| typed(s));
        }
    }
    let (fill, line) = match (spec.plain, spec.locked) {
        (true, false) => (t.surface, t.line),
        (true, true) => (t.field, t.line),
        (false, _) => (t.field, t.line_strong),
    };
    let pad = if spec.plain { 12.0 } else { 10.0 };
    let frame =
        row().key(format!("{}-box", spec.key)).radius(RADIUS_CONTROL).fill(fill).border(1.0, if spec.invalid { t.red } else { line });
    let frame = match spec.width {
        Some(w) => frame.w(w),
        None => frame.w_full(),
    };
    match spec.rows {
        None => {
            let input =
                if spec.locked { input.single_line() } else { input.single_line().on_submit(move |s: &mut State, _: &mut Tx| commit(s)) };
            frame.h(spec.height.unwrap_or(CONTROL_MD)).px(pad).center_y().child(input)
        }
        Some(lines) => frame.min_h(lines as f32 * spec.line.unwrap_or(18.0) + 16.0).px(pad).py(8.0).child(input.w_full()),
    }
}
