//! The command palette (`CommandPalette.tsx`): ⌘K searches commands, Chats, Projects and Settings; ⌘⇧K, or its
//! "Search messages" row, searches messages in this Project or every one.
//!
//! - [`commands`]: the row type and the rules that pick and group rows.
//! - [`build`]: every row, in `buildCommands`' order.
//! - [`search`]: message search and its rows.
//! - [`host`]: message search on a host that searches its own Chats.
//! - `view`: the dialog.

pub mod build;
pub mod commands;
pub mod corpus;
pub mod fallback;
pub mod host;
pub mod scenes;
pub mod search;
mod view;

#[cfg(test)]
mod tests;

use std::cell::RefCell;
use std::path::PathBuf;
use std::rc::Rc;

use rune::{Key, KeyEvent, TextEdit, Tx};

use crate::app::State;
use crate::data::{ChatPatch, HostWrite};
use commands::{Action, ENTER_MESSAGES, Item, START_CHAT, command_rows, filter_items, group_rows, recent_items, remember, remembered_id};
pub use view::overlay;

/// The palette's field.
pub const INPUT: &str = "palette/input";
/// The file the recent commands live in, under the app's state folder (`milagre.recentCommands`).
pub const RECENT_FILE: &str = "recent-commands.json";

/// What the palette searches.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Mode {
    #[default]
    Commands,
    Messages,
}

/// Message search's filters (`MessageFilters`): this Project or every one, archived Chats or not.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Filters {
    pub here: bool,
    pub archived: bool,
}

type Found = (String, Filters, Rc<Vec<Item>>);

/// The palette: open or not, its mode and query, the row the arrows are on, and the recent commands.
#[derive(Default)]
pub struct Palette {
    pub open: bool,
    pub mode: Mode,
    pub query: TextEdit,
    /// The row chosen by the arrows or the pointer, with the query it was chosen for.
    pub selected: Option<(String, String)>,
    pub filters: Filters,
    /// Where the recent commands are saved; `None` keeps them in memory.
    pub file: Option<PathBuf>,
    /// The recent commands as this opening read them, so running one doesn't reshuffle the list.
    pub recent: Vec<String>,
    saved: Vec<String>,
    /// The rows of this opening.
    pub items: Rc<Vec<Item>>,
    /// The messages of this opening, for message search.
    pub corpus: Rc<corpus::Corpus>,
    found: RefCell<Option<Found>>,
    host: host::HostSearch,
    fallback: host::HostSearch,
    /// Commands whose surface this port doesn't draw, by id, oldest first.
    pub waiting: Vec<&'static str>,
}

impl std::fmt::Debug for Palette {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Palette").field("open", &self.open).field("mode", &self.mode).field("query", &self.query.text).finish()
    }
}

impl Palette {
    fn read_recent(&self) -> Vec<String> {
        let Some(file) = &self.file else { return self.saved.clone() };
        std::fs::read_to_string(file)
            .ok()
            .and_then(|text| serde_json::from_str::<Vec<serde_json::Value>>(&text).ok())
            .map(|ids| ids.into_iter().filter_map(|id| id.as_str().map(str::to_string)).take(commands::RECENT_LIMIT).collect())
            .unwrap_or_default()
    }

    fn remember(&mut self, id: &str) {
        let ids = remember(&self.read_recent(), id);
        if let Some(file) = &self.file
            && let Err(error) = crate::platform::write_json(file, &serde_json::json!(ids))
        {
            eprintln!("recent commands: {error}");
        }
        self.saved = ids;
    }

    /// The query this frame searches.
    pub fn text(&self) -> &str {
        &self.query.text
    }
}

impl State {
    /// Opens the palette in `mode` with an empty field.
    pub fn palette_open(&mut self, mode: Mode, tx: &mut Tx) {
        self.palette_show(mode);
        tx.focus(INPUT, false);
    }

    /// Opens the palette in `mode`, reading its rows and messages for this opening.
    pub fn palette_show(&mut self, mode: Mode) {
        if self.onboarding.active {
            return;
        }
        self.surfaces.close();
        let palette = &mut self.palette;
        palette.open = true;
        palette.mode = mode;
        palette.query = TextEdit::default();
        palette.query.focused = true;
        palette.selected = None;
        palette.recent = palette.read_recent();
        palette.found.replace(None);
        palette.host = host::HostSearch::default();
        palette.fallback = host::HostSearch::default();
        self.palette.items = Rc::new(build::build(self));
        self.palette.corpus = Rc::new(corpus::Corpus::read(self));
    }

    /// Types `query` into the open palette.
    pub fn palette_type(&mut self, query: &str) {
        let mut edit = TextEdit::new(query);
        edit.anchor = edit.text.len();
        edit.focus = edit.text.len();
        edit.focused = true;
        self.palette.query = edit;
    }

    pub fn palette_close(&mut self) {
        self.palette.open = false;
        self.palette.query = TextEdit::default();
        self.palette.selected = None;
    }

    /// ⌘K: opens the palette on commands, or closes it.
    pub fn palette_toggle(&mut self, tx: &mut Tx) {
        if self.palette.open { self.palette_close() } else { self.palette_open(Mode::Commands, tx) }
    }

    /// The rows on screen, by group.
    pub fn palette_groups(&self) -> Vec<(String, Vec<Item>)> {
        let palette = &self.palette;
        let query = palette.text();
        if palette.mode == Mode::Messages {
            return group_rows(self.palette_messages().to_vec());
        }
        let typed = !query.trim().is_empty();
        let mut matches = if typed { Vec::new() } else { recent_items(&palette.items, &palette.recent) };
        matches.extend(filter_items(&palette.items, query));
        let mut searching = false;
        if typed && !matches.iter().any(|item| !item.search_only) {
            if self.source.searches_messages() {
                let (found, waiting) = self.palette_fallback();
                matches.extend(found);
                searching = waiting;
            } else {
                matches.extend(palette.corpus.fallback(query));
            }
        }
        group_rows(command_rows(query, matches, !searching, true))
    }

    /// Message mode's rows for the query and filters, searched once per change.
    pub fn palette_messages(&self) -> Rc<Vec<Item>> {
        let palette = &self.palette;
        let key = (palette.text().to_string(), palette.filters);
        if let Some((query, filters, items)) = palette.found.borrow().as_ref()
            && (query, filters) == (&key.0, &key.1)
        {
            return items.clone();
        }
        let items = Rc::new(if self.source.searches_messages() { self.palette_host_rows() } else { palette.corpus.hits(&key.0, key.1) });
        palette.found.replace(Some((key.0, key.1, items.clone())));
        items
    }

    /// The rows in order, and the one the arrows and Enter act on.
    pub fn palette_results(&self) -> (Vec<Item>, Option<usize>) {
        let rows: Vec<Item> = self.palette_groups().into_iter().flat_map(|(_, items)| items).collect();
        let chosen = self.palette.selected.as_ref().filter(|(query, _)| *query == self.palette.query.text).map(|(_, id)| id.as_str());
        let index = chosen.and_then(|id| rows.iter().position(|item| item.id == id)).or((!rows.is_empty()).then_some(0));
        (rows, index)
    }

    /// Points the arrows at the row `id`.
    pub fn palette_select(&mut self, id: &str) {
        self.palette.selected = Some((self.palette.query.text.clone(), id.to_string()));
    }

    /// Moves the selection by `step`, wrapping at both ends.
    pub fn palette_move(&mut self, step: isize, tx: &mut Tx) {
        let (rows, index) = self.palette_results();
        let Some(index) = index else { return };
        let next = (index as isize + step).rem_euclid(rows.len() as isize) as usize;
        let id = rows[next].id.clone();
        self.palette_select(&id);
        tx.scroll_into_view(view::row_key(&id));
    }

    /// Switches between commands and messages, the field focused.
    pub fn palette_mode(&mut self, mode: Mode, tx: &mut Tx) {
        self.palette.mode = mode;
        self.palette.selected = None;
        tx.focus(INPUT, false);
    }

    /// Runs the selected row.
    pub fn palette_run_selected(&mut self, tx: &mut Tx) {
        let (rows, index) = self.palette_results();
        if let Some(item) = index.and_then(|i| rows.into_iter().nth(i)) {
            self.palette_run(item, tx);
        }
    }

    /// Runs `item`: the palette closes, a command from the list is remembered, then its action runs.
    pub fn palette_run(&mut self, item: Item, tx: &mut Tx) {
        if matches!(item.action, Action::EnterMessages) || item.id == ENTER_MESSAGES {
            self.palette_mode(Mode::Messages, tx);
            return;
        }
        self.palette_close();
        let id = remembered_id(&item.id).to_string();
        if id != START_CHAT && self.palette.items.iter().any(|known| known.id == id) {
            self.palette.remember(&id);
        }
        self.palette_act(item.action, tx);
    }

    fn palette_act(&mut self, action: Action, tx: &mut Tx) {
        match action {
            Action::Command(command) => self.run_command(command, tx),
            Action::AddProject => self.dialogs.open_add_project(),
            Action::Commit => crate::workspace::panel::pr::commit::open(self),
            Action::OpenInEditor(key) => self.sidebar_open_in_editor(&key, 0),
            Action::Reveal(key) => self.sidebar_reveal(&key, tx),
            Action::CopyPath(key) => self.sidebar_copy(&key, false, tx),
            Action::SetUnread(key, unread) => {
                if let Some(chat) = self.sidebar.data.chat_mut(&key) {
                    chat.unread = unread;
                }
                self.sidebar_send(HostWrite::PatchChat { chat: key, patch: ChatPatch::Unread(unread) });
                self.sidebar.refresh();
            }
            Action::Fork(key) => self.sidebar_send(HostWrite::ForkChat { chat: key }),
            Action::Reload(key) => self.sidebar_reload(&key),
            Action::OpenChat(key) => self.open_chat(&key),
            Action::SwitchProject(scope) => {
                let prefix = format!("{scope}#");
                let first = self.sidebar.lists.entries.iter().filter_map(|entry| entry.row()).find(|row| row.key.starts_with(&prefix));
                if let Some(key) = first.map(|row| row.key.clone()) {
                    self.open_chat(&key);
                }
            }
            Action::Settings(entry) => {
                self.open_settings(None);
                self.settings_jump(&entry, tx);
            }
            Action::Setting(change) => self.settings_change(|store| change(store)),
            Action::Message(chat, term) => {
                self.open_chat(&chat);
                crate::workspace::chat::find::toggle(self, tx);
                let mut query = TextEdit::new(term);
                query.focused = true;
                self.chat_column.find.query = query;
                crate::workspace::chat::find::step(self, 0, tx);
            }
            Action::EnterMessages => {}
            Action::StartChat(text) => {
                self.composer_new_chat(tx);
                let mut edit = TextEdit::new(text);
                edit.anchor = edit.text.len();
                edit.focus = edit.text.len();
                edit.focused = true;
                self.composer.edit = edit;
            }
            Action::BackToChat => self.close_settings(),
            Action::LinkPick(session) => self.link_pick(session),
            Action::Unported("routines.open") => self.open_routines(),
            Action::Unported("design-library") => self.designs_page_toggle(),
            Action::Unported(id) => self.palette.waiting.push(id),
        }
    }

    /// Runs the row bound to the command `id`, as a shortcut pressed in the palette does.
    fn palette_shortcut(&mut self, id: &str, tx: &mut Tx) -> bool {
        let Some(item) = self.palette.items.iter().find(|item| item.keybinding == Some(id)).cloned() else { return false };
        self.palette_run(item, tx);
        true
    }
}

fn messages_chord(ev: &KeyEvent) -> bool {
    ev.mods.cmd && ev.mods.shift && !ev.mods.alt && matches!(ev.key, Key::Command('k') | Key::Command('K'))
}

/// Main's defaults for the commands this port's keybinding catalog doesn't list yet.
const UNLISTED: [(&str, &str); 4] = [
    ("messages.search", "mod+shift+k"),
    ("worktree.new", "mod+shift+n"),
    ("pull-requests.open", "mod+shift+p"),
    ("orchestrator.open", "mod+shift+space"),
];

/// The keys a row shows for the command `id` ("⇧⌘K"), from the window's keymap.
pub fn chord_label(s: &State, id: &str) -> Option<String> {
    let chord = match crate::platform::commands::Command::from_id(id) {
        Some(command) => s.host.keymap.menu_chord(command)?.to_string(),
        None => UNLISTED.iter().find(|(unlisted, _)| *unlisted == id)?.1.to_string(),
    };
    crate::logic::keybindings::keys::key_label_for(&chord, cfg!(target_os = "macos"))
}

/// The palette's keys, before its field sees them.
pub fn keys(s: &mut State, ev: &KeyEvent, tx: &mut Tx) -> bool {
    if messages_chord(ev) {
        let next = if s.palette.mode == Mode::Messages { Mode::Commands } else { Mode::Messages };
        s.palette_mode(next, tx);
        return true;
    }
    let plain = !(ev.mods.cmd || ev.mods.ctrl || ev.mods.alt || ev.mods.logo);
    match ev.key {
        Key::Backspace if plain && s.palette.mode == Mode::Messages && s.palette.query.text.is_empty() => {
            s.palette_mode(Mode::Commands, tx);
            return true;
        }
        Key::Escape => {
            s.palette_close();
            return true;
        }
        Key::Down if plain => s.palette_move(1, tx),
        Key::Up if plain => s.palette_move(-1, tx),
        Key::Enter if plain => s.palette_run_selected(tx),
        Key::Tab => tx.focus(INPUT, false),
        _ => {
            let context = crate::platform::keys::context(s, true);
            let pressed = s.host.keymap.command_id(&context, |chord| chord.matches_tx(ev, tx)).map(str::to_string);
            return match pressed.as_deref() {
                Some("commandPalette.toggle") => {
                    s.palette_close();
                    true
                }
                Some(id) => s.palette_shortcut(id, tx),
                None => false,
            };
        }
    }
    true
}

/// `AppSpec::on_key`: ⌘⇧K opens message search from anywhere.
pub fn window_key(s: &mut State, ev: &KeyEvent, tx: &mut Tx) -> bool {
    if !messages_chord(ev) {
        return false;
    }
    if s.palette.open && s.palette.mode == Mode::Messages {
        s.palette_close();
    } else {
        s.palette_open(Mode::Messages, tx);
    }
    true
}
