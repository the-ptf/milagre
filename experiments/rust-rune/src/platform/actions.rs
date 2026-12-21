//! What the window does for a [`Command`], a link from outside, or a new window frame: the host's methods on
//! [`State`].

use rune::{Tx, WindowPlacement};

use super::commands::{Command, HELP_URL};
use super::deep_link::{parse_chat_link, row_key_for};
use super::notify::Sink;
use super::window_state::SavedWindow;
use crate::app::State;
use crate::logic::marks::chat_mark::ChatMark;
use crate::workspace::dock::PanelKind;

impl State {
    /// Runs `command`. One whose surface isn't drawn yet waits in [`super::Host::pending`].
    pub fn run_command(&mut self, command: Command, tx: &mut Tx) {
        match command {
            Command::ToggleSidebar => {
                self.toggle_sidebar();
                self.save_window();
            }
            Command::ToggleTheme => self.toggle_theme(),
            Command::NewChat if self.link.open.is_some() => self.link_pick(None),
            Command::NewChat => self.composer_new_chat(tx),
            Command::OpenCanvas => self.toggle_canvas(),
            Command::ToggleChanges | Command::FindInChat if self.canvas.open => {}
            Command::ToggleArtifacts => self.toggle_dock(PanelKind::Artifacts),
            Command::ToggleChanges => self.toggle_dock(PanelKind::Changes),
            Command::ToggleBrowser if crate::workspace::tabs::sync::strip_shown(self) => self.tabs_new_page(),
            Command::ToggleBrowser => self.toggle_dock(PanelKind::Browser),
            Command::ReopenBrowserTab => {
                self.browser_reopen_closed();
            }
            Command::SendStay => {}
            Command::ToggleSimulator if self.simulator.offered() => crate::workspace::panel::simulator::toggle(self),
            Command::ToggleSimulator => {}
            Command::FocusSimulator => crate::workspace::panel::simulator::toggle_focus(self),
            Command::ToggleTerminal => self.toggle_terminal(),
            Command::NewTerminal => crate::workspace::panel::terminal::open_new(self, None, None),
            Command::JumpToChat(index) => {
                let rail = !*self.sidebar_open;
                let key = self
                    .sidebar
                    .lists
                    .entries
                    .iter()
                    .filter_map(|entry| match entry {
                        crate::workspace::sidebar::list::Entry::Chat { depth, .. } if rail && *depth > 0 => None,
                        entry => entry.row(),
                    })
                    .nth(usize::from(index))
                    .map(|row| row.key.clone());
                if let Some(key) = key {
                    crate::workspace::sidebar::fold::pick(self, &key, tx);
                }
            }
            Command::CommandPalette => self.palette_toggle(tx),
            Command::SearchMessages => self.palette_toggle_messages(tx),
            Command::AddProject => self.dialogs.open_add_project(),
            Command::OpenUsage => self.open_settings(Some(crate::settings::nav::Section::Usage)),
            Command::OpenSettings => self.open_settings(None),
            Command::OpenPullRequests => self.toggle_pull_requests(),
            Command::OpenOrchestrator if self.angelo_enabled() => self.open_angelo(tx),
            Command::OpenOrchestrator => {}
            Command::NewWorktree => self.dialogs_new_worktree(tx),
            Command::CheckForUpdates => {
                self.host.updates.check();
                self.host.updates.unavailable();
            }
            Command::FindInChat => crate::workspace::chat::find::toggle(self, tx),
            Command::QuoteSelection => crate::workspace::chat::find::quote(self, tx),
            Command::Dictate => crate::workspace::chat::composer::dictation::shortcut::toggle(self),
            Command::Minimize => tx.minimize(),
            Command::Zoom => tx.toggle_maximized(),
            Command::ToggleFullScreen => tx.toggle_full_screen(),
            Command::CloseWindow => {
                if !self.tabs_close_front_page() {
                    tx.close_window();
                }
            }
            Command::Quit => tx.quit(),
            Command::Help => {
                if !super::background()
                    && let Err(error) = tx.open_url(HELP_URL)
                {
                    eprintln!("help: {error}");
                }
            }
            _ => self.host.pending.push(command),
        }
    }

    /// `App::on_open_url`: opens the Chat a `milagre://chat` link names, or keeps why it can't.
    pub fn open_link(&mut self, url: &str) {
        self.host.link_error = match parse_chat_link(url) {
            Ok(None) => None,
            Err(reason) => Some(reason),
            Ok(Some(link)) => {
                let rows = self.model.rows.iter().map(|row| (row.key.as_str(), row.computer.as_str()));
                match row_key_for(&link, rows) {
                    Some(key) => {
                        self.open_chat(&key);
                        None
                    }
                    None => Some("Milagre couldn't find this Chat.".into()),
                }
            }
        };
    }

    /// `App::on_placement`: remembers the frame and saves it when the window keeps one.
    pub fn placed(&mut self, placement: WindowPlacement) {
        self.host.placement = Some(placement);
        self.save_window();
    }

    fn save_window(&self) {
        let (Some(file), Some(placement)) = (&self.host.window_file, &self.host.placement) else { return };
        if let Err(error) = file.save(&SavedWindow::from_placement(placement, !*self.sidebar_open)) {
            eprintln!("window state: {error}");
        }
    }

    /// Tells the notifier which Chats are unread, Project by Project, so the Dock badge counts them.
    pub fn sync_attention(&mut self, sink: &mut dyn Sink) {
        let mut scopes: Vec<&str> = Vec::new();
        for row in self.model.rows.iter() {
            let scope = row.key.rsplit_once('#').map_or(row.key.as_str(), |(scope, _)| scope);
            if !scopes.contains(&scope) {
                scopes.push(scope);
            }
        }
        for scope in scopes {
            let prefix = format!("{scope}#");
            let unread: Vec<String> = self
                .model
                .rows
                .iter()
                .filter(|row| row.key.starts_with(&prefix) && matches!(row.mark, ChatMark::Unread | ChatMark::Question | ChatMark::Waiting))
                .map(|row| row.key.clone())
                .collect();
            self.host.notifier.sync(Some(scope), self.open.as_deref(), &unread, sink);
        }
    }
}
