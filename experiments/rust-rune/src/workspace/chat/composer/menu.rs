//! The `@` and `/` menu (`PromptComposer.tsx`): the rows for the token the caret is in and the panel above the
//! composer. `@` lists files, Chats and computers; `/` lists Milagre's commands and the skills, ranked by what is
//! typed. One highlight moves with the arrow keys or the pointer; Enter or Tab inserts the row, Escape closes it.
//!
//! Ported here because no shared module has them: `skillMatchRank` and `rankSkillMatches`
//! (`packages/shared/src/skill-catalog.ts`); the `@` lists filter through `logic::prompts`.

use rune::{El, Tx, col, el, row, text};
use rune_kit::Placement;

use super::Composer;
use super::prompt::{MenuKind, PromptToken};
use crate::app::State;
use crate::data::{Skill, SkillScope};
use crate::logic::copy::js;
use crate::logic::prompts::mentions::{matching_mention_chats, matching_mention_computers};
use crate::logic::prompts::parts::{format_chat_mention, format_computer_mention, format_file_mention};
use crate::theme::Look;
use crate::theme::metrics::{CONTROL_MD, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::overlay::{Layer, MENU_MAX_HEIGHT, overlay_kit, raised};

/// The panel's gap above the composer and the list's cap (`max-h-64`).
const MENU_GAP: f32 = 8.0;
const LIST_MAX_HEIGHT: f32 = 256.0;
/// With Chats or computers to show, the `@` menu keeps only the best three files.
const FILES_BESIDE_OTHERS: usize = 3;
/// The share of a row a name may take before it truncates (`max-w-[45%]`).
const NAME_SHARE: f32 = 0.45;

/// `/undo`, offered once the Chat is saved.
const UNDO_COMMAND: (&str, &str) = ("undo", "Undo a task's file changes");
/// Milagre's own commands (`COMMANDS`).
const COMMANDS: [(&str, &str); 5] = [
    ("storage", "Clean up old worktrees on this computer"),
    ("summarize", "Digest the thread so far"),
    ("blockers", "Find blockers across worktrees"),
    ("plan", "Draft the next steps"),
    ("review", "Review the current agent output"),
];

/// The `/` menu's order of scopes and their headings.
const SCOPES: [(SkillScope, &str); 3] =
    [(SkillScope::Bundled, "Milagre skills"), (SkillScope::Workspace, "Workspace skills"), (SkillScope::User, "User skills")];

/// What choosing a row inserts.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Pick {
    File(String),
    Chat(u64),
    Computer(String),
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
            Pick::Command(name) => name.clone(),
        }
    }
}

/// One row: a name, a description, its group heading and, for skills, the CLI folder it came from.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MenuRow {
    pub name: String,
    pub desc: String,
    pub group: &'static str,
    pub source: Option<String>,
    pub pick: Pick,
}

/// The highlight, kept across frames.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct MenuState {
    /// The token Escape or a pick closed the menu for; typing past it opens the menu again.
    closed: Option<(MenuKind, String, usize)>,
    /// The highlighted row.
    pub active: usize,
    /// The token the highlight belongs to; a new one starts at the first row.
    key: Option<(MenuKind, String)>,
}

impl MenuState {
    pub fn dismissed(&self, token: &PromptToken) -> bool {
        self.closed.as_ref().is_some_and(|(kind, query, start)| *kind == token.kind && *query == token.query && *start == token.start)
    }

    pub fn dismiss(&mut self, token: &PromptToken) {
        self.closed = Some((token.kind, token.query.clone(), token.start));
    }

    /// Keeps `active` on the token it was set for: a new token or query starts at the first row.
    pub fn follow(&mut self, token: Option<&PromptToken>) {
        let key = token.map(|token| (token.kind, token.query.clone()));
        if self.key != key {
            self.key = key;
            self.active = 0;
        }
    }

    /// Moves the highlight one row, wrapping.
    pub fn step(&mut self, down: bool, rows: usize) {
        if rows == 0 {
            return;
        }
        self.active = if down { (self.active + 1) % rows } else { (self.active + rows - 1) % rows };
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
fn command_rows(skills: &[Skill], can_undo: bool) -> Vec<MenuRow> {
    let commands = can_undo.then_some(UNDO_COMMAND).into_iter().chain(COMMANDS);
    let commands = commands.filter(|(key, _)| !skills.iter().any(|skill| skill.name.to_lowercase() == *key)).map(|(key, desc)| MenuRow {
        name: format!("/{key}"),
        desc: desc.into(),
        group: SCOPES[0].1,
        source: None,
        pick: Pick::Command(format!("/{key}")),
    });
    let skills = SCOPES.into_iter().flat_map(|(scope, group)| {
        skills.iter().filter(move |skill| skill.scope == scope).map(move |skill| MenuRow {
            name: format!("/{}", skill.name),
            desc: skill.description.to_string(),
            group,
            source: Some(skill.provider.to_string()),
            pick: Pick::Command(format!("/{}", skill.name)),
        })
    });
    commands.chain(skills).collect()
}

/// Every name `/` knows, for telling a typed `/name` from a path (`promptParts`'s `skills`).
pub fn command_names(skills: &[Skill], can_undo: bool) -> Vec<String> {
    command_rows(skills, can_undo).into_iter().map(|row| row.name[1..].to_owned()).collect()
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

/// The rows a token's menu shows.
pub fn rows(token: &PromptToken, c: &Composer) -> Vec<MenuRow> {
    match token.kind {
        MenuKind::Slash => {
            let mut ranked: Vec<(u8, MenuRow)> = command_rows(&c.skills, c.chat.is_some())
                .into_iter()
                .filter_map(|row| skill_match_rank(&row.name, &row.desc, &token.query).map(|rank| (rank, row)))
                .collect();
            ranked.sort_by_key(|(rank, _)| *rank);
            ranked.into_iter().map(|(_, row)| row).collect()
        }
        MenuKind::At => {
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
                group: "Files",
                source: None,
                pick: Pick::File(path),
            });
            let chats = chats.into_iter().map(|chat| MenuRow {
                name: chat.title,
                desc: chat.branch,
                group: "Chats",
                source: None,
                pick: Pick::Chat(chat.id),
            });
            let computers = computers.into_iter().map(|computer| MenuRow {
                desc: (if computer.is_self {
                    "This computer"
                } else if computer.online {
                    "Online"
                } else {
                    "Offline"
                })
                .into(),
                name: computer.name.clone(),
                group: "Computers",
                source: None,
                pick: Pick::Computer(computer.name),
            });
            files.chain(chats).chain(computers).collect()
        }
    }
}

/// The line under the rows.
pub fn footer(kind: MenuKind, c: &Composer) -> &'static str {
    match kind {
        MenuKind::At if c.computers.len() > 1 => "Type to search files, Chats and computers",
        MenuKind::At => "Type to search files and Chats",
        MenuKind::Slash => "Type to search commands & skills",
    }
}

fn row_view(look: Look, i: usize, menu_row: &MenuRow, active: bool, name_max: f32) -> El {
    let t = look.t;
    row()
        .key(format!("composer/menu/row/{i}"))
        .role("option")
        .label(format!("{} {}", menu_row.name, menu_row.desc))
        .h(CONTROL_MD)
        .px(8.0)
        .gap(8.0)
        .items_center()
        .radius(RADIUS_INLINE)
        .fill(if active { t.hover2 } else { t.surface })
        .hover_fill(t.hover2)
        .on_press(move |s: &mut State| s.composer_pick(i))
        .on_hover_change(move |s: &mut State, on: bool, _: &mut Tx| {
            if on {
                s.composer.menu.active = i;
            }
        })
        .child(text(menu_row.name.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).truncate().max_w(name_max))
        .child(text(menu_row.desc.clone()).font(look.ui(TEXT_12)).color(t.ink3).truncate().grow(1.0))
        .children(menu_row.source.clone().map(|source| text(source).font(look.ui(TEXT_11)).color(t.ink4)))
}

/// The panel above the composer card keyed `anchor`, `width` wide.
pub fn layer(c: &Composer, look: Look, anchor: &str, width: f32, layer: &mut Layer) {
    let Some((token, rows)) = c.open_menu() else { return };
    let t = look.t;
    let groups = token.kind == MenuKind::At || token.query.is_empty();
    let active =
        if c.menu.key.as_ref().is_some_and(|(kind, query)| *kind == token.kind && *query == token.query) { c.menu.active } else { 0 };
    let mut list = col().key("composer/menu/list").w_full().max_h(LIST_MAX_HEIGHT).scroll(rune::ScrollSpec::default());
    let mut previous = None;
    for (i, menu_row) in rows.iter().enumerate() {
        if groups && previous != Some(menu_row.group) {
            list = list.child(text(menu_row.group).font(look.ui(weight(TEXT_11, MEDIUM))).color(t.ink3).px(8.0).pt(8.0).pb(4.0));
        }
        previous = Some(menu_row.group);
        list = list.child(row_view(look, i, menu_row, i == active.min(rows.len().saturating_sub(1)), width * NAME_SHARE));
    }
    if rows.is_empty() {
        list = list.child(
            row()
                .h(CONTROL_MD)
                .px(8.0)
                .items_center()
                .child(text(format!("No matches for \"{}\"", token.query)).font(look.ui(TEXT_12)).color(t.ink3)),
        );
    }
    let panel = col()
        .key("composer/menu")
        .role("listbox")
        .label(if token.kind == MenuKind::At { "Mentions" } else { "Commands and skills" })
        .w(width)
        .max_h(MENU_MAX_HEIGHT)
        .child(list)
        .child(el().h(1.0).w_full().fill(t.line).mt(4.0))
        .child(text(footer(token.kind, c)).font(look.ui(TEXT_11)).color(t.ink3).px(8.0).pt(6.0).pb(2.0));
    layer.push(rune_kit::popover::anchored(&overlay_kit(look), raised(look, panel), anchor, Placement::TopStart, MENU_GAP));
}
