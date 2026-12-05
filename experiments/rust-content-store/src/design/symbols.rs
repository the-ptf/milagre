//! `design-symbols.mjs` without a host: an SF Symbol (`sf:name`) draws as its closest Lucide icon,
//! as on shared pages and computers that can't draw SF Symbols.
use super::layout::data;
use super::*;
use std::{collections::HashSet, sync::OnceLock};

const FILLABLE: [&str; 13] = [
    "heart", "star", "circle", "square", "triangle", "bookmark", "droplet", "zap", "play", "pause",
    "flame", "moon", "cloud",
];
const FALLBACK: &str = "circle-dashed";

fn icons() -> &'static HashSet<String> {
    static ICONS: OnceLock<HashSet<String>> = OnceLock::new();
    ICONS.get_or_init(|| {
        schema::contract()["icons"]
            .as_array()
            .unwrap()
            .iter()
            .map(|name| name.as_str().unwrap().to_owned())
            .collect()
    })
}
fn symbol() -> &'static regex::Regex {
    static R: OnceLock<regex::Regex> = OnceLock::new();
    R.get_or_init(|| regex::Regex::new(r"^sf:([a-z0-9]+(?:\.[a-z0-9]+)*)$").unwrap())
}

/// Whether `name` is a Lucide icon.
pub fn lucide(name: &str) -> bool {
    icons().contains(name)
}

/// `designSymbolSyntax`.
pub fn syntax(icon: &str) -> bool {
    symbol().is_match(icon)
}

/// `designSymbolName`: "heart.fill" for `sf:heart.fill`.
pub fn name(icon: &str) -> Option<&str> {
    symbol()
        .captures(icon)
        .map(|found| found.get(1).unwrap().as_str())
}

/// `designSymbolLucide`: the Lucide icon an SF Symbol draws as, and whether it is filled.
pub fn symbol_lucide(name: &str) -> (String, bool) {
    let parts = name.split('.').collect::<Vec<_>>();
    let fill = parts[1..].contains(&"fill");
    let whole = parts[..1]
        .iter()
        .chain(parts[1..].iter().filter(|part| **part != "fill"))
        .copied()
        .collect::<Vec<_>>()
        .join(".");
    let map = &data()["symbols"];
    let mut base = whole.as_str();
    while !base.is_empty() {
        let dashed = base.replace('.', "-");
        let icon = match map.get(base).and_then(Value::as_str) {
            Some(icon) => Some(icon.to_owned()),
            None if lucide(&dashed) => Some(dashed),
            None => None,
        };
        if let Some(icon) = icon {
            let filled = fill && FILLABLE.contains(&icon.as_str());
            return (icon, filled);
        }
        base = base.rfind('.').map_or("", |at| &base[..at]);
    }
    (FALLBACK.to_owned(), false)
}

/// `designSymbolStroke`: a Lucide line weight close to a symbol's weight.
pub fn stroke(font_weight: f64) -> f64 {
    ((1.0 + (font_weight - 100.0) / 400.0) * 100.0 + 0.5).floor() / 100.0
}

/// `designLucideIcon`: Lucide markup, whether it fills, and its line weight.
pub fn lucide_icon(node: &Value) -> (&'static str, bool, f64) {
    let icon = sid(node, "icon");
    let markup = |name: &str| data()["icons"][name].as_str().unwrap_or_default();
    match self::name(&icon) {
        None => (
            markup(&icon),
            false,
            node["strokeWidth"].as_f64().unwrap_or(2.0),
        ),
        Some(name) => {
            let (icon, filled) = symbol_lucide(name);
            (
                markup(&icon),
                filled,
                node["strokeWidth"]
                    .as_f64()
                    .unwrap_or_else(|| stroke(node["fontWeight"].as_f64().unwrap_or(400.0))),
            )
        }
    }
}
