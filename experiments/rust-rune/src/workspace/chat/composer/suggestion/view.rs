//! The tray's elements (`WorkSuggestionTray`): `rounded-t-window bg-surface px-2 pt-1.5 pb-5 shadow-raised`, a row
//! `min-h-8` with the mascot, the line (`text-13`, truncated; the name in medium) and the buttons, then the brief in a
//! scroll area of at most 8rem and the error.

use rune::{El, col, row, text};

use super::Shown;
use crate::app::State;
use crate::settings::angelo::look::mascot;
use crate::theme::Look;
use crate::theme::elevation::{shadow_raised, with_shadows};
use crate::theme::metrics::RADIUS_WINDOW;
use crate::theme::typography::{MEDIUM, REGULAR, TEXT_12, TEXT_13, weight};
use crate::ui::button::{Button, Size, Variant};
use crate::ui::motion::Press;

pub const TRAY: &str = "composer/suggestion";
pub const LINE: &str = "composer/suggestion/line";
pub const NOT_NOW: &str = "composer/suggestion/not-now";
pub const ACCEPT: &str = "composer/suggestion/accept";
pub const UNDO: &str = "composer/suggestion/undo";
pub const OPEN: &str = "composer/suggestion/open";
pub const BRIEF: &str = "composer/suggestion/brief";
const BRIEF_MAX: f32 = 128.0;
/// `pb-5`: the composer climbs over this foot.
pub const FOOT: f32 = 20.0;

fn keys(look: Look, label: &str, keys: &str, primary: bool) -> El {
    let t = look.t;
    let (main, muted) = if primary { (t.on_ink, t.on_ink.alpha(t.on_ink.a * 0.6)) } else { (t.ink2, t.ink3) };
    row()
        .gap(4.0)
        .center_y()
        .child(text(label.to_owned()).font(look.ui(weight(TEXT_13, MEDIUM))).color(main).nowrap())
        .child(text(keys.to_owned()).font(look.ui(weight(TEXT_12, REGULAR))).color(muted).nowrap())
}

fn line(look: Look, shown: &Shown<'_>) -> El {
    let t = look.t;
    let name = text(shown.name.to_owned()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).nowrap();
    let rest = |words: String| text(words).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink).nowrap().truncate().shrink();
    if shown.accepted {
        return row()
            .key(LINE)
            .grow(1.0)
            .min_w(0.0)
            .gap(4.0)
            .role("status")
            .label(format!("{} · Accepted as a separate task.", shown.name))
            .child(name)
            .child(rest("· Accepted as a separate task.".into()));
    }
    let title = shown.entry.title.clone();
    row()
        .key(LINE)
        .grow(1.0)
        .min_w(0.0)
        .gap(4.0)
        .role("button")
        .label(format!("{} · Separate task? {title}", shown.name))
        .expanded(shown.expanded)
        .on_press(|s: &mut State| s.suggestion_toggle_brief())
        .child(name)
        .child(rest(format!("· Separate task? {title}")))
}

fn buttons(look: Look, shown: &Shown<'_>, busy: bool, mac: bool) -> El {
    if shown.accepted {
        let can_undo = super::can_retract(shown.task);
        return row()
            .gap(8.0)
            .center_y()
            .child(
                Button::new(UNDO, "Undo")
                    .variant(Variant::Quiet)
                    .size(Size::Sm)
                    .disabled(busy || !can_undo)
                    .on_press(|s: &mut State, _| s.suggestion_act("undo"))
                    .build(look),
            )
            .child(
                Button::new(OPEN, "Open")
                    .variant(Variant::Secondary)
                    .size(Size::Sm)
                    .on_press(|s: &mut State, tx: &mut rune::Tx| s.suggestion_open(tx))
                    .build(look),
            );
    }
    let accept_keys = if mac { "⌘↵" } else { "Ctrl+↵" };
    row()
        .gap(8.0)
        .center_y()
        .child(keyed(look, NOT_NOW, Variant::Quiet, busy, keys(look, "Not now", "Esc", false), "Not now", |s| s.suggestion_act("dismiss")))
        .child(keyed(look, ACCEPT, Variant::Primary, busy, keys(look, "Accept", accept_keys, true), "Accept", |s| s.suggestion_accept()))
}

fn keyed(look: Look, key: &str, variant: Variant, busy: bool, content: El, label: &str, run: fn(&mut State)) -> El {
    let t = look.t;
    let button = row()
        .key(key.to_owned())
        .h(Size::Sm.height())
        .px(12.0)
        .center()
        .radius(crate::theme::metrics::RADIUS_CONTROL)
        .no_window_drag()
        .role("button")
        .label(label.to_owned())
        .child(content);
    let button = if variant == Variant::Primary {
        button.fill(t.ink).hover_fill(t.ink.alpha(t.ink.a * 0.9))
    } else {
        button.hover(t.hover).press_now(t.hover2)
    };
    crate::ui::button::enable(button, busy, Some(crate::ui::button::press(move |s: &mut State, _| run(s))))
}

/// The tray over the prompt, while a suggestion is pending or just accepted.
pub fn tray(s: &State, look: Look) -> Option<El> {
    let shown = super::shown(s)?;
    let t = look.t;
    let busy = s.angelo.suggestion.busy;
    let mac = cfg!(target_os = "macos");
    let top = row()
        .w_full()
        .min_h(32.0)
        .gap(8.0)
        .center_y()
        .child(mascot(look, 20.0, shown.color))
        .child(line(look, &shown))
        .child(buttons(look, &shown, busy, mac));
    let brief = shown.expanded.then(|| {
        let mode = shown.entry.permission_mode.clone().unwrap_or_default();
        let body = format!("{}\n{}\nPermission mode: {mode}", shown.entry.title, shown.entry.brief);
        col()
            .key(BRIEF)
            .w_full()
            .max_h(BRIEF_MAX)
            .px(4.0)
            .scroll(rune::ScrollSpec::default())
            .child(text(body).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink).wrap().selectable(true))
    });
    let error =
        (!shown.error.is_empty()).then(|| text(shown.error.to_owned()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.red_ink).wrap());
    let tray = col()
        .key(TRAY)
        .self_stretch()
        .px(8.0)
        .pt(6.0)
        .pb(FOOT)
        .corners([RADIUS_WINDOW, RADIUS_WINDOW, 0.0, 0.0])
        .fill(t.surface)
        .role("group")
        .label("Separate task suggestion")
        .on_hover_change(|s: &mut State, inside, _| super::hover(s, inside))
        .child(top)
        .children(brief)
        .children(error);
    Some(with_shadows(tray, shadow_raised(t)))
}
