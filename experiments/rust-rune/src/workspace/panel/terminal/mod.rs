//! The Terminals drawer under the Chat (`components/terminal/TerminalPanel.tsx`, `lib/terminal-store.ts`,
//! `lib/terminal-actions.ts`): each Chat's Terminals as tabs, the shown one's screen, the shell picker for new
//! Terminals and the drawer's height, which the user drags and the window keeps.
//!
//! The drawer is open per Chat, as main's store keeps it; `State::terminal_open` is the open Chat's switch, which
//! the shell's buttons and ⌘J flip. [`poll`] follows it: opening a Chat's drawer with no Terminal starts one, a
//! failed start closes it again with a notice, and the last Terminal ending closes it.
//!
//! | File          | What                                                                         |
//! | ------------- | ---------------------------------------------------------------------------- |
//! | `emulator.rs` | The `alacritty_terminal` screen: parsing, scrollback, selection, links       |
//! | `client.rs`   | Reads, input and sizes through the source's `terminal:*` calls               |
//! | `paint.rs`    | Metrics, colours and the grid rows                                           |
//! | `keys.rs`     | Keys, pastes and wheel steps as the bytes xterm sends                        |
//! | `input.rs`    | Typing, the pointer, the wheel, copy and paste on the screen                 |
//! | `view.rs`     | The drawer: header, tabs, shell picker, screen, context menu, resize handle  |
//! | `run.rs`      | The Run in Terminal button on shell code blocks                              |

pub mod client;
pub mod emulator;
pub mod input;
pub mod keys;
pub mod paint;
pub mod run;
pub mod scenes;
mod view;

#[cfg(test)]
mod tests;

use std::cell::Cell;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::mpsc::Receiver;

use rune::Tx;
use serde_json::{Map, Value};

pub use view::{drawer, full_stage};

use crate::workspace::tabs::stage::terminal_stage;

use self::client::{Session, call, landed};
use self::emulator::Size;
use self::paint::Metrics;
use crate::app::State;
use crate::data::terminal::{OpenTerminal, TerminalInfo, TerminalProfiles};

/// `TERMINAL_HEIGHT` in `terminal-store.ts`.
pub const HEIGHT: f32 = 280.0;
pub const MIN_HEIGHT: f32 = 120.0;
/// The drawer's height key in main's `localStorage`.
pub const HEIGHT_KEY: &str = "milagre.terminal.height";
/// The screen's key: what keyboard focus lands on.
pub const BODY: &str = "terminal/body";
/// How often the shell picker reads the shells again while the drawer shows.
const PROFILES_EVERY: f64 = 5.0;
/// xterm.js's cursor blink interval.
const BLINK: f64 = 0.6;

type Answer<T> = anyhow::Result<T>;

/// One Chat's Terminals (`ChatTerminals` in `terminal-store.ts`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ChatTerminals {
    /// Terminal ids, oldest first.
    pub ids: Vec<Arc<str>>,
    pub active: Option<Arc<str>>,
    pub open: bool,
}

struct Opening {
    chat: String,
    /// The Run button's block, whose label shows a failure.
    block: Option<String>,
    pending: Option<Receiver<Answer<TerminalInfo>>>,
}

/// Every Terminal the window follows and the drawer's state.
pub struct Terminals {
    pub chats: HashMap<String, ChatTerminals>,
    pub sessions: HashMap<Arc<str>, Session>,
    pub height: f32,
    /// The height a resize drag started from.
    pub drag: Option<f32>,
    pub profiles: Option<TerminalProfiles>,
    pub saving_shell: bool,
    /// The busy Terminal whose close asks "End …" first.
    pub armed: Option<Arc<str>>,
    /// The screen has keyboard focus.
    pub focused: bool,
    /// The font and cell size the last frame drew with.
    pub metrics: Cell<Option<Metrics>>,
    /// The screen's size in points at its last layout.
    pub body: [f32; 2],
    /// The OSC 8 link under the pointer.
    pub hovered_link: Option<String>,
    /// A link asking "Do you want to navigate to …?" before it opens.
    pub confirm_link: Option<String>,
    /// A Run button's failure, by its block's key.
    pub run_error: Option<(String, String)>,
    /// The cursor's blink: shown or not, and when typing or output last restarted it.
    pub blink_on: bool,
    pub activity: f64,
    /// Wheel travel short of a whole line, kept for the next step.
    pub wheel_rest: f32,
    pub clock: f64,
    synced: Option<String>,
    started: bool,
    opening: Option<Opening>,
    listing: Vec<(String, Receiver<Answer<Vec<TerminalInfo>>>)>,
    /// The `terminal:changed` pushes the lists were read after.
    pushes: u64,
    profiles_read: Option<Receiver<Answer<TerminalProfiles>>>,
    profiles_due: f64,
    shell_write: Option<Receiver<Answer<TerminalProfiles>>>,
    focus_next: Option<Arc<str>>,
    file: Option<PathBuf>,
}

impl Default for Terminals {
    fn default() -> Self {
        Terminals {
            chats: HashMap::new(),
            sessions: HashMap::new(),
            height: HEIGHT,
            drag: None,
            profiles: None,
            saving_shell: false,
            armed: None,
            focused: false,
            metrics: Cell::new(None),
            body: [0.0, 0.0],
            hovered_link: None,
            confirm_link: None,
            run_error: None,
            blink_on: true,
            activity: 0.0,
            wheel_rest: 0.0,
            clock: 0.0,
            synced: None,
            started: false,
            opening: None,
            listing: Vec::new(),
            pushes: 0,
            profiles_read: None,
            profiles_due: 0.0,
            shell_write: None,
            focus_next: None,
            file: None,
        }
    }
}

impl Terminals {
    /// The drawer as the window left it: its saved height (none in a test).
    pub fn load() -> Terminals {
        if cfg!(test) {
            return Terminals::default();
        }
        let file = crate::platform::state_dir().map(|dir| dir.join("terminal.json"));
        let height = file
            .as_ref()
            .and_then(|file| std::fs::read_to_string(file).ok())
            .and_then(|text| serde_json::from_str::<Map<String, Value>>(&text).ok())
            .and_then(|map| map.get(HEIGHT_KEY).and_then(Value::as_f64))
            .map(|height| height as f32)
            .filter(|height| height.is_finite() && *height >= MIN_HEIGHT)
            .unwrap_or(HEIGHT);
        Terminals { height, file, ..Terminals::default() }
    }

    /// Keeps the height the user dragged to.
    pub fn save_height(&self) {
        let Some(file) = &self.file else { return };
        let mut map = Map::new();
        map.insert(HEIGHT_KEY.to_owned(), Value::from(f64::from(self.height.round())));
        if let Err(error) = crate::platform::write_json(file, &Value::Object(map)) {
            eprintln!("terminal height: {error}");
        }
    }

    pub fn chat(&self, chat: Option<&str>) -> Option<&ChatTerminals> {
        self.chats.get(chat?)
    }

    /// The open Chat's shown Terminal.
    pub fn active(&self, chat: Option<&str>) -> Option<&Session> {
        self.sessions.get(self.chat(chat)?.active.as_ref()?)
    }

    pub fn active_mut(&mut self, chat: Option<&str>) -> Option<&mut Session> {
        let id = self.chats.get(chat?)?.active.clone()?;
        self.sessions.get_mut(&id)
    }

    /// The screen's size in cells for the body's last layout, or xterm's 80 by 24 before one.
    pub fn grid_size(&self) -> Size {
        match self.metrics.get() {
            Some(metrics) if self.body[0] > 0.0 && self.body[1] > 0.0 => Size {
                cols: ((self.body[0] / metrics.cell[0]).floor() as u16).max(2),
                rows: ((self.body[1] / metrics.cell[1]).floor() as u16).max(1),
            },
            _ => Size { cols: 80, rows: 24 },
        }
    }

    /// Restarts the cursor's blink on its visible half.
    pub fn touch(&mut self) {
        self.activity = self.clock;
        self.blink_on = true;
    }
}

/// Starts a Terminal in the open Chat, typing `command` into it (the Run button, which names its `block`).
pub fn open_new(s: &mut State, command: Option<String>, block: Option<String>) {
    let Some(chat) = (*s.open).clone() else { return };
    if s.terminals.opening.is_some() {
        return;
    }
    let size = s.terminals.grid_size();
    let request = OpenTerminal { chat: chat.as_str().into(), cwd: None, cols: size.cols, rows: size.rows, command };
    let source = s.source.clone();
    match call(&source, source.terminal_open(request)) {
        Ok(answer) => opened(s, &chat, block, answer),
        Err(pending) => s.terminals.opening = Some(Opening { chat, block, pending: Some(pending) }),
    }
}

pub fn show_or_open(s: &mut State) {
    let active = s.terminals.chat(s.open.as_deref()).and_then(|entry| entry.active.clone());
    if let Some(id) = active {
        show(s, &id);
    } else {
        open_new(s, None, None);
    }
}

pub fn stage(s: &mut State, id: &str) {
    let Some(chat) = (*s.open).clone() else { return };
    let focused = s.terminals.focused;
    let entry = s.terminals.chats.entry(chat).or_default();
    let id: Arc<str> = id.into();
    if entry.active.as_ref() != Some(&id) || !focused {
        entry.active = Some(id.clone());
        s.terminals.focus_next = Some(id);
    }
}

fn visible(s: &State) -> bool {
    terminal_stage(s).is_some() || (*s.terminal_open && !crate::workspace::tabs::sync::strip_shown(s))
}

/// Shows Terminal `id` and gives it the keyboard.
pub fn show(s: &mut State, id: &Arc<str>) {
    let Some(chat) = (*s.open).clone() else { return };
    if s.tabs_open_terminal(&chat, id) {
        return;
    }
    let entry = s.terminals.chats.entry(chat).or_default();
    entry.active = Some(id.clone());
    entry.open = true;
    *s.terminal_open = true;
    s.terminals.focus_next = Some(id.clone());
}

/// Closes Terminal `id`; a busy one asks first ("End …").
pub fn close(s: &mut State, id: &Arc<str>, tx: &mut Tx) {
    let Some(session) = s.terminals.sessions.get(id) else { return };
    let chat = session.info.chat.clone();
    if session.info.busy && s.terminals.armed.as_ref() != Some(id) {
        s.terminals.armed = Some(id.clone());
        return;
    }
    s.terminals.armed = None;
    let refocus = s.terminals.focused;
    let source = s.source.clone();
    let _ = call(&source, source.terminal_close(chat.clone(), id.clone()));
    remove(s, &chat, id);
    let next = s.terminals.chat(Some(&chat)).and_then(|entry| entry.active.clone());
    if refocus && let Some(next) = next {
        s.terminals.focus_next = Some(next);
    } else if refocus {
        tx.blur();
    }
    list(s, chat.to_string());
}

/// Chooses the shell new Terminals run (`terminal:setShell`); `None` is Automatic.
pub fn choose_shell(s: &mut State, shell: Option<String>) {
    let Some(chat) = (*s.open).clone() else { return };
    let source = s.source.clone();
    s.terminals.saving_shell = true;
    match call(&source, source.terminal_set_shell(chat.as_str().into(), shell)) {
        Ok(answer) => shell_chosen(s, answer),
        Err(pending) => s.terminals.shell_write = Some(pending),
    }
}

fn shell_chosen(s: &mut State, answer: Answer<TerminalProfiles>) {
    s.terminals.saving_shell = false;
    match answer {
        Ok(profiles) => s.terminals.profiles = Some(profiles),
        Err(error) => notify(s, &format!("Couldn't select a shell: {error}")),
    }
}

fn notify(s: &mut State, message: &str) {
    s.sidebar.book.history.notify(message, None);
}

fn list(s: &mut State, chat: String) {
    let source = s.source.clone();
    match call(&source, source.terminal_list(chat.as_str().into())) {
        Ok(Ok(terminals)) => apply_list(s, &chat, terminals),
        Ok(Err(_)) => {}
        Err(pending) => s.terminals.listing.push((chat, pending)),
    }
}

/// `terminal:changed`: every Chat this window shows Terminals for, and the open one, list theirs again.
fn follow(s: &mut State) -> bool {
    let pushes = s.source.topic("terminal:changed");
    if pushes == s.terminals.pushes {
        return false;
    }
    s.terminals.pushes = pushes;
    let mut chats: Vec<String> = s.terminals.chats.keys().cloned().chain((*s.open).clone()).collect();
    chats.sort();
    chats.dedup();
    for chat in chats {
        list(s, chat);
    }
    true
}

fn apply_list(s: &mut State, chat: &str, terminals: Vec<TerminalInfo>) {
    let current = s.open.as_deref() == Some(chat);
    let t = &mut *s.terminals;
    let entry = t.chats.entry(chat.to_owned()).or_default();
    for gone in entry.ids.iter().filter(|id| !terminals.iter().any(|info| &info.id == *id)) {
        t.sessions.remove(gone);
    }
    entry.ids = terminals.iter().map(|info| info.id.clone()).collect();
    for info in terminals {
        t.sessions.entry(info.id.clone()).or_insert_with(|| Session::new(info));
    }
    if !entry.active.as_ref().is_some_and(|active| entry.ids.contains(active)) {
        entry.active = entry.ids.last().cloned();
    }
    let was = entry.open;
    entry.open &= !entry.ids.is_empty();
    if current && was && !entry.open {
        *s.terminal_open = false;
    }
    let ids = entry.ids.clone();
    s.tabs_keep_terminals(chat, |id| ids.iter().any(|known| known.as_ref() == id));
}

fn add(s: &mut State, info: TerminalInfo) {
    let chat = info.chat.to_string();
    let id = info.id.clone();
    s.terminals.sessions.entry(id.clone()).or_insert_with(|| Session::new(info));
    let entry = s.terminals.chats.entry(chat.clone()).or_default();
    if !entry.ids.contains(&id) {
        entry.ids.push(id.clone());
    }
    if s.tabs_open_terminal(&chat, &id) {
        return;
    }
    let entry = s.terminals.chats.entry(chat.clone()).or_default();
    entry.active = Some(id.clone());
    entry.open = true;
    if s.open.as_deref() == Some(chat.as_str()) {
        *s.terminal_open = true;
    }
    s.terminals.focus_next = Some(id);
}

fn remove(s: &mut State, chat: &str, id: &Arc<str>) {
    s.terminals.sessions.remove(id);
    if s.terminals.armed.as_ref() == Some(id) {
        s.terminals.armed = None;
    }
    let Some(entry) = s.terminals.chats.get_mut(chat) else { return };
    entry.ids.retain(|known| known != id);
    if entry.active.as_ref() == Some(id) {
        entry.active = entry.ids.last().cloned();
    }
    entry.open &= !entry.ids.is_empty();
    if s.open.as_deref() == Some(chat) {
        *s.terminal_open = entry.open;
    }
    s.tabs_keep_terminals(chat, |known| known != id.as_ref());
}

fn land_opening(s: &mut State) -> bool {
    let Some(answer) = s.terminals.opening.as_mut().and_then(|opening| landed(&mut opening.pending)) else { return false };
    let Some(Opening { chat, block, .. }) = s.terminals.opening.take() else { return false };
    opened(s, &chat, block, answer);
    true
}

fn opened(s: &mut State, chat: &str, block: Option<String>, answer: Answer<TerminalInfo>) {
    match answer {
        Ok(info) => add(s, info),
        Err(error) => {
            match block {
                Some(block) => s.terminals.run_error = Some((block, format!("Couldn't run in Terminal: {error}"))),
                None => notify(s, &format!("Couldn't open a Terminal: {error}")),
            }
            let entry = s.terminals.chats.entry(chat.to_owned()).or_default();
            entry.open &= !entry.ids.is_empty();
            if s.open.as_deref() == Some(chat) {
                *s.terminal_open = entry.open;
            }
        }
    }
}

/// Follows the open Chat: its drawer's switch, a Chat change, the shells.
fn sync(s: &mut State) -> bool {
    let chat = (*s.open).clone();
    let mut changed = false;
    if !s.terminals.started || chat != s.terminals.synced {
        if s.terminals.started && s.terminals.synced.is_some() {
            *s.terminal_open = s.terminals.chat(chat.as_deref()).is_some_and(|entry| entry.open);
            s.terminals.profiles = None;
            s.terminals.profiles_due = 0.0;
            s.terminals.armed = None;
        }
        s.terminals.started = true;
        s.terminals.synced.clone_from(&chat);
        if let Some(chat) = chat.clone() {
            list(s, chat);
        }
        changed = true;
    }
    let Some(chat) = chat else { return changed };
    let want = *s.terminal_open;
    let entry = s.terminals.chats.entry(chat).or_default();
    if want == entry.open {
        return changed;
    }
    entry.open = want;
    if want {
        match entry.active.clone() {
            Some(active) => s.terminals.focus_next = Some(active),
            None => open_new(s, None, None),
        }
    }
    true
}

fn pump(s: &mut State, clock: f64) -> (bool, Option<f64>) {
    let source = s.source.clone();
    let active = s.terminals.chat(s.open.as_deref()).and_then(|entry| entry.active.clone());
    let mut changed = false;
    let mut due: Option<f64> = None;
    let mut ended = Vec::new();
    let terminals = &mut *s.terminals;
    for (id, session) in &mut terminals.sessions {
        let pumped = session.pump(&source, clock);
        changed |= pumped.changed;
        if pumped.changed && active.as_ref() == Some(id) {
            terminals.activity = clock;
        }
        due = [due, pumped.due].into_iter().flatten().reduce(f64::min);
        if session.ended {
            ended.push((session.info.chat.clone(), id.clone()));
        }
    }
    for (chat, id) in ended {
        remove(s, &chat, &id);
    }
    (changed, due)
}

fn shells(s: &mut State, clock: f64) -> (bool, Option<f64>) {
    let mut changed = false;
    if let Some(answer) = landed(&mut s.terminals.profiles_read) {
        if let Ok(profiles) = answer {
            s.terminals.profiles = Some(profiles);
        }
        changed = true;
    }
    if let Some(answer) = landed(&mut s.terminals.shell_write) {
        shell_chosen(s, answer);
        changed = true;
    }
    if !visible(s) || s.open.is_none() {
        return (changed, None);
    }
    if s.terminals.profiles_read.is_none() && clock >= s.terminals.profiles_due {
        s.terminals.profiles_due = clock + PROFILES_EVERY;
        let source = s.source.clone();
        let chat: Arc<str> = s.open.as_deref().unwrap_or_default().into();
        match call(&source, source.terminal_profiles(chat)) {
            Ok(Ok(profiles)) => {
                changed |= s.terminals.profiles.as_ref() != Some(&profiles);
                s.terminals.profiles = Some(profiles);
            }
            Ok(Err(_)) => {}
            Err(pending) => s.terminals.profiles_read = Some(pending),
        }
    }
    (changed, Some(s.terminals.profiles_due))
}

fn blink(s: &mut State, clock: f64) -> (bool, Option<f64>) {
    let visible = visible(s);
    let t = &mut *s.terminals;
    if !(t.focused && visible) {
        let changed = !t.blink_on;
        t.blink_on = true;
        return (changed, None);
    }
    let phase = ((clock - t.activity).max(0.0) / BLINK).floor();
    let on = phase as i64 % 2 == 0;
    let changed = on != t.blink_on;
    t.blink_on = on;
    (changed, Some(t.activity + (phase + 1.0) * BLINK))
}

/// `AppSpec::poll`: lands the Terminal calls, follows the open Chat, reads on and blinks the cursor.
pub fn poll(s: &mut State, clock: f64, tx: &mut Tx) -> bool {
    s.terminals.clock = clock;
    let mut changed = land_opening(s) | follow(s);
    let listed: Vec<_> = std::mem::take(&mut s.terminals.listing);
    for (chat, mut pending) in listed {
        let mut slot = Some(pending);
        match landed(&mut slot) {
            Some(Ok(terminals)) => {
                apply_list(s, &chat, terminals);
                changed = true;
            }
            Some(Err(_)) => changed = true,
            None => {
                pending = slot.expect("still pending");
                s.terminals.listing.push((chat, pending));
            }
        }
    }
    changed |= sync(s);
    changed |= land_opening(s);
    let (pumped, pump_due) = pump(s, clock);
    let (shells_changed, shells_due) = shells(s, clock);
    let (blinked, blink_due) = blink(s, clock);
    changed |= pumped || shells_changed || blinked;
    if let Some(id) = s.terminals.focus_next.clone()
        && visible(s)
        && s.terminals.chat(s.open.as_deref()).and_then(|entry| entry.active.as_ref()) == Some(&id)
    {
        s.terminals.focus_next = None;
        tx.focus_when_shown(BODY, false);
        if s.terminals.body[1] > 0.0
            && let Some(session) = s.terminals.sessions.get_mut(&id)
        {
            session.claim_now();
        }
        changed = true;
    }
    let waiting = s.terminals.opening.is_some()
        || !s.terminals.listing.is_empty()
        || s.terminals.profiles_read.is_some()
        || s.terminals.shell_write.is_some()
        || s.terminals.sessions.values().any(Session::busy);
    let due = [pump_due, shells_due, blink_due].into_iter().flatten().filter(|due| *due > clock).reduce(f64::min);
    if let Some(due) = due {
        tx.wake_at(if waiting { due.min(clock + 0.25) } else { due });
    } else if waiting {
        tx.wake_at(clock + 0.25);
    }
    changed
}
