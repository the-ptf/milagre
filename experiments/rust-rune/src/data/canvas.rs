//! The canvas and named Links: `CanvasSnapshot` (`canvas:snapshot`), `NamedProjectLink` (`link:list`), `OpenLink`
//! (`link:open`), `LinkedWork` (`linked:snapshot`) and the canvas's writes ([`CanvasWrite`]).
//!
//! Sources: `CanvasSnapshot`, `LinkEndpoint` in `apps/desktop/app/src/electron.d.ts`; `NamedProjectLink`,
//! `WorktreeBinding`, `OpenLink`, `OpenDelegation`, `RunningNegotiation`, `LinkedWork` in
//! `packages/shared/src/model.ts`; the handlers in `packages/core/src/runtime/projects.cjs`.

use std::collections::BTreeMap;
use std::sync::Arc;

use serde_json::{Value, json};

use super::{CanvasLink, ChatId, LinkEnd, ScopeState};

/// A spot on the canvas, in canvas points.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

impl Point {
    pub const fn new(x: f64, y: f64) -> Point {
        Point { x, y }
    }

    pub fn json(self) -> Value {
        json!({ "x": self.x, "y": self.y })
    }
}

/// How the two Worktrees of a Link talk: one shared Chat, or a Chat each (`"shared" | "separate"`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum ChatMode {
    Shared,
    Separate,
}

impl ChatMode {
    pub fn id(self) -> &'static str {
        match self {
            ChatMode::Shared => "shared",
            ChatMode::Separate => "separate",
        }
    }

    pub fn from_id(id: &str) -> Option<ChatMode> {
        match id {
            "shared" => Some(ChatMode::Shared),
            "separate" => Some(ChatMode::Separate),
            _ => None,
        }
    }
}

/// A Project on the canvas (`CanvasSnapshot.projects[]`) with the state `canvas:snapshot` sends beside it.
#[derive(Clone, Debug, PartialEq)]
pub struct CanvasProject {
    /// The registry's id, which Link ends and saved positions name.
    pub id: String,
    pub path: Arc<str>,
    pub name: Arc<str>,
    /// Where the user left its section; `None` flows it with the others.
    pub position: Option<Point>,
    pub state: Option<ScopeState>,
}

/// `NamedProjectLink`: a named group of Projects whose Chats work across all of them.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NamedLink {
    pub id: String,
    pub name: String,
    pub project_ids: Vec<String>,
    pub hidden: bool,
    /// The canvas Link whose Worktrees the group adopted.
    pub canvas_link_id: Option<String>,
}

impl NamedLink {
    /// The key its Chats live under (`milagre-link:<id>`).
    pub fn scope(&self) -> super::ScopeKey {
        super::ScopeKey(link_scope(&self.id).into())
    }
}

/// The scope key of a named Link (`scopeKey({ kind: "link", linkId })`).
pub fn link_scope(id: &str) -> String {
    format!("{}{id}", crate::logic::identity::scopes::PREFIX)
}

/// `canvas:snapshot`: the Projects the canvas draws, its Links, the named groups and the saved card positions.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct CanvasSnapshot {
    pub projects: Vec<CanvasProject>,
    pub links: Vec<CanvasLink>,
    pub groups: Vec<NamedLink>,
    /// `worktreePositions`: by Project id, then Worktree path.
    pub worktree_positions: BTreeMap<String, BTreeMap<String, Point>>,
}

impl CanvasSnapshot {
    pub fn worktree_position(&self, project: &str, path: &str) -> Option<Point> {
        self.worktree_positions.get(project).and_then(|paths| paths.get(path)).copied()
    }

    pub fn project(&self, id: &str) -> Option<&CanvasProject> {
        self.projects.iter().find(|project| project.id == id)
    }
}

/// `OpenDelegation`, trimmed to what the canvas reads.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Delegation {
    pub id: String,
    pub link_id: Option<String>,
    /// The Chat key it runs in, when it runs on this computer.
    pub to_chat: Option<String>,
    /// `queued` or `running`.
    pub status: String,
}

/// `RunningNegotiation`, trimmed to what the canvas reads.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Negotiation {
    pub id: String,
    pub link_id: Option<String>,
    pub round: u32,
}

/// `LinkedWork` (`linked:snapshot`): the open work across Links.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct LinkedWork {
    pub delegations: Vec<Delegation>,
    pub negotiations: Vec<Negotiation>,
    /// Chat keys of the Codex Chats that only receive.
    pub receive_only: Vec<String>,
}

/// `WorktreeBinding`: a Link Chat's Worktree in one of its Projects.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WorktreeBinding {
    pub project_id: String,
    pub project_path: Arc<str>,
    pub worktree_path: Arc<str>,
    pub branch: Arc<str>,
    pub base: Arc<str>,
}

/// One of `OpenLink.projects`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LinkProject {
    pub id: String,
    pub path: Arc<str>,
    pub name: Arc<str>,
}

/// `link:open`: the Link, its Projects, its Chats' state and each Chat's Worktrees.
#[derive(Clone, Debug, PartialEq)]
pub struct OpenLink {
    pub link: NamedLink,
    pub projects: Vec<LinkProject>,
    pub state: ScopeState,
    /// `LinkChatSession.worktrees`, by Chat id.
    pub members: BTreeMap<ChatId, Vec<WorktreeBinding>>,
}

impl OpenLink {
    pub fn members_of(&self, chat: ChatId) -> &[WorktreeBinding] {
        self.members.get(&chat).map_or(&[], Vec::as_slice)
    }

    pub fn project(&self, id: &str) -> Option<&LinkProject> {
        self.projects.iter().find(|project| project.id == id)
    }
}

/// A canvas write: one daemon call. The Link writes answer every Link after the change.
#[derive(Clone, Debug, PartialEq)]
pub enum CanvasWrite {
    /// `canvas:link-add [a, b]`.
    AddLink { a: LinkEnd, b: LinkEnd },
    /// `canvas:link-remove [id]`.
    RemoveLink { id: String },
    /// `canvas:chat-mode [id, mode]`.
    ChatMode { id: String, mode: ChatMode },
    /// `project:position [id, position]`.
    ProjectPosition { id: String, at: Point },
    /// `canvas:worktree-position [id, path, position]`.
    WorktreePosition { id: String, path: String, at: Point },
    /// `linked:stop-negotiation [id]`.
    StopNegotiation { id: String },
}

fn end_json(end: &LinkEnd) -> Value {
    match &end.worktree_path {
        Some(path) => json!({ "project_id": end.project_id, "worktree_path": path }),
        None => json!({ "project_id": end.project_id }),
    }
}

impl CanvasWrite {
    pub fn method(&self) -> &'static str {
        match self {
            CanvasWrite::AddLink { .. } => "canvas:link-add",
            CanvasWrite::RemoveLink { .. } => "canvas:link-remove",
            CanvasWrite::ChatMode { .. } => "canvas:chat-mode",
            CanvasWrite::ProjectPosition { .. } => "project:position",
            CanvasWrite::WorktreePosition { .. } => "canvas:worktree-position",
            CanvasWrite::StopNegotiation { .. } => "linked:stop-negotiation",
        }
    }

    /// The call's arguments, as the preload passes them.
    pub fn args(&self) -> Value {
        match self {
            CanvasWrite::AddLink { a, b } => json!([end_json(a), end_json(b)]),
            CanvasWrite::RemoveLink { id } | CanvasWrite::StopNegotiation { id } => json!([id]),
            CanvasWrite::ChatMode { id, mode } => json!([id, mode.id()]),
            CanvasWrite::ProjectPosition { id, at } => json!([id, at.json()]),
            CanvasWrite::WorktreePosition { id, path, at } => json!([id, path, at.json()]),
        }
    }

    /// Whether the daemon answers with every Link.
    pub fn answers_links(&self) -> bool {
        matches!(self, CanvasWrite::AddLink { .. } | CanvasWrite::RemoveLink { .. } | CanvasWrite::ChatMode { .. })
    }
}
