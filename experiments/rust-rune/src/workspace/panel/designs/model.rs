//! The Designs data the canvas and the Designs page read, from the daemon's JSON (`ArtifactSummary`, `Artifact`,
//! `ArtifactComment`, `DesignLibrary` in `packages/shared/src/artifact.ts`), and the messages main writes from them
//! (`designFeedbackMessage`, `commentReplyMessage`, `designKitLabel`, `libraryEditLabel`, `designGroups`).

use std::sync::Arc;

use serde_json::Value;

use crate::logic::design_layout::DesignDocument;

/// A design or the HTML page, as `artifact:list` names it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Summary {
    pub id: String,
    pub version: u64,
    pub title: String,
    pub html: bool,
    pub group: Option<String>,
    pub width: f64,
    pub height: f64,
    pub interactive: bool,
    pub kit: String,
    pub edits: Vec<Edit>,
    pub page: Option<String>,
    /// The Chat design a library design was added from: its Chat id and design id.
    pub from: Option<(String, String)>,
}

/// Who saved a library design's version (`DesignLibraryEdit`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Edit {
    pub version: u64,
    pub chat_id: Option<String>,
    pub chat: Option<String>,
    pub agent: Option<String>,
    pub at: i64,
}

/// One version of a design, read with `artifact:get`.
#[derive(Clone, Debug)]
pub struct Loaded {
    pub id: String,
    pub version: u64,
    pub latest: u64,
    pub title: String,
    pub width: f64,
    pub height: f64,
    pub interactive: bool,
    pub kit: String,
    pub edits: Vec<Edit>,
    pub document: Option<Arc<DesignDocument>>,
    /// Why the document couldn't be drawn here.
    pub problem: Option<String>,
}

/// A reply under a comment (`CommentReply`).
#[derive(Clone, Debug, PartialEq)]
pub struct Reply {
    pub agent: bool,
    pub text: String,
    pub at: i64,
}

/// A comment the host keeps (`ArtifactComment`), or one the user is still writing.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Comment {
    pub id: String,
    pub design: String,
    pub version: u64,
    pub title: String,
    pub x: f64,
    pub y: f64,
    pub area: Option<(f64, f64)>,
    pub node_id: Option<String>,
    pub text: String,
    pub created_at: i64,
    pub replies: Vec<Reply>,
    pub resolved: bool,
    pub deleted: bool,
}

/// A row of the canvas: a group's designs, `None` for those without one (`designGroups`).
#[derive(Clone, Debug, PartialEq)]
pub struct Row {
    pub group: Option<String>,
    pub designs: Vec<Summary>,
}

fn s(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(Value::as_str).map(str::to_owned)
}

fn n(value: &Value, key: &str) -> Option<f64> {
    value.get(key).and_then(Value::as_f64)
}

fn u(value: &Value, key: &str) -> Option<u64> {
    value.get(key).and_then(Value::as_u64)
}

/// `designKitLabel`.
pub fn kit_label(value: &Value) -> String {
    let Some(kit) = value.get("kit") else { return String::new() };
    let state = if value.get("kitFrozen").and_then(Value::as_bool) == Some(true) {
        " · frozen".to_owned()
    } else if let Some(broken) = value.get("kitBroken").and_then(|b| u(b, "version")) {
        format!(" · can't follow v{broken}")
    } else {
        String::new()
    };
    let strict = value.get("consistency").and_then(|c| s(c, "mode")).as_deref() == Some("strict");
    format!(
        "{}{} · kit v{}{state}",
        if strict { "Strict · " } else { "" },
        s(kit, "title").unwrap_or_default(),
        u(kit, "version").unwrap_or(0)
    )
}

fn edits(value: &Value) -> Vec<Edit> {
    value
        .get("edits")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .map(|e| Edit {
                    version: u(e, "version").unwrap_or(0),
                    chat_id: s(e, "chatId"),
                    chat: s(e, "chat"),
                    agent: s(e, "agent"),
                    at: e.get("at").and_then(Value::as_i64).unwrap_or(0),
                })
                .collect()
        })
        .unwrap_or_default()
}

impl Summary {
    pub fn from_json(value: &Value) -> Option<Summary> {
        Some(Summary {
            id: s(value, "id")?,
            version: u(value, "version").unwrap_or(1),
            title: s(value, "title").unwrap_or_default(),
            html: s(value, "format").as_deref() == Some("html"),
            group: s(value, "group").map(|g| g.trim().to_owned()).filter(|g| !g.is_empty()),
            width: n(value, "width").unwrap_or(1280.0),
            height: n(value, "height").unwrap_or(800.0),
            interactive: value.get("interactive").and_then(Value::as_bool) == Some(true),
            kit: kit_label(value),
            edits: edits(value),
            page: s(value, "page"),
            from: value.get("from").and_then(|f| Some((s(f, "chatId")?, s(f, "id")?))),
        })
    }

    pub fn list(value: &Value) -> Vec<Summary> {
        value.as_array().map(|list| list.iter().filter_map(Summary::from_json).collect()).unwrap_or_default()
    }
}

impl Loaded {
    pub fn from_json(value: &Value) -> Option<Loaded> {
        let interactive = value.get("interactive").and_then(Value::as_bool) == Some(true);
        let (document, problem) = match value.get("document") {
            Some(doc) if !interactive => match DesignDocument::from_json(doc) {
                Ok(document) => (Some(Arc::new(document)), None),
                Err(error) => (None, Some(error)),
            },
            _ if interactive => (None, Some("Interactive designs run in a web view, which this build draws without.".to_owned())),
            _ => (None, None),
        };
        Some(Loaded {
            id: s(value, "id")?,
            version: u(value, "version").unwrap_or(1),
            latest: u(value, "latest").unwrap_or(1),
            title: s(value, "title").unwrap_or_default(),
            width: n(value, "width").unwrap_or(1280.0),
            height: n(value, "height").unwrap_or(800.0),
            interactive,
            kit: kit_label(value),
            edits: edits(value),
            document,
            problem,
        })
    }
}

impl Comment {
    pub fn from_json(value: &Value) -> Option<Comment> {
        let design = value.get("design")?;
        let area = match (n(value, "w"), n(value, "h")) {
            (Some(w), Some(h)) if w > 0.0 && h > 0.0 => Some((w, h)),
            _ => None,
        };
        Some(Comment {
            id: s(value, "id")?,
            design: s(design, "id")?,
            version: u(design, "version").unwrap_or(1),
            title: s(design, "title").unwrap_or_default(),
            x: n(value, "x").unwrap_or(0.0),
            y: n(value, "y").unwrap_or(0.0),
            area,
            node_id: s(value, "nodeId"),
            text: s(value, "text").unwrap_or_default(),
            created_at: value.get("createdAt").and_then(Value::as_i64).unwrap_or(0),
            replies: value
                .get("replies")
                .and_then(Value::as_array)
                .map(|list| {
                    list.iter()
                        .map(|r| Reply {
                            agent: s(r, "from").as_deref() == Some("agent"),
                            text: s(r, "text").unwrap_or_default(),
                            at: r.get("at").and_then(Value::as_i64).unwrap_or(0),
                        })
                        .collect()
                })
                .unwrap_or_default(),
            resolved: value.get("resolved").is_some_and(|r| !r.is_null()),
            deleted: value.get("deletedAt").is_some_and(|d| !d.is_null()),
        })
    }

    pub fn list(value: &Value) -> Vec<Comment> {
        value.as_array().map(|list| list.iter().filter_map(Comment::from_json).collect()).unwrap_or_default()
    }

    /// The comment as `artifact:add-comments` takes it (`DesignComment`).
    pub fn to_json(&self) -> Value {
        let mut out = serde_json::json!({
            "id": self.id,
            "design": { "id": self.design, "version": self.version, "title": self.title, "format": "design" },
            "x": self.x,
            "y": self.y,
            "text": self.text.trim(),
        });
        if let Some((w, h)) = self.area {
            out["w"] = w.into();
            out["h"] = h.into();
        }
        if let Some(node) = &self.node_id {
            out["nodeId"] = node.clone().into();
        }
        out
    }
}

/// `designGroups`: one row per group in the order each first appears.
pub fn rows(designs: &[Summary]) -> Vec<Row> {
    let mut rows: Vec<Row> = Vec::new();
    for design in designs {
        match rows.iter_mut().find(|row| row.group == design.group) {
            Some(row) => row.designs.push(design.clone()),
            None => rows.push(Row { group: design.group.clone(), designs: vec![design.clone()] }),
        }
    }
    rows
}

/// `optionLabel`: A, B, … Z, AA, AB.
pub fn option_label(index: usize) -> String {
    if index < 26 { char::from(b'A' + index as u8).to_string() } else { option_label(index / 26 - 1) + &option_label(index % 26) }
}

/// `sentNumbers`: each kept comment's number among its design's.
pub fn numbers(comments: &[Comment]) -> Vec<(String, usize)> {
    let mut counts: Vec<(String, usize)> = Vec::new();
    let mut out = Vec::new();
    for comment in comments.iter().filter(|c| !c.deleted) {
        let next = match counts.iter_mut().find(|(design, _)| *design == comment.design) {
            Some((_, count)) => {
                *count += 1;
                *count
            }
            None => {
                counts.push((comment.design.clone(), 1));
                1
            }
        };
        out.push((comment.id.clone(), next));
    }
    out
}

fn design_name(id: &str, title: &str, version: u64) -> String {
    format!("the design \"{title}\" ({id}, version {version})")
}

const REVISE: &str = "Read the latest design with design_read, then revise its layers with design_apply and expectedVersion. Keep its id.";
const RESOLVE_SUFFIX: &str = " Once you have addressed a comment, resolve it with artifact_resolve_comment and its comment id.";
const REPLY_SUFFIX: &str =
    " Answer under the comment with artifact_reply_comment, or resolve it with artifact_resolve_comment once you have addressed it.";

/// `designFeedbackMessage({ choice })`.
pub fn choice_message(id: &str, title: &str, version: u64) -> String {
    format!("I chose {}. Continue from this one.", design_name(id, title, version))
}

fn percent(value: f64) -> i64 {
    (value * 100.0).round() as i64
}

/// `designFeedbackMessage({ comments: [comment] })` for a comment on a layer design.
pub fn comment_message(comment: &Comment) -> String {
    let at = format!(", {}% across and {}% down", percent(comment.x), percent(comment.y));
    let area = comment.area.map_or(String::new(), |(w, h)| format!(", {}% wide and {}% tall", percent(w).max(1), percent(h).max(1)));
    let layer = comment.node_id.as_ref().map_or(String::new(), |id| format!(", layer \"{id}\""));
    let line = format!(
        "1. (comment {}) On {}{at}{area}{layer}: {}",
        comment.id,
        design_name(&comment.design, &comment.title, comment.version),
        comment.text.trim()
    );
    format!("A comment on the designs:\n\n{line}\n\n{REVISE}{RESOLVE_SUFFIX}")
}

/// `nearText`: one line, at most 80 characters, cut at a word.
pub fn near_text(text: &str) -> String {
    let line = text.split(|c: char| c == '"' || c.is_whitespace()).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ");
    if line.chars().count() <= 80 {
        return line;
    }
    let cut: String = line.chars().take(80).collect();
    let trimmed = match cut.rfind(char::is_whitespace) {
        Some(at) if !cut.ends_with(char::is_whitespace) => cut[..at].to_owned(),
        _ => cut.trim_end().to_owned(),
    };
    format!("{trimmed}\u{2026}")
}

/// `commentReplyMessage`.
pub fn reply_message(comment: &Comment, reply: &str) -> String {
    format!(
        "A reply on comment {} on {}, which said \"{}\": {}\n\n{REVISE}{REPLY_SUFFIX}",
        comment.id,
        design_name(&comment.design, &comment.title, comment.version),
        near_text(&comment.text),
        reply.trim()
    )
}

/// `libraryEditLabel`: "Edited in Login flow · Codex", "Edited here", or "Edited in Designs".
pub fn edit_label(edits: &[Edit], version: Option<u64>, chat: Option<&str>) -> String {
    let Some(edit) = edits.iter().rev().find(|e| version.is_none_or(|v| e.version == v)) else { return String::new() };
    let Some(id) = &edit.chat_id else { return "Edited in Designs".into() };
    let place = if chat == Some(id.as_str()) {
        "Edited here".to_owned()
    } else {
        format!("Edited in {}", edit.chat.as_deref().unwrap_or("another Chat"))
    };
    match &edit.agent {
        Some(agent) => format!("{place} · {agent}"),
        None => place,
    }
}

/// A fresh comment id: eight hex digits from the clock and a counter (`newCommentId`).
pub fn comment_id(seed: u64) -> String {
    let mut x = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ 0xD1B5_4A32_D192_ED03;
    x ^= x >> 29;
    format!("{:08x}", (x & 0xffff_ffff) as u32)
}
