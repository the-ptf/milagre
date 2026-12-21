//! The microphone beside the send button (`ComposerMicrophone.tsx`, `DownloadRing.tsx`, `DictationNotice.tsx`): the
//! Dictate button; while the speech model downloads, a ring filling around a dropping arrow that cancels; while a take
//! runs, a capsule with Discard and Stop, whose red dot swells with the voice, or a spinner while the words are
//! recognized; and over it the notice a failed take leaves.

use rune::{Align, Beat, Easing, El, Icon, LoopSpec, Sequence, Side, Span, Tx, el, row, text};

use crate::app::State;
use crate::icons::{self, IconSize};
use crate::logic::dictation::{ErrorKind, Phase};
use crate::settings::voice::models::{megabytes, ring_icons};
use crate::theme::Look;
use crate::theme::elevation::{shadow_overlay, with_shadows};
use crate::theme::metrics::{RADIUS_CONTROL, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, SEMIBOLD, TEXT_12, weight};
use crate::ui::overlay::Layer;
use crate::workspace::chat::composer::bar::SEND_BUTTON;
use crate::workspace::chat::composer::prompt;

/// The microphone's key, which the notice hangs from.
pub const MIC: &str = "composer/dictation";
/// The capsule's buttons: `size-6`.
const CAPSULE_BUTTON: f32 = 24.0;
/// The stop button's red dot: `size-2.5 rounded-inline`, and how much its halo swells at full voice.
const STOP_DOT: f32 = 10.0;
const SWELL: f32 = 0.38;
/// `DroppingArrow`: a 14-point arrow in a 20-point well; `download-drop` runs 1.3 s.
const ARROW: f32 = 14.0;
const WELL: f32 = 20.0;
const DROP: f32 = WELL * 1.15;
/// The notice's `max-w-[320px]` and its arrow's 6-point half width.
const NOTICE_MAX: f32 = 320.0;
const NOTICE_ARROW: f32 = 6.0;

static DOWN_ARROW: Icon = Icon {
    name: "dictation-drop",
    view: 24.0,
    body: r#"<path d="M12 4v15M6 13l6 6 6-6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>"#,
};

/// The spinner's `border-2 border-line border-t-ink-2 border-r-ink-2` ring on a 16-point grid.
static SPIN_TRACK: Icon = Icon {
    name: "dictation-spin-track",
    view: 16.0,
    body: r#"<circle cx="8" cy="8" r="7" stroke="currentColor" stroke-width="2" fill="none"/>"#,
};
static SPIN_ARC: Icon = Icon {
    name: "dictation-spin-arc",
    view: 16.0,
    body: r#"<path d="M3.05 3.05A7 7 0 0 1 12.95 12.95" stroke="currentColor" stroke-width="2" fill="none"/>"#,
};

/// `download-drop`: in from above, a pause, out below.
static DROP_BEATS: [Beat; 4] = [
    Beat::new(0.0).opacity(0.0).translate(0.0, -DROP),
    Beat::new(0.455).opacity(1.0).easing(Easing::cubic(0.2, 0.8, 0.3, 1.0)),
    Beat::new(0.806).opacity(1.0),
    Beat::new(1.3).opacity(0.0).translate(0.0, DROP).easing(Easing::cubic(0.6, 0.0, 0.9, 0.4)),
];

/// The tooltip and label while the model downloads: "Downloading speech model · 12% of 574 MB".
pub fn download_copy(received: u64, total: u64) -> (String, String) {
    let percent = if total == 0 { 0 } else { (received as f64 / total as f64 * 100.0).round() as u64 };
    (
        format!("Downloading speech model \u{b7} {percent}% of {} MB", megabytes(total)),
        format!("Downloading speech model, {percent}%. Cancel"),
    )
}

/// The Dictate button's tooltip: "Dictate", or the fix-up model's name while it may rewrite the last take.
pub fn mic_help(fixing: Option<&str>) -> String {
    match fixing {
        Some("") => "Correcting names\u{2026}".into(),
        Some(model) => format!("Correcting names \u{b7} {model}"),
        None => "Dictate".into(),
    }
}

fn ring(look: Look, received: u64, total: u64) -> El {
    let t = look.t;
    let (help, label) = download_copy(received, total);
    let (track, arc) = ring_icons(if total == 0 { 0.0 } else { received as f32 / total as f32 });
    let arrow = el()
        .size(WELL, WELL)
        .center()
        .radius(WELL / 2.0)
        .clip_rounded(WELL / 2.0)
        .child(rune::icon(&DOWN_ARROW, ARROW).color(t.ink).looping(LoopSpec::sequence(Sequence::new(&DROP_BEATS).repeating())));
    el().key(format!("{MIC}/download"))
        .role("button")
        .label(label)
        .help(help)
        .size(SEND_BUTTON, SEND_BUTTON)
        .center()
        .radius(SEND_BUTTON / 2.0)
        .no_window_drag()
        .on_press(State::dictation_discard)
        .child(rune::icon(track, SEND_BUTTON).absolute(0.0, 0.0).color(t.line_strong))
        .children(arc.map(|arc| rune::icon(arc, SEND_BUTTON).absolute(0.0, 0.0).color(t.ink)))
        .child(arrow)
}

fn stop(look: Look, level: f64) -> El {
    let t = look.t;
    let halo = CAPSULE_BUTTON - 4.0;
    el().key(format!("{MIC}/stop"))
        .role("button")
        .label("Stop dictation")
        .help("Stop dictation")
        .size(CAPSULE_BUTTON, CAPSULE_BUTTON)
        .center()
        .no_window_drag()
        .on_press(State::dictation_stop)
        .child(
            el().size(halo, halo)
                .absolute(2.0, 2.0)
                .radius(halo / 2.0)
                .fill(t.red.alpha(0.25))
                .scale(1.0 + level.clamp(0.0, 1.0) as f32 * SWELL),
        )
        .child(el().size(STOP_DOT, STOP_DOT).radius(RADIUS_INLINE).fill(t.red))
}

fn spinner(look: Look) -> El {
    let t = look.t;
    el().size(CAPSULE_BUTTON, CAPSULE_BUTTON).center().a11y_hidden().child(
        el().size(16.0, 16.0)
            .child(rune::icon(&SPIN_TRACK, 16.0).absolute(0.0, 0.0).color(t.line))
            .child(rune::icon(&SPIN_ARC, 16.0).absolute(0.0, 0.0).color(t.ink2).looping(LoopSpec::rotation(1.0).fps(crate::ui::SPIN_FPS))),
    )
}

fn capsule(s: &State, look: Look) -> El {
    let t = look.t;
    let d = &s.dictation;
    let discard = el()
        .key(format!("{MIC}/discard"))
        .role("button")
        .label("Discard dictation")
        .help("Discard dictation")
        .size(CAPSULE_BUTTON, CAPSULE_BUTTON)
        .center()
        .radius(CAPSULE_BUTTON / 2.0)
        .hover_group_pointer()
        .no_window_drag()
        .on_press(State::dictation_discard)
        .child(icons::glyph(&icons::CANCEL_01, IconSize::S14, t.ink2).group_color(t.ink));
    let status = match d.phase() {
        Phase::Preparing | Phase::Downloading => "Preparing the microphone\u{2026}",
        Phase::Transcribing => "Finishing the last words\u{2026}",
        _ => "Dictating",
    };
    row()
        .key(format!("{MIC}/capsule"))
        .role("group")
        .label(status)
        .h(SEND_BUTTON)
        .px(4.0)
        .gap(4.0)
        .items_center()
        .radius(SEND_BUTTON / 2.0)
        .fill(t.hover)
        .child(discard)
        .child(if d.phase() == Phase::Recording { stop(look, d.level) } else { spinner(look) })
}

fn dictate(s: &State, look: Look) -> El {
    let t = look.t;
    let fixing = s.dictation.fixing;
    let button = el()
        .key(MIC)
        .role("button")
        .label("Dictate")
        .help(mic_help(fixing))
        .size(SEND_BUTTON, SEND_BUTTON)
        .center()
        .radius(SEND_BUTTON / 2.0)
        .hover(t.hover)
        .hover_group_pointer()
        .no_window_drag()
        .on_press(State::dictation_start)
        .child(icons::glyph(&icons::MIC_01, IconSize::S16, t.ink3).group_color(t.ink));
    let button = match fixing {
        Some(_) => button.description("Correcting names. Start a new dictation to replace the pending correction."),
        None => button,
    };
    match crate::settings::voice::shortcut_label(s) {
        Some(keys) => button.help_keys([keys]),
        None => button,
    }
}

/// The notice a failed take leaves over the microphone; Open Settings for the permission one.
fn notice(s: &State, look: Look) -> Option<El> {
    let t = look.t;
    let error = s.dictation.state.error.as_ref()?;
    let icon = match error.kind {
        ErrorKind::Permission | ErrorKind::NoSpeech => &icons::MIC_OFF_01,
        ErrorKind::Failed => &icons::ALERT_CIRCLE,
        ErrorKind::Interrupted => &icons::PAUSE_CIRCLE,
    };
    let font = look.ui(weight(TEXT_12, MEDIUM));
    let mut bubble = row()
        .key(format!("{MIC}/notice"))
        .role("alert")
        .label(error.message.clone())
        .max_w(NOTICE_MAX)
        .px(8.0)
        .py(6.0)
        .gap(6.0)
        .items_center()
        .radius(RADIUS_CONTROL)
        .fill(t.ink)
        .child(icons::glyph(icon, IconSize::S14, t.on_ink))
        .child(text(error.message.clone()).font(font).color(t.on_ink).wrap().min_w(0.0).shrink());
    if error.kind == ErrorKind::Permission {
        bubble = bubble.child(el().w(1.0).h(14.0).fill(t.on_ink.alpha(0.25))).child(
            row()
                .key(format!("{MIC}/open-settings"))
                .role("button")
                .label("Open Settings")
                .gap(2.0)
                .items_center()
                .no_window_drag()
                .on_press_tx(|s: &mut State, tx: &mut Tx| s.dictation_open_settings(tx))
                .child(text("Open Settings").font(look.ui(weight(TEXT_12, SEMIBOLD))).color(t.on_ink).nowrap())
                .child(icons::glyph(&icons::ARROW_RIGHT_01, IconSize::S12, t.on_ink)),
        );
    }
    let arrow = row().w_full().justify_end().pr(8.0).child(triangle(look));
    let notice = rune::col().items_end().child(with_shadows(bubble, shadow_overlay(t))).child(arrow);
    Some(notice.anchored(MIC_ANCHOR, Side::Top, Align::End, 8.0 - NOTICE_ARROW))
}

/// The key the notice hangs from: the span around whichever control the microphone shows.
const MIC_ANCHOR: &str = "composer/dictation/anchor";

/// The bubble's 6-point arrow, pointing down at the microphone.
fn triangle(look: Look) -> El {
    static TRIANGLE: Icon = Icon { name: "dictation-notice-arrow", view: 12.0, body: r#"<path d="M0 0H12L6 6Z" fill="currentColor"/>"# };
    el().size(NOTICE_ARROW * 2.0, NOTICE_ARROW)
        .clip_rounded(0.0)
        .child(rune::icon(&TRIANGLE, NOTICE_ARROW * 2.0).absolute(0.0, 0.0).color(look.t.ink))
}

/// The microphone as the bar shows it now, and its notice in `layer`. `None` while dictation is off.
pub fn view(s: &State, look: Look, layer: &mut Layer) -> Option<El> {
    if !s.dictation_shown() {
        return None;
    }
    let d = &s.dictation;
    let control = match s.dictation_download() {
        Some((received, total)) => ring(look, received, total),
        None if d.dictating() => capsule(s, look),
        None => dictate(s, look),
    };
    layer.extend(notice(s, look));
    Some(row().key(MIC_ANCHOR).child(control))
}

/// The provisional words' look in the prompt (`bg-hover text-ink-2 rounded-inline`), at the editor's offsets.
pub fn provisional_spans(s: &State, look: Look) -> Vec<Span> {
    let Some(range) = s.dictation.provisional else { return Vec::new() };
    let c = &s.composer;
    let source = c.prompt();
    let start = prompt::edit_offset(&source, range.start, c.known());
    let end = prompt::edit_offset(&source, range.end, c.known()).min(c.edit.text.len());
    if start >= end {
        return Vec::new();
    }
    vec![Span::new(start, end).color(look.t.ink2).bg(look.t.hover, 0.0)]
}
