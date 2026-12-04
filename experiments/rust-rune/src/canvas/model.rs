//! What the canvas draws this frame (`useCanvasGraph`, `linkEdges`): each Project's Worktrees with their Chats'
//! marks, placed in sections; the Links and the named Links' membership lines between them; the Show Chats counts.

use std::collections::{HashMap, HashSet};

use rune::Color;

use super::NEGOTIATION_ROUNDS;
use crate::app::State;
use crate::data::{CanvasProject, LOCAL, LinkedWork, ScopeKey, ScopeState};
use crate::logic::canvas::layout::{self, Graph, ProjectCards, end_node_id, project_node_id};
use crate::logic::canvas::path::smooth_step;
use crate::logic::canvas::{CanvasWorktree, canvas_filter_counts, canvas_worktrees};
use crate::logic::identity::project_list::project_initial;
use crate::logic::marks::{ChatMark, MarkInput, chat_mark};

/// What travels along a Link now (`linkActivity`): running Delegations, or a Negotiation the user can stop.
#[derive(Clone, Debug, PartialEq)]
pub struct Activity {
    pub label: String,
    pub negotiation: Option<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum EdgeKind {
    /// A canvas Link (`LinkEdge`); `projects` when both ends are whole Projects.
    Link { selected: bool, activity: Option<Activity>, projects: bool },
    /// A named Link's member Projects (`MembershipEdge`).
    Membership { name: String, link: String },
}

/// A line on the canvas: its points, flattened with rounded corners, and where its label sits.
#[derive(Clone, Debug, PartialEq)]
pub struct Edge {
    pub id: String,
    pub kind: EdgeKind,
    pub points: Vec<[f32; 2]>,
    pub label: [f32; 2],
}

/// A section header's tile: the Project's initial and colour.
#[derive(Clone, Debug, PartialEq)]
pub struct Tile {
    pub initial: String,
    pub color: Option<Color>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Model {
    pub graph: Graph,
    pub edges: Vec<Edge>,
    pub counts: [usize; 3],
    /// Chat keys of the Codex Chats that only receive.
    pub receive_only: HashSet<String>,
    pub tiles: HashMap<String, Tile>,
}

impl State {
    /// The canvas as it stands, once its snapshot has answered.
    pub fn canvas_model(&self) -> Option<Model> {
        let snapshot = self.canvas.snapshot.ok()?;
        let focus = self.canvas.focus.as_ref();
        let none = LinkedWork::default();
        let work = self.canvas.work.ok().unwrap_or(&none);
        let projects: Vec<&CanvasProject> =
            snapshot.projects.iter().filter(|project| focus.is_none_or(|link| link.project_ids.contains(&project.id))).collect();
        let groups: Vec<_> = match focus {
            Some(link) => vec![link.clone()],
            None => snapshot.groups.clone(),
        };
        let mut keep: Vec<String> = snapshot
            .links
            .iter()
            .flat_map(|link| [&link.a, &link.b])
            .filter(|end| end.worktree_path.is_none())
            .map(|end| end.project_id.clone())
            .collect();
        keep.extend(groups.iter().flat_map(|group| group.project_ids.iter().cloned()));
        let cards: Vec<ProjectCards> = projects
            .iter()
            .map(|project| ProjectCards {
                id: project.id.clone(),
                path: project.path.clone(),
                name: project.name.clone(),
                position: project.position,
                worktrees: self.canvas_project_worktrees(project, work),
            })
            .collect();
        let graph = layout::build(&cards, &keep, &snapshot.worktree_positions, &self.canvas.moved, self.canvas.filter);
        let shown: Vec<&CanvasWorktree> =
            graph.sections.iter().flat_map(|section| section.cards.iter().map(|card| &card.worktree)).collect();
        let counts = canvas_filter_counts(shown);
        let mut edges = link_edges(&graph, snapshot, self.canvas.selected.as_deref(), work);
        edges.extend(membership_edges(&graph, &groups));
        let tiles = projects.iter().map(|project| (project.id.clone(), self.canvas_tile(project))).collect();
        Some(Model { graph, edges, counts, receive_only: work.receive_only.iter().cloned().collect(), tiles })
    }

    /// The Project's state as the sidebar keeps it up to date, else as the snapshot read it.
    fn canvas_state<'a>(&'a self, project: &'a CanvasProject) -> Option<&'a ScopeState> {
        let live = self
            .sidebar
            .data
            .scopes
            .iter()
            .find(|scope| scope.project.computer.as_ref() == LOCAL && scope.project.path == project.path)
            .map(|scope| &scope.state);
        live.or(project.state.as_ref())
    }

    fn canvas_project_worktrees(&self, project: &CanvasProject, work: &LinkedWork) -> Vec<CanvasWorktree> {
        let Some(state) = self.canvas_state(project) else { return Vec::new() };
        let scope = ScopeKey::project(LOCAL, &project.path);
        let runs = &self.sidebar.data.runs;
        canvas_worktrees(state, |id, unread| {
            let key = scope.chat_key(id);
            let run = runs.get(&key);
            let background = run.is_none() && state.sessions.get(&id).is_some_and(|chat| !chat.background_tasks.is_empty());
            chat_mark(MarkInput {
                asking: run.is_some_and(|run| run.approvals.is_empty() && !run.questions.is_empty()),
                waiting: run.is_some_and(|run| !run.approvals.is_empty()),
                delegated: work.delegations.iter().any(|delegation| delegation.to_chat.as_deref() == Some(key.as_str())),
                running: run.is_some(),
                background,
                unread,
                ..MarkInput::default()
            })
        })
        .into_iter()
        .map(|mut worktree| {
            for chat in &mut worktree.chats {
                if chat.mark == ChatMark::Interrupted {
                    chat.mark = ChatMark::Idle;
                }
            }
            worktree
        })
        .collect()
    }

    fn canvas_tile(&self, project: &CanvasProject) -> Tile {
        let tile = self
            .sidebar
            .data
            .scopes
            .iter()
            .find(|scope| scope.project.computer.as_ref() == LOCAL && scope.project.path == project.path)
            .and_then(|scope| scope.project.tile);
        Tile { initial: project_initial(&project.name), color: tile.and_then(|tile| rune::color::hex(&tile.to_hex())) }
    }
}

/// `linkActivity`.
pub fn activity(work: &LinkedWork, link: &str) -> Option<Activity> {
    if let Some(negotiation) = work.negotiations.iter().find(|item| item.link_id.as_deref() == Some(link)) {
        return Some(Activity {
            label: format!("Negotiation \u{b7} round {} of {NEGOTIATION_ROUNDS}", negotiation.round),
            negotiation: Some(negotiation.id.clone()),
        });
    }
    let open: Vec<_> = work.delegations.iter().filter(|item| item.link_id.as_deref() == Some(link)).collect();
    match open.as_slice() {
        [] => None,
        [one] => Some(Activity { label: format!("Delegation {}", one.status), negotiation: None }),
        many => Some(Activity { label: format!("{} Delegations", many.len()), negotiation: None }),
    }
}

fn line(graph: &Graph, source: &str, target: &str) -> Option<(Vec<[f32; 2]>, [f32; 2])> {
    let (source_side, target_side) = graph.sides(source, target);
    let from = graph.handle(source, source_side)?;
    let to = graph.handle(target, target_side)?;
    Some(smooth_step(from, source_side, to, target_side))
}

fn link_edges(graph: &Graph, snapshot: &crate::data::CanvasSnapshot, selected: Option<&str>, work: &LinkedWork) -> Vec<Edge> {
    snapshot
        .links
        .iter()
        .filter_map(|link| {
            let (source, target) = (end_node_id(&link.a), end_node_id(&link.b));
            if !graph.has(&source) || !graph.has(&target) {
                return None;
            }
            let (points, label) = line(graph, &source, &target)?;
            Some(Edge {
                id: link.id.clone(),
                kind: EdgeKind::Link {
                    selected: selected == Some(link.id.as_str()),
                    activity: activity(work, &link.id),
                    projects: link.a.worktree_path.is_none() && link.b.worktree_path.is_none(),
                },
                points,
                label,
            })
        })
        .collect()
}

fn membership_edges(graph: &Graph, groups: &[crate::data::NamedLink]) -> Vec<Edge> {
    let mut out = Vec::new();
    for group in groups.iter().filter(|group| group.canvas_link_id.is_none()) {
        let members: Vec<String> = group.project_ids.iter().map(|id| project_node_id(id)).filter(|id| graph.has(id)).collect();
        let Some((source, targets)) = members.split_first() else { continue };
        for target in targets {
            let Some((points, label)) = line(graph, source, target) else { continue };
            out.push(Edge {
                id: format!("membership:{}:{target}", group.id),
                kind: EdgeKind::Membership { name: group.name.clone(), link: group.id.clone() },
                points,
                label,
            });
        }
    }
    out
}

impl Model {
    /// The Link line a press at the canvas point lands on, the topmost first.
    pub fn link_at(&self, point: [f32; 2]) -> Option<&Edge> {
        self.edges
            .iter()
            .rev()
            .filter(|edge| matches!(edge.kind, EdgeKind::Link { .. }))
            .find(|edge| crate::logic::canvas::path::hits(&edge.points, point))
    }
}
