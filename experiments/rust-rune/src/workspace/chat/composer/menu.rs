//! The `@` and `/` menu (`PromptComposer.tsx`, `composer/PromptMenu.tsx`): the rows for the token the caret is in and
//! the panel 8 above the composer, its full width. `@` lists Milagre's own rows (Paradise, the Browser), files,
//! Chats and computers, each with its icon; `/` lists Milagre's commands and the skills, ranked by what is typed,
//! under their headings while nothing is typed. The highlight shows once the pointer or an arrow key moves it;
//! Enter or Tab inserts the row it is on, Escape closes the menu.
//!
//! Ported here because no shared module has them: `skillMatchRank` and `rankSkillMatches`
//! (`packages/shared/src/skill-catalog.ts`), `milagreMentionRows` (`lib/milagre-mentions.ts`); the `@` lists filter
//! through `logic::prompts`.

use rune::{Color, El, Icon, Tx, col, el, row, text};
use rune_kit::Placement;

use super::Composer;
use super::editor::CARD;
use super::prompt::{MenuKind, PromptToken};
use crate::app::State;
use crate::data::{Skill, SkillScope};
use crate::icons::{self, IconSize};
use crate::logic::copy::js;
use crate::logic::files::file_kinds::file_kind;
use crate::logic::prompts::mentions::{matching_mention_chats, matching_mention_computers};
use crate::logic::prompts::parts::{format_chat_mention, format_computer_mention, format_file_mention};
use crate::theme::Look;
use crate::theme::colors::color;
use crate::theme::elevation::{shadow_raised, with_shadows};
use crate::theme::metrics::{CONTROL_MD, RADIUS_CARD, RADIUS_INLINE};
use crate::theme::typography::{MEDIUM, REGULAR, SEMIBOLD, TEXT_10, TEXT_11, TEXT_12, TEXT_13, weight};
use crate::ui::overlay::{Layer, overlay_kit};

/// The panel's `mb-2` above the composer, its `p-1.5` and the list's `max-h-64`.
const MENU_GAP: f32 = 8.0;
const MENU_PAD: f32 = 6.0;
const LIST_MAX_HEIGHT: f32 = 256.0;
/// With Chats or computers to show, the `@` menu keeps only the best three files.
const FILES_BESIDE_OTHERS: usize = 3;
/// The share of a row a name may take before it truncates (`max-w-[45%]`).
const NAME_SHARE: f32 = 0.45;
/// The `@` row icon's `size-4` box.
const MENTION_ICON: f32 = 16.0;

/// Milagre's own commands (`COMMANDS`) that this build runs: `/btw` asks a side question, the rest go to the agent.
const COMMANDS: [(&str, &str); 5] = [
    ("btw", "Ask a side question without adding to the chat"),
    ("summarize", "Digest the thread so far"),
    ("blockers", "Find blockers across worktrees"),
    ("plan", "Draft the next steps"),
    ("review", "Review the current agent output"),
];

/// The heading Milagre's commands share with its bundled skills.
const MILAGRE_SKILLS: &str = "Milagre skills";
/// The `/` menu's order of scopes and their headings.
const SCOPES: [(SkillScope, &str); 3] =
    [(SkillScope::Bundled, MILAGRE_SKILLS), (SkillScope::Workspace, "Workspace skills"), (SkillScope::User, "User skills")];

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
}

/// One row: a name, a description, its group heading (`/` rows only) and, for skills, the CLI folder it came from.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MenuRow {
    pub name: String,
    pub desc: String,
    pub group: Option<&'static str>,
    pub source: Option<String>,
    pub pick: Pick,
}

/// The highlight, kept across frames.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct MenuState {
    /// The token Escape or a pick closed the menu for; typing past it opens the menu again.
    closed: Option<(MenuKind, String, usize)>,
    /// The row Enter takes.
    pub active: usize,
    /// Whether the pointer or an arrow key moved the highlight, which shows only then.
    pub engaged: bool,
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

    /// Keeps `active` on the token it was set for: a new token or query starts at the first row, not engaged.
    pub fn follow(&mut self, token: Option<&PromptToken>) {
        let key = token.map(|token| (token.kind, token.query.clone()));
        if self.key != key {
            self.key = key;
            self.active = 0;
            self.engaged = false;
        }
    }

    /// Moves the highlight one row, wrapping, and shows it.
    pub fn step(&mut self, down: bool, rows: usize) {
        if rows == 0 {
            return;
        }
        self.engaged = true;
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
fn command_rows(skills: &[Skill]) -> Vec<MenuRow> {
    let commands =
        COMMANDS.into_iter().filter(|(key, _)| !skills.iter().any(|skill| skill.name.to_lowercase() == *key)).map(|(key, desc)| MenuRow {
            name: format!("/{key}"),
            desc: desc.into(),
            group: Some(MILAGRE_SKILLS),
            source: None,
            pick: Pick::Command(format!("/{key}")),
        });
    let skills = SCOPES.into_iter().flat_map(|(scope, group)| {
        skills.iter().filter(move |skill| skill.scope == scope).map(move |skill| MenuRow {
            name: format!("/{}", skill.name),
            desc: skill.description.to_string(),
            group: Some(group),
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
        group: None,
        source: None,
        pick: Pick::Milagre(PARADISE_MENTION),
    });
    let browser = "browser".starts_with(&needle).then(|| MenuRow {
        name: "Browser".into(),
        desc: "Use Milagre's Browser panel".into(),
        group: None,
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
        group: None,
        source: None,
        pick: Pick::File(path),
    });
    let chats =
        chats.into_iter().map(|chat| MenuRow { name: chat.title, desc: chat.branch, group: None, source: None, pick: Pick::Chat(chat.id) });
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
        group: None,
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

/// The line under the `/` rows; the `@` menu has none.
pub fn footer(kind: MenuKind) -> Option<&'static str> {
    (kind == MenuKind::Slash).then_some("Type to search commands & skills")
}

/// `MentionRowIcon`: the file's kind in its colour, or a Chat, a computer or a part of Milagre in `ink-3`.
fn mention_icon(look: Look, pick: &Pick) -> El {
    let t = look.t;
    let (icon, ink): (&'static Icon, Color) = match pick {
        Pick::File(path) => {
            let kind = file_kind(path);
            let icon = match kind.icon {
                Some("react") => &icons::REACT,
                Some("image") => &icons::IMAGE_01,
                Some("folder") => &icons::FOLDER_01,
                _ => &icons::FILE_01,
            };
            (icon, color(kind.color))
        }
        Pick::Chat(_) => (&icons::BUBBLE_CHAT, t.ink3),
        Pick::Computer(_) => (&icons::COMPUTER, t.ink3),
        Pick::Milagre(word) if *word == PARADISE_MENTION => (&icons::PAINT_BOARD, t.ink3),
        Pick::Milagre(_) => (&icons::GLOBE_02, t.ink3),
        Pick::Command(_) => (&icons::FILE_01, t.ink3),
    };
    el().size(MENTION_ICON, MENTION_ICON).center().child(icons::glyph(icon, IconSize::S14, ink))
}

fn row_view(look: Look, i: usize, menu_row: &MenuRow, active: bool, mentions: bool, name_max: f32) -> El {
    let t = look.t;
    let title = match &menu_row.pick {
        Pick::File(path) => path.clone(),
        _ => menu_row.desc.clone(),
    };
    let row = row()
        .key(format!("composer/menu/row/{i}"))
        .role("option")
        .label(format!("{} {}", menu_row.name, menu_row.desc))
        .help(title)
        .checked(active)
        .w_full()
        .h(CONTROL_MD)
        .px(8.0)
        .gap(8.0)
        .items_center()
        .radius(RADIUS_INLINE)
        .no_window_drag()
        .on_press(move |s: &mut State| s.composer_pick(i))
        .on_hover_change(move |s: &mut State, on: bool, _: &mut Tx| {
            if on {
                s.composer.menu.active = i;
                s.composer.menu.engaged = true;
            }
        })
        .children(mentions.then(|| mention_icon(look, &menu_row.pick)))
        .child(text(menu_row.name.clone()).font(look.ui(weight(TEXT_13, MEDIUM))).color(t.ink).truncate().max_w(name_max))
        .child(text(menu_row.desc.clone()).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).truncate().grow(1.0).shrink())
        .children(menu_row.source.clone().map(|source| text(source).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3).nowrap()));
    if active { row.fill(t.hover2) } else { row }
}

/// The panel above the composer card, its full width, when the caret is in an `@` or `/` token.
pub fn layer(s: &State, look: Look, layer: &mut Layer) {
    let c = &s.composer;
    let Some((token, rows)) = c.open_menu() else { return };
    let t = look.t;
    let width = c.anchors.card[2];
    if width <= 0.0 {
        return;
    }
    let groups = token.query.is_empty();
    let mentions = token.kind == MenuKind::At;
    let current = c.menu.key.as_ref().is_some_and(|(kind, query)| *kind == token.kind && *query == token.query);
    let active = if current { c.menu.active.min(rows.len().saturating_sub(1)) } else { 0 };
    let engaged = current && c.menu.engaged;
    let label = if mentions { "Project files and Chats" } else { "Commands and skills" };
    let name_max = (width - 2.0 * MENU_PAD - 16.0) * NAME_SHARE;
    let mut list =
        col().key("composer/menu/list").role("listbox").label(label).w_full().max_h(LIST_MAX_HEIGHT).scroll(rune::ScrollSpec::default());
    let mut previous = None;
    for (i, menu_row) in rows.iter().enumerate() {
        if groups && menu_row.group.is_some() && previous != menu_row.group {
            let heading = text(menu_row.group.unwrap_or_default().to_uppercase())
                .font(look.ui(weight(TEXT_10, SEMIBOLD).tracking(0.25)))
                .color(t.ink3)
                .px(8.0)
                .pt(8.0)
                .pb(4.0);
            list = list.child(heading);
        }
        previous = menu_row.group;
        list = list.child(row_view(look, i, menu_row, engaged && i == active, mentions, name_max));
    }
    if rows.is_empty() {
        let empty = text(format!("No matches for \"{}\"", token.query)).font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3);
        list = list.child(row().h(CONTROL_MD).px(8.0).items_center().child(empty));
    }
    let footer = footer(token.kind).map(|line| {
        col()
            .w_full()
            .mt(4.0)
            .border_sides([1.0, 0.0, 0.0, 0.0], t.line)
            .px(8.0)
            .pt(6.0)
            .pb(4.0)
            .child(text(line).font(look.ui(weight(TEXT_11, REGULAR))).color(t.ink3))
    });
    let panel = col()
        .key("composer/menu")
        .role("group")
        .label(label)
        .w(width)
        .padding(MENU_PAD)
        .radius(RADIUS_CARD)
        .fill(t.surface)
        .on_hover_change(|s: &mut State, on: bool, _: &mut Tx| {
            if !on {
                s.composer.menu.engaged = false;
            }
        })
        .child(list)
        .children(footer);
    let panel = with_shadows(panel, shadow_raised(t));
    layer.push(rune_kit::popover::anchored(&overlay_kit(look), panel, CARD, Placement::TopStart, MENU_GAP));
}
