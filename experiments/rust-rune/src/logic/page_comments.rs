//! Comments on Browser panel pages (`packages/shared/src/page-comments.mjs`): the element a comment is about, the
//! message the agent reads, and the card that message becomes in the transcript.

use serde_json::{Value, json};

use super::copy::js::{is_space, round_i64, trim};

const RESOLVE: &str = "Once you have addressed a comment, resolve it with browser_resolve_comment and its comment id.";
const SCREENSHOTS: &str = "Each comment's screenshot is attached, in order.";
const CONTINUED: &str = "     ";

/// `SEND_AT_ONCE`: comments one Send takes.
pub const SEND_AT_ONCE: usize = 50;

/// The computed styles the picker reads, in its order (`STYLES` in `page-picker.mjs`).
pub const STYLES: [&str; 16] = [
    "display",
    "position",
    "width",
    "height",
    "margin",
    "padding",
    "gap",
    "flex-direction",
    "justify-content",
    "align-items",
    "color",
    "background-color",
    "font-size",
    "font-weight",
    "line-height",
    "border-radius",
];

/// A box in CSS pixels.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl Rect {
    fn from_json(value: &Value) -> Option<Rect> {
        let number = |key: &str| value.get(key).and_then(Value::as_f64);
        Some(Rect { x: number("x")?, y: number("y")?, width: number("width")?, height: number("height")? })
    }

    fn to_json(self) -> Value {
        json!({ "x": self.x, "y": self.y, "width": self.width, "height": self.height })
    }
}

/// `PageElement`: what the picker read of the element a comment is on.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct PageElement {
    pub selector: String,
    pub tag: String,
    pub label: String,
    pub role: Option<String>,
    pub name: Option<String>,
    pub text: Option<String>,
    pub html: Option<String>,
    pub styles: Vec<(String, String)>,
    pub bounds: Rect,
    pub viewport: (f64, f64),
    pub components: Vec<String>,
    pub source: Option<String>,
    /// Where on the element the pin goes, as fractions of its box.
    pub point: Option<(f64, f64)>,
    /// A box the user drew, in viewport pixels.
    pub area: Option<Rect>,
}

impl PageElement {
    /// The element the picker evaluated to; `None` when it isn't one.
    pub fn from_json(value: &Value) -> Option<PageElement> {
        let text = |key: &str| value.get(key).and_then(Value::as_str).map(str::to_owned);
        let viewport = value.get("viewport")?;
        let mut styles: Vec<(String, String)> = value
            .get("styles")
            .and_then(Value::as_object)
            .map(|map| map.iter().filter_map(|(name, value)| Some((name.clone(), value.as_str()?.to_owned()))).collect())
            .unwrap_or_default();
        styles.sort_by_key(|(name, _)| STYLES.iter().position(|known| known == name).unwrap_or(STYLES.len()));
        let fraction = |key: &str| {
            let point = value.get(key)?;
            Some((point.get("x")?.as_f64()?, point.get("y")?.as_f64()?))
        };
        Some(PageElement {
            selector: text("selector")?,
            tag: text("tag")?,
            label: text("label")?,
            role: text("role"),
            name: text("name"),
            text: text("text"),
            html: text("html"),
            styles,
            bounds: Rect::from_json(value.get("box")?)?,
            viewport: (viewport.get("width")?.as_f64()?, viewport.get("height")?.as_f64()?),
            components: value
                .get("components")
                .and_then(Value::as_array)
                .map(|list| list.iter().filter_map(|name| name.as_str().map(str::to_owned)).collect())
                .unwrap_or_default(),
            source: text("source"),
            point: fraction("point"),
            area: value.get("area").and_then(Rect::from_json),
        })
    }

    /// The element as `browser-comments:add` takes it (`PageElement`).
    pub fn to_json(&self) -> Value {
        let mut out = json!({
            "selector": self.selector,
            "tag": self.tag,
            "label": self.label,
            "box": self.bounds.to_json(),
            "viewport": { "width": self.viewport.0, "height": self.viewport.1 },
        });
        let object = out.as_object_mut().expect("an object");
        for (key, value) in
            [("role", &self.role), ("name", &self.name), ("text", &self.text), ("html", &self.html), ("source", &self.source)]
        {
            if let Some(value) = value {
                object.insert(key.to_owned(), json!(value));
            }
        }
        if !self.styles.is_empty() {
            object
                .insert("styles".to_owned(), Value::Object(self.styles.iter().map(|(name, value)| (name.clone(), json!(value))).collect()));
        }
        if !self.components.is_empty() {
            object.insert("components".to_owned(), json!(self.components));
        }
        if let Some((x, y)) = self.point {
            object.insert("point".to_owned(), json!({ "x": x, "y": y }));
        }
        if let Some(area) = self.area {
            object.insert("area".to_owned(), area.to_json());
        }
        out
    }
}

/// A comment being written or kept as a draft (`PendingPageComment`).
#[derive(Clone, Debug, PartialEq)]
pub struct Pending {
    pub id: String,
    pub url: String,
    pub title: String,
    pub element: PageElement,
    pub text: String,
    /// The captured part of the page, a PNG.
    pub shot: Option<Vec<u8>>,
}

/// `SavedPageComment`: a comment the host keeps, with how the agent resolved it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Saved {
    pub id: String,
    pub url: String,
    pub title: String,
    pub label: String,
    pub selector: String,
    pub source: Option<String>,
    pub point: Option<(f64, f64)>,
    pub text: String,
    pub created_at: u64,
    pub resolved: Option<Resolved>,
}

/// How a comment was resolved.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Resolved {
    pub note: String,
    pub at: u64,
}

impl Saved {
    /// The host's `browser-comments:list` or `:add` answer; entries that aren't comments are left out.
    pub fn list(value: &Value) -> Vec<Saved> {
        value.as_array().map(|list| list.iter().filter_map(Saved::from_json).collect()).unwrap_or_default()
    }

    fn from_json(value: &Value) -> Option<Saved> {
        let text = |key: &str| value.get(key).and_then(Value::as_str).map(str::to_owned);
        Some(Saved {
            id: text("id")?,
            url: text("url")?,
            title: text("title").unwrap_or_default(),
            label: text("label").unwrap_or_default(),
            selector: text("selector")?,
            source: text("source"),
            point: value.get("point").and_then(|point| Some((point.get("x")?.as_f64()?, point.get("y")?.as_f64()?))),
            text: text("text")?,
            created_at: value.get("createdAt").and_then(Value::as_u64).unwrap_or_default(),
            resolved: value.get("resolved").and_then(|resolved| {
                Some(Resolved {
                    note: resolved.get("note")?.as_str()?.to_owned(),
                    at: resolved.get("at").and_then(Value::as_u64).unwrap_or_default(),
                })
            }),
        })
    }
}

fn one_line(text: &str, max: usize) -> String {
    let mut out = String::new();
    let mut gap = false;
    for c in text.chars() {
        if is_space(c) {
            gap = true;
        } else {
            if gap && !out.is_empty() {
                out.push(' ');
            }
            gap = false;
            out.push(c);
        }
    }
    out.chars().take(max).collect()
}

fn comment_text(text: &str) -> String {
    let lines: Vec<&str> = trim(text).split('\n').map(|line| line.strip_suffix('\r').unwrap_or(line)).collect();
    lines
        .iter()
        .enumerate()
        .map(|(index, line)| {
            let line = super::copy::js::trim_end_js(line);
            if index == 0 { line.to_owned() } else { format!("{CONTINUED}{line}") }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn percent_whitespace(url: &str) -> String {
    url.chars().map(|c| if is_space(c) { c.to_string().bytes().map(|b| format!("%{b:02X}")).collect() } else { c.to_string() }).collect()
}

fn px(value: f64) -> i64 {
    round_i64(value)
}

/// The message the agent reads for comments on Browser panel pages: one block per page, each comment with its id, the
/// element and the user's text. [`parse`] reads it back.
pub fn message(comments: &[Pending], screenshots: bool) -> String {
    let mut pages: Vec<(String, Vec<&Pending>)> = Vec::new();
    for comment in comments {
        let url = percent_whitespace(&comment.url);
        match pages.iter_mut().find(|(known, _)| *known == url) {
            Some((_, list)) => list.push(comment),
            None => pages.push((url, vec![comment])),
        }
    }
    let mut number = 0;
    let mut blocks: Vec<String> = pages
        .iter()
        .map(|(url, list)| {
            let title = Some(one_line(&list[0].title, 120)).filter(|title| !title.is_empty()).unwrap_or_else(|| url.clone());
            let items: Vec<String> = list
                .iter()
                .map(|Pending { id, element, text, .. }| {
                    number += 1;
                    let mut detail = vec![format!("   Comment: {}", comment_text(text))];
                    if let Some(area) = element.area {
                        detail.push(format!(
                            "   Area: a box the user drew, {}×{} at {},{} in the viewport, inside the element below",
                            px(area.width),
                            px(area.height),
                            px(area.x),
                            px(area.y)
                        ));
                    }
                    detail.push(format!("   Selector: {}", one_line(&element.selector, 300)));
                    detail.push(format!(
                        "   Box: {}×{} at {},{} in a {}×{} viewport",
                        px(element.bounds.width),
                        px(element.bounds.height),
                        px(element.bounds.x),
                        px(element.bounds.y),
                        px(element.viewport.0),
                        px(element.viewport.1)
                    ));
                    let styles = element.styles.iter().map(|(name, value)| format!("{name}: {value}")).collect::<Vec<_>>().join("; ");
                    if !styles.is_empty() {
                        detail.push(format!("   Styles: {}", one_line(&styles, 600)));
                    }
                    if let Some(html) = element.html.as_deref().filter(|html| !html.is_empty()) {
                        detail.push(format!("   HTML: {}", one_line(html, 1500)));
                    }
                    let source = element.source.as_deref().map(|source| format!(" ({})", one_line(source, 200))).unwrap_or_default();
                    let label = Some(one_line(&element.label, 200))
                        .filter(|label| !label.is_empty())
                        .or_else(|| Some(one_line(&element.tag, 40)).filter(|tag| !tag.is_empty()))
                        .unwrap_or_else(|| "element".to_owned());
                    format!("{number}. (comment {id}) {label}{source}\n{}", detail.join("\n"))
                })
                .collect();
            let count = if list.len() == 1 { "A comment".to_owned() } else { format!("{} comments", list.len()) };
            format!("{count} on the page \"{}\" ({url}):\n\n{}", title.replace('"', "'"), items.join("\n\n"))
        })
        .collect();
    blocks.push(if screenshots { format!("{SCREENSHOTS} {RESOLVE}") } else { RESOLVE.to_owned() });
    blocks.join("\n\n")
}

/// One comment of a [`message`], as its transcript card shows it.
#[derive(Clone, Debug, PartialEq)]
pub struct Parsed {
    pub id: String,
    pub number: usize,
    pub url: String,
    pub title: String,
    pub label: String,
    pub text: String,
}

fn heading(line: &str) -> Option<(String, String)> {
    let rest = line.strip_prefix("A comment on the page \"").or_else(|| {
        let (count, rest) = line.split_once(' ')?;
        let rest = rest.strip_prefix("comments on the page \"")?;
        count.chars().all(|c| c.is_ascii_digit()).then_some(rest)
    })?;
    let rest = rest.strip_suffix("):")?;
    let (title, url) = rest.rsplit_once("\" (")?;
    (url.starts_with("http://") || url.starts_with("https://")).then(|| (title.to_owned(), url.to_owned()))
}

fn item(line: &str) -> Option<(usize, String, String)> {
    let (number, rest) = line.split_once(". (comment ")?;
    let (id, label) = rest.split_once(") ")?;
    let id_ok = id.len() == 8 && id.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
    (number.bytes().all(|b| b.is_ascii_digit()) && !number.is_empty() && id_ok && !label.is_empty())
        .then(|| (number.parse().unwrap_or_default(), id.to_owned(), label.to_owned()))
}

/// `label.replace(/ \([^()]*:\d+\)$/, "")`: the component source the message adds after the label.
fn without_source(label: &str) -> String {
    let Some((head, tail)) = label.rsplit_once(" (") else { return label.to_owned() };
    let Some(inner) = tail.strip_suffix(')') else { return label.to_owned() };
    let line = inner.rsplit_once(':').map(|(_, line)| line).filter(|line| !line.is_empty() && line.bytes().all(|b| b.is_ascii_digit()));
    if line.is_some() && !inner.contains(['(', ')']) { head.to_owned() } else { label.to_owned() }
}

fn is_detail(line: &str) -> bool {
    ["Comment", "Area", "Selector", "Box", "Styles", "HTML"]
        .iter()
        .any(|name| line.strip_prefix("   ").and_then(|rest| rest.strip_prefix(name)).is_some_and(|rest| rest.starts_with(": ")))
}

/// The comments a [`message`] carries, to show it as a card; `None` for any other message.
pub fn parse(body: &str) -> Option<Vec<Parsed>> {
    let lines: Vec<&str> = body.split('\n').collect();
    let footer = *lines.last()?;
    if footer != RESOLVE && footer != format!("{SCREENSHOTS} {RESOLVE}") {
        return None;
    }
    let mut comments: Vec<Parsed> = Vec::new();
    let mut page: Option<(String, String)> = None;
    let mut in_text = false;
    for line in &lines[..lines.len() - 1] {
        if let Some(found) = heading(line) {
            page = Some(found);
            in_text = false;
            continue;
        }
        if let (Some((number, id, label)), Some((title, url))) = (item(line), page.as_ref()) {
            let label = without_source(&label);
            comments.push(Parsed { id, number, url: url.clone(), title: title.clone(), label, text: String::new() });
            in_text = false;
            continue;
        }
        let Some(current) = comments.last_mut() else {
            if trim(line).is_empty() {
                continue;
            }
            return None;
        };
        if let Some(text) = line.strip_prefix("   Comment: ") {
            current.text = text.to_owned();
            in_text = true;
        } else if in_text && line.starts_with(CONTINUED) {
            current.text.push('\n');
            current.text.push_str(&line[CONTINUED.len()..]);
        } else if is_detail(line) {
            in_text = false;
        } else if !trim(line).is_empty() {
            return None;
        } else {
            in_text = false;
        }
    }
    (!comments.is_empty()).then_some(comments)
}

/// A comment's address without its query and hash: pins show on every version of the same page.
pub fn page_key(url: &str) -> String {
    let Some((scheme, rest)) = url.split_once("://") else { return url.to_owned() };
    if scheme.is_empty() || !scheme.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'-' || b == b'.') {
        return url.to_owned();
    }
    let end = rest.find(['?', '#']).unwrap_or(rest.len());
    let (authority, path) = match rest[..end].find('/') {
        Some(slash) => rest[..end].split_at(slash),
        None => (&rest[..end], "/"),
    };
    format!("{}://{}{}", scheme.to_ascii_lowercase(), authority.to_ascii_lowercase(), path)
}

#[cfg(test)]
mod tests;
