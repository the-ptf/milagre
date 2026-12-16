use crate::{validation::*, *};
use std::collections::HashSet;

fn comment_id(id: &str) -> bool {
    id.len() == 8
        && id
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}
fn layer_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 96
        && id.as_bytes()[0].is_ascii_alphabetic()
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"_.-".contains(&byte))
}
fn string_or(value: Option<&Value>, fallback: &Value) -> String {
    jsjson::property_key(Some(
        value.filter(|value| !value.is_null()).unwrap_or(fallback),
    ))
}
fn one_line(text: &str, quotes: bool, max: usize) -> String {
    let mut out = String::new();
    let mut gap = false;
    for character in text.chars() {
        if whitespace(character) || (quotes && character == '"') {
            if !gap {
                out.push(' ');
            }
            gap = true;
        } else {
            out.push(character);
            gap = false;
        }
    }
    slice(trim(&out), max)
}
fn fraction(value: &Value) -> Option<f64> {
    value.as_f64().filter(|number| (0.0..=1.0).contains(number))
}
fn comment_text(value: &Value) -> String {
    value
        .as_str()
        .map(|text| slice(trim(text), 4000))
        .unwrap_or_default()
}
fn reply(comment: &mut Value, entry: Value) {
    let mut replies = comment["replies"].as_array().cloned().unwrap_or_default();
    replies.push(entry);
    if replies.len() > 100 {
        replies.drain(..replies.len() - 100);
    }
    comment["replies"] = json!(replies);
}
/// `incomingComment`: what the user sent, checked and trimmed before any design is read.
fn incoming(comment: &Value, id: impl FnOnce() -> Result<String>, now: u64) -> Result<Value> {
    let design = &comment["design"];
    if !design["id"].as_str().is_some_and(valid_id) || integer(&design["version"]).is_none() {
        return Err(Error::new("A comment names its design."));
    }
    let text = comment_text(&comment["text"]);
    if text.is_empty() {
        return Err(Error::new("A comment needs its text."));
    }
    if comment
        .get("nodeId")
        .is_some_and(|id| !id.as_str().is_some_and(layer_id))
    {
        return Err(Error::new("A comment's layer id must use letters, numbers, dots, underscores or dashes and start with a letter."));
    }
    let id = match comment["id"].as_str().filter(|id| comment_id(id)) {
        Some(id) => id.to_owned(),
        None => id()?,
    };
    let mut value = json!({"id":id,"design":{"id":design["id"],"version":design["version"],"title":slice(&string_or(design.get("title"),&design["id"]),120)}});
    if let Some(node) = comment.get("nodeId") {
        value["nodeId"] = node.clone();
    }
    if let (Some(x), Some(y)) = (fraction(&comment["x"]), fraction(&comment["y"])) {
        value["x"] = comment["x"].clone();
        value["y"] = comment["y"].clone();
        if let (Some(w), Some(h)) = (fraction(&comment["w"]), fraction(&comment["h"])) {
            if w != 0.0 && h != 0.0 {
                let fit = |size: f64, at: f64| (size.min(1.0 - at) * 1e4 + 0.5).floor() / 1e4;
                value["w"] = json!(fit(w, x));
                value["h"] = json!(fit(h, y));
            }
        }
    }
    if let Some(text) = comment["near"].as_str() {
        let text = one_line(text, true, 120);
        if !text.is_empty() {
            value["near"] = json!(text);
        }
    }
    if let Some(text) = comment["quote"].as_str() {
        let text = one_line(text, false, 400);
        if !text.is_empty() {
            value["quote"] = json!(text);
        }
    }
    if let Some(text) = comment["anchor"].as_str().filter(|text| anchor(text)) {
        value["anchor"] = json!(text);
    }
    if let Some(id) = comment["tab"]["id"].as_str().filter(|id| valid_id(id)) {
        let title = slice(
            trim(&string_or(
                comment["tab"].get("title"),
                &comment["tab"]["id"],
            )),
            60,
        );
        value["tab"] = json!({"id":id,"title":if title.is_empty(){id.to_owned()}else{title}});
    }
    value["text"] = json!(text);
    value["createdAt"] = json!(now);
    Ok(value)
}
impl ArtifactStore {
    fn read_comments(&self, folder: &Dir) -> Result<Vec<Value>> {
        match read_json(folder, "comments", 64 * 1024 * 1024) {
            Ok(Value::Array(comments)) => Ok(comments),
            Ok(_) => Ok(Vec::new()),
            Err(error) if error.missing() => Ok(Vec::new()),
            Err(error) => Err(error),
        }
    }
    fn comment_design(
        &self,
        folder: &Dir,
        comment: &Value,
        retained: bool,
        format: Option<&Value>,
    ) -> Result<()> {
        let artifact = self
            .load(folder, validation::id(&comment["design"]["id"])?, false)?
            .ok_or_else(|| Error::new("This comment's design is no longer available."))?;
        validation::format(format)?;
        if format.is_some_and(|format| format.as_str() != Some(format_of(last(&artifact)))) {
            return Err(Error::new(FORMAT_MISMATCH));
        }
        let version = integer(&comment["design"]["version"])
            .filter(|version| {
                *version >= 1 && *version as u64 <= last(&artifact)["version"].as_u64().unwrap_or(0)
            })
            .ok_or_else(|| Error::new("This comment's design version is not available."))?
            as u64;
        if format_of(last(&artifact)) == "html" {
            return Ok(());
        }
        let versions = artifact["versions"].as_array().unwrap();
        if !versions.iter().any(|entry| entry["version"] == version)
            && (retained || version >= versions[0]["version"].as_u64().unwrap_or(0))
        {
            return Err(Error::new(
                "This comment's design version is no longer kept.",
            ));
        }
        Ok(())
    }
    pub fn add_comments(&mut self, request: &Value) -> Result<Value> {
        let folder = self.chat(request, true)?.unwrap();
        let incoming_comment = |store: &Self, comment: &Value| {
            incoming(comment, || store.fresh_id(true), store.runtime.now_ms())
        };
        let incoming = request["comments"]
            .as_array()
            .filter(|comments| !comments.is_empty() && comments.len() <= 50)
            .ok_or_else(|| Error::new("Send between 1 and 50 comments at once."))?;
        let added = incoming
            .iter()
            .map(|comment| incoming_comment(self, comment))
            .collect::<Result<Vec<_>>>()?;
        for comment in &added {
            self.comment_design(&folder, comment, true, None)?;
        }
        let mut kept = self.read_comments(&folder)?;
        let mut seen = kept
            .iter()
            .filter_map(|comment| comment["id"].as_str().map(str::to_owned))
            .collect::<HashSet<_>>();
        for comment in &added {
            if seen.insert(comment["id"].as_str().unwrap().to_owned()) {
                kept.push(comment.clone());
            }
        }
        if kept.len() > 2000 {
            kept.drain(..kept.len() - 2000);
        }
        self.write_json(&folder, "comments", &json!(kept))?;
        Ok(json!(added))
    }
    pub fn comments(&mut self, request: &Value) -> Result<Value> {
        let folder = self.chat(request, false)?;
        validation::format(request.get("format"))?;
        let Some(folder) = folder else {
            return Ok(json!([]));
        };
        let comments = self
            .read_comments(&folder)?
            .into_iter()
            .filter(|comment| {
                self.comment_design(&folder, comment, false, request.get("format"))
                    .is_ok()
            })
            .collect::<Vec<_>>();
        Ok(json!(comments))
    }
    /// `change`: the comment must still be listed and its design kept before `edit` runs.
    fn change(
        &mut self,
        request: &Value,
        active: bool,
        edit: impl FnOnce(&mut Value, u64) -> Result<()>,
    ) -> Result<Value> {
        if active {
            (self.active)()?;
        }
        let folder = self.chat(request, true)?.unwrap();
        let mut comments = self.read_comments(&folder)?;
        let index = comments
            .iter()
            .position(|comment| {
                comment["id"] == request["id"] && !jsjson::truthy(comment.get("deletedAt"))
            })
            .ok_or_else(|| {
                Error::new(format!(
                    "No comment {} in this Chat. List them with artifact_comments.",
                    jsjson::property_key(request.get("id"))
                ))
            })?;
        self.comment_design(&folder, &comments[index], false, request.get("format"))?;
        edit(&mut comments[index], self.runtime.now_ms())?;
        let result = comments[index].clone();
        self.write_json(&folder, "comments", &json!(comments))?;
        Ok(result)
    }
    pub fn resolve_comment(&mut self, request: &Value) -> Result<Value> {
        self.change(request, true, |comment, at| {
            let note = request["note"]
                .as_str()
                .map(|note| slice(trim(note), 2000))
                .filter(|note| !note.is_empty())
                .ok_or_else(|| Error::new("Say how the comment was resolved."))?;
            comment["resolved"] = json!({"note":note,"at":at});
            reply(comment, json!({"from":"agent","text":note,"at":at}));
            Ok(())
        })
    }
    /// `from` is "agent" for an agent's tool call and "user" for a reply from a viewer.
    pub fn reply_comment(&mut self, request: &Value, from: &str) -> Result<Value> {
        self.change(request, true, |comment, at| {
            let text = comment_text(&request["text"]);
            if text.is_empty() {
                return Err(Error::new("A reply needs its text."));
            }
            reply(comment, json!({"from":from,"text":text,"at":at}));
            if from == "user" {
                comment.as_object_mut().unwrap().shift_remove("resolved");
            }
            Ok(())
        })
    }
    pub fn update_comment(&mut self, request: &Value) -> Result<Value> {
        self.change(request, false, |comment, at| {
            if request.get("text").is_some() {
                let text = comment_text(&request["text"]);
                if text.is_empty() {
                    return Err(Error::new("A comment needs its text."));
                }
                comment["text"] = json!(text);
                comment["editedAt"] = json!(at);
            }
            if request["resolved"] == json!(true) && !jsjson::truthy(comment.get("resolved")) {
                comment["resolved"] = json!({"note":"","at":at,"by":"user"});
            }
            if request["resolved"] == json!(false) {
                comment.as_object_mut().unwrap().shift_remove("resolved");
            }
            Ok(())
        })
    }
    pub fn delete_comment(&mut self, request: &Value) -> Result<Value> {
        let folder = self.chat(request, true)?.unwrap();
        let mut comments = self.read_comments(&folder)?;
        let comment = comments
            .iter_mut()
            .find(|comment| {
                comment["id"] == request["id"] && !jsjson::truthy(comment.get("deletedAt"))
            })
            .ok_or_else(|| {
                Error::new(format!(
                    "No comment {} in this Chat.",
                    jsjson::property_key(request.get("id"))
                ))
            })?;
        comment["deletedAt"] = json!(self.runtime.now_ms());
        comment["text"] = json!("");
        comment.as_object_mut().unwrap().shift_remove("replies");
        let id = comment["id"].clone();
        self.write_json(&folder, "comments", &json!(comments))?;
        Ok(json!({"id":id}))
    }
    pub(crate) fn forget_design(&self, folder: &Dir, id: &str) -> Result<()> {
        let comments = self.read_comments(folder)?;
        let count = comments.len();
        let kept = comments
            .into_iter()
            .filter(|comment| comment["design"]["id"].as_str() != Some(id))
            .collect::<Vec<_>>();
        if kept.len() != count {
            self.write_json(folder, "comments", &json!(kept))?;
        }
        Ok(())
    }
}
