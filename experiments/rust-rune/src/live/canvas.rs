//! The canvas's and named Links' daemon bodies decoded: `canvas:snapshot`, `linked:snapshot`, `link:list`,
//! `link:open`, and the `ProjectLink[]` the Link writes answer (`electron.d.ts`, `packages/shared/src/model.ts`).

use std::collections::BTreeMap;
use std::sync::Arc;

use anyhow::{Result, anyhow};
use serde_json::{Map, Value};

use super::map::scope_state;
use crate::data::{
    CanvasLink, CanvasProject, CanvasSnapshot, ChatId, ChatMode, Delegation, LinkEnd, LinkProject, LinkedWork, NamedLink, Negotiation,
    OpenLink, Point, SharedChat, WorktreeBinding,
};

fn object<'a>(value: &'a Value, path: &str) -> Result<&'a Map<String, Value>> {
    value.as_object().ok_or_else(|| anyhow!("{path}: expected an object"))
}

fn text(map: &Map<String, Value>, key: &str, path: &str) -> Result<String> {
    map.get(key).and_then(Value::as_str).map(str::to_owned).ok_or_else(|| anyhow!("{path}.{key}: expected a string"))
}

fn opt_text(map: &Map<String, Value>, key: &str) -> Option<String> {
    map.get(key).and_then(Value::as_str).map(str::to_owned)
}

fn list<'a>(map: &'a Map<String, Value>, key: &str) -> &'a [Value] {
    map.get(key).and_then(Value::as_array).map_or(&[], Vec::as_slice)
}

fn point(value: &Value) -> Option<Point> {
    Some(Point::new(value.get("x")?.as_f64()?, value.get("y")?.as_f64()?))
}

fn end(value: &Value, path: &str) -> Result<LinkEnd> {
    let map = object(value, path)?;
    Ok(LinkEnd { project_id: text(map, "project_id", path)?, worktree_path: opt_text(map, "worktree_path") })
}

/// One `ProjectLink`.
pub fn link(value: &Value, path: &str) -> Result<CanvasLink> {
    let map = object(value, path)?;
    let mut link = CanvasLink::new(text(map, "id", path)?, end(&map["a"], &format!("{path}.a"))?, end(&map["b"], &format!("{path}.b"))?);
    link.shared_chat = map.get("sharedChat").and_then(|shared| {
        Some(SharedChat { link_id: shared.get("linkId")?.as_str()?.into(), session_id: shared.get("sessionId")?.as_u64()? })
    });
    link.transition = opt_text(map, "chatModeTransition").as_deref().and_then(ChatMode::from_id);
    Ok(link)
}

/// The `ProjectLink[]` a Link write answers.
pub fn links(value: &Value) -> Result<Vec<CanvasLink>> {
    let items = value.as_array().ok_or_else(|| anyhow!("links: expected an array"))?;
    items.iter().enumerate().map(|(ix, item)| link(item, &format!("links[{ix}]"))).collect()
}

/// One `NamedProjectLink`.
pub fn named(value: &Value, path: &str) -> Result<NamedLink> {
    let map = object(value, path)?;
    Ok(NamedLink {
        id: text(map, "id", path)?,
        name: text(map, "name", path)?,
        project_ids: list(map, "projectIds").iter().filter_map(Value::as_str).map(str::to_owned).collect(),
        hidden: map.get("hidden").and_then(Value::as_bool).unwrap_or(false),
        canvas_link_id: opt_text(map, "canvasLinkId"),
    })
}

/// `link:list`.
pub fn named_links(value: &Value) -> Result<Vec<NamedLink>> {
    let items = value.as_array().ok_or_else(|| anyhow!("link:list: expected an array"))?;
    items.iter().enumerate().map(|(ix, item)| named(item, &format!("link:list[{ix}]"))).collect()
}

/// `canvas:snapshot`.
pub fn snapshot(value: &Value) -> Result<CanvasSnapshot> {
    let map = object(value, "canvas")?;
    let mut states = BTreeMap::new();
    for (ix, entry) in list(map, "states").iter().enumerate() {
        let path = format!("canvas.states[{ix}]");
        let entry = object(entry, &path)?;
        states.insert(text(entry, "path", &path)?, scope_state(&entry["state"], &format!("{path}.state"))?);
    }
    let projects = list(map, "projects")
        .iter()
        .enumerate()
        .map(|(ix, item)| {
            let path = format!("canvas.projects[{ix}]");
            let project = object(item, &path)?;
            let folder = text(project, "path", &path)?;
            Ok(CanvasProject {
                id: text(project, "id", &path)?,
                name: text(project, "name", &path)?.into(),
                position: project.get("position").and_then(point),
                state: states.remove(&folder),
                path: folder.into(),
            })
        })
        .collect::<Result<_>>()?;
    let links =
        list(map, "links").iter().enumerate().map(|(ix, item)| link(item, &format!("canvas.links[{ix}]"))).collect::<Result<_>>()?;
    let groups = list(map, "projectGroups")
        .iter()
        .enumerate()
        .map(|(ix, item)| named(item, &format!("canvas.projectGroups[{ix}]")))
        .collect::<Result<_>>()?;
    let mut worktree_positions: BTreeMap<String, BTreeMap<String, Point>> = BTreeMap::new();
    for (project, paths) in map.get("worktreePositions").and_then(Value::as_object).into_iter().flatten() {
        for (path, at) in paths.as_object().into_iter().flatten() {
            if let Some(at) = point(at) {
                worktree_positions.entry(project.clone()).or_default().insert(path.clone(), at);
            }
        }
    }
    Ok(CanvasSnapshot { projects, links, groups, worktree_positions })
}

/// `linked:snapshot`.
pub fn linked_work(value: &Value) -> Result<LinkedWork> {
    let map = object(value, "linked")?;
    let delegations = list(map, "delegations")
        .iter()
        .filter_map(|item| {
            let item = item.as_object()?;
            Some(Delegation {
                id: opt_text(item, "id")?,
                link_id: opt_text(item, "link_id"),
                to_chat: opt_text(item, "to_chat"),
                status: opt_text(item, "status")?,
            })
        })
        .collect();
    let negotiations = list(map, "negotiations")
        .iter()
        .filter_map(|item| {
            let item = item.as_object()?;
            Some(Negotiation { id: opt_text(item, "id")?, link_id: opt_text(item, "link_id"), round: item.get("round")?.as_u64()? as u32 })
        })
        .collect();
    let receive_only = list(map, "receiveOnly").iter().filter_map(Value::as_str).map(str::to_owned).collect();
    Ok(LinkedWork { delegations, negotiations, receive_only })
}

fn binding(value: &Value, path: &str) -> Result<WorktreeBinding> {
    let map = object(value, path)?;
    let field = |key: &str| -> Result<Arc<str>> { Ok(text(map, key, path)?.into()) };
    Ok(WorktreeBinding {
        project_id: text(map, "projectId", path)?,
        project_path: field("projectPath")?,
        worktree_path: field("worktreePath")?,
        branch: field("branch")?,
        base: field("base")?,
    })
}

/// `link:open`: a Link Chat has no `worktree_id`, so each reads as Worktree 0 of the Link's scope.
pub fn open_link(value: &Value) -> Result<OpenLink> {
    let map = object(value, "link:open")?;
    let link = named(map.get("link").unwrap_or(&Value::Null), "link:open.link")?;
    let projects = list(map, "projects")
        .iter()
        .enumerate()
        .map(|(ix, item)| {
            let path = format!("link:open.projects[{ix}]");
            let project = object(item, &path)?;
            Ok(LinkProject {
                id: text(project, "id", &path)?,
                path: text(project, "path", &path)?.into(),
                name: text(project, "name", &path)?.into(),
            })
        })
        .collect::<Result<_>>()?;
    let mut state = map.get("state").cloned().unwrap_or(Value::Null);
    let mut members = BTreeMap::new();
    if let Some(sessions) = state.get_mut("sessions").and_then(Value::as_object_mut) {
        for (key, session) in sessions.iter_mut() {
            let path = format!("link:open.state.sessions.{key}");
            let id: ChatId = key.parse().map_err(|_| anyhow!("{path}: expected a Chat id"))?;
            let worktrees = session.get("worktrees").and_then(Value::as_array).cloned().unwrap_or_default();
            let bound =
                worktrees.iter().enumerate().map(|(ix, item)| binding(item, &format!("{path}.worktrees[{ix}]"))).collect::<Result<_>>()?;
            members.insert(id, bound);
            if let Some(session) = session.as_object_mut() {
                session.entry("worktree_id").or_insert(Value::from(0));
            }
        }
    }
    let state = scope_state(&state, "link:open.state")?;
    Ok(OpenLink { link, projects, state, members })
}
