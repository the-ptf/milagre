//! `design-path.mjs`: path layers, drawn from SVG path data or a circular arc.
use super::*;

const FIELDS: [&str; 6] = [
    "path",
    "arc",
    "viewBox",
    "strokeCap",
    "strokeJoin",
    "strokeDash",
];

fn round(value: f64) -> f64 {
    (value * 1000.0 + 0.5).floor() / 1000.0
}
fn number(value: f64) -> String {
    jsjson::f64_to_js(round(value))
}

/// `validDesignPath`: SVG path data only, starting with a move.
pub fn valid(value: &str) -> bool {
    let whitespace = crate::validation::whitespace;
    let mut characters = value.trim_start_matches(whitespace).chars();
    jsjson::utf16_len(value) <= 20000
        && matches!(characters.next(), Some('M' | 'm'))
        && characters.all(|c| "MmLlHhVvCcSsQqTtAaZz0123456789eE.,+-".contains(c) || whitespace(c))
        && value.chars().any(|c| c.is_ascii_digit())
}

/// `designPathProblem`: why a layer's path fields don't fit its type.
pub fn problem(node: &Value) -> Option<String> {
    let id = sid(node, "id");
    if node["type"] != "path" {
        let used = FIELDS
            .into_iter()
            .filter(|field| has(node, field))
            .collect::<Vec<_>>();
        return (!used.is_empty()).then(|| {
            format!(
                "Only path layers use {}; \"{id}\" is a {}.",
                used.join(", "),
                sid(node, "type")
            )
        });
    }
    if has(node, "path") == has(node, "arc") {
        return Some(format!(
            "Path layer \"{id}\" needs path data or an arc, not both."
        ));
    }
    if has(node, "arc") && has(node, "viewBox") {
        return Some(format!(
            "Path layer \"{id}\" draws its arc in its own box; leave out viewBox."
        ));
    }
    let unsupported = ["text", "src", "icon", "radius"]
        .into_iter()
        .filter(|field| has(node, field))
        .collect::<Vec<_>>();
    (!unsupported.is_empty()).then(|| {
        format!(
            "Path layer \"{id}\" can't use {}. Use fill and stroke for its paint.",
            unsupported.join(", ")
        )
    })
}

pub struct Geometry {
    pub d: String,
    pub view_box: String,
    pub arc: bool,
    pub stroke_width: f64,
}

fn arc_data(arc: &Value, width: f64, height: f64, stroke_width: f64) -> String {
    let start = arc["start"].as_f64().unwrap_or(0.0);
    let sweep = arc["sweep"].as_f64().unwrap_or(0.0);
    let radius = ((width.min(height) - stroke_width) / 2.0).max(0.0);
    let (cx, cy) = (width / 2.0, height / 2.0);
    let point = |degrees: f64| {
        let radians = ((degrees - 90.0) * std::f64::consts::PI) / 180.0;
        format!(
            "{} {}",
            number(cx + radius * radians.cos()),
            number(cy + radius * radians.sin())
        )
    };
    let turn = sweep.clamp(-360.0, 360.0);
    let r = number(radius);
    if turn.abs() >= 360.0 {
        let direction = u8::from(turn > 0.0);
        return format!(
            "M{}A{r} {r} 0 1 {direction} {}A{r} {r} 0 1 {direction} {}",
            point(start),
            point(start + turn / 2.0),
            point(start)
        );
    }
    if turn == 0.0 {
        return format!("M{}", point(start));
    }
    format!(
        "M{}A{r} {r} 0 {} {} {}",
        point(start),
        u8::from(turn.abs() > 180.0),
        u8::from(turn > 0.0),
        point(start + turn)
    )
}

/// `designPathGeometry`: a path layer's geometry in its own box.
pub fn geometry(node: &Value, width: f64, height: f64) -> Geometry {
    if let Some(arc) = node.get("arc") {
        let stroke_width = node["strokeWidth"].as_f64().unwrap_or(4.0);
        return Geometry {
            d: arc_data(arc, width, height, stroke_width),
            view_box: format!("0 0 {} {}", number(width), number(height)),
            arc: true,
            stroke_width,
        };
    }
    let view_box = match node["viewBox"].as_array() {
        Some(values) => values
            .iter()
            .map(|value| number(value.as_f64().unwrap_or(0.0)))
            .collect::<Vec<_>>()
            .join(" "),
        None => format!("0 0 {} {}", number(width), number(height)),
    };
    Geometry {
        d: sid(node, "path"),
        view_box,
        arc: false,
        stroke_width: node["strokeWidth"].as_f64().unwrap_or(1.0),
    }
}

/// `designPathStroked`: an arc always draws a stroke, a path when it names a stroke color.
pub fn stroked(node: &Value) -> bool {
    yes(node, "arc") || yes(node, "stroke")
}

/// `designPathStrokeShape`: width, cap, join and dash attributes.
pub fn stroke_shape(node: &Value, geometry: &Geometry) -> String {
    let mut parts = vec![
        format!("stroke-width=\"{}\"", number(geometry.stroke_width)),
        format!(
            "stroke-linecap=\"{}\"",
            node["strokeCap"]
                .as_str()
                .unwrap_or(if geometry.arc { "round" } else { "butt" })
        ),
        format!(
            "stroke-linejoin=\"{}\"",
            node["strokeJoin"].as_str().unwrap_or("miter")
        ),
    ];
    if let Some(dash) = node["strokeDash"]
        .as_array()
        .filter(|dash| !dash.is_empty())
    {
        parts.push(format!(
            "stroke-dasharray=\"{}\"",
            dash.iter()
                .map(|value| number(value.as_f64().unwrap_or(0.0)))
                .collect::<Vec<_>>()
                .join(" ")
        ));
    }
    parts.join(" ")
}
