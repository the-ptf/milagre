//! The quick box (`QuickBox` in `OrchestratorSidebarRow`): Angelo's shortcut (`orchestrator.open`) focuses the page's
//! box while the page shows, else opens a box over the window, where the palette sits, with the mascot before it
//! (`PebbleBox`): "What do you need?", Enter sends, Shift+Enter breaks the line, Escape or a press outside closes it.
//! A task sent flies from the box to Angelo's row, carried by that mascot; an answer that started no task opens the
//! page.

use rune::{El, TextEdit, Transition, Tx, col, el, row, text};
use serde_json::{Value, json};

use super::flight::Rect;
use crate::app::State;
use crate::data::LOCAL;
use crate::icons::{self, IconSize};
use crate::settings::angelo::look::mascot;
use crate::settings::keybindings::view::keycap;
use crate::theme::Look;
use crate::theme::elevation::{BLUR_OVERLAY, shadow_raised, with_shadows};
use crate::theme::metrics::RADIUS_WINDOW;
use crate::theme::typography::{REGULAR, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::field::entry;
use crate::ui::motion::{SWAP, spring};

pub const KEY: &str = "angelo/quick";
pub const INPUT: &str = "angelo/quick/input";
const SEND: &str = "angelo/quick/send";
const PEBBLE: f32 = 32.0;
const WIDTH: f32 = 640.0;
const HINTS: [(&str, &str); 3] = [("Enter", "send"), ("Shift+Enter", "new line"), ("Esc", "close")];

/// The open box: the draft, where its field and mascot sit, and the last error.
#[derive(Default)]
pub struct Quick {
    pub edit: TextEdit,
    pub sending: bool,
    pub error: Option<String>,
    pub field: Option<Rect>,
    pub pebble: Option<Rect>,
}

impl State {
    pub fn angelo_quick_open(&mut self, tx: &mut Tx) {
        let mut quick = Quick::default();
        quick.edit.focused = true;
        self.angelo.quick = Some(quick);
        tx.focus(INPUT, false);
    }

    pub fn angelo_quick_close(&mut self) {
        self.angelo.quick = None;
    }

    /// Enter: sends the draft (`sendOrchestratorTask`); the box closes once Angelo has it.
    pub fn angelo_quick_send(&mut self) {
        let Some(quick) = self.angelo.quick.as_mut() else { return };
        let words = quick.edit.text.trim().to_string();
        if words.is_empty() || quick.sending {
            return;
        }
        quick.sending = true;
        quick.error = None;
        let mode = self.settings.store.default_permission_mode.clone();
        self.settings_request(KEY, LOCAL, "orchestrator:send", json!([words, { "permissionMode": mode }]), |s, answer| {
            let Some(quick) = s.angelo.quick.as_mut() else { return };
            quick.sending = false;
            match answer {
                Ok(task) => s.angelo_quick_sent(&task),
                Err(error) => quick.error = Some(error.to_string()),
            }
        });
    }

    fn angelo_quick_sent(&mut self, task: &Value) {
        let quick = self.angelo.quick.take().unwrap_or_default();
        self.angelo_read();
        let Some(id) = task["id"].as_str() else {
            self.show_angelo();
            return;
        };
        let words = task["prompt"].as_str().unwrap_or(&quick.edit.text).to_string();
        if let (Some(from), Some(pebble)) = (quick.field, quick.pebble) {
            self.angelo_fly(id, &words, from, Some(pebble));
        }
    }
}

/// `orchestrator.open`: the page's box while the page shows, else the quick box opens or closes. Nothing while
/// Angelo is off or another dialog is up.
pub fn shortcut(s: &mut State, tx: &mut Tx) -> bool {
    if !s.angelo_enabled() {
        return false;
    }
    if s.angelo.quick.is_none() && (s.surfaces.any_open() || s.settings.open || s.palette.open) {
        return false;
    }
    if s.angelo.open && s.angelo.quick.is_none() {
        s.angelo.draft.focused = true;
        tx.focus(super::INPUT, false);
    } else if s.angelo.quick.is_some() {
        s.angelo_quick_close();
    } else {
        s.angelo_quick_open(tx);
    }
    true
}

fn hints(look: Look) -> El {
    let t = look.t;
    let mut line = row().key(format!("{KEY}/hints")).w_full().mt(8.0).gap(16.0).justify_center();
    for (keys, words) in HINTS {
        line = line.child(
            row()
                .gap(4.0)
                .center_y()
                .child(keycap(look, keys, false))
                .child(text(words).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink2)),
        );
    }
    line
}

/// The box over the window while it is open.
pub fn overlay(s: &State, look: Look, layer: &mut crate::ui::overlay::Layer) {
    let Some(quick) = &s.angelo.quick else { return };
    let t = look.t;
    let [w, h] = s.window();
    let ready = !quick.edit.text.trim().is_empty() && !quick.sending;
    let pebble = el()
        .key(format!("{KEY}/pebble"))
        .size(PEBBLE, PEBBLE)
        .on_layout_tx(|s: &mut State, rect: Rect, tx: &mut Tx| {
            if let Some(quick) = s.angelo.quick.as_mut() {
                quick.pebble = Some(rect);
            }
            tx.live_only();
        })
        .child(mascot(look, PEBBLE, &s.angelo.snapshot.color));
    let input = entry(look, &quick.edit, look.ui(weight(TEXT_13, REGULAR)), "What do you need?")
        .key(INPUT)
        .label("What should Angelo do?")
        .grow(1.0)
        .min_w(0.0)
        .min_h(20.0)
        .on_edit(|s: &mut State| {
            let angelo = &mut *s.angelo;
            match &mut angelo.quick {
                Some(quick) => &mut quick.edit,
                None => &mut angelo.scratch,
            }
        })
        .on_key_preview(|s: &mut State, ev, _: &mut Tx| {
            if ev.key == rune::Key::Enter && !(ev.mods.shift || ev.mods.alt || ev.mods.cmd || ev.mods.ctrl) {
                s.angelo_quick_send();
                return true;
            }
            false
        })
        .on_layout_tx(|s: &mut State, rect: Rect, tx: &mut Tx| {
            if let Some(quick) = s.angelo.quick.as_mut() {
                quick.field = Some(rect);
            }
            tx.live_only();
        });
    let send = el()
        .key(SEND)
        .role("button")
        .label("Send")
        .size(28.0, 28.0)
        .radius(14.0)
        .fill(t.ink)
        .center()
        .opacity(if ready { 1.0 } else { 0.4 })
        .child(icons::glyph(&icons::ARROW_UP_02, IconSize::S16, t.on_ink));
    let send = if ready { send.on_press(|s: &mut State| s.angelo_quick_send()) } else { send };
    let surface = col()
        .w_full()
        .padding(12.0)
        .gap(8.0)
        .radius(RADIUS_WINDOW)
        .fill(t.surface)
        .border(1.0, t.line)
        .child(row().w_full().gap(12.0).items_start().child(pebble).child(input))
        .child(row().w_full().h(28.0).center_y().justify_end().child(send));
    let dialog = col()
        .key(KEY)
        .role("dialog")
        .label(s.angelo.snapshot.name.clone())
        .w(WIDTH.min(w - 32.0))
        .gap(8.0)
        .child(with_shadows(surface, shadow_raised(t)))
        .children(quick.error.clone().map(|error| {
            text(error).key(format!("{KEY}/error")).font(look.ui(weight(TEXT_12, REGULAR))).color(t.red_ink).wrap().px(4.0).role("alert")
        }))
        .child(hints(look))
        .transition(Transition::scale(0.95).combined(Transition::opacity()))
        .token_motion(spring(SWAP, look.ap.motion))
        .modal_tx(true, |s: &mut State, _: &mut Tx| s.angelo_quick_close());
    layer.push(
        el().key(format!("{KEY}/scrim"))
            .absolute(0.0, 0.0)
            .w_full()
            .h_full()
            .fill(t.scrim)
            .backdrop_blur(BLUR_OVERLAY)
            .a11y_hidden()
            .transition(Transition::opacity())
            .token_motion(spring(SWAP, look.ap.motion)),
    );
    layer.push(col().absolute(0.0, 0.0).w_full().h_full().items_center().pt((h * 0.14).min(100.0)).child(dialog));
}
