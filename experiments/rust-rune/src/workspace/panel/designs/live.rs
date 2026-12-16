//! Live designs (`design-draft.mjs`, `design-live.ts`): reading a tool call's input while it streams
//! (`parsePartialJson`), the layers one version changes from another (`designChanges`), and the steps a new version
//! replays in, layer group by layer group, under the agent's named cursor (`designReplay`).

use std::collections::{HashMap, HashSet};

use serde_json::{Map, Value};

use crate::logic::design_ops;

/// `REPLAY_MS`, `STEP_MIN_MS`, `STEP_MAX_MS`, the pause before the first step and `SETTLE_TIMEOUT_MS`, in seconds.
pub const REPLAY: f64 = 1.8;
pub const STEP_MIN: f64 = 0.08;
pub const STEP_MAX: f64 = 0.15;
pub const FIRST_STEP: f64 = 0.2;
pub const SETTLE: f64 = 4.0;
/// `replay`'s default for `maxSteps`.
pub const MAX_STEPS: usize = 14;

struct Parser<'a> {
    text: &'a [u8],
    at: usize,
}

struct Malformed;

impl Parser<'_> {
    fn space(&mut self) {
        while self.at < self.text.len() && matches!(self.text[self.at], b' ' | b'\n' | b'\r' | b'\t') {
            self.at += 1;
        }
    }

    fn end(&self) -> bool {
        self.at >= self.text.len()
    }

    fn value(&mut self) -> Result<(Option<Value>, bool), Malformed> {
        self.space();
        if self.end() {
            return Ok((None, false));
        }
        match self.text[self.at] {
            b'{' => self.object(),
            b'[' => self.array(),
            b'"' => self.string(),
            _ => self.literal(),
        }
    }

    fn object(&mut self) -> Result<(Option<Value>, bool), Malformed> {
        self.at += 1;
        let mut out = Map::new();
        let mut first = true;
        loop {
            self.space();
            if self.end() {
                return Ok((Some(Value::Object(out)), false));
            }
            if self.text[self.at] == b'}' {
                self.at += 1;
                return Ok((Some(Value::Object(out)), true));
            }
            if !first {
                if self.text[self.at] != b',' {
                    return Err(Malformed);
                }
                self.at += 1;
                self.space();
                if self.end() {
                    return Ok((Some(Value::Object(out)), false));
                }
            }
            first = false;
            if self.text[self.at] != b'"' {
                return Err(Malformed);
            }
            let (key, done) = self.string()?;
            if !done {
                return Ok((Some(Value::Object(out)), false));
            }
            let key = key.and_then(|k| k.as_str().map(str::to_owned)).unwrap_or_default();
            self.space();
            if self.end() {
                return Ok((Some(Value::Object(out)), false));
            }
            if self.text[self.at] != b':' {
                return Err(Malformed);
            }
            self.at += 1;
            let (member, done) = self.value()?;
            if let Some(member) = member
                && (done || member.is_object() || member.is_array())
            {
                out.insert(key, member);
            }
            if !done {
                return Ok((Some(Value::Object(out)), false));
            }
        }
    }

    fn array(&mut self) -> Result<(Option<Value>, bool), Malformed> {
        self.at += 1;
        let mut out = Vec::new();
        let mut first = true;
        loop {
            self.space();
            if self.end() {
                return Ok((Some(Value::Array(out)), false));
            }
            if self.text[self.at] == b']' {
                self.at += 1;
                return Ok((Some(Value::Array(out)), true));
            }
            if !first {
                if self.text[self.at] != b',' {
                    return Err(Malformed);
                }
                self.at += 1;
            }
            first = false;
            let (item, done) = self.value()?;
            if !done {
                return Ok((Some(Value::Array(out)), false));
            }
            out.push(item.unwrap_or(Value::Null));
        }
    }

    fn string(&mut self) -> Result<(Option<Value>, bool), Malformed> {
        let start = self.at;
        self.at += 1;
        while self.at < self.text.len() {
            match self.text[self.at] {
                b'\\' => self.at += 2,
                b'"' => {
                    self.at += 1;
                    let slice = std::str::from_utf8(&self.text[start..self.at]).map_err(|_| Malformed)?;
                    return serde_json::from_str(slice).map(|v| (Some(v), true)).map_err(|_| Malformed);
                }
                _ => self.at += 1,
            }
        }
        self.at = self.text.len();
        Ok((None, false))
    }

    fn literal(&mut self) -> Result<(Option<Value>, bool), Malformed> {
        let start = self.at;
        while self.at < self.text.len() && matches!(self.text[self.at], b'-' | b'+' | b'0'..=b'9' | b'.' | b'e' | b'E' | b'a'..=b'z') {
            self.at += 1;
        }
        if self.at == start {
            return Err(Malformed);
        }
        if self.end() {
            return Ok((None, false));
        }
        let slice = std::str::from_utf8(&self.text[start..self.at]).map_err(|_| Malformed)?;
        serde_json::from_str(slice).map(|v| (Some(v), true)).map_err(|_| Malformed)
    }
}

/// `parsePartialJson`: what the start of a JSON text holds so far; a cut-off string, number or literal is left out.
pub fn parse_partial_json(text: &str) -> Option<Value> {
    Parser { text: text.as_bytes(), at: 0 }.value().ok().and_then(|(value, _)| value)
}

fn nodes(document: &Value) -> &[Value] {
    document.get("nodes").and_then(Value::as_array).map_or(&[], Vec::as_slice)
}

fn id(node: &Value) -> &str {
    node.get("id").and_then(Value::as_str).unwrap_or_default()
}

/// `designChanges`: the layers `after` adds or changes, in its order, and the ids it no longer has.
pub fn design_changes(before: &Value, after: &Value) -> (Vec<String>, Vec<String>) {
    let old: HashMap<&str, &Value> = nodes(before).iter().map(|n| (id(n), n)).collect();
    let ids: HashSet<&str> = nodes(after).iter().map(id).collect();
    let changed = nodes(after).iter().filter(|n| old.get(id(n)) != Some(n)).map(|n| id(n).to_owned()).collect();
    let removed = nodes(before).iter().filter(|n| !ids.contains(id(n))).map(|n| id(n).to_owned()).collect();
    (changed, removed)
}

fn same_screen(a: &Value, b: &Value) -> bool {
    ["width", "height", "background", "tokens"].iter().all(|key| a.get(key) == b.get(key))
}

fn tree_order(document: &Value) -> Vec<String> {
    let mut children: HashMap<Option<&str>, Vec<&str>> = HashMap::new();
    for node in nodes(document) {
        children.entry(node.get("parentId").and_then(Value::as_str)).or_default().push(id(node));
    }
    fn visit<'a>(children: &HashMap<Option<&'a str>, Vec<&'a str>>, parent: Option<&'a str>, depth: usize, order: &mut Vec<String>) {
        if depth > 32 {
            return;
        }
        for id in children.get(&parent).into_iter().flatten() {
            order.push((*id).to_owned());
            visit(children, Some(id), depth + 1, order);
        }
    }
    let mut order = Vec::new();
    visit(&children, None, 0, &mut order);
    order
}

/// One replay step: the document to draw and the layers it just changed.
#[derive(Clone, Debug, PartialEq)]
pub struct Step {
    pub document: Value,
    pub changed: Vec<String>,
}

/// `designReplay`: empty when nothing changed. Removed layers go with the first step; the last step is `after`.
pub fn design_replay(before: &Value, after: &Value, max_steps: usize) -> Vec<Step> {
    let (changed, removed) = design_changes(before, after);
    if changed.is_empty() && removed.is_empty() && same_screen(before, after) {
        return Vec::new();
    }
    let old: HashMap<&str, &Value> = nodes(before).iter().map(|n| (id(n), n)).collect();
    let pending: HashSet<&str> = changed.iter().map(String::as_str).collect();
    let mut ordered: Vec<String> = tree_order(after).into_iter().filter(|id| pending.contains(id.as_str())).collect();
    for id in &changed {
        if !ordered.contains(id) {
            ordered.push(id.clone());
        }
    }
    let count = ordered.len().clamp(1, max_steps.max(1));
    let mut steps = Vec::new();
    let mut done: HashSet<String> = HashSet::new();
    let mut waiting: Vec<String> = Vec::new();
    for index in 0..count {
        let group = &ordered[index * ordered.len() / count..(index + 1) * ordered.len() / count];
        done.extend(group.iter().cloned());
        waiting.extend(group.iter().cloned());
        let list: Vec<Value> = nodes(after)
            .iter()
            .filter_map(|n| {
                if !pending.contains(id(n)) || done.contains(id(n)) { Some(n.clone()) } else { old.get(id(n)).map(|o| (*o).clone()) }
            })
            .collect();
        let mut document = after.clone();
        document["nodes"] = Value::Array(list);
        if let Ok(document) = design_ops::validate(&document) {
            steps.push(Step { document, changed: std::mem::take(&mut waiting) });
        }
    }
    if steps.is_empty() || !waiting.is_empty() {
        let changed = if waiting.is_empty() { ordered.last().cloned().into_iter().collect() } else { waiting };
        steps.push(Step { document: after.clone(), changed });
    }
    steps
}

/// How long each replay step shows: the whole replay over `REPLAY`, each step between the bounds.
pub fn step_time(steps: usize) -> f64 {
    (REPLAY / steps.max(1) as f64).clamp(STEP_MIN, STEP_MAX)
}
