//! The app's commands: every id of the keybinding catalogue (`logic::keybindings::KEYBINDING_COMMANDS`) and the
//! host's own (window, updates, help). Keys ([`super::keys`]) and the menu bar ([`super::menu`]) both run them
//! through [`crate::app::State::run_command`].
//!
//! A command whose surface isn't drawn yet (the palette, Settings, Terminals, Find, …) lands in
//! [`super::Host::pending`] for the package that draws it to take.

/// One thing a key or a menu item does.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Command {
    CommandPalette,
    /// `messages.search`: the palette on message search, or closes it.
    SearchMessages,
    NewChat,
    /// `worktree.new`: the new-worktree box, which this port doesn't draw yet.
    NewWorktree,
    AddProject,
    OpenSettings,
    ToggleTheme,
    ToggleSidebar,
    OpenCanvas,
    OpenUsage,
    /// `orchestrator.open`: the Angelo box, which this port doesn't draw yet.
    OpenOrchestrator,
    /// `pull-requests.open`: the pull requests page, which this port doesn't draw yet.
    OpenPullRequests,
    ParentChat,
    /// `chat.jump.N`: the sidebar's Nth Chat, from 0.
    JumpToChat(u8),
    FindInChat,
    /// `chat.sendStay`: sends from the new-worktree box and stays, which only that box takes.
    SendStay,
    QuoteSelection,
    /// `dictation.toggle`: starts a take in the composer, or stops the one under way.
    Dictate,
    ToggleChanges,
    ToggleTerminal,
    NewTerminal,
    ToggleArtifacts,
    ToggleBrowser,
    ReopenBrowserTab,
    ToggleSimulator,
    FocusSimulator,
    CheckForUpdates,
    Minimize,
    Zoom,
    ToggleFullScreen,
    CloseWindow,
    Quit,
    Help,
}

/// Where Help goes.
pub const HELP_URL: &str = "https://milagre.cloud/docs";

impl Command {
    /// The catalogue command an id names.
    pub fn from_id(id: &str) -> Option<Command> {
        if let Some(index) = crate::logic::keybindings::rules::chat_jump_index(Some(id)) {
            return Some(Command::JumpToChat(index as u8));
        }
        Some(match id {
            "commandPalette.toggle" => Command::CommandPalette,
            "messages.search" => Command::SearchMessages,
            "chat.new" => Command::NewChat,
            "worktree.new" => Command::NewWorktree,
            "project.add" => Command::AddProject,
            "settings.open" => Command::OpenSettings,
            "theme.toggle" => Command::ToggleTheme,
            "sidebar.toggle" => Command::ToggleSidebar,
            "canvas.open" => Command::OpenCanvas,
            "usage.open" => Command::OpenUsage,
            "orchestrator.open" => Command::OpenOrchestrator,
            "pull-requests.open" => Command::OpenPullRequests,
            "chat.parent" => Command::ParentChat,
            "chat.find" => Command::FindInChat,
            "chat.sendStay" => Command::SendStay,
            "chat.quote" => Command::QuoteSelection,
            "dictation.toggle" => Command::Dictate,
            "changes.toggle" => Command::ToggleChanges,
            "terminal.toggle" => Command::ToggleTerminal,
            "terminal.new" => Command::NewTerminal,
            "artifacts.toggle" => Command::ToggleArtifacts,
            "browser.toggle" => Command::ToggleBrowser,
            "browser.reopenTab" => Command::ReopenBrowserTab,
            "simulator.toggle" => Command::ToggleSimulator,
            "simulator.focus" => Command::FocusSimulator,
            _ => return None,
        })
    }

    /// Its catalogue id; `None` for the host's own commands, which have no rebindable key.
    pub fn id(self) -> Option<String> {
        let id = match self {
            Command::CommandPalette => "commandPalette.toggle",
            Command::SearchMessages => "messages.search",
            Command::NewChat => "chat.new",
            Command::NewWorktree => "worktree.new",
            Command::AddProject => "project.add",
            Command::OpenSettings => "settings.open",
            Command::ToggleTheme => "theme.toggle",
            Command::ToggleSidebar => "sidebar.toggle",
            Command::OpenCanvas => "canvas.open",
            Command::OpenUsage => "usage.open",
            Command::OpenOrchestrator => "orchestrator.open",
            Command::OpenPullRequests => "pull-requests.open",
            Command::ParentChat => "chat.parent",
            Command::JumpToChat(index) => return Some(crate::logic::keybindings::rules::chat_jump_command(index.into())),
            Command::FindInChat => "chat.find",
            Command::SendStay => "chat.sendStay",
            Command::QuoteSelection => "chat.quote",
            Command::Dictate => "dictation.toggle",
            Command::ToggleChanges => "changes.toggle",
            Command::ToggleTerminal => "terminal.toggle",
            Command::NewTerminal => "terminal.new",
            Command::ToggleArtifacts => "artifacts.toggle",
            Command::ToggleBrowser => "browser.toggle",
            Command::ReopenBrowserTab => "browser.reopenTab",
            Command::ToggleSimulator => "simulator.toggle",
            Command::FocusSimulator => "simulator.focus",
            _ => return None,
        };
        Some(id.to_string())
    }
}
