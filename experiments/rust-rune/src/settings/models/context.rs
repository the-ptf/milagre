//! The Context card (`ContextSettings.tsx`, `ContextBar.tsx`, `RangeSlider`'s context variant): a preview of the
//! composer's Compact chip, the host's thresholds with their markers and steppers, and the local display choices.

use std::f32::consts::FRAC_PI_2;

use rune::{Color, El, Phase, TextEdit, Tx, col, el, row, text, text_input};
use serde_json::{Value, json};

use super::super::PAGE_WIDTH;
use super::super::nav::NAV_WIDTH;
use super::super::rows::{Opt, check_box, lit, row_key, select_opts};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::colors::color;
use crate::theme::metrics::{CONTROL_MD, RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::button::enable;
use crate::ui::overlay::Layer;

/// The host's context settings (`ContextSettings`), as `normalizeContextSettings` keeps them.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Values {
    pub button: i64,
    pub auto: i64,
    pub auto_compact: bool,
    /// Tokens Claude compacts at; `None` is Claude's default.
    pub compact_window: Option<i64>,
}

/// `CONTEXT_DEFAULTS`.
pub const DEFAULTS: Values = Values { button: 70, auto: 85, auto_compact: false, compact_window: None };

impl Default for Values {
    fn default() -> Self {
        DEFAULTS
    }
}

fn percent(value: Option<f64>, fallback: i64, min: i64, max: i64) -> i64 {
    value.filter(|n| n.is_finite()).map_or(fallback, |n| n.round() as i64).clamp(min, max)
}

impl Values {
    /// The settings a host answer describes, normalized.
    pub fn read(value: &Value) -> Values {
        let window = value.get("compactWindow").and_then(Value::as_f64);
        Values {
            button: value.get("buttonThreshold").and_then(Value::as_f64).map_or(DEFAULTS.button, |n| n.round() as i64),
            auto: value.get("autoThreshold").and_then(Value::as_f64).map_or(DEFAULTS.auto, |n| n.round() as i64),
            auto_compact: value.get("autoCompact") == Some(&Value::Bool(true)),
            compact_window: window.filter(|n| n.is_finite()).map(|n| ((n / 1000.0).round() * 1000.0).clamp(100_000.0, 1_000_000.0) as i64),
        }
        .normalize()
    }

    /// `normalizeContextSettings`: the button between 5 and 90, automatic at least 5 above it and at most 95.
    pub fn normalize(self) -> Values {
        let button = percent(Some(self.button as f64), 70, 5, 90);
        Values { button, auto: percent(Some(self.auto as f64), 85, button + 5, 95), ..self }
    }

    fn of(self, handle: Handle) -> i64 {
        match handle {
            Handle::Button => self.button,
            Handle::Auto => self.auto,
        }
    }

    /// This with `handle` at `n`, normalized.
    pub fn with(self, handle: Handle, n: i64) -> Values {
        match handle {
            Handle::Button => Values { button: n, ..self },
            Handle::Auto => Values { auto: n, ..self },
        }
        .normalize()
    }
}

/// One of the two thresholds.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Handle {
    Button,
    Auto,
}

impl Handle {
    pub const BOTH: [Handle; 2] = [Handle::Button, Handle::Auto];

    fn key(self) -> &'static str {
        match self {
            Handle::Button => "buttonThreshold",
            Handle::Auto => "autoThreshold",
        }
    }

    fn word(self) -> &'static str {
        match self {
            Handle::Button => "button",
            Handle::Auto => "automatic",
        }
    }

    fn index(self) -> usize {
        match self {
            Handle::Button => 0,
            Handle::Auto => 1,
        }
    }
}

/// The preview's choice: 40%, 78% or a running turn at 78%.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Preview {
    Forty,
    #[default]
    SeventyEight,
    Running,
}

impl Preview {
    pub const ALL: [Preview; 3] = [Preview::Forty, Preview::SeventyEight, Preview::Running];

    pub fn percent(self) -> i64 {
        if self == Preview::Forty { 40 } else { 78 }
    }

    fn label(self) -> &'static str {
        match self {
            Preview::Forty => "40%",
            Preview::SeventyEight => "78%",
            Preview::Running => "Running",
        }
    }
}

pub const COMPACT_WINDOW_TITLE: &str = "Claude compacts at";
pub const COMPACT_WINDOW_DESCRIPTION: &str = "Claude Code may compact 1M-token models at 400K to save usage. Full window keeps all of it. Chats pick up a change when they next start.";
const COMPACT_WINDOW_MAX: i64 = 1_000_000;

/// `compactWindowLabel`.
pub fn compact_window_label(tokens: Option<i64>) -> String {
    match tokens {
        None => "Claude's default".into(),
        Some(tokens) if tokens >= COMPACT_WINDOW_MAX => "Full window (1M)".into(),
        Some(tokens) => format!("{}K tokens", (tokens as f64 / 1000.0).round() as i64),
    }
}

/// `compactWindowChoices`: Claude's default, 200K to 1M, and the current value, smallest first.
pub fn compact_window_choices(current: Option<i64>) -> Vec<Option<i64>> {
    let mut choices = vec![None, Some(200_000), Some(400_000), Some(600_000), Some(800_000), Some(COMPACT_WINDOW_MAX)];
    if !choices.contains(&current) {
        choices.push(current);
    }
    choices.sort_by_key(|tokens| tokens.unwrap_or(0));
    choices
}

/// The two percentage fields showing `values`.
pub fn fields(values: Values) -> [TextEdit; 2] {
    [TextEdit::new(values.button.to_string()), TextEdit::new(values.auto.to_string())]
}

/// `CONTEXT_GRADIENT`.
fn gradient() -> [(f32, Color); 4] {
    [(0.0, color("#78b1b1")), (0.55, color("#e0c271")), (0.78, color("#f1933e")), (1.0, color("#cf4e3e"))]
}

fn preview(s: &State, look: Look) -> El {
    let t = look.t;
    let page = &s.settings.pages.models;
    let store = &s.settings.store;
    let value = page.host.unwrap_or_default();
    let shown = page.preview.percent();
    let compact = store.compact_button_display == "always" || shown >= value.button;
    let mut choices = row().gap(4.0);
    for (i, choice) in Preview::ALL.into_iter().enumerate() {
        let on = page.preview == choice;
        let mut b = row()
            .key(format!("settings/context/preview/{i}"))
            .role("button")
            .label(choice.label())
            .checked(on)
            .focusable(true)
            .px(8.0)
            .py(4.0)
            .radius(RADIUS_CONTROL)
            .no_window_drag()
            .child(text(choice.label()).font(look.ui(weight(TEXT_12, REGULAR))).color(if on { t.ink } else { t.ink3 }))
            .on_press(move |s: &mut State| s.settings.pages.models.preview = choice);
        if on {
            b = b.fill(t.surface);
        }
        choices = choices.child(b);
    }
    let chip = (!value.auto_compact && (compact || store.show_context_size)).then(|| {
        let hot = shown >= value.button;
        let ink = if hot { t.orange_ink } else { t.ink2 };
        let mut chip = row().gap(8.0).center_y().px(8.0).py(4.0).radius(RADIUS_CONTROL);
        if hot {
            chip = chip.fill(t.orange.alpha(0.15));
        }
        chip.children(compact.then(|| {
            let words = if page.preview == Preview::Running { "After turn" } else { "Compact" };
            row()
                .gap(4.0)
                .center_y()
                .child(icons::glyph(&icons::CLEAN, IconSize::S14, ink))
                .child(text(words).font(look.ui(weight(TEXT_12, REGULAR))).color(ink))
        }))
        .child(if store.show_context_size {
            text(format!("{shown}%")).font(look.ui(weight(TEXT_12, REGULAR))).color(ink)
        } else {
            icons::glyph(&icons::ARROW_DOWN_01, IconSize::S12, ink)
        })
    });
    let composer = row()
        .h(40.0)
        .px(12.0)
        .gap(8.0)
        .center_y()
        .radius(RADIUS_CARD)
        .border(1.0, t.line)
        .fill(t.surface)
        .child(text("Message the agent…").font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink3).grow(1.0).min_w(0.0).truncate())
        .children(chip)
        .child(
            el().key("settings/context/send")
                .role("img")
                .label("Send preview")
                .size(28.0, 28.0)
                .radius(14.0)
                .fill(t.ink)
                .center()
                .child(icons::glyph(&icons::ARROW_UP_01, IconSize::S16, t.surface)),
        );
    col()
        .padding(16.0)
        .gap(12.0)
        .fill(t.hover.alpha(t.hover.a * 0.4))
        .child(
            row().justify_between().center_y().child(text("Preview").font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3)).child(choices),
        )
        .child(composer)
}

fn words(look: Look, title: &str, description: &str) -> El {
    col()
        .grow(1.0)
        .min_w(0.0)
        .gap(4.0)
        .child(text(title).font(look.ui(weight(TEXT_13, REGULAR))).color(look.t.ink).w_full().wrap())
        .child(text(description).font(look.ui(weight(TEXT_12, REGULAR))).color(look.t.ink3).w_full().wrap())
}

fn divided(look: Look, s: &State, title: &str) -> El {
    let e = row().key(row_key(title)).w_full().padding(16.0).gap(24.0).center_y().border_sides([1.0, 0.0, 0.0, 0.0], look.t.line);
    if lit(s, title) { e.fill(look.t.hover2) } else { e }
}

fn check_row(
    look: Look,
    s: &State,
    title: &str,
    description: &str,
    on: bool,
    disabled: bool,
    toggle: impl Fn(&mut State, bool) + 'static,
) -> El {
    let r = divided(look, s, title)
        .role("checkbox")
        .label(title)
        .description(description)
        .checked(on)
        .no_window_drag()
        .child(words(look, title, description))
        .child(row().w(24.0).justify_end().child(check_box(look, on)));
    enable(r.hover(look.t.hover), disabled, Some(Box::new(move |e: El| e.on_press(move |s: &mut State| toggle(s, !on)))))
}

fn window_row(s: &State, look: Look, layer: &mut Layer, value: Values, disabled: bool) -> El {
    let choices = compact_window_choices(value.compact_window);
    let selected = choices.iter().position(|tokens| *tokens == value.compact_window).unwrap_or(0);
    let options = choices.iter().map(|tokens| Opt::new(compact_window_label(*tokens))).collect();
    let select = select_opts(look, s, "settings/compact-window", COMPACT_WINDOW_TITLE, options, selected, 180.0, layer, move |s, i, _| {
        let tokens = choices[i];
        s.context_save(json!({ "compactWindow": tokens }));
    });
    divided(look, s, COMPACT_WINDOW_TITLE)
        .role("group")
        .label(COMPACT_WINDOW_TITLE)
        .child(words(look, COMPACT_WINDOW_TITLE, COMPACT_WINDOW_DESCRIPTION))
        .child(enable(select, disabled, None))
}

fn marker(look: Look, handle: Handle, shown: Values, close: bool, disabled: bool, width: f32) -> El {
    let t = look.t;
    let at = shown.of(handle);
    let label_y = if close && handle == Handle::Auto { 38.0 } else { 0.0 };
    let ink = if handle == Handle::Button { t.orange_ink } else { t.ink };
    let ring = if handle == Handle::Button { t.orange } else { t.ink };
    let name = if handle == Handle::Button { "Compact button threshold" } else { "Automatic compaction threshold" };
    let knob = el()
        .key(format!("settings/context/{}", handle.key()))
        .role("slider")
        .label(name)
        .range_value(at as f64, 0.0, 100.0)
        .range_step(1.0)
        .absolute(-10.0, 21.0)
        .size(20.0, 20.0)
        .radius(10.0)
        .fill(t.surface)
        .border(3.0, ring)
        .no_window_drag();
    let knob = if disabled {
        knob.disabled(true)
    } else {
        knob.focusable(true)
            .on_step(move |s: &mut State, by: i32, _: &mut Tx| s.context_step(handle, i64::from(by)))
            .on_set_value(move |s: &mut State, n: f64, _: &mut Tx| s.context_set(handle, n.round() as i64))
            .on_drag(move |s: &mut State, d: &mut rune::Drag, _: &mut Tx| {
                if d.phase == Phase::Down {
                    d.data = at as f32;
                }
                s.context_drag_handle(handle, d.phase, d.data + d.dx * 100.0 / width.max(1.0), d.cancelled());
            })
    };
    let anchor = el()
        .w(0.0)
        .h_full()
        .child(
            row()
                .absolute(-20.0, label_y)
                .w(40.0)
                .justify_center()
                .child(text(format!("{at}%")).font(look.ui(weight(TEXT_11, MEDIUM))).color(ink).a11y_hidden()),
        )
        .child(knob);
    row()
        .absolute(0.0, 0.0)
        .w_full()
        .h_full()
        .child(el().w(0.0).grow(at.clamp(0, 100) as f32))
        .child(anchor)
        .child(el().w(0.0).grow((100 - at).clamp(0, 100) as f32))
}

/// The bar's width in the dialog the window holds: the page column less its padding and the block's
/// padding. A marker's drag turns pointer travel into percent with it.
pub fn bar_width(s: &State) -> f32 {
    let [w, h] = s.window;
    ((super::super::dialog_size(w, h).0 - NAV_WIDTH).min(PAGE_WIDTH) - 64.0 - 32.0).max(1.0)
}

fn bar(look: Look, s: &State, shown: Values, disabled: bool) -> El {
    let t = look.t;
    let close = shown.auto - shown.button < 12;
    let track = el()
        .absolute(0.0, 28.0)
        .w_full()
        .h(6.0)
        .radius(3.0)
        .fill(t.line_strong)
        .clip_rounded(3.0)
        .child(el().w_full().h(6.0).linear_gradient(FRAC_PI_2, gradient()))
        .a11y_hidden();
    let width = bar_width(s);
    let bar = col()
        .key("settings/context/bar")
        .role("img")
        .label(format!("Context 100% used; Compact at {}%; automatic at {}%", shown.button, shown.auto))
        .w_full()
        .h(if close { 64.0 } else { 48.0 })
        .mt(12.0)
        .no_window_drag()
        .child(track)
        .child(marker(look, Handle::Button, shown, close, disabled, width))
        .child(marker(look, Handle::Auto, shown, close, disabled, width));
    if disabled {
        return bar;
    }
    bar.on_drag(|s: &mut State, d: &mut rune::Drag, _: &mut Tx| {
        let width = d.w.max(1.0);
        s.context_drag(d.phase, d.start_x / width * 100.0, d.x / width * 100.0, d.cancelled());
    })
}

fn stepper(look: Look, s: &State, handle: Handle, value: Values, disabled: bool) -> El {
    let t = look.t;
    let i = handle.index();
    let button = |sign: &'static str, by: i64| {
        let verb = if by < 0 { "Decrease" } else { "Increase" };
        let b = row()
            .key(format!("settings/context/{}-{}", handle.key(), if by < 0 { "down" } else { "up" }))
            .role("button")
            .label(format!("{verb} {} threshold", handle.word()))
            .w(32.0)
            .h_full()
            .center()
            .no_window_drag()
            .hover(t.hover)
            .child(text(sign).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink));
        let patch = json!({ handle.key(): value.of(handle) + by });
        enable(b, disabled, Some(Box::new(move |e: El| e.on_press(move |s: &mut State| s.context_save(patch.clone())))))
    };
    let label = if handle == Handle::Button { "Compact button threshold percentage" } else { "Auto compact threshold percentage" };
    let style = look.ui(weight(TEXT_13, REGULAR));
    let field = if disabled {
        row().w(48.0).justify_center().child(text(value.of(handle).to_string()).font(style).color(t.ink)).opacity(0.4)
    } else {
        text_input(&s.settings.pages.models.fields[i], style)
            .key(format!("settings/context/{}-field", handle.key()))
            .label(label)
            .caret(t.ink, t.accent.alpha(0.25))
            .color(t.ink)
            .single_line()
            .align(rune::Align::Center)
            .w(48.0)
            .on_edit(move |s: &mut State| &mut s.settings.pages.models.fields[i])
            .on_submit(move |s: &mut State, _: &mut Tx| s.context_commit(handle))
            .on_focus_change(move |s: &mut State, focused, _: &mut Tx| {
                if !focused {
                    s.context_commit(handle);
                }
            })
    };
    let title = if handle == Handle::Button { "Compact button turns orange at" } else { "Auto compact at" };
    col().grow(1.0).w(0.0).gap(8.0).child(text(title).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink)).child(
        row().child(
            row()
                .h(CONTROL_MD)
                .center_y()
                .radius(RADIUS_CONTROL)
                .border(1.0, t.line_strong)
                .clip_rounded(RADIUS_CONTROL)
                .child(button("−", -1))
                .child(field)
                .child(text("%").font(style).color(t.ink))
                .child(button("+", 1)),
        ),
    )
}

fn thresholds(look: Look, s: &State, value: Values, shown: Values, disabled: bool) -> El {
    let t = look.t;
    let title = "Thresholds on this computer";
    let reset = row()
        .key(row_key("Reset to defaults"))
        .role("button")
        .label("Reset to defaults")
        .no_window_drag()
        .child(text("Reset to defaults").font(look.ui(weight(TEXT_11, REGULAR))).color(t.accent_ink));
    let reset = enable(
        if lit(s, "Reset to defaults") { reset.fill(t.hover2) } else { reset },
        disabled,
        Some(Box::new(|e: El| {
            e.on_press(|s: &mut State| s.context_save(json!({ "buttonThreshold": DEFAULTS.button, "autoThreshold": DEFAULTS.auto })))
        })),
    );
    let block = col()
        .key(row_key(title))
        .role("group")
        .label(title)
        .w_full()
        .padding(16.0)
        .border_sides([1.0, 0.0, 0.0, 0.0], t.line)
        .child(text(title).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink))
        .child(
            text("Drag either marker or enter a percentage. Auto compact waits for the reply to finish.")
                .font(look.ui(weight(TEXT_12, REGULAR)))
                .color(t.ink3)
                .mt(4.0)
                .w_full()
                .wrap(),
        )
        .child(bar(look, s, shown, disabled))
        .child(row().mt(8.0).gap(16.0).w_full().child(stepper(look, s, Handle::Button, value, disabled)).child(stepper(
            look,
            s,
            Handle::Auto,
            value,
            disabled,
        )))
        .child(
            row()
                .mt(16.0)
                .gap(12.0)
                .w_full()
                .justify_between()
                .child(text("Auto compact stays at least 5% above the button.").font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3))
                .child(reset),
        );
    if lit(s, title) { block.fill(t.hover2) } else { block }
}

/// The card.
pub fn card(s: &State, look: Look, layer: &mut Layer) -> El {
    let t = look.t;
    let page = &s.settings.pages.models;
    let store = &s.settings.store;
    let value = page.host.unwrap_or_default();
    let disabled = page.host.is_none() || s.settings_loading(super::SAVE);
    let shown = page.draft.unwrap_or(value);
    let size =
        check_row(look, s, "Context size beside Send", "Click it for usage and Compact now.", store.show_context_size, false, |s, on| {
            s.settings_change(|store| store.show_context_size = on);
        });
    let quiet = check_row(
        look,
        s,
        "Auto compact quietly",
        "Compacts at your limit without context controls or notifications.",
        value.auto_compact,
        disabled,
        |s, on| s.context_save(json!({ "autoCompact": on })),
    );
    let always = check_row(
        look,
        s,
        "Show Compact below threshold",
        "Off by default. The button appears only at your threshold.",
        store.compact_button_display == "always",
        false,
        |s, on| s.settings_change(|store| store.compact_button_display = if on { "always".into() } else { "threshold".into() }),
    );
    col()
        .key("settings/context")
        .role("group")
        .label("Context settings")
        .w_full()
        .radius(RADIUS_CARD)
        .border(1.0, t.line)
        .fill(t.surface)
        .clip_rounded(RADIUS_CARD)
        .child(preview(s, look))
        .child(size)
        .child(quiet)
        .child(window_row(s, look, layer, value, disabled))
        .child(thresholds(look, s, value, shown, disabled))
        .child(always)
        .children(page.error.as_ref().map(|error| {
            text(error.clone()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.red_ink).px(16.0).pb(16.0).role("alert").w_full().wrap()
        }))
}

impl State {
    /// A drag on the bar: the press picks the nearer marker, moves follow the pointer, the release saves.
    pub fn context_drag(&mut self, phase: Phase, start: f32, at: f32, cancelled: bool) {
        let page = &mut self.settings.pages.models;
        let Some(value) = page.host else { return };
        let shown = page.draft.unwrap_or(value);
        let handle = match page.dragging {
            Some(handle) => handle,
            None => {
                let nearest =
                    if (start - shown.button as f32).abs() <= (start - shown.auto as f32).abs() { Handle::Button } else { Handle::Auto };
                page.dragging = Some(nearest);
                nearest
            }
        };
        let n = (at.round() as i64).clamp(0, 100);
        let next = match handle {
            Handle::Button => shown.with(Handle::Button, n.min(shown.auto - 5)),
            Handle::Auto => shown.with(Handle::Auto, n),
        };
        if phase != Phase::Up && !cancelled {
            page.draft = Some(next);
            return;
        }
        page.dragging = None;
        let draft = page.draft.take();
        if let (false, Some(draft)) = (cancelled, draft) {
            self.context_save(json!({ "buttonThreshold": draft.button, "autoThreshold": draft.auto }));
        }
    }

    /// A drag that started on `handle`'s marker.
    pub fn context_drag_handle(&mut self, handle: Handle, phase: Phase, at: f32, cancelled: bool) {
        if phase == Phase::Down {
            self.settings.pages.models.dragging = Some(handle);
        }
        self.context_drag(phase, at, at, cancelled);
    }

    /// An arrow key on a marker.
    pub fn context_step(&mut self, handle: Handle, by: i64) {
        let Some(value) = self.settings.pages.models.host else { return };
        self.context_set(handle, value.of(handle) + by);
    }

    /// Assistive technology setting a marker.
    pub fn context_set(&mut self, handle: Handle, n: i64) {
        let Some(value) = self.settings.pages.models.host else { return };
        let next = value.with(handle, n);
        self.context_save(json!({ handle.key(): next.of(handle) }));
    }

    /// Enter or blur in a percentage field: a number saves, clamped; anything else puts the saved value back.
    pub fn context_commit(&mut self, handle: Handle) {
        let page = &mut self.settings.pages.models;
        let Some(value) = page.host else { return };
        let i = handle.index();
        let typed = page.fields[i].text.trim().parse::<f64>().ok().filter(|n| n.is_finite());
        match typed {
            Some(n) => {
                let next = value.with(handle, n.round() as i64);
                if next.of(handle) == value.of(handle) {
                    page.fields[i] = TextEdit::new(value.of(handle).to_string());
                } else {
                    self.context_save(json!({ handle.key(): next.of(handle) }));
                }
            }
            None => page.fields[i] = TextEdit::new(value.of(handle).to_string()),
        }
    }
}
