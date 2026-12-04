//! Keyboard passthrough, Type and paste, and clipboard sync (`simulatorTyping` in `shared/simulator-typing.mjs`).
//! With the screen focused and the device controlled, keys go to the simulator as HID usages, held keys rise when
//! focus leaves, ⌘V pastes and ⌘C copies; Type and paste sends text, pastes the clipboard or copies the simulator's.
//! A note under the section, or a toast on the screen when the section is closed, says what happened for 4 seconds.

use rune::{Key, KeyEvent, TextEdit, Tx};
use serde_json::{Value, json};

use super::calls::SLOW_WAIT;
use super::geometry::key_usage;
use super::types::{Input, KeyPhase, Status};
use super::viewer::{self, INPUT, Viewer};
use crate::app::State;

pub const TEXT_LIMIT: usize = 2000;
pub const PASTE_LIMIT: usize = 65536;
/// How long a note shows as a toast, in seconds.
const TOAST: f64 = 4.0;

/// The typing section and the keys held on the simulator.
#[derive(Debug, Default)]
pub struct Typing {
    pub open: bool,
    pub draft: TextEdit,
    pub note: String,
    pub toast: Option<(String, f64)>,
    pub texting: bool,
    /// Keys down on the simulator, by physical key, with their usage.
    pub held: Vec<(String, u8)>,
    pub saw_key: bool,
    /// The screen has keyboard focus.
    pub focused: bool,
    /// The generation and control the held keys belong to.
    pub lease: String,
}

/// The viewer's status with keyboard and copy off without the keyboard capability (`typingStatus`).
pub fn status(v: &Viewer) -> Option<Status> {
    let status = v.status.clone()?;
    let keyboard = !super::geometry::hidden(&v.device, Some(&status)).keyboard;
    Some(Status { keyboard: status.keyboard && keyboard, copy: status.copy && keyboard, ..status })
}

/// `canType`: the display takes input and this viewer controls it, with a keyboard.
pub fn typable(v: &Viewer) -> bool {
    v.ready() && status(v).is_some_and(|status| status.controlling && status.keyboard)
}

/// `capturing`: keys go to the simulator.
pub fn capturing(v: &Viewer) -> bool {
    v.typing.focused && typable(v)
}

fn note(s: &mut State, text: &str) {
    let until = s.simulator.clock + TOAST;
    let Some(v) = s.simulator.viewer.as_mut() else { return };
    v.typing.note = text.to_owned();
    v.typing.toast = (!v.typing.open && !text.is_empty()).then(|| (text.to_owned(), until));
}

/// Opens or closes Type and paste.
pub fn toggle(s: &mut State, tx: &mut Tx) {
    let Some(v) = s.simulator.viewer.as_mut() else { return };
    if v.typing.open {
        close_section(v);
    } else {
        v.typing.open = true;
        v.typing.toast = None;
        tx.focus("simulator/type-text", false);
    }
}

fn close_section(v: &mut Viewer) {
    v.typing.open = false;
    v.typing.note.clear();
}

/// The note the open section shows while this viewer can't type.
pub fn section_note(v: &Viewer) -> String {
    if v.typing.open && !v.typing.texting && v.ready() && v.status.as_ref().is_some_and(|status| !status.controlling) {
        return "Take control to type into the simulator.".to_owned();
    }
    v.typing.note.clone()
}

/// Escape in the viewer, when the screen doesn't take it: closes Type and paste, then the extras, then leaves
/// focus mode or closes the panel.
pub fn escape(s: &mut State) {
    let Some(v) = s.simulator.viewer.as_mut() else { return };
    if v.typing.open {
        close_section(v);
    } else if v.extras {
        v.extras = false;
    } else {
        super::close_frame(s);
    }
}

fn send_text(s: &mut State, event: Input, done: fn(&mut State, &Value)) {
    let Some(v) = s.simulator.viewer.as_ref() else { return };
    if v.typing.texting || !typable(v) {
        return;
    }
    let event = match event {
        Input::Text(text) | Input::Paste(text) if text.is_empty() => return note(s, "The clipboard has no text to paste."),
        Input::Text(text) if text.chars().count() > TEXT_LIMIT => return note(s, "Type up to 2,000 characters at a time."),
        Input::Paste(text) if text.chars().count() > PASTE_LIMIT => return note(s, "Paste up to 64 KB of text at a time."),
        Input::Text(text) => Input::Text(text.replace("\r\n", "\n").replace('\r', "\n")),
        Input::Paste(text) => Input::Paste(text.replace("\r\n", "\n").replace('\r', "\n")),
        event => event,
    };
    note(s, if matches!(event, Input::Copy { .. }) { "Copying from the simulator..." } else { "Sending to the simulator..." });
    let Some(v) = s.simulator.viewer.as_mut() else { return };
    let (Some(id), Some(generation)) = (v.id.clone(), v.status.as_ref().map(|status| status.generation)) else { return };
    v.typing.texting = true;
    v.sequence += 1;
    let (epoch, computer) = (v.epoch, v.computer.clone());
    let args = json!([{ "viewerId": id, "sequence": v.sequence, "generation": generation, "event": event.to_json() }]);
    s.simulator_call(INPUT, &computer, "simulator:input", args, SLOW_WAIT, move |s, answer| {
        if let Some(v) = s.simulator.viewer.as_mut() {
            v.typing.texting = false;
        }
        if viewer::current(s, epoch).is_none() {
            return true;
        }
        match answer {
            Ok(result) if result.get("accepted").and_then(Value::as_bool) == Some(true) => done(s, &result),
            Ok(_) => note(s, "The simulator changed before the text arrived. Try again."),
            Err(error) => {
                let message = error.to_string();
                note(s, if message.is_empty() { "The simulator did not take the text." } else { &message });
            }
        }
        true
    });
}

/// Sends the section's text (Return, or the arrow).
pub fn submit(s: &mut State) {
    let Some(text) = s.simulator.viewer.as_ref().map(|v| v.typing.draft.text.clone()).filter(|text| !text.is_empty()) else { return };
    send_text(s, Input::Text(text), |s, _| {
        if let Some(v) = s.simulator.viewer.as_mut() {
            v.typing.draft = TextEdit::default();
        }
        note(s, "Sent to the simulator.");
    });
}

/// Pastes `text` from this computer's clipboard; `None` when it couldn't be read.
pub fn paste(s: &mut State, text: Option<String>) {
    let Some(text) = text else { return note(s, "Couldn't read the clipboard. Allow Milagre to paste, then try again.") };
    send_text(s, Input::Paste(text), |s, _| note(s, "Pasted into the simulator."));
}

/// Copy from simulator: the simulator's clipboard onto this computer's. `press` copies the selection first (⌘C).
pub fn copy(s: &mut State, press: bool) {
    send_text(s, Input::Copy { press }, |s, result| {
        let text = result.get("text").and_then(Value::as_str).unwrap_or_default();
        if text.is_empty() {
            return note(s, "The simulator clipboard is empty.");
        }
        s.simulator.clipboard = Some(text.to_owned());
        note(s, "Copied from the simulator.");
    });
}

/// The Paste clipboard button: reads this computer's clipboard, then pastes it.
pub fn paste_clipboard(s: &mut State, tx: &mut Tx) {
    let Some(v) = s.simulator.viewer.as_ref() else { return };
    if v.typing.texting || !typable(v) {
        return;
    }
    tx.read_clipboard(|s: &mut State, content: &rune::ClipboardContent, _: &mut Tx| {
        let text = content.text();
        paste(s, (!text.is_empty()).then(|| text.to_owned()));
    });
}

/// A key on the focused screen, by its physical code (`KeyA`, `ArrowLeft`): true when the simulator took it.
pub fn key_down(s: &mut State, key: &KeyEvent, code: &str, repeat: bool, tx: &mut Tx) -> bool {
    let Some(v) = s.simulator.viewer.as_mut() else { return false };
    if !capturing(v) {
        return false;
    }
    if key.mods.cmd {
        if key.is_command('v') {
            paste_clipboard(s, tx);
            return true;
        }
        if key.is_command('c') && status(v).is_some_and(|status| status.copy) {
            copy(s, true);
            return true;
        }
        return false;
    }
    let usage = key_usage(code);
    if usage == 0 {
        return false;
    }
    v.typing.saw_key = true;
    if repeat || v.typing.held.iter().any(|(held, _)| held == code) {
        return true;
    }
    v.typing.held.push((code.to_owned(), usage));
    let text = match &key.key {
        Key::Text(text) if text.chars().count() == 1 => Some((text.clone(), key.mods.shift)),
        _ => None,
    };
    viewer::push(s, Input::Key { phase: KeyPhase::Down, usage, key: text });
    true
}

/// A key rising: lifts it on the simulator if it went down there.
pub fn key_up(s: &mut State, code: &str) -> bool {
    let Some(v) = s.simulator.viewer.as_mut() else { return false };
    let Some(index) = v.typing.held.iter().position(|(held, _)| held == code) else { return false };
    let (_, usage) = v.typing.held.remove(index);
    viewer::push(s, Input::Key { phase: KeyPhase::Up, usage, key: None });
    true
}

/// The screen gaining or losing keyboard focus; losing it lifts every held key.
pub fn focus_changed(s: &mut State, focused: bool) {
    let Some(v) = s.simulator.viewer.as_mut() else { return };
    v.typing.focused = focused;
    if focused {
        return;
    }
    let held = std::mem::take(&mut v.typing.held);
    for (_, usage) in held {
        viewer::push(s, Input::Key { phase: KeyPhase::Up, usage, key: None });
    }
}
