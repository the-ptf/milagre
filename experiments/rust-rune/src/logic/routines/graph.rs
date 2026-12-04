//! `packages/shared/src/routine-flow-graph.mjs` in Rust: where the flow canvas puts each node, and where a Run went.
//!
//! [`layout_flow`] lays a flow's steps out top to bottom under the trigger: an If's paths sit side by side (Yes left,
//! Otherwise right) and join again under the longer one. Every node and edge names the place a step added there would
//! go, in the shape [`insert_step`](super::ops::insert_step) takes.

use std::collections::{HashMap, HashSet};

use super::ops::{Where, flatten};
use crate::data::routines::flow::{Branch, FlowStep, StepBody, StepRun, StepStatus};

/// The sizes the canvas lays out with (`DEFAULT_SIZES`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Sizes {
    pub step: (f32, f32),
    pub condition_height: f32,
    pub empty: (f32, f32),
    pub gap_y: f32,
    pub gap_x: f32,
    pub path_gap: f32,
    pub merge_gap: f32,
}

impl Default for Sizes {
    fn default() -> Self {
        Sizes {
            step: (264.0, 64.0),
            condition_height: 40.0,
            empty: (168.0, 28.0),
            gap_y: 72.0,
            gap_x: 56.0,
            path_gap: 56.0,
            merge_gap: 32.0,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NodeKind {
    Trigger,
    Step,
    Condition,
    Empty,
    Collapsed,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Node {
    pub id: String,
    pub kind: NodeKind,
    pub step: Option<FlowStep>,
    pub count: usize,
    pub place: Option<Where>,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EdgeKind {
    Next,
    Path,
    Merge,
}

/// One end of an edge: the node it leaves or reaches, and the point on it.
#[derive(Clone, Debug, PartialEq)]
pub struct Point {
    pub id: String,
    pub x: f32,
    pub y: f32,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Edge {
    pub id: String,
    pub kind: EdgeKind,
    pub from: Point,
    pub to: Point,
    pub branch: Option<Branch>,
    pub place: Option<Where>,
}

/// Where the flow ends: the "Add a step" button under its last node.
#[derive(Clone, Debug, PartialEq)]
pub struct End {
    pub x: f32,
    pub y: f32,
    pub from: Point,
    pub place: Where,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Bounds {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Graph {
    pub nodes: Vec<Node>,
    pub edges: Vec<Edge>,
    pub merges: Vec<Point>,
    pub end: End,
    pub bounds: Bounds,
}

impl Graph {
    pub fn node(&self, id: &str) -> Option<&Node> {
        self.nodes.iter().find(|node| node.id == id)
    }
}

/// A path's key: `"<ifId>:yes"`.
pub fn path_key(if_id: &str, branch: Branch) -> String {
    format!("{if_id}:{}", branch.id())
}

struct Layout<'a> {
    sizes: Sizes,
    collapsed: &'a HashSet<String>,
    nodes: Vec<Node>,
    edges: Vec<Edge>,
    merges: Vec<Point>,
}

struct Placed {
    bottom: f32,
    last: Point,
}

impl Layout<'_> {
    fn folded(&self, key: Option<&str>) -> bool {
        key.is_some_and(|key| self.collapsed.contains(key))
    }

    fn column_width(&self, list: &[FlowStep], key: Option<&str>) -> f32 {
        if list.is_empty() || self.folded(key) {
            return self.sizes.empty.0;
        }
        let mut width = self.sizes.step.0;
        for step in list {
            if let StepBody::If(branching) = &step.body {
                let yes = self.column_width(&branching.yes, Some(&path_key(&step.id, Branch::Yes)));
                let otherwise = self.column_width(&branching.otherwise, Some(&path_key(&step.id, Branch::Otherwise)));
                width = width.max(yes + self.sizes.gap_x + otherwise);
            }
        }
        width
    }

    fn place(&mut self, list: &[FlowStep], center_x: f32, top: f32, from: Point, parent: Option<(&str, Branch)>) -> Placed {
        let key = parent.map(|(id, branch)| path_key(id, branch));
        let branch = parent.map(|(_, branch)| branch);
        let at = |index: usize| match parent {
            Some((id, branch)) => Where::path(id, branch, index),
            None => Where::top(index),
        };
        if list.is_empty() || self.folded(key.as_deref()) {
            let folded = !list.is_empty();
            let id = format!("{}:{}", if folded { "collapsed" } else { "empty" }, key.unwrap_or_else(|| "null".into()));
            let (width, height) = self.sizes.empty;
            self.nodes.push(Node {
                id: id.clone(),
                kind: if folded { NodeKind::Collapsed } else { NodeKind::Empty },
                step: None,
                count: if folded { flatten(list).len() } else { 0 },
                place: Some(at(if folded { list.len() } else { 0 })),
                x: center_x - width / 2.0,
                y: top,
                width,
                height,
            });
            self.edges.push(Edge {
                id: format!("{}->{id}", from.id),
                kind: EdgeKind::Path,
                from,
                to: Point { id: id.clone(), x: center_x, y: top },
                branch,
                place: None,
            });
            return Placed { bottom: top + height, last: Point { id, x: center_x, y: top + height } };
        }
        let (mut y, mut previous, mut bottom) = (top, from, top);
        for (index, step) in list.iter().enumerate() {
            let place_at = at(index);
            let condition = step.as_if();
            let height = if condition.is_some() { self.sizes.condition_height } else { self.sizes.step.1 };
            self.nodes.push(Node {
                id: step.id.clone(),
                kind: if condition.is_some() { NodeKind::Condition } else { NodeKind::Step },
                step: Some(step.clone()),
                count: 0,
                place: Some(place_at.clone()),
                x: center_x - self.sizes.step.0 / 2.0,
                y,
                width: self.sizes.step.0,
                height,
            });
            self.edges.push(Edge {
                id: format!("{}->{}", previous.id, step.id),
                kind: if index == 0 && parent.is_some() { EdgeKind::Path } else { EdgeKind::Next },
                from: previous.clone(),
                to: Point { id: step.id.clone(), x: center_x, y },
                branch: if index == 0 { branch } else { None },
                place: Some(place_at),
            });
            let Some(branching) = condition else {
                previous = Point { id: step.id.clone(), x: center_x, y: y + height };
                bottom = y + height;
                y = bottom + self.sizes.gap_y;
                continue;
            };
            let yes_key = path_key(&step.id, Branch::Yes);
            let otherwise_key = path_key(&step.id, Branch::Otherwise);
            let yes_width = self.column_width(&branching.yes, Some(&yes_key));
            let otherwise_width = self.column_width(&branching.otherwise, Some(&otherwise_key));
            let total = yes_width + self.sizes.gap_x + otherwise_width;
            let yes_x = center_x - total / 2.0 + yes_width / 2.0;
            let otherwise_x = center_x + total / 2.0 - otherwise_width / 2.0;
            let path_top = y + height + self.sizes.path_gap;
            let out = Point { id: step.id.clone(), x: center_x, y: y + height };
            let yes = self.place(&branching.yes, yes_x, path_top, out.clone(), Some((&step.id, Branch::Yes)));
            let otherwise = self.place(&branching.otherwise, otherwise_x, path_top, out, Some((&step.id, Branch::Otherwise)));
            let merge_y = yes.bottom.max(otherwise.bottom) + self.sizes.merge_gap;
            let merge = Point { id: format!("merge:{}", step.id), x: center_x, y: merge_y };
            self.merges.push(merge.clone());
            for (branch, end, list, folded) in [
                (Branch::Yes, yes, &branching.yes, self.collapsed.contains(&yes_key)),
                (Branch::Otherwise, otherwise, &branching.otherwise, self.collapsed.contains(&otherwise_key)),
            ] {
                self.edges.push(Edge {
                    id: format!("{}->{}", end.last.id, merge.id),
                    kind: EdgeKind::Merge,
                    from: end.last,
                    to: merge.clone(),
                    branch: Some(branch),
                    place: (!list.is_empty() && !folded).then(|| Where::path(&step.id, branch, list.len())),
                });
            }
            previous = merge;
            bottom = merge_y;
            y = merge_y + self.sizes.gap_y;
        }
        Placed { bottom, last: previous }
    }
}

/// The canvas's layout of `steps` (`layoutFlow`). A path in `collapsed` (`"<ifId>:yes"`) shows as one node counting its
/// steps.
pub fn layout_flow(steps: &[FlowStep], collapsed: &HashSet<String>, sizes: Sizes) -> Graph {
    let mut layout = Layout { sizes, collapsed, nodes: Vec::new(), edges: Vec::new(), merges: Vec::new() };
    let (step_width, step_height) = sizes.step;
    layout.nodes.push(Node {
        id: "trigger".into(),
        kind: NodeKind::Trigger,
        step: None,
        count: 0,
        place: None,
        x: -step_width / 2.0,
        y: 0.0,
        width: step_width,
        height: step_height,
    });
    let from = Point { id: "trigger".into(), x: 0.0, y: step_height };
    let body = if steps.is_empty() {
        Placed { bottom: step_height, last: from }
    } else {
        layout.place(steps, 0.0, step_height + sizes.gap_y, from, None)
    };
    let end = End { x: 0.0, y: body.bottom + sizes.gap_y / 2.0, from: body.last, place: Where::top(steps.len()) };
    let width = step_width.max(layout.column_width(steps, None));
    let bounds = Bounds { x: -width / 2.0, y: 0.0, width, height: end.y };
    Graph { nodes: layout.nodes, edges: layout.edges, merges: layout.merges, end, bounds }
}

/// Where a Run went (`runPath`): every node it reached and each path an If took. It stops at the first step not yet
/// done, so the step under way is the last one reached.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct RunPath {
    pub reached: Vec<String>,
    pub taken_paths: Vec<String>,
}

impl RunPath {
    pub fn reached(&self, id: &str) -> bool {
        self.reached.iter().any(|reached| reached == id)
    }

    pub fn took(&self, key: &str) -> bool {
        self.taken_paths.iter().any(|taken| taken == key)
    }
}

pub fn run_path(steps: &[FlowStep], state: &HashMap<String, StepRun>) -> RunPath {
    fn walk(list: &[FlowStep], state: &HashMap<String, StepRun>, path: &mut RunPath) -> bool {
        for step in list {
            let Some(run) = state.get(&step.id).filter(|run| !matches!(run.status, StepStatus::Pending | StepStatus::NotRun)) else {
                return false;
            };
            path.reached.push(step.id.clone());
            let Some(branching) = step.as_if() else {
                if !matches!(run.status, StepStatus::Done | StepStatus::Skipped) {
                    return false;
                }
                continue;
            };
            let Some(taken) = run.taken else { return false };
            let key = path_key(&step.id, taken);
            path.reached.push(format!("empty:{key}"));
            path.reached.push(format!("collapsed:{key}"));
            path.taken_paths.push(key);
            if !walk(branching.path(taken), state, path) {
                return false;
            }
            path.reached.push(format!("merge:{}", step.id));
        }
        true
    }
    let mut path = RunPath { reached: vec!["trigger".into()], taken_paths: Vec::new() };
    walk(steps, state, &mut path);
    path
}

#[cfg(test)]
mod tests;
