//! Where the agents one turn dispatched belong among its replies' steps. Source: `dispatchGroups` in
//! `packages/shared/src/dispatch-groups.ts`, with `stepSubagent` and `subagentTree`'s order. The desktop has no view
//! drawing the groups yet; this is the placement rule.

use std::collections::{BTreeMap, HashMap};
use std::sync::LazyLock;

use regex::Regex;

use super::build::Part;
use crate::data::{ChatStep, StepStatus};

static ADVISOR_ID: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#""id"\s*:\s*"(advisor:[^"]+)""#).expect("a pattern"));

/// A native subagent's own facts; a Subchat has none.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DispatchedAgent {
    pub started_at: i64,
    pub parent_id: Option<String>,
}

/// One entry of the Agents pill: a Subchat's Chat key, or a subagent's id with its facts.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Dispatched {
    pub key: String,
    pub agent: Option<DispatchedAgent>,
}

/// Agents placed after one step.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DispatchGroup {
    /// Insert after this step, or after all the turn's text and steps when none.
    pub after_step_id: Option<String>,
    /// Launch steps the card represents and the activity fold can drop.
    pub launch_step_ids: Vec<String>,
    /// Indexes into the entries given.
    pub entries: Vec<usize>,
}

fn is_milagre(step: &ChatStep, name: &str) -> bool {
    step.source_server.as_deref() == Some("milagre") && step.source_name.as_deref() == Some(name)
}

/// `stepSubagent`: the subagent a step started, by its own id or an advisor's id in the call's detail.
fn step_subagent(step: &ChatStep, ids: &[&str]) -> Option<usize> {
    let same = ids.iter().position(|id| *id == step.id.as_ref());
    if same.is_some() || step.status == StepStatus::Failed || !is_milagre(step, "create_advisor") {
        return same;
    }
    let id = ADVISOR_ID.captures(step.detail.as_deref()?)?.get(1)?.as_str();
    ids.iter().position(|candidate| *candidate == id)
}

fn delegated_chat(step: &ChatStep, subchats: &[(usize, &str)]) -> Option<usize> {
    let detail = step.detail.as_deref().filter(|detail| !detail.is_empty())?;
    if !is_milagre(step, "delegate") || step.status == StepStatus::Failed {
        return None;
    }
    let end = detail.rfind("). Its agent carries it out")?;
    let mut destination: Option<(usize, usize)> = None;
    for &(index, key) in subchats {
        if detail[..end].ends_with(&format!(" (Chat {key}")) && key.len() > destination.map_or(0, |(_, len)| len) {
            destination = Some((index, key.len()));
        }
    }
    destination.map(|(index, _)| index)
}

/// `subagentTree`'s rows in order: each subagent with the listed one that started it; a cycle breaks at its first
/// member.
fn tree_order(agents: &[(usize, &str, Option<&str>)]) -> Vec<(usize, Option<String>)> {
    let mut by_id: Vec<(usize, &str, Option<&str>)> = Vec::new();
    for agent in agents {
        if !by_id.iter().any(|(_, id, _)| id == &agent.1) {
            by_id.push(*agent);
        }
    }
    let has_parent = |agent: &(usize, &str, Option<&str>)| {
        agent.2.is_some_and(|parent| parent != agent.1 && by_id.iter().any(|(_, other, _)| *other == parent))
    };
    let mut rows = Vec::new();
    let mut seen: Vec<&str> = Vec::new();
    fn walk<'a>(
        at: &(usize, &'a str, Option<&'a str>),
        parent: Option<&str>,
        by_id: &[(usize, &'a str, Option<&'a str>)],
        seen: &mut Vec<&'a str>,
        rows: &mut Vec<(usize, Option<String>)>,
    ) {
        if seen.contains(&at.1) {
            return;
        }
        seen.push(at.1);
        rows.push((at.0, parent.map(str::to_owned)));
        for child in by_id.iter().filter(|child| child.2 == Some(at.1) && child.1 != at.1) {
            walk(child, Some(at.1), by_id, seen, rows);
        }
    }
    for agent in &by_id {
        if !has_parent(agent) {
            walk(agent, None, &by_id, &mut seen, &mut rows);
        }
    }
    for agent in &by_id {
        if !seen.contains(&agent.1) {
            walk(agent, None, &by_id, &mut seen, &mut rows);
        }
    }
    rows
}

#[derive(Clone, Copy)]
struct Place {
    at: usize,
    time: f64,
}

/// `dispatchGroups`: places the entries one turn dispatched among its reply parts. The caller scopes entries to that
/// turn. A Subchat can supply its Delegation's start time when the step's result is unavailable on the client.
pub fn dispatch_groups(parts: &[Part], entries: &[Dispatched], subchat_starts: &BTreeMap<String, i64>) -> Vec<DispatchGroup> {
    if entries.is_empty() {
        return Vec::new();
    }
    let agents: Vec<(usize, &str, Option<&str>)> = entries
        .iter()
        .enumerate()
        .filter_map(|(index, entry)| entry.agent.as_ref().map(|agent| (index, entry.key.as_str(), agent.parent_id.as_deref())))
        .collect();
    let agent_ids: Vec<&str> = agents.iter().map(|(_, id, _)| *id).collect();
    let subchats: Vec<(usize, &str)> =
        entries.iter().enumerate().filter(|(_, entry)| entry.agent.is_none()).map(|(index, entry)| (index, entry.key.as_str())).collect();
    let steps: Vec<(&ChatStep, usize)> = parts
        .iter()
        .enumerate()
        .flat_map(|(section, part)| match part {
            Part::Steps(group) => group.iter().map(|step| (step, section)).collect::<Vec<_>>(),
            Part::Text(_) => Vec::new(),
        })
        .collect();
    let mut launches: HashMap<usize, usize> = HashMap::new();
    for (index, (step, _)) in steps.iter().enumerate() {
        let entry = match step_subagent(step, &agent_ids) {
            Some(found) => Some(agents[found].0),
            None => delegated_chat(step, &subchats),
        };
        if let Some(entry) = entry {
            launches.entry(entry).or_insert(index);
        }
    }

    let position = |entry: usize| {
        let started = match &entries[entry].agent {
            Some(agent) => Some(agent.started_at),
            None => subchat_starts.get(&entries[entry].key).copied(),
        };
        let launch = launches.get(&entry).copied();
        let later = launch
            .or_else(|| started.and_then(|started| steps.iter().position(|(step, _)| step.started_at.is_some_and(|at| at > started))));
        let time = started.or_else(|| launch.and_then(|launch| steps[launch].0.started_at));
        Place { at: later.unwrap_or(steps.len()), time: time.map_or(f64::INFINITY, |time| time as f64) }
    };
    let mut placements: Vec<(usize, Place)> = subchats.iter().map(|&(index, _)| (index, position(index))).collect();
    let mut parent_places: HashMap<&str, Place> = HashMap::new();
    for (index, parent) in tree_order(&agents) {
        let place = match parent.as_deref().and_then(|parent| parent_places.get(parent)) {
            Some(place) => *place,
            None => position(index),
        };
        placements.push((index, place));
        parent_places.insert(entries[index].key.as_str(), place);
    }

    placements.sort_by(|a, b| a.1.at.cmp(&b.1.at).then(a.1.time.partial_cmp(&b.1.time).unwrap_or(std::cmp::Ordering::Equal)));
    let mut groups: Vec<(usize, DispatchGroup)> = Vec::new();
    for (entry, place) in placements {
        let anchor = steps.get(place.at);
        let section = anchor.map_or(parts.len(), |(_, section)| *section);
        let at = match groups.iter().position(|(seen, _)| *seen == section) {
            Some(at) => at,
            None => {
                let after_step_id = anchor.map(|(step, _)| step.id.to_string());
                groups.push((section, DispatchGroup { after_step_id, launch_step_ids: Vec::new(), entries: Vec::new() }));
                groups.len() - 1
            }
        };
        let group = &mut groups[at].1;
        group.entries.push(entry);
        if let Some(launch) = launches.get(&entry) {
            group.launch_step_ids.push(steps[*launch].0.id.to_string());
        }
    }
    groups.into_iter().map(|(_, group)| group).collect()
}

#[cfg(test)]
mod tests;
