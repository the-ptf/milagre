//! Fresh portable HTML produced in Rust: layout, fonts and markup need no Node process.
use super::layout::{data, number, text_layout};
use super::*;
use std::cell::RefCell;

fn num(value: f64) -> String {
    jsjson::to_string(&json!(value))
}
pub(super) fn escape(value: &str) -> String {
    utf8(value)
        .chars()
        .map(|c| match c {
            '&' => "&amp;".into(),
            '<' => "&lt;".into(),
            '>' => "&gt;".into(),
            '"' => "&quot;".into(),
            '\'' => "&#39;".into(),
            c => c.to_string(),
        })
        .collect()
}
pub(super) fn color(document: &Value, value: Option<&Value>, fallback: &str) -> String {
    tokens::color(document, value, fallback)
}
pub(super) fn fill(node: &Value) -> &str {
    match node["type"].as_str().unwrap() {
        "path" if yes(node, "arc") || yes(node, "stroke") => "transparent",
        "text" | "icon" | "path" => "#202720",
        "frame" => "transparent",
        "image" if yes(node, "src") => "transparent",
        _ => "#d8ded8",
    }
}
/// `modePaint`: colors that name tokens become CSS variables with one value per mode.
struct Paint<'a> {
    document: &'a Value,
    modes: Vec<&'static str>,
    names: RefCell<Vec<String>>,
}
impl<'a> Paint<'a> {
    fn new(document: &'a Value) -> Self {
        Self {
            document,
            modes: tokens::modes_of(document),
            names: RefCell::new(Vec::new()),
        }
    }
    fn paint(&self, value: Option<&Value>, fallback: &str) -> String {
        match value {
            Some(value) if self.modes.len() > 1 && !tokens::references(value).is_empty() => {
                let key = value.as_str().unwrap_or_default().to_owned();
                let mut names = self.names.borrow_mut();
                let index = names
                    .iter()
                    .position(|name| *name == key)
                    .unwrap_or_else(|| {
                        names.push(key);
                        names.len() - 1
                    });
                format!("var(--c{index})")
            }
            _ => color(self.document, value, fallback),
        }
    }
    fn css(&self) -> String {
        if self.modes.len() == 1 {
            return String::new();
        }
        let names = self.names.borrow();
        self.modes
            .iter()
            .map(|mode| {
                let values = names
                    .iter()
                    .enumerate()
                    .map(|(index, value)| {
                        format!(
                            "--c{index}:{}",
                            tokens::resolve(self.document.get("tokens"), &json!(value), mode)
                                .unwrap_or_else(|| "transparent".into())
                        )
                    })
                    .collect::<Vec<_>>()
                    .join(";");
                if *mode == "light" {
                    format!(":root{{{values}}}")
                } else {
                    format!(":root[data-design-mode=\"{mode}\"]{{{values}}}")
                }
            })
            .collect()
    }
}
pub(super) fn family(node: &Value) -> String {
    layout::substituted(
        node["fontFamily"]
            .as_str()
            .unwrap_or("Inter, Arial, sans-serif"),
    )
    .split(',')
    .map(|part| {
        let name = trim(part);
        let lower = name.to_lowercase();
        if [
            "serif",
            "sans-serif",
            "monospace",
            "cursive",
            "fantasy",
            "system-ui",
            "ui-serif",
            "ui-sans-serif",
            "ui-monospace",
            "ui-rounded",
            "math",
            "fangsong",
        ]
        .contains(&lower.as_str())
        {
            lower
        } else {
            format!("\"{name}\"")
        }
    })
    .collect::<Vec<_>>()
    .join(", ")
}
pub(super) fn faces(document: &Value) -> String {
    let mut faces = BTreeMap::<String, (String, f64, Vec<f64>, String)>::new();
    for node in nodes(document)
        .iter()
        .filter(|node| node["type"] == "text" && !yes(node, "hidden"))
    {
        let entry = if layout::inter(node) {
            None
        } else {
            layout::catalog(node)
        };
        if !layout::inter(node) && entry.is_none() {
            continue;
        }
        let family = entry
            .and_then(|entry| entry["family"].as_str())
            .unwrap_or("Inter");
        let weights = entry
            .map(|entry| &entry["weights"])
            .unwrap_or(&data()["interWeights"])
            .as_array()
            .unwrap()
            .iter()
            .map(|n| n.as_f64().unwrap())
            .collect::<Vec<_>>();
        let weight = layout::nearest(&weights, number(node, "fontWeight", 400.0));
        let bytes = entry
            .map(|entry| &entry["faces"])
            .unwrap_or(&data()["inter"])[num(weight)]
        .as_str()
        .unwrap();
        faces.insert(
            format!("{family}\0{}", num(weight)),
            (family.to_owned(), weight, weights, bytes.to_owned()),
        );
    }
    faces.values().map(|(family,weight,weights,bytes)|{let index=weights.iter().position(|n|n==weight).unwrap();let start=if index==0{1.0}else{((weights[index-1]+weight)/2.0).floor()+1.0};let end=weights.get(index+1).map(|next|((next+weight)/2.0).floor()).unwrap_or(1000.0);format!("@font-face{{font-family:\"{family}\";font-weight:{} {};font-style:normal;src:url(data:font/ttf;base64,{bytes}) format(\"truetype\")}}",num(start),num(end))}).collect()
}
fn styles(
    paint: &Paint,
    node: &Value,
    bounds: &Bounds,
    parent: Option<&Bounds>,
    parent_node: Option<&Value>,
) -> String {
    let parent_stroke = parent_node
        .filter(|node| yes(node, "stroke"))
        .map(|node| number(node, "strokeWidth", 1.0))
        .unwrap_or(0.0);
    let background = if ["text", "icon", "path"].contains(&node["type"].as_str().unwrap()) {
        "transparent".into()
    } else {
        paint.paint(node.get("fill"), fill(node))
    };
    let radius = if node["type"] == "ellipse" {
        "50%".into()
    } else {
        format!("{}px", num(number(node, "radius", 0.0)))
    };
    let border = if yes(node, "stroke") && node["type"] != "icon" && node["type"] != "path" {
        number(node, "strokeWidth", 1.0)
    } else {
        0.0
    };
    let mut parts = vec![
        "position:absolute".into(),
        "box-sizing:border-box".into(),
        format!(
            "left:{}px",
            num(bounds.x - parent.map(|b| b.x).unwrap_or(0.0) - parent_stroke)
        ),
        format!(
            "top:{}px",
            num(bounds.y - parent.map(|b| b.y).unwrap_or(0.0) - parent_stroke)
        ),
        format!("width:{}px", num(bounds.width)),
        format!("height:{}px", num(bounds.height)),
        format!("background:{background}"),
        format!("opacity:{}", num(number(node, "opacity", 1.0))),
        format!("border-radius:{radius}"),
        format!(
            "border:{}px solid {}",
            num(border),
            paint.paint(node.get("stroke"), "transparent")
        ),
        "overflow:hidden".into(),
    ];
    if node["type"] == "text" {
        parts.extend([
            format!("color:{}", paint.paint(node.get("fill"), fill(node))),
            format!("font-size:{}px", num(number(node, "fontSize", 16.0))),
            format!("font-family:{}", family(node)),
            format!("font-weight:{}", num(number(node, "fontWeight", 400.0))),
            format!(
                "text-align:{}",
                node["textAlign"].as_str().unwrap_or("left")
            ),
            format!("line-height:{}", num(number(node, "lineHeight", 1.35))),
        ]);
        let tracking = number(node, "letterSpacing", 0.0);
        if tracking != 0.0 {
            parts.push(format!("letter-spacing:{}px", num(tracking)));
        }
        parts.extend([
            "font-kerning:none".into(),
            "font-variant-ligatures:none".into(),
            "font-feature-settings:\"calt\" 0".into(),
            "white-space:pre-wrap".into(),
            "overflow-wrap:normal".into(),
        ]);
    }
    parts.join(";")
}
struct Output {
    html: String,
}
impl Output {
    fn append(&mut self, part: &str, node: Option<&Value>) -> Result<()> {
        if self.html.len() + part.len() > 8 * 1024 * 1024 {
            let layer = node
                .map(|node| {
                    format!(
                        " at layer \"{}\" ({})",
                        node["name"]
                            .as_str()
                            .unwrap_or(node["id"].as_str().unwrap()),
                        sid(node, "id")
                    )
                })
                .unwrap_or_default();
            return Err(error(format!("Design HTML exceeds the 8 MiB rendered size limit{layer}. Reduce visible text or image content.")));
        }
        self.html.push_str(part);
        Ok(())
    }
}
fn markup(
    document: &Value,
    paint: &Paint,
    bounds: &BTreeMap<String, Bounds>,
    parent: &str,
    out: &mut Output,
) -> Result<()> {
    for node in nodes(document)
        .iter()
        .filter(|node| sid(node, "parentId") == parent)
    {
        let id = sid(node, "id");
        let Some(bounds_node) = bounds.get(&id) else {
            continue;
        };
        let parent_node = nodes(document).iter().find(|node| node["id"] == parent);
        out.append(
            &format!(
                "<div data-design-node=\"{}\" aria-label=\"{}\" style=\"{}\">",
                escape(&id),
                escape(node["name"].as_str().unwrap_or(&id)),
                escape(&styles(
                    paint,
                    node,
                    bounds_node,
                    bounds.get(parent),
                    parent_node
                ))
            ),
            Some(node),
        )?;
        if node["type"] == "text" {
            let border = if yes(node, "stroke") {
                number(node, "strokeWidth", 1.0)
            } else {
                0.0
            };
            let layout = text_layout(node, (bounds_node.width - 2.0 * border).max(1.0));
            let height = (bounds_node.height - 2.0 * border).max(0.0);
            let overhang = ((number(node, "fontSize", 16.0) - layout.line_height) / 2.0).max(0.0);
            let visible = if height == 0.0 {
                0
            } else {
                ((height + overhang) / layout.line_height).ceil() as usize
            };
            for line in layout.lines.iter().take(visible) {
                let line = escape(line);
                out.append(
                    &format!(
                        "<span style=\"display:block;white-space:pre;height:{}px\">{}</span>",
                        num(layout.line_height),
                        if line.is_empty() { "&#8203;" } else { &line }
                    ),
                    Some(node),
                )?;
            }
        } else if node["type"] == "image" && yes(node, "src") {
            out.append(&format!("<img src=\"{}\" alt=\"{}\" draggable=\"false\" style=\"width:100%;height:100%;object-fit:cover;pointer-events:none\"/>",escape(node["src"].as_str().unwrap()),escape(node["name"].as_str().unwrap_or(""))),Some(node))?;
        } else if node["type"] == "path" {
            let geometry = path::geometry(node, bounds_node.width, bounds_node.height);
            let stroke_color = node
                .get("stroke")
                .or_else(|| node.get("fill").filter(|_| geometry.arc));
            let stroke = if path::stroked(node) {
                format!(
                    " stroke=\"{}\" {}",
                    escape(&paint.paint(stroke_color, "#202720")),
                    path::stroke_shape(node, &geometry)
                )
            } else {
                String::new()
            };
            let fill = if geometry.arc {
                "none".to_owned()
            } else {
                escape(&paint.paint(node.get("fill"), fill(node)))
            };
            out.append(&format!("<svg viewBox=\"{}\" width=\"100%\" height=\"100%\" preserveAspectRatio=\"xMidYMid meet\" aria-hidden=\"true\"><path d=\"{}\" fill=\"{fill}\"{stroke}/></svg>",geometry.view_box,escape(&geometry.d)),Some(node))?;
        } else if node["type"] == "icon" {
            let color = escape(&paint.paint(node.get("fill"), fill(node)));
            let (icon, filled, stroke_width) = symbols::lucide_icon(node);
            out.append(&format!("<svg viewBox=\"0 0 24 24\" width=\"100%\" height=\"100%\" preserveAspectRatio=\"xMidYMid meet\" fill=\"{}\" stroke=\"{color}\" stroke-width=\"{}\" stroke-linecap=\"round\" stroke-linejoin=\"round\" color=\"{color}\" aria-hidden=\"true\">{icon}</svg>",if filled{color.as_str()}else{"none"},num(stroke_width)),Some(node))?;
        }
        markup(document, paint, bounds, &id, out)?;
        out.append("</div>", Some(node))?;
    }
    Ok(())
}
/// Static saved preview, including the exact measured font faces it uses.
pub fn render_html(input: &Value) -> Result<String> {
    let document = validate_document(input)?;
    let bounds = layout(&document)?;
    let fonts = faces(&document);
    let width = num(number(&document, "width", 0.0));
    let height = num(number(&document, "height", 0.0));
    let paint = Paint::new(&document);
    let background = escape(&paint.paint(document.get("background"), "#ffffff"));
    let mut body = Output {
        html: String::new(),
    };
    markup(&document, &paint, &bounds, "", &mut body)?;
    let mut output = Output {
        html: String::new(),
    };
    output.append(&format!("<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width={width}, initial-scale=1\"><style>{}html,body{{margin:0;padding:0;width:{width}px;height:{height}px;overflow:hidden}}body{{background:{background}}}*{{box-sizing:border-box}}#design-root{{position:relative;width:100%;height:100%}}</style>{}</head><body><main id=\"design-root\">",paint.css(),if fonts.is_empty(){String::new()}else{format!("<style>{fonts}</style>")}),None)?;
    output.append(&body.html, None)?;
    output.append("</main></body></html>", None)?;
    Ok(output.html)
}
