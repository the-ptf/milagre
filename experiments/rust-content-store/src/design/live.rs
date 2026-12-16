//! design-kit-live.cjs and `rebaseDesignOnKit`: a screen pinned to an older kit version follows the Project's latest.
use super::*;
use sha2::{Digest, Sha256};

const PLACEMENT: [&str; 5] = ["x", "y", "parentId", "hidden", "locked"];
const LAYOUT: [&str; 3] = ["clipped-text", "overflow", "off-canvas"];

/// Tells two kits apart across owners: a Named Link's member and the Link before it can both have a "project" v1.
pub fn fingerprint(kit: &Value) -> String {
    hex::encode(Sha256::digest(jsjson::to_string(kit).as_bytes()))[..16].to_owned()
}
fn canonical(value: &Value) -> String {
    match value {
        Value::Array(values) => format!(
            "[{}]",
            values.iter().map(canonical).collect::<Vec<_>>().join(",")
        ),
        Value::Object(values) => {
            let mut keys = values.keys().collect::<Vec<_>>();
            keys.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
            format!(
                "{{{}}}",
                keys.into_iter()
                    .map(|key| format!(
                        "{}:{}",
                        jsjson::to_string(&json!(key)),
                        canonical(&values[key])
                    ))
                    .collect::<Vec<_>>()
                    .join(",")
            )
        }
        _ => jsjson::to_string(value),
    }
}
fn unplaced(node: &Value) -> Value {
    Value::Object(
        object(node)
            .iter()
            .filter(|(key, _)| !PLACEMENT.contains(&key.as_str()))
            .map(|(key, value)| (key.clone(), value.clone()))
            .collect(),
    )
}
fn subtree(nodes: &[Value], root: &str) -> Vec<Value> {
    let mut ids = BTreeSet::from([root.to_owned()]);
    let mut changed = true;
    while changed {
        changed = false;
        for node in nodes {
            let parent = node["parentId"].as_str();
            if parent.is_some_and(|parent| ids.contains(parent)) && ids.insert(sid(node, "id")) {
                changed = true;
            }
        }
    }
    nodes
        .iter()
        .filter(|node| ids.contains(&sid(node, "id")))
        .cloned()
        .collect()
}
fn kit_component_nodes(kit: &Value, id: &str) -> Result<Vec<Value>> {
    let mut bare = kit.clone();
    bare["components"] = json!({});
    let document = validate_document(
        &json!({"schemaVersion":1,"width":390,"height":844,"kit":bare,"nodes":kit["components"][id]}),
    )?;
    Ok(nodes(&document).to_vec())
}
fn comparable(nodes: &[Value], main: &str) -> String {
    let root = nodes
        .iter()
        .find(|node| node["id"] == main)
        .map(unplaced)
        .unwrap_or(Value::Null);
    let mut values = vec![root];
    values.extend(nodes.iter().filter(|node| node["id"] != main).cloned());
    canonical(&Value::Array(values))
}

/// The document on a newer version of its kit: colors, text styles, bindings and the kit components it still holds
/// unchanged follow `kit`. A frozen document, one on another kit, or one already on this version comes back as it is.
/// The names returned are the kit components the document changed, which keep its copy.
pub fn rebase(document: &Value, kit: &Value) -> Result<(Value, Vec<String>)> {
    let Some(previous) = document.get("kit").filter(|_| !yes(document, "kitFrozen")) else {
        return Ok((document.clone(), Vec::new()));
    };
    if previous["id"] != kit["id"]
        || previous["version"].as_f64().unwrap_or(0.0) >= kit["version"].as_f64().unwrap_or(0.0)
    {
        return Ok((document.clone(), Vec::new()));
    }
    let mut layers = nodes(document).to_vec();
    let mut local = Vec::new();
    let held_components = previous["components"].as_object();
    let next_components = kit["components"].as_object();
    for main in nodes(document).iter().filter(|node| {
        yes(node, "component")
            && held_components.is_some_and(|components| components.contains_key(&sid(node, "id")))
    }) {
        let id = sid(main, "id");
        if !next_components.is_some_and(|components| components.contains_key(&id)) {
            continue;
        }
        let held = subtree(&layers, &id);
        if comparable(&held, &id) != comparable(&kit_component_nodes(previous, &id)?, &id) {
            local.push(id);
            continue;
        }
        let template = kit["components"][&id]
            .as_array()
            .cloned()
            .unwrap_or_default();
        let mut root = template
            .iter()
            .find(|node| node["id"] == id.as_str())
            .cloned()
            .unwrap_or(json!({}));
        for key in PLACEMENT {
            if let Some(value) = main.get(key) {
                root[key] = value.clone();
            }
        }
        let replaced = held
            .iter()
            .map(|node| sid(node, "id"))
            .collect::<BTreeSet<_>>();
        let at = layers
            .iter()
            .position(|node| node["id"] == id.as_str())
            .unwrap();
        let keep = |node: &&Value| !replaced.contains(&sid(node, "id"));
        let mut next = layers[..at]
            .iter()
            .filter(keep)
            .cloned()
            .collect::<Vec<_>>();
        next.push(root);
        next.extend(
            template
                .iter()
                .filter(|node| node["id"] != id.as_str())
                .cloned(),
        );
        next.extend(layers[at + 1..].iter().filter(keep).cloned());
        layers = next;
    }
    let mut rebased = document.clone();
    rebased["kit"] = kit.clone();
    rebased["tokens"] = tokens::kit_tokens(document.get("tokens"), Some(previous), kit);
    rebased["nodes"] = Value::Array(layers);
    Ok((validate_document(&rebased)?, local))
}

/// The layout warning messages a document shows, for the ones a kit update adds.
pub(super) fn layout_messages(document: &Value) -> Result<Vec<String>> {
    Ok(diagnostics(document)?["warnings"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|warning| LAYOUT.contains(&warning["kind"].as_str().unwrap_or_default()))
        .map(|warning| sid(warning, "message"))
        .collect())
}
