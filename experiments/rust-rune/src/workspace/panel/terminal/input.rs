//! The screen's input, as main's xterm.js takes it: keys to the shell (⌘ shortcuts left to the app, ⌘C and ⌘V
//! copying and pasting, ⌘W closing the Terminal), a press and drag selecting by character, word or line, a click on
//! an OSC 8 link asking before it opens, the wheel scrolling the scrollback (or sending arrows to a full-screen
//! program), and mouse reports for a program that asks for them.

use alacritty_terminal::index::Side;
use alacritty_terminal::term::TermMode;
use rune::{Drag, Key, KeyEvent, Phase, PointerEvent, Tx, WheelEvent};

use super::emulator::Pick;
use super::keys::{self, KeyRoute};
use super::{Terminals, close};
use crate::app::State;

const MAC: bool = cfg!(target_os = "macos");

/// The cell under a point in the screen's own points, and the side of it the point is on.
fn cell_at(t: &Terminals, x: f32, y: f32) -> Option<(u16, u16, Side)> {
    let metrics = t.metrics.get()?;
    let [cw, ch] = metrics.cell;
    let size = t.grid_size();
    let fx = (x / cw).max(0.0);
    let col = (fx.floor() as u16).min(size.cols.saturating_sub(1));
    let row = ((y / ch).max(0.0).floor() as u16).min(size.rows.saturating_sub(1));
    let side = if fx.fract() < 0.5 { Side::Left } else { Side::Right };
    Some((col, row, side))
}

/// A key while the screen has focus; whether it took it.
pub fn key(s: &mut State, key: &KeyEvent, tx: &mut Tx) -> bool {
    if MAC
        && key.mods.cmd
        && let Key::Command(c) = key.key
    {
        match c {
            'c' if !key.mods.shift => copy(s, tx),
            'v' if !key.mods.shift => paste(s, tx),
            'w' if !key.mods.shift && !key.mods.alt => {
                let active = s.terminals.chat(s.open.as_deref()).and_then(|entry| entry.active.clone());
                match active {
                    Some(id) => close(s, &id, tx),
                    None => return false,
                }
            }
            _ => return false,
        }
        return true;
    }
    let chat = (*s.open).clone();
    let Some(session) = s.terminals.active_mut(chat.as_deref()) else { return false };
    match keys::route(key, session.emulator.mode()) {
        KeyRoute::Shell(bytes) => {
            session.emulator.scroll_to_bottom();
            session.emulator.clear_selection();
            session.send(&String::from_utf8_lossy(&bytes));
            s.terminals.touch();
        }
        KeyRoute::App => return false,
        KeyRoute::Copy => copy(s, tx),
        KeyRoute::Paste => paste(s, tx),
        KeyRoute::Page(pages) => {
            let rows = i32::from(session.emulator.size().rows);
            session.emulator.scroll(pages * rows);
        }
    }
    true
}

/// Copies the selection and clears it (`copySelection`).
pub fn copy(s: &mut State, tx: &mut Tx) {
    let chat = (*s.open).clone();
    let Some(session) = s.terminals.active_mut(chat.as_deref()) else { return };
    let Some(text) = session.emulator.selection_text() else { return };
    session.emulator.clear_selection();
    tx.copy(text);
}

/// Pastes the clipboard's text, bracketed when the program asks; a clipboard with no text sends ^V (`paste`).
pub fn paste(_: &mut State, tx: &mut Tx) {
    tx.read_clipboard(|s: &mut State, content, _: &mut Tx| {
        let text = content.text().to_owned();
        let chat = (*s.open).clone();
        let Some(session) = s.terminals.active_mut(chat.as_deref()) else { return };
        let data = if text.is_empty() { "\x16".to_owned() } else { keys::paste_bytes(&text, session.emulator.mode()) };
        session.emulator.scroll_to_bottom();
        session.emulator.clear_selection();
        session.send(&data);
        s.terminals.touch();
    });
}

fn mouse_reporting(mode: TermMode) -> bool {
    mode.intersects(TermMode::MOUSE_MODE)
}

/// A mouse report for `button` at the cell, pressed or released (SGR when the program asked for it).
fn report(mode: TermMode, button: u8, col: u16, row: u16, pressed: bool) -> String {
    let (x, y) = (u32::from(col) + 1, u32::from(row) + 1);
    if mode.contains(TermMode::SGR_MOUSE) {
        return format!("\x1b[<{button};{x};{y}{}", if pressed { 'M' } else { 'm' });
    }
    let code = if pressed { button } else { 3 };
    let byte = |v: u32| char::from_u32(32 + v.min(223)).unwrap_or(' ');
    format!("\x1b[M{}{}{}", byte(u32::from(code)), byte(x), byte(y))
}

/// A press and drag on the screen.
pub fn drag(s: &mut State, d: &mut Drag, tx: &mut Tx) {
    let Some((col, row, side)) = cell_at(&s.terminals, d.x, d.y) else { return };
    let link = (d.phase == Phase::Up && d.clicks == 1 && d.dx.abs() < 4.0 && d.dy.abs() < 4.0)
        .then(|| s.terminals.active(s.open.as_deref()).and_then(|session| session.emulator.link_at(col, row)))
        .flatten();
    let chat = (*s.open).clone();
    let Some(session) = s.terminals.active_mut(chat.as_deref()) else { return };
    let mode = session.emulator.mode();
    if mouse_reporting(mode) {
        let data = match d.phase {
            Phase::Down => report(mode, 0, col, row, true),
            Phase::Move if mode.intersects(TermMode::MOUSE_DRAG | TermMode::MOUSE_MOTION) => report(mode, 32, col, row, true),
            Phase::Move => return,
            Phase::Up => report(mode, 0, col, row, false),
        };
        session.send(&data);
        return;
    }
    match d.phase {
        Phase::Down => {
            let pick = match d.clicks {
                1 => Pick::Cell,
                2 => Pick::Word,
                _ => Pick::Line,
            };
            session.emulator.select(col, row, side, pick);
        }
        Phase::Move => session.emulator.extend(col, row, side),
        Phase::Up => {
            if !session.emulator.has_selection() {
                session.emulator.clear_selection();
            }
            if let Some(link) = link {
                s.terminals.confirm_link = Some(link);
            }
        }
    }
    let _ = tx;
}

/// The wheel: the scrollback, arrows for a full-screen program, or wheel reports.
pub fn wheel(s: &mut State, e: WheelEvent, _: &mut Tx) -> bool {
    let Some(metrics) = s.terminals.metrics.get() else { return false };
    let lines = s.terminals.wheel_rest + e.dy / metrics.cell[1];
    let whole = lines.trunc() as i32;
    s.terminals.wheel_rest = lines - whole as f32;
    if whole == 0 {
        return true;
    }
    let at = cell_at(&s.terminals, e.x, e.y);
    let chat = (*s.open).clone();
    let Some(session) = s.terminals.active_mut(chat.as_deref()) else { return false };
    let mode = session.emulator.mode();
    if mouse_reporting(mode) {
        let (col, row, _) = at.unwrap_or((0, 0, Side::Left));
        let button = if whole > 0 { 64 } else { 65 };
        let data = (0..whole.unsigned_abs()).map(|_| report(mode, button, col, row, true)).collect::<String>();
        session.send(&data);
    } else if mode.contains(TermMode::ALT_SCREEN) && mode.contains(TermMode::ALTERNATE_SCROLL) {
        session.send(&keys::scroll_arrows(whole, mode));
    } else {
        session.emulator.scroll(whole);
    }
    true
}

/// The pointer over the screen: which link it is on.
pub fn hover(s: &mut State, p: PointerEvent, _: &mut Tx) {
    let link = cell_at(&s.terminals, p.x, p.y).and_then(|(col, row, _)| {
        let session = s.terminals.active(s.open.as_deref())?;
        session.emulator.link_at(col, row)
    });
    if link != s.terminals.hovered_link {
        s.terminals.hovered_link = link;
    }
}

/// Opens the link the user confirmed.
pub fn open_link(s: &mut State, tx: &mut Tx) {
    if let Some(link) = s.terminals.confirm_link.take() {
        let _ = tx.open_url(&link);
    }
}
