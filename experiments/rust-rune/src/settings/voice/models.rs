//! The speech model list (`SpeechModelChoice.tsx`): one row per model with its purpose, size and download state,
//! Accuracy and Speed dots, and at the right a Download button, a ring that cancels the download, or a ⋯ menu that
//! deletes it.

use std::sync::Mutex;

use rune::{El, Icon, col, el, row, text};
use rune_kit::{MenuItem, Placement};
use serde_json::json;

use super::{ModelState, SPEECH_MODELS, SpeechModel};
use crate::app::State;
use crate::data::LOCAL;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::{RADIUS_CARD, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::overlay::menu::menu;
use crate::ui::overlay::{Layer, Spot, Surfaces};

const TABULAR: &str = "'tnum' 1";

/// Bytes as whole megabytes, as main rounds them.
pub fn megabytes(bytes: u64) -> u64 {
    (bytes as f64 / 1e6).round() as u64
}

/// The line under a model's name: its purpose and size, and how far its download got.
pub fn detail(model: &SpeechModel, state: Option<&ModelState>, selected: bool) -> String {
    let size = megabytes(model.size);
    match state {
        Some(ModelState { received: Some(received), .. }) => format!("{} · {} of {size} MB", model.purpose, megabytes(*received)),
        Some(ModelState { ready: true, .. }) => format!("{} · {size} MB · Downloaded", model.purpose),
        _ => format!("{} · {size} MB{}", model.purpose, if selected { " · Downloads on your next take" } else { "" }),
    }
}

fn surfaces(s: &mut State) -> &mut Surfaces {
    &mut s.settings.surfaces
}

/// Starts `method` for model `id` and reads the download states now and again when it answers.
fn call(s: &mut State, method: &str, id: &str) {
    s.settings_request(format!("voice/{method}/{id}"), LOCAL, method, json!([id]), |s, _| super::load(s));
    super::load(s);
}

/// Picks a model and starts its download unless it is downloaded or downloading.
pub fn pick(s: &mut State, id: &'static str) {
    s.settings_change(|store| store.dictation_model = id.into());
    let state = s.settings.pages.voice.state(id);
    if !state.is_some_and(|state| state.ready || state.received.is_some()) {
        call(s, "app:dictation-download", id);
    }
}

fn dots(look: Look, label: &str, value: u8) -> El {
    let t = look.t;
    let mut marks = row().gap(2.0).a11y_hidden();
    for dot in 1..=3 {
        marks = marks.child(el().size(6.0, 6.0).radius(3.0).fill(if dot <= value { t.ink2 } else { t.line_strong }));
    }
    row()
        .gap(6.0)
        .center_y()
        .label(format!("{label} {value} of 3"))
        .child(text(label).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3).a11y_hidden())
        .child(marks)
}

/// The download ring's track and filled arc on a 24-unit grid, quantised to 2% (icons are static, so each step is
/// built once).
pub fn ring_icons(progress: f32) -> (&'static Icon, Option<&'static Icon>) {
    static TRACK: Icon = Icon {
        name: "voice-ring-track",
        view: 24.0,
        body: r#"<circle cx="12" cy="12" r="11" stroke="currentColor" stroke-width="2" fill="none"/>"#,
    };
    static ARCS: Mutex<Vec<Option<&'static Icon>>> = Mutex::new(Vec::new());
    let step = (progress.clamp(0.0, 1.0) * 50.0).round() as usize;
    if step == 0 {
        return (&TRACK, None);
    }
    let mut arcs = ARCS.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if arcs.len() < 51 {
        arcs.resize(51, None);
    }
    if let Some(arc) = arcs[step] {
        return (&TRACK, Some(arc));
    }
    let body: &'static str = if step == 50 {
        TRACK.body
    } else {
        let angle = step as f32 / 50.0 * std::f32::consts::TAU - std::f32::consts::FRAC_PI_2;
        let (x, y) = (12.0 + 11.0 * angle.cos(), 12.0 + 11.0 * angle.sin());
        let large = u8::from(step > 25);
        Box::leak(
            format!(r#"<path d="M12 1A11 11 0 {large} 1 {x:.3} {y:.3}" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"/>"#)
                .into_boxed_str(),
        )
    };
    let arc: &'static Icon = Box::leak(Box::new(Icon { name: "voice-ring-arc", view: 24.0, body }));
    arcs[step] = Some(arc);
    (&TRACK, Some(arc))
}

/// `DownloadRing`: a 24-point ring filled to `progress` around a cancel cross.
fn ring(look: Look, progress: f32) -> El {
    let t = look.t;
    let (track, arc) = ring_icons(progress);
    el().size(24.0, 24.0)
        .center()
        .a11y_hidden()
        .child(rune::icon(track, 24.0).absolute(0.0, 0.0).color(t.line_strong))
        .children(arc.map(|arc| rune::icon(arc, 24.0).absolute(0.0, 0.0).color(t.ink)))
        .child(icons::glyph(&icons::CANCEL_01, IconSize::S12, t.ink))
}

fn action(s: &State, look: Look, model: &'static SpeechModel, state: Option<&ModelState>, layer: &mut Layer) -> El {
    let t = look.t;
    let id = model.id;
    match state {
        Some(ModelState { received: Some(received), .. }) => row()
            .key(format!("settings/speech-model/{id}/cancel"))
            .role("button")
            .label(format!("Cancel the {} download", model.name))
            .focusable(true)
            .size(28.0, 28.0)
            .center()
            .radius(14.0)
            .no_window_drag()
            .child(ring(look, *received as f32 / model.size as f32))
            .on_press(move |s: &mut State| call(s, "app:dictation-cancel", id)),
        Some(ModelState { ready: true, .. }) => {
            let key = format!("settings/speech-model/{id}/more");
            let label = format!("More for {}", model.name);
            let spot = Spot::of(&s.settings.surfaces, &key, &label);
            let trigger = row()
                .key(key.clone())
                .role("button")
                .label(label.clone())
                .expanded(spot.open)
                .size(28.0, 28.0)
                .center()
                .radius(RADIUS_CONTROL)
                .no_window_drag()
                .child(icons::glyph(&icons::MORE_HORIZONTAL, IconSize::S16, t.ink2));
            let trigger = if spot.open { trigger.fill(t.hover) } else { trigger.hover(t.hover) };
            let delete = format!("Delete download · {} MB", megabytes(model.size));
            let rows = move |m: rune_kit::Menu| {
                m.placement(Placement::BottomEnd).item(
                    MenuItem::new(delete)
                        .key(format!("settings/speech-model/{id}/delete"))
                        .danger(true)
                        .lead(icons::glyph(&icons::DELETE_02, IconSize::S14, t.red_ink))
                        .on_select(move |s: &mut State| {
                            s.settings.surfaces.close();
                            call(s, "app:dictation-remove", id);
                        }),
                )
            };
            menu(look, spot, trigger, rows, surfaces, layer)
        }
        _ => row()
            .key(format!("settings/speech-model/{id}/download"))
            .role("button")
            .label(format!("Download {}", model.name))
            .focusable(true)
            .h(28.0)
            .px(10.0)
            .gap(6.0)
            .center_y()
            .radius(RADIUS_CONTROL)
            .fill(t.hover)
            .hover(t.hover2)
            .no_window_drag()
            .child(icons::glyph(&icons::DOWNLOAD_04, IconSize::S14, t.ink))
            .child(text("Download").font(look.ui(weight(TEXT_12, MEDIUM))).color(t.ink).nowrap())
            .on_press(move |s: &mut State| call(s, "app:dictation-download", id)),
    }
}

fn model_row(s: &State, look: Look, index: usize, model: &'static SpeechModel, layer: &mut Layer) -> El {
    let t = look.t;
    let selected = s.settings.store.dictation_model == model.id;
    let state = s.settings.pages.voice.state(model.id);
    let line = detail(model, state, selected);
    let id = model.id;
    let choice = row()
        .key(format!("settings/speech-model/{id}"))
        .role("radio")
        .label(model.name)
        .description(line.clone())
        .checked(selected)
        .focusable(true)
        .grow(1.0)
        .min_w(0.0)
        .h_full()
        .gap(12.0)
        .center_y()
        .no_window_drag()
        .child(
            el().w(16.0)
                .a11y_hidden()
                .children(selected.then(|| icons::glyph(&icons::TICK_02, IconSize::S16, t.accent_ink).icon_stroke_scale(2.2 / 1.8))),
        )
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .gap(2.0)
                .child(text(model.name).font(look.ui(weight(TEXT_13, if selected { SEMIBOLD } else { MEDIUM }))).color(t.ink).truncate())
                .child(text(line).font(look.ui(weight(TEXT_12, REGULAR)).features(TABULAR)).color(t.ink3).truncate()),
        )
        .child(row().w(176.0).gap(12.0).center_y().child(dots(look, "Accuracy", model.accuracy)).child(dots(look, "Speed", model.speed)))
        .on_press(move |s: &mut State| pick(s, id));
    row()
        .key(format!("settings/speech-model/{id}/row"))
        .w_full()
        .h(if index > 0 { 59.0 } else { 60.0 })
        .pl(16.0)
        .pr(12.0)
        .gap(12.0)
        .center_y()
        .child(choice)
        .child(row().w(104.0).justify_end().child(action(s, look, model, state, layer)))
}

/// The list: a bordered card of every desktop speech model.
pub fn list(s: &State, look: Look, layer: &mut Layer) -> El {
    let t = look.t;
    let mut card = col()
        .key("settings/speech-models")
        .role("radiogroup")
        .label("Speech model")
        .focus_group()
        .w_full()
        .radius(RADIUS_CARD)
        .border(1.0, t.line)
        .fill(t.surface);
    for (index, model) in SPEECH_MODELS.iter().enumerate() {
        if index > 0 {
            card = card.child(row().w_full().h(1.0).child(el().w(44.0)).child(el().grow(1.0).h(1.0).fill(t.line)));
        }
        card = card.child(model_row(s, look, index, model, layer));
    }
    card
}
