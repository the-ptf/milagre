//! The fixture's answers to the Designs methods (`artifact:list`, `artifact:get`, `artifact:delete`, the comment
//! methods, `design-library:*`, `design-system:read`), kept in memory in the daemon's shapes. Every Chat starts with
//! the same three designs from `designs.json` (a plant-care app, Juniper) and the Chat's HTML page, so the canvas,
//! the transcript's cards and the Designs page read the same data a write changes.

use std::collections::BTreeMap;

use anyhow::anyhow;
use serde_json::{Map, Value, json};

use super::Handler;
use crate::data::fixture::NOW;

const MINUTE: i64 = 60_000;

#[derive(Clone, Debug)]
struct Design {
    id: String,
    title: String,
    group: Option<String>,
    versions: Vec<Value>,
}

impl Design {
    fn summary(&self) -> Value {
        let latest = self.versions.last().cloned().unwrap_or(Value::Null);
        let mut out = json!({
            "id": self.id,
            "version": self.versions.len(),
            "title": self.title,
            "format": "design",
            "versions": self.versions.len(),
            "width": latest["width"],
            "height": latest["height"],
        });
        if let Some(group) = &self.group {
            out["group"] = json!(group);
        }
        out
    }

    fn artifact(&self, version: Option<u64>) -> Option<Value> {
        let index = version.map_or(self.versions.len(), |v| v as usize);
        let document = self.versions.get(index.checked_sub(1)?)?.clone();
        let mut out = self.summary();
        out["version"] = json!(index);
        out["latest"] = json!(self.versions.len());
        out["width"] = document["width"].clone();
        out["height"] = document["height"].clone();
        out["html"] = json!("");
        out["document"] = document;
        Some(out)
    }
}

#[derive(Clone, Debug, Default)]
struct Chat {
    designs: Vec<Design>,
    comments: Vec<Value>,
}

#[derive(Debug, Default)]
pub struct Host {
    chats: BTreeMap<String, Chat>,
    pages: Vec<(String, String, Vec<Value>)>,
    library_ready: bool,
}

fn seed() -> Vec<Design> {
    let value: Value = serde_json::from_str(include_str!("designs.json")).unwrap_or(Value::Null);
    value["designs"]
        .as_array()
        .map(|list| {
            list.iter()
                .map(|d| Design {
                    id: d["id"].as_str().unwrap_or_default().into(),
                    title: d["title"].as_str().unwrap_or_default().into(),
                    group: d["group"].as_str().map(str::to_owned),
                    versions: d["versions"].as_array().cloned().unwrap_or_default(),
                })
                .collect()
        })
        .unwrap_or_default()
}

fn seed_comments() -> Vec<Value> {
    vec![
        json!({
            "id": "a1c3e5f7",
            "design": { "id": "onboarding-intro", "version": 3, "title": "Onboarding intro", "format": "design" },
            "x": 0.5, "y": 0.9, "nodeId": "start",
            "text": "Make the button full width, like the sign in screen.",
            "createdAt": NOW - 40 * MINUTE,
            "replies": [{ "from": "agent", "text": "Done in version 3: the button spans the screen.", "at": NOW - 31 * MINUTE }],
            "resolved": { "note": "Done in version 3.", "at": NOW - 31 * MINUTE },
        }),
        json!({
            "id": "b2d4f6a8",
            "design": { "id": "onboarding-intro", "version": 3, "title": "Onboarding intro", "format": "design" },
            "x": 0.42, "y": 0.6,
            "text": "Could the title sit closer to the picture?",
            "createdAt": NOW - 12 * MINUTE,
        }),
    ]
}

const HTML_PAGE: &str = "shell-timeout";

fn page_summary() -> Value {
    json!({ "id": HTML_PAGE, "version": 1, "title": "Shell timeout report", "format": "html", "versions": 1, "width": 1280, "height": 800 })
}

fn edit(version: u64, chat: Option<(&str, &str)>, agent: Option<&str>, minutes: i64) -> Value {
    let mut out = json!({ "version": version, "at": NOW - minutes * MINUTE });
    if let Some((id, title)) = chat {
        out["chatId"] = json!(id);
        out["chat"] = json!(title);
    }
    if let Some(agent) = agent {
        out["agent"] = json!(agent);
    }
    out
}

fn str_arg<'a>(args: &'a Value, key: &str) -> Option<&'a str> {
    request(args).get(key).and_then(Value::as_str)
}

fn request(args: &Value) -> &Value {
    args.get(0).unwrap_or(args)
}

impl Host {
    fn chat(&mut self, id: &str) -> &mut Chat {
        self.chats.entry(id.to_owned()).or_insert_with(|| Chat { designs: seed(), comments: seed_comments() })
    }

    fn library(&mut self) -> &mut Vec<(String, String, Vec<Value>)> {
        if !self.library_ready {
            self.library_ready = true;
            let designs = seed();
            let entry = |design: &Design, page: &str, edits: Vec<Value>, from: Option<&str>| {
                let mut out = design.summary();
                out["id"] = json!(format!("library:{}", design.id));
                if let Some(chat) = from {
                    out["from"] = json!({ "chatId": chat, "id": design.id });
                }
                out["page"] = json!(page);
                out["edits"] = json!(edits);
                out
            };
            let home = ("/fixture/juniper#4", "Onboarding flow");
            self.pages = vec![
                (
                    "iphone".into(),
                    "iPhone".into(),
                    vec![
                        entry(
                            &designs[0],
                            "iPhone",
                            vec![edit(1, Some(home), Some("Claude"), 180), edit(3, Some(home), Some("Claude"), 26)],
                            Some(home.0),
                        ),
                        entry(&designs[1], "iPhone", vec![edit(1, None, None, 60 * 26)], None),
                    ],
                ),
                (
                    "settings".into(),
                    "Settings".into(),
                    vec![entry(
                        &designs[2],
                        "Settings",
                        vec![edit(1, Some(("/fixture/juniper#7", "Reminder rules")), Some("Codex"), 300)],
                        Some("/fixture/juniper#7"),
                    )],
                ),
            ];
        }
        &mut self.pages
    }

    fn library_json(&mut self) -> Value {
        json!({ "pages": self.library().iter().map(|(id, name, designs)| json!({ "id": id, "name": name, "designs": designs })).collect::<Vec<_>>() })
    }

    fn comment_change(&mut self, args: &Value, change: impl FnOnce(&mut Map<String, Value>)) -> anyhow::Result<Value> {
        let chat = str_arg(args, "chatId").ok_or_else(|| anyhow!("Name the Chat."))?.to_owned();
        let id = str_arg(args, "id").ok_or_else(|| anyhow!("Name the comment."))?.to_owned();
        let comments = &mut self.chat(&chat).comments;
        let comment =
            comments.iter_mut().find(|c| c["id"] == id).and_then(Value::as_object_mut).ok_or_else(|| anyhow!("That comment is gone."))?;
        change(comment);
        Ok(Value::Array(comments.clone()))
    }

    fn library_update(&mut self, args: &Value) -> anyhow::Result<Value> {
        let id = str_arg(args, "id").ok_or_else(|| anyhow!("Name the design."))?.to_owned();
        let title = str_arg(args, "title").map(str::to_owned);
        let page = str_arg(args, "page").map(str::to_owned);
        let pages = self.library();
        let (from, index) = pages
            .iter()
            .enumerate()
            .find_map(|(p, (_, _, designs))| designs.iter().position(|d| d["id"] == id).map(|i| (p, i)))
            .ok_or_else(|| anyhow!("That design is not in the Project library."))?;
        let mut entry = pages[from].2.remove(index);
        if let Some(title) = title {
            entry["title"] = json!(title);
        }
        let to = match page {
            Some(name) => match pages.iter().position(|(_, n, _)| *n == name) {
                Some(p) => p,
                None => {
                    pages.push((name.to_lowercase().replace(' ', "-"), name.clone(), Vec::new()));
                    pages.len() - 1
                }
            },
            None => from,
        };
        entry["page"] = json!(pages[to].1);
        pages[to].2.push(entry.clone());
        pages.retain(|(_, _, designs)| !designs.is_empty());
        Ok(entry)
    }
}

impl Handler for Host {
    fn call(&mut self, _computer: &str, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        let answer = match method {
            "artifact:list" => {
                let chat = str_arg(args, "chatId")?.to_owned();
                let format = str_arg(args, "format").map(str::to_owned);
                let mut list: Vec<Value> = self.chat(&chat).designs.iter().map(Design::summary).collect();
                list.push(page_summary());
                if let Some(format) = format {
                    list.retain(|item| item["format"] == format.as_str());
                }
                Ok(Value::Array(list))
            }
            "artifact:get" => {
                let id = str_arg(args, "id").unwrap_or_default().to_owned();
                let version = request(args).get("version").and_then(Value::as_u64);
                if let Some(chat) = str_arg(args, "chatId").map(str::to_owned) {
                    if id == HTML_PAGE {
                        let mut page = page_summary();
                        page["latest"] = json!(1);
                        page["html"] = json!("<h1>Shell timeout report</h1>");
                        return Some(Ok(page));
                    }
                    self.chat(&chat)
                        .designs
                        .iter()
                        .find(|d| d.id == id)
                        .and_then(|d| d.artifact(version))
                        .ok_or_else(|| anyhow!("That design is gone."))
                } else {
                    let bare = id.strip_prefix("library:").unwrap_or(&id).to_owned();
                    let pages = self.library().clone();
                    seed()
                        .into_iter()
                        .find(|d| d.id == bare)
                        .and_then(|d| d.artifact(version))
                        .map(|mut a| {
                            a["id"] = json!(id);
                            if let Some(entry) = pages.iter().flat_map(|p| p.2.iter()).find(|e| e["id"] == id) {
                                a["title"] = entry["title"].clone();
                                a["edits"] = entry["edits"].clone();
                            }
                            a
                        })
                        .ok_or_else(|| anyhow!("That design is gone."))
                }
            }
            "artifact:delete" => {
                let id = str_arg(args, "id").unwrap_or_default().to_owned();
                match str_arg(args, "chatId").map(str::to_owned) {
                    Some(chat) => {
                        self.chat(&chat).designs.retain(|d| d.id != id);
                        Ok(json!({ "deleted": true }))
                    }
                    None => {
                        self.library().iter_mut().for_each(|p| p.2.retain(|d| d["id"] != id));
                        self.pages.retain(|p| !p.2.is_empty());
                        Ok(json!({ "deleted": true }))
                    }
                }
            }
            "artifact:comments" => {
                let chat = str_arg(args, "chatId")?.to_owned();
                Ok(Value::Array(self.chat(&chat).comments.clone()))
            }
            "artifact:add-comments" => {
                let chat = str_arg(args, "chatId")?.to_owned();
                let added = request(args).get("comments").and_then(Value::as_array).cloned().unwrap_or_default();
                let comments = &mut self.chat(&chat).comments;
                for mut comment in added {
                    if comments.iter().any(|c| c["id"] == comment["id"]) {
                        continue;
                    }
                    comment["createdAt"] = json!(NOW);
                    comments.push(comment);
                }
                Ok(Value::Array(comments.clone()))
            }
            "artifact:reply-comment" => {
                let text = str_arg(args, "text").unwrap_or_default().to_owned();
                self.comment_change(args, |c| {
                    let replies = c.entry("replies").or_insert_with(|| json!([]));
                    if let Some(list) = replies.as_array_mut() {
                        list.push(json!({ "from": "user", "text": text, "at": NOW }));
                    }
                })
            }
            "artifact:update-comment" => {
                let text = str_arg(args, "text").map(str::to_owned);
                let resolved = request(args).get("resolved").and_then(Value::as_bool);
                self.comment_change(args, |c| {
                    if let Some(text) = text {
                        c.insert("text".into(), json!(text));
                        c.insert("editedAt".into(), json!(NOW));
                    }
                    match resolved {
                        Some(true) => {
                            c.insert("resolved".into(), json!({ "note": "", "at": NOW, "by": "user" }));
                        }
                        Some(false) => {
                            c.remove("resolved");
                        }
                        None => {}
                    }
                })
            }
            "artifact:delete-comment" => self.comment_change(args, |c| {
                c.insert("text".into(), json!(""));
                c.insert("deletedAt".into(), json!(NOW));
            }),
            "design-library:list" => Ok(self.library_json()),
            "design-library:chats" => {
                let designs: Vec<Value> = seed().iter().map(Design::summary).collect();
                Ok(json!([
                    { "chatId": "/fixture/juniper#4", "title": "Onboarding flow", "archived": false, "designs": designs[..2] },
                    { "chatId": "/fixture/juniper#7", "title": "Reminder rules", "archived": false, "designs": designs[2..] },
                    { "chatId": "/fixture/juniper#2", "title": "First sketches", "archived": true, "designs": designs[..1] },
                ]))
            }
            "design-system:read" => Ok(json!({ "state": "none" })),
            "design-library:add" => {
                let chat = str_arg(args, "chatId").unwrap_or_default().to_owned();
                let id = str_arg(args, "designId").unwrap_or_default().to_owned();
                let page = str_arg(args, "page").unwrap_or("iPhone").to_owned();
                let Some(design) = self.chat(&chat).designs.iter().find(|d| d.id == id).cloned() else {
                    return Some(Err(anyhow!("That design is gone.")));
                };
                let mut entry = design.summary();
                entry["id"] = json!(format!("library:{id}"));
                entry["page"] = json!(page);
                entry["edits"] = json!([edit(design.versions.len() as u64, Some((&chat, "This Chat")), None, 0)]);
                entry["from"] = json!({ "chatId": chat, "id": id });
                let pages = self.library();
                match pages.iter_mut().find(|(_, name, _)| *name == page) {
                    Some(p) => p.2.push(entry.clone()),
                    None => pages.push((page.to_lowercase(), page.clone(), vec![entry.clone()])),
                }
                Ok(entry)
            }
            "design-library:update" => self.library_update(args),
            "design-library:rename-page" => {
                let page = str_arg(args, "page").unwrap_or_default().to_owned();
                let name = str_arg(args, "name").unwrap_or_default().trim().to_owned();
                if name.is_empty() {
                    return Some(Err(anyhow!("Name the page.")));
                }
                let pages = self.library();
                match pages.iter_mut().find(|(id, n, _)| *id == page || *n == page) {
                    Some(p) => {
                        p.1 = name.clone();
                        p.2.iter_mut().for_each(|d| d["page"] = json!(name));
                        Ok(json!({ "renamed": true }))
                    }
                    None => Err(anyhow!("That page is gone.")),
                }
            }
            _ => return None,
        };
        Some(answer)
    }
}
