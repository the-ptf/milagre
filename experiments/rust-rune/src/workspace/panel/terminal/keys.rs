//! What a key pressed in a Terminal does (`lib/terminal-keys.ts` and xterm.js's key encoding): ⌘ shortcuts are the
//! app's on macOS, everything else goes to the shell as xterm encodes it (named keys with the `1;<mods>` parameter,
//! Ctrl combinations as C0 bytes, Option typing the character macOS composed, as `macOptionIsMeta: false` does).
//! Off macOS, Ctrl+Shift+C and V copy and paste.

use alacritty_terminal::term::TermMode;
use rune::{Key, KeyEvent};

/// Where a key goes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum KeyRoute {
    /// Bytes for the program in front.
    Shell(Vec<u8>),
    /// The app's: a ⌘ shortcut, or a key with nothing to send.
    App,
    Copy,
    Paste,
    /// Shift+Page Up or Down: scrolls the scrollback by a page (up when positive), as xterm.js does.
    Page(i32),
}

const MAC: bool = cfg!(target_os = "macos");

/// The route of `key` while the program runs in `mode` (application cursor keys change the arrows, Home and End).
pub fn route(key: &KeyEvent, mode: TermMode) -> KeyRoute {
    route_on(key, mode, MAC)
}

pub fn route_on(key: &KeyEvent, mode: TermMode, mac: bool) -> KeyRoute {
    let m = key.mods;
    if mac && (m.cmd || m.logo) {
        return KeyRoute::App;
    }
    if mac && let Key::Command(c) = key.key {
        return typed(&c.to_string(), true, m.alt, m.shift);
    }
    if !mac && let Key::Command(c) = key.key {
        return match (c, m.shift) {
            ('c', true) => KeyRoute::Copy,
            ('v', true) => KeyRoute::Paste,
            (_, true) => KeyRoute::App,
            (c, false) => control_byte(c, false).map_or(KeyRoute::App, |byte| KeyRoute::Shell(meta(m.alt, vec![byte]))),
        };
    }
    let app_cursor = mode.contains(TermMode::APP_CURSOR);
    let param = 1 + u8::from(m.shift) + 2 * u8::from(m.alt) + 4 * u8::from(m.ctrl);
    let modified = param > 1;
    let csi = |letter: char| -> Vec<u8> {
        if modified {
            format!("\x1b[1;{param}{letter}").into_bytes()
        } else if app_cursor {
            format!("\x1bO{letter}").into_bytes()
        } else {
            format!("\x1b[{letter}").into_bytes()
        }
    };
    let ss3 = |letter: char| -> Vec<u8> {
        if modified { format!("\x1b[1;{param}{letter}").into_bytes() } else { format!("\x1bO{letter}").into_bytes() }
    };
    let tilde = |code: u8| -> Vec<u8> {
        if modified { format!("\x1b[{code};{param}~").into_bytes() } else { format!("\x1b[{code}~").into_bytes() }
    };
    let word_jump = m.alt && !m.shift && !m.ctrl;
    let bytes = match &key.key {
        Key::Left if word_jump => b"\x1bb".to_vec(),
        Key::Right if word_jump => b"\x1bf".to_vec(),
        Key::Up => csi('A'),
        Key::Down => csi('B'),
        Key::Right => csi('C'),
        Key::Left => csi('D'),
        Key::Home => csi('H'),
        Key::End => csi('F'),
        Key::PageUp if m.shift => return KeyRoute::Page(1),
        Key::PageDown if m.shift => return KeyRoute::Page(-1),
        Key::PageUp => tilde(5),
        Key::PageDown => tilde(6),
        Key::Insert => tilde(2),
        Key::Delete => tilde(3),
        Key::Function(n) => match n {
            1 => ss3('P'),
            2 => ss3('Q'),
            3 => ss3('R'),
            4 => ss3('S'),
            5 => tilde(15),
            6..=10 => tilde(17 + n - 6),
            11 | 12 => tilde(23 + n - 11),
            _ => return KeyRoute::App,
        },
        Key::Enter => meta(m.alt, b"\r".to_vec()),
        Key::Escape => meta(m.alt, b"\x1b".to_vec()),
        Key::Tab if m.shift => b"\x1b[Z".to_vec(),
        Key::Tab => meta(m.alt, b"\t".to_vec()),
        Key::Backspace if m.ctrl => meta(m.alt, vec![0x08]),
        Key::Backspace => meta(m.alt, vec![0x7f]),
        Key::Text(text) => return typed(text, m.ctrl, m.alt, m.shift),
        _ => return KeyRoute::App,
    };
    KeyRoute::Shell(bytes)
}

fn typed(text: &str, ctrl: bool, alt: bool, shift: bool) -> KeyRoute {
    if !ctrl {
        return KeyRoute::Shell(text.as_bytes().to_vec());
    }
    let mut chars = text.chars();
    match (chars.next(), chars.next()) {
        (Some(c), None) => control_byte(c, shift).map_or(KeyRoute::App, |byte| KeyRoute::Shell(meta(alt, vec![byte]))),
        _ => KeyRoute::App,
    }
}

fn meta(alt: bool, bytes: Vec<u8>) -> Vec<u8> {
    if alt {
        let mut out = vec![0x1b];
        out.extend(bytes);
        out
    } else {
        bytes
    }
}

/// The C0 byte xterm sends for Ctrl with `key`: letters and `@[\]^_` map to 0x00 to 0x1f, the digits 2 to 8 to their
/// VT220 equivalents, `/` to 0x1f and `?` to DEL.
pub fn control_byte(key: char, shift: bool) -> Option<u8> {
    let key = key.to_ascii_lowercase();
    Some(match key {
        'a'..='z' => key as u8 - b'a' + 1,
        '@' | '2' | ' ' => 0x00,
        '[' | '3' => 0x1b,
        '\\' | '4' => 0x1c,
        ']' | '5' => 0x1d,
        '^' | '6' => 0x1e,
        '_' | '7' | '/' => 0x1f,
        '-' if shift => 0x1f,
        '8' | '?' => 0x7f,
        _ => return None,
    })
}

/// What a paste sends: bracketed when the program asked for it (with any ESC taken out, so pasted text can't end the
/// bracket early), and with newlines as carriage returns, as a typed Enter sends (xterm's `prepareTextForTerminal`).
pub fn paste_bytes(text: &str, mode: TermMode) -> String {
    let text = text.replace("\r\n", "\r").replace('\n', "\r");
    if mode.contains(TermMode::BRACKETED_PASTE) { format!("\x1b[200~{}\x1b[201~", text.replace('\x1b', "")) } else { text }
}

/// The arrows a wheel step sends to a full-screen program (alternate screen): `lines` up when positive.
pub fn scroll_arrows(lines: i32, mode: TermMode) -> String {
    let letter = if lines > 0 { 'A' } else { 'B' };
    let one = if mode.contains(TermMode::APP_CURSOR) { format!("\x1bO{letter}") } else { format!("\x1b[{letter}") };
    one.repeat(lines.unsigned_abs() as usize)
}
