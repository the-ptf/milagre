//! The sidebar's own state on [`State`]: its copy of the data, this device's choices, the lists drawn from them,
//! and what is open (a menu, a rename, the Link popovers, a drag). Every action applies its change here at once and
//! sends its [`HostWrite`] through the [`crate::data::DataSource`]; a write that does not answer at once is polled
//! from `AppSpec::poll`.

use std::rc::Rc;

use rune::{PointerPress, TextEdit, Tx};

use super::drag::DragState;
use super::free::GapAt;
use super::links::LinkOverlay;
use super::list::{ListPrefs, Lists, SidebarData, lists};
use super::undo::{Op, UndoBook, toast_secs};
use crate::app::State;
use crate::data::fixture::NOW;
use crate::data::{ActionReply, ChatPatch, DataFuture, DataSource, HostWrite, Millis, Polled, poll_once};
use crate::logic::lists::chat_row::{ChatRowField, ChatRowShow, DESKTOP_CHAT_ROW_SHOW};
use crate::logic::lists::chats::pin_order_at;
use crate::logic::lists::pins::{Pinnable, sessions_with_pins, set_pin};
use crate::logic::lists::undo_history::ToastButton;
use crate::platform::openers::{DetectedEditor, SearchPaths, detect_editors};

/// Reload Chat's notice once the host has it.
pub const RELOADED: &str = "Chat reloaded. Your next message starts a fresh agent.";

/// A row's open context menu: its Chat, where it opened, and which submenu shows.
#[derive(Clone, Debug, PartialEq)]
pub struct OpenMenu {
    pub key: String,
    pub at: PointerPress,
    pub submenu: Option<&'static str>,
}

pub struct SidebarState {
    pub data: SidebarData,
    pub prefs: ListPrefs,
    pub lists: Rc<Lists>,
    /// Counts the times the lists were drawn, for the virtual rows.
    pub generation: u64,
    /// The list goes back to its top on the next frame: it was regrouped or reordered.
    pub rewind: bool,
    pub show: ChatRowShow,
    /// The lists' "now" for a row's recency and a Done row's countdown, moved on every [`NOW_EVERY`].
    pub now: Millis,
    /// The wall clock [`now`](Self::now) reads: the live window's; unset, the fixture's `NOW` moved on by Rune's clock.
    pub wall: Option<fn() -> Millis>,
    pub menu: Option<OpenMenu>,
    /// The Filters menu and its open submenu.
    pub filters: Option<Option<&'static str>>,
    /// The footer's + menu is open.
    pub new_menu: bool,
    /// The layout and order menu a right-click on the sidebar opened, where.
    pub layout_menu: Option<PointerPress>,
    /// The Chat being renamed and its field.
    pub renaming: Option<(String, TextEdit)>,
    /// A field no view shows, for a kit input whose overlay closed this frame.
    pub scratch: TextEdit,
    pub book: UndoBook,
    /// When the toast on screen goes, on the window's clock, and its id.
    pub toast_until: Option<(u64, f64)>,
    pub drag: Option<DragState>,
    /// Free order, pointer drag: the dragged row closes its place and the gap opens where it would land.
    pub gap: Option<GapAt>,
    /// What the keyboard drag last said, for screen readers.
    pub announcement: String,
    pub links_open: Option<LinkOverlay>,
    pub next_link: usize,
    pub done_open: bool,
    /// The Snoozed section is open (`milagre.sidebarSnoozedOpen`).
    pub snoozed_open: bool,
    /// The collapsed rail's tile the pointer rests on: its Chat's key.
    pub rail_card: Option<String>,
    /// The Snooze options a row's button opened: its Chat and where.
    pub snooze_menu: Option<(String, PointerPress)>,
    /// The heading whose More menu is open.
    pub scope_menu: Option<String>,
    /// The Project the Remove dialog asks about.
    pub removing: Option<super::scope::Removing>,
    pub editors: Vec<DetectedEditor>,
    pending: Vec<DataFuture<ActionReply>>,
    loading: Option<DataFuture<SidebarData>>,
    /// The last write the host refused.
    pub error: Option<String>,
}

/// How often the rows' ages and the Done countdowns count on (`useDisplayNow(30_000)` in `ChatRow` and `DoneSection`).
pub const NOW_EVERY: f64 = 30.0;
const NOW_TICK: &str = "sidebar/now";

fn ages_shown(s: &State) -> bool {
    *s.sidebar_open
        && (s.sidebar.show.last_activity || s.sidebar.done_open || (s.sidebar.snoozed_open && !s.sidebar.lists.snoozed.is_empty()))
}

fn tick_now(s: &mut State) -> bool {
    if !ages_shown(s) {
        return false;
    }
    s.sidebar.now = s.sidebar_clock();
    s.sidebar.refresh();
    true
}

impl State {
    /// What the sidebar's wall clock reads now.
    pub fn sidebar_clock(&self) -> Millis {
        match self.sidebar.wall {
            Some(wall) => wall(),
            None => NOW + (self.timers.now() * 1000.0) as Millis,
        }
    }
}

impl SidebarState {
    /// Reads the sidebar's data; a source that does not answer at once fills it in from `poll`.
    pub fn load(source: std::sync::Arc<dyn DataSource>, open_families: &[String]) -> SidebarState {
        let saved = source.sidebar_prefs();
        let (data, loading) = match poll_once(SidebarData::load(source)) {
            Polled::Ready(result) => (result.unwrap_or_default(), None),
            Polled::Pending(future) => (SidebarData::default(), Some(future)),
        };
        let prefs = ListPrefs { open_families: open_families.iter().cloned().collect(), ..ListPrefs::default() };
        let mut state = SidebarState {
            data,
            prefs,
            lists: Rc::default(),
            generation: 0,
            rewind: false,
            show: DESKTOP_CHAT_ROW_SHOW,
            now: NOW,
            wall: None,
            menu: None,
            filters: None,
            new_menu: false,
            layout_menu: None,
            renaming: None,
            scratch: TextEdit::new(""),
            book: UndoBook::default(),
            toast_until: None,
            drag: None,
            gap: None,
            announcement: String::new(),
            links_open: None,
            next_link: 0,
            done_open: false,
            snoozed_open: true,
            rail_card: None,
            snooze_menu: None,
            scope_menu: None,
            removing: None,
            editors: detect_editors(&SearchPaths::system()),
            pending: Vec::new(),
            loading,
            error: None,
        };
        super::kept::apply(&mut state, &saved);
        state.refresh();
        state
    }

    /// A row's change is on its way to the host: a read now would show the row as it was.
    pub fn is_writing(&self) -> bool {
        !self.pending.is_empty()
    }

    /// Draws the lists again from the data and the choices.
    pub fn refresh(&mut self) {
        let mut drawn = lists(&self.data, &self.prefs, self.now);
        if let Some(gap) = &self.gap {
            super::free::open_gap(&mut drawn.entries, gap);
        }
        self.lists = Rc::new(drawn);
        self.generation += 1;
    }

    /// The open Chat's topmost listed ancestor when the open Chat itself sits in a folded family: that row shows as
    /// open (`standInRow`).
    pub fn stand_in(&self, open: Option<&str>) -> Option<String> {
        let open = open?;
        let shown = |key: &str| self.lists.entries.iter().filter_map(|entry| entry.row()).any(|row| row.key == key);
        if shown(open) {
            return None;
        }
        let (scope, _) = self.data.locate(open)?;
        let scope_key = self.data.scopes[scope].project.scope();
        let mut at = self.data.chat(open)?.parent.map(|id| scope_key.chat_key(id));
        let mut root = None;
        while let Some(key) = at {
            if shown(&key) {
                root = Some(key.clone());
            }
            at = self.data.chat(&key).and_then(|chat| chat.parent).map(|id| scope_key.chat_key(id));
        }
        root
    }

    /// The row a key names, from the lists or the Done section.
    pub fn row(&self, key: &str) -> Option<&super::list::Row> {
        self.lists
            .entries
            .iter()
            .filter_map(|entry| entry.row())
            .chain(self.lists.done.iter())
            .chain(self.lists.snoozed.iter())
            .find(|row| row.key == key)
    }

    /// The Chat's pin as this device shows it.
    pub fn pin_of(&self, key: &str) -> Option<f64> {
        let (scope, id) = self.data.locate(key)?;
        let data = &self.data.scopes[scope];
        let scope_key = data.project.scope();
        let pinned = sessions_with_pins(&data.state.sessions, scope_key.as_str(), &self.prefs.pins);
        let chat = pinned.as_ref().unwrap_or(&data.state.sessions).get(&id)?;
        chat.pinned().then(|| chat.pin_order().unwrap_or(0.0))
    }

    /// The pin orders of the scope's other pinned Chats, lowest first.
    pub fn pin_orders(&self, key: &str) -> Vec<f64> {
        let Some((scope, id)) = self.data.locate(key) else { return Vec::new() };
        let data = &self.data.scopes[scope];
        let scope_key = data.project.scope();
        let pinned = sessions_with_pins(&data.state.sessions, scope_key.as_str(), &self.prefs.pins);
        let mut orders: Vec<f64> = pinned
            .as_ref()
            .unwrap_or(&data.state.sessions)
            .values()
            .filter(|chat| chat.id != id && chat.pinned() && !chat.archived)
            .map(|chat| chat.pin_order().unwrap_or(0.0))
            .collect();
        orders.sort_by(f64::total_cmp);
        orders
    }
}

/// Whether a poll has nothing to do: no list or write in flight, no scroll to rewind, and the undo toast where it was.
fn sidebar_quiet(sidebar: &super::SidebarState, clock: f64, tx: &mut Tx) -> bool {
    if sidebar.rewind || sidebar.loading.is_some() || !sidebar.pending.is_empty() {
        return false;
    }
    match (sidebar.book.history.toast().map(|toast| toast.id), sidebar.toast_until) {
        (None, None) => true,
        (Some(id), Some((until_id, until))) if id == until_id && clock < until => {
            tx.wake_at(until);
            true
        }
        _ => false,
    }
}

impl State {
    /// Sends a write; one that does not answer at once is polled until it does.
    pub fn sidebar_send(&mut self, write: HostWrite) {
        match poll_once(self.source.write(write.into())) {
            Polled::Ready(Ok(_)) => {}
            Polled::Ready(Err(error)) => self.sidebar.error = Some(error.to_string()),
            Polled::Pending(future) => self.sidebar.pending.push(future),
        }
    }

    /// Reads the sidebar's data again, landing from `poll`: the Projects or computers it lists changed.
    pub fn sidebar_read_again(&mut self) {
        self.sidebar.loading = Some(SidebarData::load(self.source.clone()));
    }

    /// `AppSpec::poll`: the clock for the undo book, writes and a load still on their way, and the toast's timer.
    pub fn sidebar_poll(&mut self, clock: f64, tx: &mut Tx) -> bool {
        if ages_shown(self) && !self.timers.pending(NOW_TICK) {
            self.timers.every(NOW_TICK, NOW_EVERY, tick_now);
        }
        self.sidebar.book.tick(clock);
        if sidebar_quiet(&self.sidebar, clock, tx) {
            return false;
        }
        let sidebar = &mut self.sidebar;
        if std::mem::take(&mut sidebar.rewind) {
            tx.scroll_to_instant(super::LIST_SCROLL, 0.0, 0.0);
        }
        let mut changed = false;
        if let Some(future) = sidebar.loading.take() {
            match poll_once(future) {
                Polled::Ready(result) => {
                    let links = std::mem::take(&mut sidebar.data.links);
                    sidebar.data = result.unwrap_or_default();
                    if sidebar.data.links.is_empty() {
                        sidebar.data.links = links;
                    }
                    sidebar.refresh();
                    changed = true;
                }
                Polled::Pending(future) => sidebar.loading = Some(future),
            }
        }
        for future in std::mem::take(&mut sidebar.pending) {
            match poll_once(future) {
                Polled::Ready(Ok(_)) => {}
                Polled::Ready(Err(error)) => {
                    sidebar.error = Some(error.to_string());
                    changed = true;
                }
                Polled::Pending(future) => sidebar.pending.push(future),
            }
        }
        let shown = sidebar.book.history.toast().map(|toast| (toast.id, toast_secs(toast)));
        match (shown, sidebar.toast_until) {
            (Some((id, _)), Some((until_id, until))) if id == until_id => {
                if clock >= until {
                    sidebar.book.history.dismiss(id);
                    sidebar.toast_until = None;
                    changed = true;
                } else {
                    tx.wake_at(until);
                }
            }
            (Some((id, secs)), _) => {
                sidebar.toast_until = Some((id, clock + secs));
                tx.wake_at(clock + secs);
                changed = true;
            }
            (None, _) => sidebar.toast_until = None,
        }
        changed
    }

    /// Applies what the book queued and draws the lists again.
    pub fn sidebar_after_book(&mut self) {
        for op in self.sidebar.book.drain() {
            match op {
                Op::Done(key) => self.sidebar_set_done(&key, true),
                Op::Reopen(key) => self.sidebar_set_done(&key, false),
                Op::Snooze(key, until) => self.sidebar_set_snoozed(&key, Some(until)),
                Op::Wake(key) => self.sidebar_set_snoozed(&key, None),
                Op::Pin(key, order) => self.sidebar_set_pin(&key, order),
                Op::Archive(key) => self.sidebar_set_archived(&key, true),
                Op::Unarchive(key) => self.sidebar_set_archived(&key, false),
                Op::RemoveLink(id) => self.sidebar_remove_link(&id, false),
                Op::RestoreLink(link) => self.sidebar_restore_link(link),
            }
        }
        self.sidebar.refresh();
    }

    /// ⌘Z: takes the latest step back.
    pub fn sidebar_undo(&mut self) -> bool {
        let undone = self.sidebar.book.history.undo();
        self.sidebar_after_book();
        undone
    }

    /// ⇧⌘Z: does the latest undone step again.
    pub fn sidebar_redo(&mut self) -> bool {
        let redone = self.sidebar.book.history.redo();
        self.sidebar_after_book();
        redone
    }

    pub fn sidebar_toast_button(&mut self, button: ToastButton) {
        match button {
            ToastButton::Undo => self.sidebar_undo(),
            ToastButton::Redo => self.sidebar_redo(),
        };
    }

    fn sidebar_patch(&mut self, key: &str, patch: ChatPatch) {
        self.sidebar_send(HostWrite::PatchChat { chat: key.to_owned(), patch });
    }

    pub(super) fn sidebar_chat_slot(&mut self, key: &str) -> Option<&mut crate::data::Chat> {
        if self.sidebar.data.locate(key).is_some() {
            return self.sidebar.data.chat_mut(key);
        }
        let link = self.link.open.as_mut()?;
        let scope = link.opened.link.scope();
        key.rsplit_once('#')
            .filter(|(prefix, _)| *prefix == scope.as_str())
            .and_then(|(_, id)| link.opened.state.sessions.get_mut(&id.parse::<u64>().ok()?))
    }

    fn sidebar_set_done(&mut self, key: &str, done: bool) {
        let at = done.then_some(self.sidebar_clock());
        if let Some(chat) = self.sidebar_chat_slot(key) {
            chat.done_at = at;
        } else if !key.rsplit_once('#').is_some_and(|(scope, _)| crate::logic::identity::scopes::is_link_scope_key(scope)) {
            return;
        }
        self.sidebar_patch(key, ChatPatch::DoneAt(at));
    }

    fn sidebar_set_pin(&mut self, key: &str, order: Option<f64>) {
        let Some((scope, id)) = self.sidebar.data.locate(key) else { return };
        let data = &self.sidebar.data.scopes[scope];
        let sessions: Vec<_> = data.state.sessions.values().cloned().collect();
        self.sidebar.prefs.pins = set_pin(&self.sidebar.prefs.pins, data.project.scope().as_str(), &sessions, id, order);
        self.sidebar_send(HostWrite::Pin { chat: key.to_owned(), order });
        self.sidebar_keep();
    }

    fn sidebar_set_archived(&mut self, key: &str, archived: bool) {
        let Some(chat) = self.sidebar_chat_slot(key) else { return };
        chat.archived = archived;
        let write =
            if archived { HostWrite::ArchiveChat { chat: key.to_owned() } } else { HostWrite::UnarchiveChat { chat: key.to_owned() } };
        self.sidebar_send(write);
    }

    pub(super) fn sidebar_row_keys(&self, key: &str) -> Vec<String> {
        let tabs = self
            .sidebar
            .lists
            .entries
            .iter()
            .filter_map(|entry| entry.row())
            .find(|row| row.key == key)
            .map(|row| row.tab_chats.as_slice())
            .unwrap_or_default();
        std::iter::once(key.to_owned()).chain(tabs.iter().cloned()).collect()
    }

    pub fn sidebar_row_done(&mut self, key: &str) {
        self.sidebar_done_keys(self.sidebar_row_keys(key), "Back in Chats");
    }

    fn sidebar_done_keys(&mut self, keys: Vec<String>, undone_text: &str) {
        self.sidebar.menu = None;
        for key in &keys {
            self.sidebar_set_done(key, true);
        }
        self.sidebar.book.done(&keys, undone_text);
        self.sidebar_after_book();
    }

    /// Mark Done: the Chat leaves the list for the Done section; ⌘Z brings it back.
    pub fn sidebar_done(&mut self, key: &str) {
        self.sidebar_done_keys(vec![key.to_owned()], "Back in Chats");
    }

    pub fn sidebar_done_from_tab(&mut self, key: &str) {
        self.sidebar_done_keys(vec![key.to_owned()], "Back in its tab");
    }

    pub fn sidebar_reopen(&mut self, key: &str) {
        self.sidebar.menu = None;
        self.sidebar_set_done(key, false);
        self.sidebar.book.reopen(key);
        self.sidebar_after_book();
    }

    /// Pins the Chat at `order` (`None` unpins); a change of pinned-ness is a step ⌘Z takes back.
    pub fn sidebar_pin_at(&mut self, key: &str, order: Option<f64>) {
        self.sidebar.menu = None;
        let before = self.sidebar.pin_of(key);
        self.sidebar_set_pin(key, order);
        self.sidebar.book.pin(key, before, order);
        self.sidebar_after_book();
    }

    /// Pin: after the scope's last pinned Chat.
    pub fn sidebar_pin(&mut self, key: &str) {
        let orders = self.sidebar.pin_orders(key);
        self.sidebar_pin_at(key, Some(pin_order_at(&orders, orders.len())));
    }

    /// Delete: hides the Chat at once (`HIDE_ONLY`); the toast's Undo takes it back for six seconds.
    pub fn sidebar_delete(&mut self, key: &str) {
        self.sidebar.menu = None;
        let keys = self.sidebar_row_keys(key);
        for key in &keys {
            self.sidebar_set_archived(key, true);
        }
        self.sidebar.book.delete(&keys);
        self.sidebar_after_book();
    }

    pub fn sidebar_detach(&mut self, key: &str) {
        self.sidebar.menu = None;
        let Some(chat) = self.sidebar.data.chat_mut(key) else { return };
        chat.parent = None;
        self.sidebar_patch(key, ChatPatch::Detach);
        self.sidebar.refresh();
    }

    pub fn sidebar_reload(&mut self, key: &str) {
        self.sidebar.menu = None;
        self.sidebar.error = None;
        self.sidebar_send(HostWrite::ReloadChat { chat: key.to_owned() });
        if self.sidebar.error.is_none() {
            self.sidebar.book.history.notify(RELOADED, None);
        }
    }

    /// Starts renaming: the title becomes a field holding it.
    pub fn sidebar_rename(&mut self, key: &str, tx: &mut Tx) {
        self.sidebar.menu = None;
        let Some(row) = self.sidebar.row(key) else { return };
        let mut edit = TextEdit::new(row.title.clone());
        edit.anchor = 0;
        edit.focus = edit.text.len();
        self.sidebar.renaming = Some((key.to_owned(), edit));
        tx.focus(super::row::RENAME_FIELD, false);
    }

    /// Enter or a click away: the new name, or the generated one back when it is empty.
    pub fn sidebar_commit_rename(&mut self) {
        let Some((key, edit)) = self.sidebar.renaming.take() else { return };
        let title: String = edit.text.trim().chars().take(super::row::RENAME_MAX).collect();
        let Some(chat) = self.sidebar.data.chat_mut(&key) else { return };
        if chat.display_title(&[]) == title {
            return;
        }
        chat.title = (!title.is_empty()).then(|| title.as_str().into());
        self.sidebar_patch(&key, ChatPatch::Title(title));
        self.sidebar.refresh();
    }

    /// The row that shows as open for a Subchat hidden in a folded family.
    pub fn sidebar_stand_in(&self) -> Option<String> {
        self.sidebar.stand_in(self.open.as_deref())
    }

    pub fn sidebar_cancel_rename(&mut self) {
        self.sidebar.renaming = None;
    }

    /// Copies the Chat's Worktree path or branch.
    pub fn sidebar_copy(&mut self, key: &str, branch: bool, tx: &mut Tx) {
        self.sidebar.menu = None;
        let Some(row) = self.sidebar.row(key) else { return };
        let Some(value) = (if branch { row.branch.clone() } else { row.path.clone() }) else { return };
        crate::platform::clipboard::copy_rich_text(tx, &value, None);
    }

    /// Shows the Chat's Worktree in Finder.
    pub fn sidebar_reveal(&mut self, key: &str, tx: &mut Tx) {
        self.sidebar.menu = None;
        let Some(path) = self.sidebar.row(key).and_then(|row| row.path.clone()) else { return };
        if let Err(error) = tx.reveal_path(&path) {
            self.sidebar.error = Some(error.to_string());
        }
    }

    /// Opens the Chat's Worktree in the `at`th editor found on this computer.
    pub fn sidebar_open_in_editor(&mut self, key: &str, at: usize) {
        self.sidebar.menu = None;
        let Some(path) = self.sidebar.row(key).and_then(|row| row.path.clone()) else { return };
        let Some(editor) = self.sidebar.editors.get(at) else { return };
        if let Some(command) = crate::platform::openers::open_command(editor, std::path::Path::new(&path), None, true) {
            crate::platform::openers::spawn(&command);
        }
    }

    pub fn sidebar_toggle_family(&mut self, key: &str) {
        let open = !self.sidebar.prefs.open_families.remove(key);
        if open {
            self.sidebar.prefs.open_families.insert(key.to_owned());
        }
        self.sidebar_send(HostWrite::SetFamilyOpen { chat: key.to_owned(), open });
        self.sidebar_keep();
        self.sidebar.refresh();
    }

    pub fn sidebar_toggle_group(&mut self, id: &str) {
        if !self.sidebar.prefs.folded.remove(id) {
            self.sidebar.prefs.folded.insert(id.to_owned());
        }
        self.sidebar_keep();
        self.sidebar.refresh();
    }

    pub fn sidebar_toggle_done(&mut self) {
        self.sidebar.done_open = !self.sidebar.done_open;
        self.sidebar_keep();
    }

    pub fn sidebar_set_field(&mut self, field: ChatRowField, shown: bool) {
        let show = &mut self.sidebar.show;
        *show = match field {
            ChatRowField::Computer => ChatRowShow { computer: shown, ..*show },
            ChatRowField::PullRequests => ChatRowShow { pull_requests: shown, ..*show },
            ChatRowField::LinearIssue => ChatRowShow { linear_issue: shown, ..*show },
            ChatRowField::Branch => ChatRowShow { branch: shown, ..*show },
            ChatRowField::Diff => ChatRowShow { diff: shown, ..*show },
            ChatRowField::LastActivity => ChatRowShow { last_activity: shown, ..*show },
        };
        self.sidebar_send(HostWrite::SetRowField { field: field.id(), shown });
        self.sidebar_keep();
    }

    pub fn sidebar_set_computer_hidden(&mut self, computer: &str, hidden: bool) {
        if hidden {
            self.sidebar.prefs.hidden_computers.insert(computer.to_owned());
        } else {
            self.sidebar.prefs.hidden_computers.remove(computer);
        }
        self.sidebar_send(HostWrite::SetComputerHidden { computer: computer.to_owned(), hidden });
        self.sidebar_keep();
        self.sidebar.refresh();
    }

    pub fn sidebar_set_project_hidden(&mut self, scope: usize, hidden: bool) {
        let Some(data) = self.sidebar.data.scopes.get_mut(scope) else { return };
        data.project.hidden = hidden;
        let scope = data.project.scope().as_str().to_owned();
        self.sidebar_send(HostWrite::SetProjectHidden { scope, hidden });
        self.sidebar.refresh();
    }
}
