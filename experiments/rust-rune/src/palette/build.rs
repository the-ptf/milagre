//! Every row the palette can show, in `buildCommands`' order (`app-commands.ts`, `settings-commands.ts`): the open
//! Chat's commands first, the actions, Quick settings, then the Chats, the other Projects and the Settings pages and
//! rows that only a query finds.

use std::rc::Rc;

use super::commands::{Action, Glyph, Item};
use crate::app::State;
use crate::data::{LOCAL, Polled, poll_once};
use crate::logic::copy::model_copy::UI_COPY;
use crate::logic::marks::chat_mark::ChatMark;
use crate::platform::commands::Command;
use crate::settings::Target;
use crate::settings::appearance::SIDEBAR_USAGE;
use crate::settings::appearance::themes::{ThemeGroup, themes};
use crate::settings::nav::Section;
use crate::settings::search::{self, Entry};
use crate::settings::store::SettingsStore;
use crate::theme::ColorMode;
use crate::workspace::chat::pills::StartMode;
use crate::workspace::sidebar::list::Row;

/// `RELOAD_HINT`.
pub const RELOAD_HINT: &str = "Reload to update skills, MCPs or login status";
/// `GITHUB_ISSUE_TITLE`.
pub const GITHUB_ISSUE_TITLE: &str = "Start from a GitHub issue";
const ACTIONS: &str = "Actions";
const QUICK: &str = "Quick settings";

fn page(section: Section) -> Action {
    Action::Settings(Box::new(Entry {
        page: section,
        title: section.title().into(),
        group: None,
        description: None,
        keywords: None,
        target: Target::None,
    }))
}

fn row_entry(section: Section, title: &str, group: Option<&str>) -> Action {
    Action::Settings(Box::new(Entry {
        page: section,
        title: title.into(),
        group: group.map(str::to_string),
        description: None,
        keywords: None,
        target: Target::None,
    }))
}

/// The open Chat's row, when the window shows one.
pub fn open_row(s: &State) -> Option<&Row> {
    s.open.as_deref().and_then(|key| s.sidebar.row(key))
}

fn current_scope(s: &State) -> Option<&str> {
    s.open.as_deref().and_then(|key| key.rsplit_once('#')).map(|(scope, _)| scope)
}

fn show_git(row: Option<&Row>) -> bool {
    row.is_some_and(|row| !row.gitless)
}

fn action_items(s: &State, row: Option<&Row>) -> Vec<Item> {
    let mut items = vec![
        Item::new("new-chat", UI_COPY.new_chat, ACTIONS, Glyph::Add, Action::Command(Command::NewChat))
            .keys("chat.new")
            .words("create agent session"),
        Item::new("new-worktree", "New worktree…", ACTIONS, Glyph::Add, Action::Command(Command::NewWorktree))
            .keys("worktree.new")
            .words("create chat agent background quick"),
    ];
    if show_git(row) {
        items.push(
            Item::new("github-issue", GITHUB_ISSUE_TITLE, ACTIONS, Glyph::Github, Action::GithubIssue)
                .words("github issue gh ticket bug new chat worktree"),
        );
    }
    if s.open.is_some() {
        items.push(
            Item::new("new-terminal", "New Terminal", ACTIONS, Glyph::Terminal, Action::Command(Command::NewTerminal))
                .keys("terminal.new")
                .words("shell console command line"),
        );
    }
    items.extend([
        Item::new("open-project", UI_COPY.add_project, ACTIONS, Glyph::FolderAdd, Action::AddProject)
            .keys("project.add")
            .words("add repository workspace folder"),
        Item::new("canvas", "Projects and Links", ACTIONS, Glyph::Canvas, Action::Command(Command::OpenCanvas))
            .keys("canvas.open")
            .words("canvas linked worktrees"),
        Item::new("routines", "Routines", ACTIONS, Glyph::Routines, Action::Routines)
            .words("heartbeats triggers schedule linear webhook automations"),
        Item::new("pull-requests", "Pull requests", ACTIONS, Glyph::PullRequest, Action::PullRequests)
            .keys("pull-requests.open")
            .words("prs github review checks merge open"),
    ]);
    if s.angelo_enabled() {
        items.push(
            Item::new("orchestrator", "Angelo", ACTIONS, Glyph::Orchestrator, Action::Command(Command::OpenOrchestrator))
                .words("board tasks route mascot box"),
        );
    }
    items.extend([
        Item::new("usage", "Token usage", ACTIONS, Glyph::Usage, page(Section::Usage))
            .keys("usage.open")
            .words("tokens cost spend analytics dollars models claude codex"),
        Item::new(
            "storage",
            "Clean up worktrees",
            ACTIONS,
            Glyph::Storage,
            row_entry(Section::Worktrees, "Clean up worktrees", Some("Storage")),
        )
        .words("disk space worktrees clean up free what milagre uses"),
        Item::new("triage", "Triage an issue", ACTIONS, Glyph::Triage, Action::Triage)
            .words("bug report problem diagnose help support broken"),
        Item::new("settings", "Settings", ACTIONS, Glyph::Settings, page(Section::General))
            .keys("settings.open")
            .words("preferences model permissions"),
        Item::new("appearance", "Appearance settings", ACTIONS, Glyph::Settings, page(Section::Appearance)).words("theme preferences"),
        Item::new("secrets", "Open Secrets", ACTIONS, Glyph::Settings, page(Section::Secrets))
            .words("secrets keys api keys tokens passwords credentials env vault"),
        Item::new("secrets-add", "Add secret", ACTIONS, Glyph::Add, row_entry(Section::Secrets, "Add secret", None))
            .words("secret key api key token password credential env environment variable"),
        Item::new("logins-add", "Add login", ACTIONS, Glyph::Add, page(Section::Secrets))
            .words("login password sign in browser username credential"),
        Item::new("toggle-theme", "Toggle theme", ACTIONS, Glyph::Settings, Action::Command(Command::ToggleTheme))
            .keys("theme.toggle")
            .words("appearance switch color mode"),
    ]);
    if let Some(row) = row.filter(|row| !row.gitless && !row.remote)
        && let Some(scope) = current_scope(s)
    {
        let path = scope.split_once(':').map_or(scope, |(_, path)| path);
        items.push(
            Item::new("design-library", "Designs", ACTIONS, Glyph::Library, Action::DesignLibrary)
                .detail(row.project.clone())
                .words("designs project library pages mockups"),
        );
        items.push(
            Item::new(
                "project-settings",
                "Project settings",
                ACTIONS,
                Glyph::Settings,
                Action::Settings(Box::new(Entry {
                    page: Section::Project,
                    title: row.project.clone(),
                    group: None,
                    description: None,
                    keywords: None,
                    target: Target::Project(path.to_string()),
                })),
            )
            .detail(row.project.clone())
            .words("worktree setup files"),
        );
    }
    items
}

fn current_chat_items(s: &State, row: &Row) -> Vec<Item> {
    let key = row.key.clone();
    let group = UI_COPY.current_chat;
    let git = !row.gitless;
    let mut items = Vec::new();
    if git {
        items.push(
            Item::new("git", "Commit and open PR…", group, Glyph::PullRequest, Action::Commit).words("git changes pull request push"),
        );
    }
    if git && !row.remote {
        items.push(
            Item::new("editor", "Open in editor", group, Glyph::Editor, Action::OpenInEditor(key.clone())).words("code vscode cursor"),
        );
        items.push(
            Item::new("reveal", "Reveal folder", group, Glyph::Folder, Action::Reveal(key.clone())).words("finder explorer worktree"),
        );
    }
    if s.open.is_some() {
        items.push(
            Item::new("find", UI_COPY.find_in_chat, group, Glyph::Search, Action::Command(Command::FindInChat))
                .keys("chat.find")
                .words("search text messages"),
        );
    }
    let unread = if row.unread { "Mark as read" } else { "Mark as unread" };
    items.extend([
        Item::new("unread", unread, group, Glyph::Unread, Action::SetUnread(key.clone(), !row.unread)),
        Item::new("new-subchat", "New Subchat", group, Glyph::Subchat, Action::AgentStart(key.clone(), StartMode::Subchat))
            .words("agent delegate child chat"),
        Item::new("ask-advisor", "Ask an advisor", group, Glyph::Advisor, Action::AgentStart(key.clone(), StartMode::Advisor))
            .words("agent review second opinion"),
        Item::new("btw", "Ask a side question", group, Glyph::Message, Action::SideQuestion(key.clone()))
            .words("btw ephemeral side question"),
        Item::new("fork", UI_COPY.fork_chat, group, Glyph::Git, Action::Fork(key.clone()))
            .words("branch duplicate clone copy conversation"),
    ]);
    if !key.starts_with("link:") {
        items.push(
            Item::new("validation", "Run validation", group, Glyph::Terminal, Action::Validation(key.clone()))
                .words("test typecheck lint check build verify"),
        );
    }
    items.push(
        Item::new("reload", UI_COPY.reload_chat, group, Glyph::Reload, Action::Reload(key.clone()))
            .hint(RELOAD_HINT)
            .words("restart agent mcp skills login refresh"),
    );
    items.push(
        Item::new("attach-document", "Attach Document", group, Glyph::Add, Action::AttachDocument(key.clone()))
            .hint("Attach a Notion page the agent should know about")
            .words("notion page link doc document connector reference"),
    );
    if let Some(linear) = &row.linear {
        items.push(
            Item::new("unlink-issue", format!("Unlink {linear}"), group, Glyph::Link, Action::UnlinkIssue(key.clone()))
                .words("linear issue ticket branch"),
        );
    } else if git && !row.remote {
        items.push(
            Item::new("link-issue", "Link Linear issue…", group, Glyph::Link, Action::LinkIssue(key.clone()))
                .words("linear issue ticket branch"),
        );
    }
    items.push(
        Item::new("report-bug", UI_COPY.report_milagre_bug, group, Glyph::Triage, Action::ReportBug(key.clone()))
            .words("bug report issue github problem broken feedback"),
    );
    if git && row.path.is_some() {
        let at = items.len().min(3);
        items.insert(at, Item::new("copy-path", UI_COPY.copy_worktree_path, group, Glyph::Copy, Action::CopyPath(key)));
    }
    items
}

type Set = fn(&mut SettingsStore, bool);

fn change(f: impl Fn(&mut SettingsStore) + 'static) -> Action {
    Action::Setting(Rc::new(f))
}

fn current(item: Item, on: bool) -> Item {
    if on { item.detail("Current") } else { item }
}

fn choice(id: String, label: String, words: &str, on: bool, action: Action) -> Item {
    current(Item::new(id, label, QUICK, Glyph::Settings, action).words(words), on)
}

fn mode_label(mode: ColorMode) -> (&'static str, &'static str, &'static str) {
    match mode {
        ColorMode::Dark => ("dark", "Mode: Dark", "appearance color mode"),
        ColorMode::Light => ("light", "Mode: Light", "appearance color mode"),
        ColorMode::System => ("system", "Mode: System", "appearance color mode automatic"),
    }
}

/// `settingsCommands`: Quick settings, each marking the value in use "Current".
pub fn quick_settings(store: &SettingsStore) -> Vec<Item> {
    let a = &store.appearance;
    let mut items: Vec<Item> = [ColorMode::Dark, ColorMode::Light, ColorMode::System]
        .into_iter()
        .map(|mode| {
            let (id, label, words) = mode_label(mode);
            choice(format!("setting:theme:{id}"), label.into(), words, a.mode == mode, change(move |s| s.appearance.mode = mode))
        })
        .collect();
    items.extend(themes().iter().map(|theme| {
        let name = if theme.group == ThemeGroup::Catppuccin { format!("Catppuccin {}", theme.name) } else { theme.name.to_string() };
        let id = theme.id;
        choice(
            format!("setting:colorTheme:{id}"),
            format!("Theme: {name}"),
            "appearance color theme",
            a.color_theme == id,
            change(move |s| s.appearance.color_theme = id.into()),
        )
    }));
    for (value, label, words) in [("used", "Used", "plan limits"), ("remaining", "Remaining", "plan limits left")] {
        items.push(choice(
            format!("setting:usageDisplay:{value}"),
            format!("Usage: {label}"),
            words,
            store.usage_display == value,
            change(move |s| s.usage_display = value.into()),
        ));
    }
    for (pick, label, _) in SIDEBAR_USAGE {
        let words = match pick {
            "button" => "show plan limits footer icon popover",
            "meters" => "show plan limits bars rows",
            "compact" => "show plan limits icons one line",
            _ => "hide disable plan limits",
        };
        items.push(choice(
            format!("setting:sidebarUsage:{pick}"),
            format!("Sidebar usage: {label}"),
            words,
            store.sidebar_usage_pick() == pick,
            change(move |s| s.set_sidebar_usage(pick)),
        ));
    }
    let toggles: [(&str, &str, &str, bool, Set); 2] = [
        ("grain", "Film grain", "appearance noise texture background", a.grain, |s, on| s.appearance.grain = on),
        ("dots", "Background dots", "appearance grid pattern background", a.dots, |s, on| s.appearance.dots = on),
    ];
    for (key, label, words, value, set) in toggles {
        for on in [true, false] {
            let extra = if key == "dots" && !on { " plain" } else { "" };
            items.push(choice(
                format!("setting:appearance:{key}:{}", if on { "on" } else { "off" }),
                format!("{label}: {}", if on { "On" } else { "Off" }),
                &format!("{words}{extra}"),
                value == on,
                change(move |s| set(s, on)),
            ));
        }
    }
    for (value, label, words) in
        [("original", "Original", "appearance logos brand colors"), ("simplified", "Simplified", "appearance logos monochrome black white")]
    {
        items.push(choice(
            format!("setting:appearance:providerIcons:{value}"),
            format!("Provider icons: {label}"),
            words,
            a.provider_icons == value,
            change(move |s| s.appearance.provider_icons = value.into()),
        ));
    }
    for (value, label, words) in
        [("expanded", "Expanded", "appearance prompt input tall"), ("compact", "Compact", "appearance prompt input one row small")]
    {
        items.push(choice(
            format!("setting:appearance:composer:{value}"),
            format!("Composer: {label}"),
            words,
            a.composer == value,
            change(move |s| s.appearance.composer = value.into()),
        ));
    }
    for (value, label, words) in [
        ("created", "Newest Chat first", "sidebar sort created date"),
        ("recent", "Latest message first", "sidebar sort recent activity"),
        ("free", "Free", "sidebar sort manual drag drop arrange custom"),
    ] {
        items.push(choice(
            format!("setting:chatOrder:{value}"),
            format!("Chat order: {label}"),
            words,
            store.chat_order == value,
            change(move |s| s.chat_order = value.into()),
        ));
    }
    let noun = if cfg!(target_os = "macos") { "Mac" } else { "computer" };
    let switches: [(&str, String, &str, bool, Set); 4] = [
        ("notifyOnCompletion", "Notify when finished".into(), "notifications completion", store.notify_on_completion, |s, on| {
            s.notify_on_completion = on
        }),
        ("notifyWhenWaiting", "Notify when waiting".into(), "notifications approval questions", store.notify_when_waiting, |s, on| {
            s.notify_when_waiting = on
        }),
        ("showDockBadge", "Dock badge".into(), "unread count", store.show_dock_badge, |s, on| s.show_dock_badge = on),
        ("keepAwake", format!("Keep the {noun} awake"), "sleep reachable lock screen saver", store.keep_awake, |s, on| s.keep_awake = on),
    ];
    for (key, label, words, value, set) in switches {
        for on in [true, false] {
            items.push(choice(
                format!("setting:{key}:{on}"),
                format!("{label}: {}", if on { "On" } else { "Off" }),
                &format!("{words} {}", if on { "enable" } else { "disable" }),
                value == on,
                change(move |s| set(s, on)),
            ));
        }
    }
    items
}

/// `chatDetail`: what the Chat is doing, then its branch.
pub fn chat_detail(row: &Row) -> String {
    let status = match row.mark {
        ChatMark::Waiting | ChatMark::Question => "Needs you",
        ChatMark::Running => "Working",
        ChatMark::Background => "In the background",
        _ if row.unread => "Unread",
        _ => "",
    };
    [status, row.branch.as_deref().unwrap_or("")].into_iter().filter(|part| !part.is_empty()).collect::<Vec<_>>().join(" · ")
}

fn chat_items(s: &State) -> Vec<Item> {
    s.sidebar
        .lists
        .entries
        .iter()
        .filter_map(|entry| entry.row())
        .map(|row| {
            let mut words: Vec<String> = row.path.iter().cloned().collect();
            for pr in &row.prs {
                words.push(pr.description.clone());
                if let Some(number) = pr.number {
                    words.push(format!("#{number}"));
                }
            }
            Item::new(format!("chat:{}", row.key), row.title.clone(), "Chats", Glyph::Chat, Action::OpenChat(row.key.clone()))
                .detail(chat_detail(row))
                .words(words.join(" "))
        })
        .collect()
}

fn project_items(s: &State) -> Vec<Item> {
    let current = current_scope(s);
    let projects = match poll_once(s.source.recent_projects(LOCAL.into())) {
        Polled::Ready(Ok(projects)) => projects,
        _ => Vec::new(),
    };
    projects
        .into_iter()
        .filter(|project| !project.hidden && Some(project.scope().0.as_ref()) != current)
        .map(|project| {
            Item::new(
                format!("project:{}", project.path),
                project.name.to_string(),
                "Projects",
                Glyph::Folder,
                Action::SwitchProject(project.scope().0.to_string()),
            )
            .detail(project.path.to_string())
        })
        .collect()
}

/// `settingsPageCommands`: each Settings page, then each row of its index, found only by a query.
pub fn settings_items() -> Vec<Item> {
    let entries = search::entries("", &[], &[]);
    let pages = Section::FIXED.len();
    entries
        .into_iter()
        .enumerate()
        .map(|(at, entry)| {
            if at < pages {
                let words = format!("settings preferences {}", entry.keywords.as_deref().unwrap_or(""));
                return Item::new(
                    format!("settings-page:{}", entry.page.id()),
                    entry.title.clone(),
                    "Settings",
                    Glyph::Settings,
                    page(entry.page),
                )
                .detail("Settings")
                .words(words)
                .search_only();
            }
            let words = [Some(entry.page.title()), entry.description.as_deref(), entry.keywords.as_deref()]
                .into_iter()
                .flatten()
                .collect::<Vec<_>>()
                .join(" ");
            Item::new(
                format!("settings-row:{}:{}:{}", entry.page.id(), entry.group.as_deref().unwrap_or(""), entry.title),
                entry.title.clone(),
                "Settings",
                Glyph::Settings,
                Action::Settings(Box::new(entry.clone())),
            )
            .detail(search::trail(&entry))
            .words(words)
            .search_only()
        })
        .collect()
}

/// `buildCommands` for the window as it is.
pub fn build(s: &State) -> Vec<Item> {
    if let Some(items) = crate::link::palette_items(s) {
        return items;
    }
    let row = open_row(s);
    let mut items = action_items(s, row);
    let page = s.routines.open || s.pull_requests.open || s.angelo.open;
    if s.settings.open || page {
        items.push(Item::new("back-to-chat", UI_COPY.back_to_chat, ACTIONS, Glyph::Chat, Action::BackToChat));
    }
    items.extend(quick_settings(&s.settings.store));
    if let Some(row) = row
        && !s.settings.open
        && !page
    {
        let mut chat = current_chat_items(s, row);
        chat.append(&mut items);
        items = chat;
    }
    items.extend(chat_items(s));
    items.extend(project_items(s));
    items.extend(settings_items());
    items
}
