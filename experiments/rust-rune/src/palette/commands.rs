//! The palette's rows and the rules that pick them (`lib/commands.ts`, `lib/recent-commands.ts` and the row helpers
//! in `CommandPalette.tsx`): every word of the query in a row's text, recent commands first while nothing is typed,
//! groups in the order they first appear.

use std::rc::Rc;

use rune::Icon;

use crate::icons;
use crate::platform::commands::Command;
use crate::settings::search::Entry;
use crate::settings::store::SettingsStore;

/// The most recent commands the palette keeps (`RECENT_LIMIT`).
pub const RECENT_LIMIT: usize = 5;
/// The row that switches to message search (`ENTER_MESSAGES`).
pub const ENTER_MESSAGES: &str = "search-messages";
/// The row that starts a Chat with the query.
pub const START_CHAT: &str = "start-chat-with-search";

/// A row's icon, by `Command.icon`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Glyph {
    Chat,
    Add,
    Folder,
    Settings,
    Git,
    Editor,
    Copy,
    Unread,
    Search,
    Message,
    Reload,
    Routines,
    Library,
    Usage,
    NewChat,
    Storage,
    Triage,
    Terminal,
    Link,
    PullRequest,
    FolderAdd,
    Canvas,
    Orchestrator,
    Github,
    Subchat,
    Advisor,
}

impl Glyph {
    pub fn icon(self) -> &'static Icon {
        match self {
            Glyph::Chat | Glyph::Unread => &icons::BUBBLE_CHAT,
            Glyph::Add => &icons::ADD_01,
            Glyph::Folder => &icons::FOLDER_OPEN,
            Glyph::Settings => &icons::SETTINGS_01,
            Glyph::Git => &icons::GIT_BRANCH,
            Glyph::Editor => &icons::CODE,
            Glyph::Copy => &icons::COPY_01,
            Glyph::Search => &icons::SEARCH_01,
            Glyph::Message => &icons::BUBBLE_CHAT_SEARCH,
            Glyph::Reload => &icons::REFRESH_01,
            Glyph::Routines => &icons::TIME_SCHEDULE,
            Glyph::Library => &icons::LIBRARY,
            Glyph::Usage => &icons::CHART_COLUMN,
            Glyph::NewChat => &icons::PENCIL_EDIT_02,
            Glyph::Storage => &icons::HARD_DRIVE,
            Glyph::Triage => &icons::BUG_01,
            Glyph::Terminal => &icons::COMPUTER_TERMINAL_01,
            Glyph::Link => &icons::LINK_04,
            Glyph::PullRequest => &icons::GIT_PULL_REQUEST,
            Glyph::FolderAdd => &icons::FOLDER_ADD,
            Glyph::Canvas => &icons::FLOW_CONNECTION,
            Glyph::Orchestrator => &icons::KANBAN,
            Glyph::Github => &icons::GITHUB,
            Glyph::Subchat => &icons::BUBBLE_CHAT_ADD,
            Glyph::Advisor => &icons::IDEA_01,
        }
    }
}

/// A settings change a Quick settings row makes.
pub type Change = Rc<dyn Fn(&mut SettingsStore)>;

/// What a row does when it runs.
#[derive(Clone)]
pub enum Action {
    /// A window command, as the menu bar and the keys run it.
    Command(Command),
    /// The Add Project dialog.
    AddProject,
    /// "Commit and open PR…": the open Chat's commit dialog.
    Commit,
    OpenInEditor(String),
    Reveal(String),
    CopyPath(String),
    SetUnread(String, bool),
    Fork(String),
    Reload(String),
    OpenChat(String),
    /// A Project from the recent list, by its path.
    SwitchProject(String),
    /// Settings at a page or a row, as a search hit opens it.
    Settings(Box<Entry>),
    Setting(Change),
    /// A message hit: its Chat and the term to find there.
    Message(String, String),
    EnterMessages,
    /// Closes Settings, back to the Chat.
    BackToChat,
    StartChat(String),
    /// One of the open Link's Chats, or a new one (`pick`).
    LinkPick(Option<crate::data::ChatId>),
    /// Start from a GitHub issue: the new Chat tray with the issue picker over it.
    GithubIssue,
    Routines,
    PullRequests,
    /// Triage an issue: the new Chat tray on this computer with the host's triage prompt typed.
    Triage,
    DesignLibrary,
    /// The Chat's Agents pill on its New Subchat or Ask an advisor form.
    AgentStart(String, crate::workspace::chat::pills::StartMode),
    /// `/btw` typed in the Chat's prompt.
    SideQuestion(String),
    /// The Chat's Documents list, on its link field.
    AttachDocument(String),
    Validation(String),
    LinkIssue(String),
    UnlinkIssue(String),
    /// "Report a Milagre bug: " in front of the Chat's prompt.
    ReportBug(String),
    /// A surface this port doesn't draw yet: the command waits like an unknown menu command.
    Unported(&'static str),
}

/// One palette row (`Command`).
#[derive(Clone)]
pub struct Item {
    pub id: String,
    pub label: String,
    pub group: String,
    pub detail: Option<String>,
    pub hint: Option<String>,
    pub keywords: String,
    pub keybinding: Option<&'static str>,
    /// Characters of the label drawn semibold, as a message hit marks its match.
    pub highlight: Option<(usize, usize)>,
    pub badge: Option<String>,
    pub glyph: Glyph,
    pub action: Action,
    /// Shown only for a query, and found without its group's name.
    pub search_only: bool,
}

impl std::fmt::Debug for Item {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Item").field("id", &self.id).field("label", &self.label).field("group", &self.group).finish()
    }
}

impl Item {
    pub fn new(id: impl Into<String>, label: impl Into<String>, group: impl Into<String>, glyph: Glyph, action: Action) -> Item {
        Item {
            id: id.into(),
            label: label.into(),
            group: group.into(),
            detail: None,
            hint: None,
            keywords: String::new(),
            keybinding: None,
            highlight: None,
            badge: None,
            glyph,
            action,
            search_only: false,
        }
    }

    pub fn keys(mut self, id: &'static str) -> Item {
        self.keybinding = Some(id);
        self
    }

    pub fn words(mut self, keywords: impl Into<String>) -> Item {
        self.keywords = keywords.into();
        self
    }

    pub fn detail(mut self, detail: impl Into<String>) -> Item {
        let detail = detail.into();
        self.detail = (!detail.is_empty()).then_some(detail);
        self
    }

    pub fn hint(mut self, hint: impl Into<String>) -> Item {
        self.hint = Some(hint.into());
        self
    }

    pub fn search_only(mut self) -> Item {
        self.search_only = true;
        self
    }
}

/// `filterCommands`: every word of `query` in the row's label, detail, hint, keywords and (unless it is search-only)
/// group; with no words, the rows that aren't search-only.
pub fn filter_items(items: &[Item], query: &str) -> Vec<Item> {
    let lowered = query.to_lowercase();
    let words: Vec<&str> = lowered.split_whitespace().collect();
    if words.is_empty() {
        return items.iter().filter(|item| !item.search_only).cloned().collect();
    }
    items
        .iter()
        .filter(|item| {
            let group = if item.search_only { "" } else { item.group.as_str() };
            let text = format!(
                "{} {} {} {} {}",
                item.label,
                item.detail.as_deref().unwrap_or(""),
                item.hint.as_deref().unwrap_or(""),
                item.keywords,
                group
            )
            .to_lowercase();
            words.iter().all(|word| text.contains(word))
        })
        .cloned()
        .collect()
}

/// `recentCommands`: the rows `ids` name, in that order, as "Recent" rows.
pub fn recent_items(items: &[Item], ids: &[String]) -> Vec<Item> {
    ids.iter()
        .filter_map(|id| items.iter().find(|item| &item.id == id))
        .map(|item| Item { id: format!("recent:{}", item.id), group: "Recent".into(), highlight: None, search_only: false, ..item.clone() })
        .collect()
}

/// `rememberedId`: the row a Recent row stands for.
pub fn remembered_id(id: &str) -> &str {
    id.strip_prefix("recent:").unwrap_or(id)
}

/// `rememberCommand`: `id` first, then the others, at most [`RECENT_LIMIT`].
pub fn remember(ids: &[String], id: &str) -> Vec<String> {
    std::iter::once(id.to_string()).chain(ids.iter().filter(|saved| *saved != id).cloned()).take(RECENT_LIMIT).collect()
}

/// `commandRows`: the matches, a new Chat with the search when nothing matched, and the way into message search last.
pub fn command_rows(query: &str, searched: Vec<Item>, start_chat: bool, message_search: bool) -> Vec<Item> {
    let trimmed = query.trim();
    let enter: Vec<Item> = if message_search {
        let label = if trimmed.is_empty() { "Search messages".to_string() } else { format!("Search messages for “{trimmed}”") };
        vec![Item::new(ENTER_MESSAGES, label, "Messages", Glyph::Message, Action::EnterMessages).keys("messages.search")]
    } else {
        Vec::new()
    };
    if !searched.is_empty() || !start_chat || trimmed.is_empty() {
        return searched.into_iter().chain(enter).collect();
    }
    let start =
        Item::new(START_CHAT, "Start a new Chat with your search", "New Chat", Glyph::NewChat, Action::StartChat(trimmed.to_string()));
    std::iter::once(start).chain(enter).collect()
}

/// `groupRows`: the rows by group, groups in the order they first appear.
pub fn group_rows(rows: Vec<Item>) -> Vec<(String, Vec<Item>)> {
    let mut groups: Vec<(String, Vec<Item>)> = Vec::new();
    for item in rows {
        match groups.iter_mut().find(|(group, _)| *group == item.group) {
            Some((_, items)) => items.push(item),
            None => groups.push((item.group.clone(), vec![item])),
        }
    }
    groups
}
