//! The `@` and `/` menu's rows and selection (`PromptComposer.tsx`, `composer/PromptMenu.tsx`,
//! `composer/use-menu-selection.ts`): the rows for the token the caret is in, one line each. `@` lists Milagre's own
//! rows (Paradise, the Browser), files, Chats and computers; `/` lists Milagre's commands and the skills, ranked by
//! what is typed. The first row is selected as soon as the menu opens, so Enter or Tab picks it at once; arrows and
//! the pointer move the selection, which follows the row's key when later results reorder the list. Escape closes
//! the menu. The panel is `menu_view.rs`.
//!
//! Ported here because no shared module has them: `skillMatchRank` and `rankSkillMatches`
//! (`packages/shared/src/skill-catalog.ts`), `milagreMentionRows` (`lib/milagre-mentions.ts`); the `@` lists filter
//! through `logic::prompts`.

use super::Composer;
use super::prompt::{MenuKind, PromptToken};
use crate::data::{Skill, SkillScope};
use crate::logic::copy::js;
use crate::logic::prompts::mentions::{matching_mention_chats, matching_mention_computers, menu_selection, step_menu_selection};
use crate::logic::prompts::parts::{format_chat_mention, format_computer_mention, format_file_mention};

/// With Chats or computers to show, the `@` menu keeps only the best three files.
const FILES_BESIDE_OTHERS: usize = 3;

/// Milagre's own commands (`COMMANDS`) that this build runs: `/btw` asks a side question, the rest go to the agent.
const COMMANDS: [(&str, &str); 5] = [
    ("btw", "Ask a side question without adding to the chat"),
    ("summarize", "Digest the thread so far"),
    ("blockers", "Find blockers across worktrees"),
    ("plan", "Draft the next steps"),
    ("review", "Review the current agent output"),
];

/// The `/` menu's order of scopes, after Milagre's commands.
const SCOPES: [SkillScope; 3] = [SkillScope::Bundled, SkillScope::Workspace, SkillScope::User];

/// `PARADISE_MENTION`, `PARADISE_NAME` and `BROWSER_MENTION`.
pub const PARADISE_MENTION: &str = "@paradise";
const PARADISE_NAME: &str = "Paradise";
pub const BROWSER_MENTION: &str = "@Browser";

/// What choosing a row inserts.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Pick {
    File(String),
    Chat(u64),
    Computer(String),
    /// A part of Milagre, as its `@` word.
    Milagre(&'static str),
    /// A command or skill, as `/name`.
    Command(String),
}

impl Pick {
    /// The source text the row puts in the prompt.
    pub fn mention(&self) -> String {
        match self {
            Pick::File(path) => format_file_mention(path),
            Pick::Chat(id) => format_chat_mention(*id),
            Pick::Computer(name) => format_computer_mention(name),
            Pick::Milagre(word) => (*word).to_owned(),
            Pick::Command(name) => name.clone(),
        }
    }

    /// The row's key, which the selection follows.
    pub fn key(&self) -> String {
        match self {
            Pick::File(path) => format!("file:{path}"),
            Pick::Chat(id) => format!("chat:{id}"),
            Pick::Computer(name) => format!("computer:{name}"),
            Pick::Milagre(word) => format!("milagre:{word}"),
            Pick::Command(name) => format!("command:{name}"),
        }
    }
}

/// One row: a name, a description and, for skills, the CLI folder it came from.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MenuRow {
    pub name: String,
    pub desc: String,
    pub source: Option<String>,
    pub pick: Pick,
}

/// What the selection belongs to: the token's kind and query and the Project. A new scope starts at the first row.
pub type MenuScope = (MenuKind, String, String);

/// The selection, kept across frames by the selected row's key.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct MenuState {
    /// The token Escape or a pick closed the menu for; typing past it opens the menu again.
    closed: Option<(MenuKind, String, usize)>,
    scope: Option<MenuScope>,
    selected: Option<String>,
}

fn keys(rows: &[MenuRow]) -> Vec<String> {
    rows.iter().map(|row| row.pick.key()).collect()
}

impl MenuState {
    pub fn dismissed(&self, token: &PromptToken) -> bool {
        self.closed.as_ref().is_some_and(|(kind, query, start)| *kind == token.kind && *query == token.query && *start == token.start)
    }

    pub fn dismiss(&mut self, token: &PromptToken) {
        self.closed = Some((token.kind, token.query.clone(), token.start));
    }

    /// The selected row of `rows` in `scope`: the one the user moved to, or the first.
    pub fn selected(&self, scope: Option<&MenuScope>, rows: &[MenuRow]) -> usize {
        let selected = self.selected.as_deref().filter(|_| self.scope.as_ref() == scope);
        menu_selection(&keys(rows), selected)
    }

    /// Holds the selection on its row: a new scope starts at the first row, and a row that left falls back to it.
    pub fn follow(&mut self, scope: Option<MenuScope>, rows: &[MenuRow]) {
        let at = self.selected(scope.as_ref(), rows);
        self.selected = rows.get(at).map(|row| row.pick.key());
        self.scope = scope;
    }

    /// Moves the selection one row, wrapping at both ends; the row it lands on.
    pub fn step(&mut self, scope: MenuScope, rows: &[MenuRow], down: bool) -> usize {
        self.follow(Some(scope.clone()), rows);
        self.selected = step_menu_selection(&keys(rows), self.selected.as_deref(), down);
        self.selected(Some(&scope), rows)
    }

    /// Selects row `i`, as the pointer does.
    pub fn select(&mut self, scope: MenuScope, rows: &[MenuRow], i: usize) {
        self.scope = Some(scope);
        self.selected = rows.get(i).map(|row| row.pick.key());
    }
}

/// `skillMatchRank`: 0 when the name (or the part after a plugin prefix) starts with the query, 1 when the name
/// contains it, 2 when only the description does, `None` for no match.
pub fn skill_match_rank(name: &str, description: &str, query: &str) -> Option<u8> {
    let needle = js::trim(query).to_lowercase();
    if needle.is_empty() {
        return Some(0);
    }
    let full = name.strip_prefix('/').unwrap_or(name).to_lowercase();
    let short = full.rsplit(':').next().unwrap_or(&full);
    if full.starts_with(&needle) || short.starts_with(&needle) {
        Some(0)
    } else if full.contains(&needle) {
        Some(1)
    } else if format!("{full} {description}").to_lowercase().contains(&needle) {
        Some(2)
    } else {
        None
    }
}

/// Milagre's commands (unless a skill has the name), then the skills by scope.
fn command_rows(skills: &[Skill]) -> Vec<MenuRow> {
    let commands = COMMANDS
        .into_iter()
        .filter(|(key, _)| !skills.iter().any(|skill| skill.name.to_lowercase() == *key))
        .map(|(key, desc)| MenuRow { name: format!("/{key}"), desc: desc.into(), source: None, pick: Pick::Command(format!("/{key}")) });
    let skills = SCOPES.into_iter().flat_map(|scope| {
        skills.iter().filter(move |skill| skill.scope == scope).map(move |skill| MenuRow {
            name: format!("/{}", skill.name),
            desc: skill.description.to_string(),
            source: Some(skill.provider.to_string()),
            pick: Pick::Command(format!("/{}", skill.name)),
        })
    });
    commands.chain(skills).collect()
}

/// Every name `/` knows, for telling a typed `/name` from a path (`promptParts`'s `skills`).
pub fn command_names(skills: &[Skill]) -> Vec<String> {
    command_rows(skills).into_iter().map(|row| row.name[1..].to_owned()).collect()
}

/// `milagreMentionRows`: Paradise when the query starts "paradise", the Browser when it starts its name. Angelo's
/// row needs the Orchestrator, which this build has not ported.
fn milagre_rows(query: &str) -> Vec<MenuRow> {
    let needle = js::trim(query).to_lowercase();
    let paradise = PARADISE_MENTION[1..].starts_with(&needle).then(|| MenuRow {
        name: PARADISE_NAME.into(),
        desc: PARADISE_MENTION.into(),
        source: None,
        pick: Pick::Milagre(PARADISE_MENTION),
    });
    let browser = "browser".starts_with(&needle).then(|| MenuRow {
        name: "Browser".into(),
        desc: "Use Milagre's Browser panel".into(),
        source: None,
        pick: Pick::Milagre(BROWSER_MENTION),
    });
    paradise.into_iter().chain(browser).collect()
}

/// Case-insensitive: names that start with the query first, then names that contain it, then paths.
fn search_files(files: &[std::sync::Arc<str>], query: &str) -> Vec<String> {
    let needle = query.to_lowercase();
    let mut ranked: Vec<(u8, &str)> = files
        .iter()
        .filter_map(|path| {
            let lower = path.to_lowercase();
            let name = lower.rsplit('/').next().unwrap_or(&lower);
            let rank = if name.starts_with(&needle) {
                0
            } else if name.contains(&needle) {
                1
            } else if lower.contains(&needle) {
                2
            } else {
                return None;
            };
            Some((rank, &**path))
        })
        .collect();
    ranked.sort_by_key(|(rank, _)| *rank);
    ranked.into_iter().map(|(_, path)| path.to_owned()).collect()
}

fn mention_rows(token: &PromptToken, c: &Composer) -> Vec<MenuRow> {
    let current = c.chat.as_ref().map(|chat| chat.id);
    let chats = matching_mention_chats(&c.chats, &token.query, current);
    let computers = if c.computers.len() > 1 { matching_mention_computers(&c.computers, &token.query) } else { Vec::new() };
    let mut files = search_files(&c.files, &token.query);
    if !chats.is_empty() || !computers.is_empty() {
        files.truncate(FILES_BESIDE_OTHERS);
    }
    let files = files.into_iter().map(|path| MenuRow {
        name: path.rsplit('/').find(|name| !name.is_empty()).unwrap_or(&path).to_owned(),
        desc: path.clone(),
        source: None,
        pick: Pick::File(path),
    });
    let chats = chats.into_iter().map(|chat| MenuRow { name: chat.title, desc: chat.branch, source: None, pick: Pick::Chat(chat.id) });
    let computers = computers.into_iter().map(|computer| MenuRow {
        desc: (if computer.is_self {
            "This Mac"
        } else if computer.online {
            "Online"
        } else {
            "Offline"
        })
        .into(),
        name: computer.name.clone(),
        source: None,
        pick: Pick::Computer(computer.name),
    });
    milagre_rows(&token.query).into_iter().chain(files).chain(chats).chain(computers).collect()
}

/// The rows a token's menu shows.
pub fn rows(token: &PromptToken, c: &Composer) -> Vec<MenuRow> {
    match token.kind {
        MenuKind::Slash => {
            let mut ranked: Vec<(u8, MenuRow)> = command_rows(&c.skills)
                .into_iter()
                .filter_map(|row| skill_match_rank(&row.name, &row.desc, &token.query).map(|rank| (rank, row)))
                .collect();
            ranked.sort_by_key(|(rank, _)| *rank);
            ranked.into_iter().map(|(_, row)| row).collect()
        }
        MenuKind::At => mention_rows(token, c),
    }
}
