//! Where the canvas puts things (`components/canvas/graph.ts`): a section per Project, flowed in rows 1400 wide
//! unless the user moved it, and in it a card per Worktree in two columns, the shorter one taking the next card,
//! unless the user moved it. Node ids are main's, so saved positions and Link ends name the same nodes.

use std::collections::BTreeMap;
use std::sync::Arc;

use super::{CanvasChat, CanvasFilter, CanvasWorktree};
use crate::data::{LinkEnd, Point};
use crate::logic::marks::ChatMark;

pub const CARD_WIDTH: f32 = 276.0;
pub const SECTION_PADDING: f32 = 16.0;
pub const SECTION_HEADER: f32 = 52.0;
pub const CARD_GAP: f32 = 12.0;
pub const SECTION_GAP: f32 = 96.0;
pub const ROW_WIDTH: f32 = 1400.0;
pub const CHAT_ROW: f32 = 38.0;
pub const DIVIDER: f32 = 21.0;
pub const FOOTER: f32 = 26.0;
/// How far a Link's end sits outside its node: half a 10-point handle.
pub const HANDLE_OUT: f32 = 5.0;

/// A card's height for `rows` rows: padding, the rows, the lines between them and the branch footer.
pub fn card_height(rows: usize) -> f32 {
    let n = rows as f32;
    26.0 + n * CHAT_ROW + if rows > 1 { (n - 1.0) * DIVIDER + FOOTER } else { 0.0 }
}

/// A card's row: a Chat, or the named Link's shared conversation the Worktree is part of.
#[derive(Clone, Debug, PartialEq)]
pub struct CardRow {
    pub chat: CanvasChat,
    /// The named Link whose shared Chat this row opens.
    pub shared: Option<Arc<str>>,
}

/// `rowsOf`: the Worktree's Chats, then its shared conversation.
pub fn rows_of(worktree: &CanvasWorktree) -> Vec<CardRow> {
    let mut rows: Vec<CardRow> = worktree.chats.iter().map(|chat| CardRow { chat: chat.clone(), shared: None }).collect();
    if let Some(shared) = &worktree.shared_chat {
        rows.push(CardRow {
            chat: CanvasChat::new(shared.session_id, "Shared Link Chat", ChatMark::Idle),
            shared: Some(shared.link_id.clone()),
        });
    }
    rows
}

/// A section's tint (`sectionTone`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SectionTone {
    Accent,
    Green,
    Purple,
}

pub fn section_tone(id: &str) -> SectionTone {
    let mut hash: i32 = 0;
    for ch in id.chars() {
        let mut units = [0u16; 2];
        let code = ch.encode_utf16(&mut units)[0];
        hash = hash.wrapping_mul(31).wrapping_add(code as i32);
    }
    match (hash as i64).abs() % 3 {
        0 => SectionTone::Accent,
        1 => SectionTone::Green,
        _ => SectionTone::Purple,
    }
}

fn encode(part: &str) -> String {
    let mut out = String::new();
    for byte in part.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

/// `projectNodeId`.
pub fn project_node_id(id: &str) -> String {
    format!("project:{}", encode(id))
}

/// `worktreeNodeId`.
pub fn worktree_node_id(id: &str, path: &str) -> String {
    format!("worktree:{}:{}", encode(id), encode(path))
}

/// The node a Link end names.
pub fn end_node_id(end: &LinkEnd) -> String {
    match &end.worktree_path {
        Some(path) => worktree_node_id(&end.project_id, path),
        None => project_node_id(&end.project_id),
    }
}

/// A Project as the canvas reads it: its Worktrees with their Chats' marks already given.
#[derive(Clone, Debug, PartialEq)]
pub struct ProjectCards {
    pub id: String,
    pub path: Arc<str>,
    pub name: Arc<str>,
    pub position: Option<Point>,
    pub worktrees: Vec<CanvasWorktree>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Card {
    pub id: String,
    pub project_id: String,
    pub project_path: Arc<str>,
    pub worktree: CanvasWorktree,
    pub rows: Vec<CardRow>,
    /// Inside its section.
    pub x: f32,
    pub y: f32,
    pub height: f32,
    pub dimmed: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Section {
    pub id: String,
    pub project_id: String,
    pub path: Arc<str>,
    pub name: Arc<str>,
    pub tone: SectionTone,
    pub chat_count: usize,
    pub worktree_count: usize,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    pub cards: Vec<Card>,
}

/// A node's box on the canvas.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Rect {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl Rect {
    pub fn contains(self, x: f32, y: f32) -> bool {
        x >= self.x && x <= self.x + self.w && y >= self.y && y <= self.y + self.h
    }

    fn union(self, other: Rect) -> Rect {
        let x = self.x.min(other.x);
        let y = self.y.min(other.y);
        Rect { x, y, w: (self.x + self.w).max(other.x + other.w) - x, h: (self.y + self.h).max(other.y + other.h) - y }
    }
}

/// Which side of a node a Link leaves from.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Side {
    Left,
    Right,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Graph {
    pub sections: Vec<Section>,
}

/// Where the user put a node: a drag still held in the window, else the saved position.
pub type Placed = BTreeMap<String, Point>;

fn section_size(cards: &[Card]) -> (f32, f32) {
    let mut width = CARD_WIDTH + 2.0 * SECTION_PADDING;
    let mut height = SECTION_HEADER + SECTION_PADDING;
    for card in cards {
        width = width.max(card.x + CARD_WIDTH + SECTION_PADDING);
        height = height.max(card.y + card.height + SECTION_PADDING);
    }
    (width, height)
}

/// `buildNodes` without the Chat windows: `keep` names Projects drawn even with no Worktree (a whole-Project Link end
/// or a named Link's member), `saved` the Worktree positions by Project id and path, `moved` nodes dragged since.
pub fn build(
    projects: &[ProjectCards],
    keep: &[String],
    saved: &BTreeMap<String, BTreeMap<String, Point>>,
    moved: &Placed,
    filter: CanvasFilter,
) -> Graph {
    let mut sections = Vec::new();
    let (mut cursor_x, mut cursor_y, mut row_height) = (0.0f32, 0.0f32, 0.0f32);
    for project in projects {
        if project.worktrees.is_empty() && !keep.contains(&project.id) {
            continue;
        }
        let mut columns = [SECTION_HEADER, SECTION_HEADER];
        let cards: Vec<Card> = project
            .worktrees
            .iter()
            .map(|worktree| {
                let rows = rows_of(worktree);
                let height = card_height(rows.len());
                let column = if columns[0] <= columns[1] { 0 } else { 1 };
                let default = (SECTION_PADDING + column as f32 * (CARD_WIDTH + SECTION_PADDING), columns[column]);
                columns[column] += height + CARD_GAP;
                let id = worktree_node_id(&project.id, &worktree.path);
                let at = moved.get(&id).or_else(|| saved.get(&project.id).and_then(|paths| paths.get(worktree.path.as_ref())));
                let (x, y) = at.map_or(default, |at| (at.x as f32, at.y as f32));
                let dimmed = filter != CanvasFilter::All && !worktree.chats.iter().any(|chat| filter.matches(chat.mark));
                Card {
                    id,
                    project_id: project.id.clone(),
                    project_path: project.path.clone(),
                    worktree: worktree.clone(),
                    rows,
                    x,
                    y,
                    height,
                    dimmed,
                }
            })
            .collect();
        let (width, height) = section_size(&cards);
        let id = project_node_id(&project.id);
        let (x, y) = match moved.get(&id).copied().or(project.position) {
            Some(at) => (at.x as f32, at.y as f32),
            None => {
                if cursor_x > 0.0 && cursor_x + width > ROW_WIDTH {
                    cursor_x = 0.0;
                    cursor_y += row_height + SECTION_GAP;
                    row_height = 0.0;
                }
                let at = (cursor_x, cursor_y);
                cursor_x += width + SECTION_GAP;
                row_height = row_height.max(height);
                at
            }
        };
        sections.push(Section {
            id,
            project_id: project.id.clone(),
            path: project.path.clone(),
            name: project.name.clone(),
            tone: section_tone(&project.id),
            chat_count: cards.iter().map(|card| card.rows.len()).sum(),
            worktree_count: cards.len(),
            x,
            y,
            width,
            height,
            cards,
        });
    }
    Graph { sections }
}

impl Graph {
    pub fn is_empty(&self) -> bool {
        self.sections.is_empty()
    }

    /// A node's box on the canvas, a card's counted from its section.
    pub fn rect(&self, id: &str) -> Option<Rect> {
        self.sections.iter().find_map(|section| {
            if section.id == id {
                return Some(Rect { x: section.x, y: section.y, w: section.width, h: section.height });
            }
            let card = section.cards.iter().find(|card| card.id == id)?;
            Some(Rect { x: section.x + card.x, y: section.y + card.y, w: CARD_WIDTH, h: card.height })
        })
    }

    pub fn has(&self, id: &str) -> bool {
        self.rect(id).is_some()
    }

    /// Where a Link leaves a node's side: half a handle out, level with the card's middle or the section's header.
    pub fn handle(&self, id: &str, side: Side) -> Option<[f32; 2]> {
        let rect = self.rect(id)?;
        let section = self.sections.iter().any(|section| section.id == id);
        let y = if section { rect.y + SECTION_HEADER / 2.0 } else { rect.y + rect.h / 2.0 };
        Some(match side {
            Side::Left => [rect.x - HANDLE_OUT, y],
            Side::Right => [rect.x + rect.w + HANDLE_OUT, y],
        })
    }

    /// The sides a Link between two nodes leaves from: the left one's right side to the right one's left side.
    pub fn sides(&self, source: &str, target: &str) -> (Side, Side) {
        let center = |id: &str| self.rect(id).map_or(0.0, |rect| rect.x + rect.w / 2.0);
        if center(source) <= center(target) { (Side::Right, Side::Left) } else { (Side::Left, Side::Right) }
    }

    /// Every node's box: sections, then their cards.
    pub fn nodes(&self) -> Vec<(String, Rect)> {
        let mut out = Vec::new();
        for section in &self.sections {
            out.push((section.id.clone(), Rect { x: section.x, y: section.y, w: section.width, h: section.height }));
            for card in &section.cards {
                out.push((card.id.clone(), Rect { x: section.x + card.x, y: section.y + card.y, w: CARD_WIDTH, h: card.height }));
            }
        }
        out
    }

    /// Everything drawn, for Fit everything.
    pub fn bounds(&self) -> Option<Rect> {
        self.sections.iter().map(|section| Rect { x: section.x, y: section.y, w: section.width, h: section.height }).reduce(Rect::union)
    }

    /// The handle nearest `(x, y)` within `radius`, as a connection snaps to it: the node and its side.
    pub fn handle_near(&self, x: f32, y: f32, radius: f32) -> Option<(String, Side)> {
        let mut best: Option<(f32, String, Side)> = None;
        for (id, _) in self.nodes() {
            for side in [Side::Left, Side::Right] {
                let Some([hx, hy]) = self.handle(&id, side) else { continue };
                let distance = (hx - x).hypot(hy - y);
                if distance <= radius && best.as_ref().is_none_or(|(d, ..)| distance < *d) {
                    best = Some((distance, id.clone(), side));
                }
            }
        }
        best.map(|(_, id, side)| (id, side))
    }

    /// The Link end a node stands for.
    pub fn end_of(&self, id: &str) -> Option<LinkEnd> {
        self.sections.iter().find_map(|section| {
            if section.id == id {
                return Some(LinkEnd::project(&section.project_id));
            }
            let card = section.cards.iter().find(|card| card.id == id)?;
            Some(LinkEnd::worktree(&card.project_id, &card.worktree.path))
        })
    }

    pub fn card(&self, id: &str) -> Option<(&Section, &Card)> {
        self.sections.iter().find_map(|section| section.cards.iter().find(|card| card.id == id).map(|card| (section, card)))
    }

    pub fn section(&self, id: &str) -> Option<&Section> {
        self.sections.iter().find(|section| section.id == id)
    }
}

/// The zoom and pan that fit `bounds` in a `size` viewport with 15% of it free on each side, between `min` and `max`
/// (`fitView({ padding: "15%" })`).
pub fn fit(bounds: Rect, size: (f32, f32), min: f32, max: f32) -> (f32, f32, f32) {
    let room = 1.0 - 2.0 * 0.15;
    let zoom_x = size.0 * room / bounds.w.max(1.0);
    let zoom_y = size.1 * room / bounds.h.max(1.0);
    let zoom = zoom_x.min(zoom_y).clamp(min, max);
    let x = size.0 / 2.0 - (bounds.x + bounds.w / 2.0) * zoom;
    let y = size.1 / 2.0 - (bounds.y + bounds.h / 2.0) * zoom;
    (x, y, zoom)
}
