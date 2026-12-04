//! A design's Lucide icons as path data: each element of the icon's SVG (`path`, `circle`, `ellipse`, `rect`,
//! `line`, `polyline`, `polygon`) turned into one `d` string in Lucide's 24-unit box, for `Shape::stroke_svg`.

use std::collections::HashMap;
use std::sync::OnceLock;

use serde_json::Value;

fn attr(tag: &str, name: &str) -> Option<f64> {
    attr_str(tag, name)?.trim().parse().ok()
}

fn attr_str<'a>(tag: &'a str, name: &str) -> Option<&'a str> {
    let needle = format!(" {name}=\"");
    let start = tag.find(&needle)? + needle.len();
    let end = tag[start..].find('"')? + start;
    Some(&tag[start..end])
}

fn ellipse(cx: f64, cy: f64, rx: f64, ry: f64) -> String {
    format!("M{} {cy} A{rx} {ry} 0 1 0 {} {cy} A{rx} {ry} 0 1 0 {} {cy} Z", cx - rx, cx + rx, cx - rx)
}

fn rect(x: f64, y: f64, w: f64, h: f64, r: f64) -> String {
    let r = r.min(w / 2.0).min(h / 2.0);
    if r <= 0.0 {
        return format!("M{x} {y} H{} V{} H{x} Z", x + w, y + h);
    }
    format!(
        "M{} {y} H{} A{r} {r} 0 0 1 {} {} V{} A{r} {r} 0 0 1 {} {} H{} A{r} {r} 0 0 1 {x} {} V{} A{r} {r} 0 0 1 {} {y} Z",
        x + r,
        x + w - r,
        x + w,
        y + r,
        y + h - r,
        x + w - r,
        y + h,
        x + r,
        y + h - r,
        y + r,
        x + r
    )
}

fn points(list: &str, close: bool) -> String {
    let numbers: Vec<&str> = list.split(|c: char| c == ',' || c.is_whitespace()).filter(|s| !s.is_empty()).collect();
    let mut d = String::new();
    for (i, pair) in numbers.chunks(2).enumerate() {
        if pair.len() == 2 {
            d.push_str(&format!("{}{} {} ", if i == 0 { "M" } else { "L" }, pair[0], pair[1]));
        }
    }
    if close {
        d.push('Z');
    }
    d
}

/// One SVG element as path data, `None` for one Lucide doesn't use.
pub fn element(tag: &str) -> Option<String> {
    let name = tag.trim_start_matches('<').split_whitespace().next()?;
    Some(match name {
        "path" => attr_str(tag, "d")?.to_owned(),
        "circle" => {
            let r = attr(tag, "r")?;
            ellipse(attr(tag, "cx").unwrap_or(0.0), attr(tag, "cy").unwrap_or(0.0), r, r)
        }
        "ellipse" => ellipse(attr(tag, "cx").unwrap_or(0.0), attr(tag, "cy").unwrap_or(0.0), attr(tag, "rx")?, attr(tag, "ry")?),
        "rect" => rect(
            attr(tag, "x").unwrap_or(0.0),
            attr(tag, "y").unwrap_or(0.0),
            attr(tag, "width")?,
            attr(tag, "height")?,
            attr(tag, "rx").or_else(|| attr(tag, "ry")).unwrap_or(0.0),
        ),
        "line" => format!(
            "M{} {} L{} {}",
            attr(tag, "x1").unwrap_or(0.0),
            attr(tag, "y1").unwrap_or(0.0),
            attr(tag, "x2").unwrap_or(0.0),
            attr(tag, "y2").unwrap_or(0.0)
        ),
        "polyline" => points(attr_str(tag, "points")?, false),
        "polygon" => points(attr_str(tag, "points")?, true),
        _ => return None,
    })
}

/// An icon's markup (`<path d="…"/><circle …/>`) as one path.
pub fn path(markup: &str) -> String {
    markup
        .split('<')
        .filter(|tag| !tag.trim().is_empty())
        .filter_map(|tag| element(&format!("<{}", tag.trim_end_matches("/>"))))
        .collect::<Vec<_>>()
        .join(" ")
}

/// Lucide's icon `name` as one path in its 24-unit box.
pub fn lucide(name: &str) -> Option<&'static str> {
    static PATHS: OnceLock<HashMap<String, String>> = OnceLock::new();
    PATHS
        .get_or_init(|| match serde_json::from_str::<Value>(include_str!("../../../logic/design_ops/lucide.json")) {
            Ok(Value::Object(map)) => map.into_iter().filter_map(|(name, markup)| Some((name, path(markup.as_str()?)))).collect(),
            _ => HashMap::new(),
        })
        .get(name)
        .map(String::as_str)
}
