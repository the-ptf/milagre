//! `design-tokens.mjs` and `design-modes.mjs`: color fields that name tokens, alpha and color-mix,
//! and tokens with one color per mode.
use super::*;
use std::sync::OnceLock;

pub const MODES: [&str; 3] = ["light", "dark", "contrast"];
const WS: &str = r"[\t\n\x0B\x0C\r \x{A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]";
const NAME: &str = "[a-zA-Z][a-zA-Z0-9_.-]{0,95}";
const MAX_DEPTH: usize = 16;

fn reference() -> &'static regex::Regex {
    static R: OnceLock<regex::Regex> = OnceLock::new();
    R.get_or_init(|| {
        regex::Regex::new(&format!(
            r"^\$({NAME})(?:{WS}*/{WS}*([0-9]*\.?[0-9]+)(%?))?$"
        ))
        .unwrap()
    })
}
fn mix_pattern() -> &'static regex::Regex {
    static R: OnceLock<regex::Regex> = OnceLock::new();
    R.get_or_init(|| {
        regex::Regex::new(&format!(
            r"^[cC][oO][lL][oO][rR]-[mM][iI][xX]\({WS}*[iI][nN]{WS}+[sS][rR][gG][bB]{WS}*,((?s:.)*)\)$"
        ))
        .unwrap()
    })
}
fn stop_pattern() -> &'static regex::Regex {
    static R: OnceLock<regex::Regex> = OnceLock::new();
    R.get_or_init(|| {
        regex::Regex::new(&format!(r"^((?s:.)*?)(?:{WS}+([0-9]*\.?[0-9]+)%)?$")).unwrap()
    })
}
fn names() -> &'static regex::Regex {
    static R: OnceLock<regex::Regex> = OnceLock::new();
    R.get_or_init(|| regex::Regex::new(&format!(r"\$({NAME})")).unwrap())
}

fn top_level(text: &str) -> Vec<&str> {
    let mut parts = Vec::new();
    let mut depth = 0i64;
    let mut start = 0;
    for (index, character) in text.char_indices() {
        match character {
            '(' => depth += 1,
            ')' => depth -= 1,
            ',' if depth == 0 => {
                parts.push(trim(&text[start..index]));
                start = index + 1;
            }
            _ => {}
        }
    }
    parts.push(trim(&text[start..]));
    parts
}

#[derive(Clone, Copy)]
struct Channels {
    rgb: [f64; 3],
    alpha: f64,
}
fn channels(css: &str) -> Option<Channels> {
    let (color, opacity) = colors::paint(css)?;
    if color == "none" {
        return Some(Channels {
            rgb: [0.0; 3],
            alpha: 0.0,
        });
    }
    let hex = &color[1..];
    let part = |at: usize| {
        let chunk = hex.get(at..hex.len().min(at + 2)).unwrap_or("");
        if chunk.is_empty() {
            f64::NAN
        } else {
            u8::from_str_radix(chunk, 16).map_or(f64::NAN, f64::from)
        }
    };
    Some(Channels {
        rgb: [part(0), part(2), part(4)],
        alpha: opacity,
    })
}
fn js_round(value: f64) -> f64 {
    (value + 0.5).floor()
}
fn channel(value: f64) -> f64 {
    js_round(value).clamp(0.0, 255.0)
}
fn css(color: Channels) -> String {
    let rgb = color.rgb.map(|value| {
        if value.is_nan() {
            f64::NAN
        } else {
            channel(value)
        }
    });
    if color.alpha >= 1.0 {
        return format!(
            "#{}",
            rgb.iter()
                .map(|value| if value.is_nan() {
                    "NaN".to_owned()
                } else {
                    format!("{:02x}", *value as u8)
                })
                .collect::<String>()
        );
    }
    let text = |value: f64| {
        if value.is_nan() {
            "NaN".to_owned()
        } else {
            jsjson::f64_to_js(value)
        }
    };
    format!(
        "rgba({}, {}, {}, {})",
        text(rgb[0]),
        text(rgb[1]),
        text(rgb[2]),
        jsjson::f64_to_js(js_round(color.alpha.max(0.0) * 10000.0) / 10000.0)
    )
}
fn mix(first: (Channels, Option<f64>), second: (Channels, Option<f64>)) -> Option<Channels> {
    let (p1, p2) = match (first.1, second.1) {
        (None, None) => (50.0, 50.0),
        (None, Some(p2)) => (100.0 - p2, p2),
        (Some(p1), None) => (p1, 100.0 - p1),
        (Some(p1), Some(p2)) => (p1, p2),
    };
    let sum = p1 + p2;
    if sum.partial_cmp(&0.0) != Some(std::cmp::Ordering::Greater) {
        return None;
    }
    let (w1, w2) = (p1 / sum, p2 / sum);
    let (a, b) = (first.0, second.0);
    let alpha = a.alpha * w1 + b.alpha * w2;
    let rgb = [0, 1, 2].map(|i| {
        if alpha != 0.0 && !alpha.is_nan() {
            (a.rgb[i] * a.alpha * w1 + b.rgb[i] * b.alpha * w2) / alpha
        } else {
            0.0
        }
    });
    Some(Channels {
        rgb,
        alpha: alpha * (sum / 100.0).min(1.0),
    })
}
fn number(text: &str) -> f64 {
    let text = if text.starts_with('.') {
        format!("0{text}")
    } else {
        text.to_owned()
    };
    text.parse().unwrap_or(f64::NAN)
}

/// `resolveDesignColor`: a color field or token value as one CSS color for a mode, or `None` for
/// a missing token, a cycle or an unreadable color.
pub fn resolve(tokens: Option<&Value>, value: &Value, mode: &str) -> Option<String> {
    resolve_at(tokens, value, mode, 0)
}
fn resolve_at(tokens: Option<&Value>, value: &Value, mode: &str, depth: usize) -> Option<String> {
    if depth > MAX_DEPTH {
        return None;
    }
    let source = match value {
        Value::Null => return None,
        Value::Object(map) => {
            let chosen = map
                .get(mode)
                .filter(|value| !value.is_null())
                .or_else(|| map.get("light"));
            return resolve_at(tokens, chosen.unwrap_or(&Value::Null), mode, depth + 1);
        }
        Value::String(text) => trim(text).to_owned(),
        other => trim(&jsjson::to_string(other)).to_owned(),
    };
    if let Some(found) = reference().captures(&source) {
        let name = &found[1];
        let target = tokens.and_then(|tokens| tokens.get(name))?;
        let base = resolve_at(tokens, target, mode, depth + 1)?;
        let Some(amount) = found.get(2) else {
            return Some(base);
        };
        let color = channels(&base);
        let factor = number(amount.as_str())
            / if found.get(3).is_some_and(|m| !m.as_str().is_empty()) {
                100.0
            } else {
                1.0
            };
        return match color {
            Some(color) if factor <= 1.0 => Some(css(Channels {
                alpha: color.alpha * factor,
                ..color
            })),
            _ => None,
        };
    }
    if let Some(found) = mix_pattern().captures(&source) {
        let parts = top_level(found.get(1).unwrap().as_str());
        if parts.len() != 2 {
            return None;
        }
        let mut stops = Vec::new();
        for part in parts {
            let found = stop_pattern().captures(part).unwrap();
            let resolved =
                resolve_at(tokens, &json!(&found[1]), mode, depth + 1).unwrap_or_default();
            let color = channels(&resolved)?;
            let percent = found.get(2).map(|m| number(m.as_str()));
            if percent.is_some_and(|percent| {
                percent
                    .partial_cmp(&100.0)
                    .is_none_or(|order| order.is_gt())
            }) {
                return None;
            }
            stops.push((color, percent));
        }
        return mix(stops[0], stops[1]).map(css);
    }
    colors::paint(&source).map(|_| source)
}

/// `designColorReferences`: token names a color field or token value refers to, directly.
pub fn references(value: &Value) -> Vec<String> {
    match value {
        Value::Object(map) => {
            let mut found = Vec::<String>::new();
            for name in map.values().flat_map(references) {
                if !found.contains(&name) {
                    found.push(name);
                }
            }
            found
        }
        Value::String(text) => names()
            .captures_iter(text)
            .map(|found| found[1].to_owned())
            .collect(),
        Value::Null => vec![],
        other => names()
            .captures_iter(&jsjson::to_string(other))
            .map(|found| found[1].to_owned())
            .collect(),
    }
}

/// `designColorSyntax`: whether a string is shaped like a color field.
pub fn syntax(value: &str) -> bool {
    let source = trim(value);
    if reference().is_match(source) {
        return true;
    }
    if let Some(found) = mix_pattern().captures(source) {
        return top_level(found.get(1).unwrap().as_str()).len() == 2;
    }
    colors::paint(source).is_some()
}

/// `designColorProblem`: why a color can't be drawn in some mode.
pub fn problem(tokens: Option<&Value>, value: &Value) -> Option<String> {
    for name in references(value) {
        if tokens.and_then(|tokens| tokens.get(&name)).is_none() {
            return Some(format!(
                "Color token \"${name}\" does not exist. Add it to tokens or the pinned kit."
            ));
        }
    }
    for mode in MODES {
        if resolve(tokens, value, mode).is_none() {
            return Some(format!("Color {} can't be drawn in {mode} mode: check its tokens for a cycle, an alpha above 1 or an invalid color.",jsjson::to_string(value)));
        }
    }
    None
}

/// `designColor`: a color field in the default (light) mode.
pub fn color(document: &Value, value: Option<&Value>, fallback: &str) -> String {
    match value {
        None => fallback.to_owned(),
        Some(value) => {
            resolve(document.get("tokens"), value, "light").unwrap_or_else(|| fallback.to_owned())
        }
    }
}

/// `designModesOf`: the modes a document's tokens define, light first.
pub fn modes_of(document: &Value) -> Vec<&'static str> {
    let mut found = BTreeSet::from(["light"]);
    let values = document["tokens"]
        .as_object()
        .into_iter()
        .flat_map(|map| map.values())
        .chain(
            document["kit"]["colors"]
                .as_object()
                .into_iter()
                .flat_map(|map| map.values()),
        );
    for value in values {
        if let Some(map) = value.as_object() {
            for mode in MODES {
                if map.get(mode).is_some() {
                    found.insert(mode);
                }
            }
        }
    }
    MODES
        .into_iter()
        .filter(|mode| found.contains(mode))
        .collect()
}

/// `designDocumentForMode`: every color token flattened to its value in one mode.
pub fn document_for_mode(document: &Value, mode: &str) -> Value {
    if document.get("tokens").is_none() && document.get("kit").is_none() {
        return document.clone();
    }
    let mut output = document.clone();
    if let Some(tokens) = document.get("tokens").and_then(Value::as_object) {
        output["tokens"] = Value::Object(
            tokens
                .iter()
                .map(|(name, value)| {
                    (
                        name.clone(),
                        json!(resolve(document.get("tokens"), value, mode)
                            .unwrap_or_else(|| "transparent".into())),
                    )
                })
                .collect(),
        );
    }
    if let Some(kit) = document.get("kit") {
        let mut merged = kit["colors"].clone();
        if let Some(tokens) = document.get("tokens") {
            merge(&mut merged, tokens);
        }
        let colors = object(&kit["colors"])
            .keys()
            .map(|name| {
                (
                    name.clone(),
                    json!(resolve(Some(&merged), &json!(format!("${name}")), mode)
                        .unwrap_or_else(|| "transparent".into())),
                )
            })
            .collect();
        output["kit"]["colors"] = Value::Object(colors);
    }
    output
}

/// `designKitTokens`: the document's tokens on `next`, keeping its own tokens and overrides of `previous`.
pub fn kit_tokens(tokens: Option<&Value>, previous: Option<&Value>, next: &Value) -> Value {
    let mut output = next["colors"].clone();
    if let Some(tokens) = tokens.and_then(Value::as_object) {
        for (name, value) in tokens {
            let inherited = previous
                .and_then(|kit| kit["colors"].get(name))
                .is_some_and(|color| jsjson::to_string(color) == jsjson::to_string(value));
            if !inherited {
                output[name] = value.clone();
            }
        }
    }
    output
}
