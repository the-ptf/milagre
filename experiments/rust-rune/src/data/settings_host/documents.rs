//! The fixture's Documents (`chat-documents:list`, `:attach`, `:detach`, `:set-note`), kept per Chat key or Named
//! Link (`milagre-link:<id>`): a Notion connector that is connected, titles read off the URL, and the host's own
//! refusals for a link that isn't Notion's, a Document that isn't attached and a 21st Document.

use std::collections::HashMap;

use anyhow::anyhow;
use serde_json::{Value, json};

use super::Handler;
use crate::logic::documents::{MAX_DOCUMENTS, MAX_NOTE, notion_document_url};

const LINK_PREFIX: &str = "milagre-link:";

#[derive(Debug, Default)]
pub struct Host {
    kept: HashMap<String, Vec<Value>>,
}

fn key_of(request: &Value) -> anyhow::Result<String> {
    if let Some(link) = request.get("linkId").and_then(Value::as_str) {
        return Ok(format!("{LINK_PREFIX}{link}"));
    }
    match request.get("chatId").and_then(Value::as_str) {
        Some(chat) if !chat.is_empty() => Ok(chat.to_owned()),
        _ => Err(anyhow!("An existing Chat is required.")),
    }
}

/// A page's title off its URL: the last path segment without Notion's trailing id, spaced.
fn title_of(url: &str) -> String {
    let slug = url.rsplit('/').next().unwrap_or(url);
    let words = match slug.rsplit_once('-') {
        Some((words, id)) if id.len() >= 8 && id.chars().all(|c| c.is_ascii_hexdigit()) => words,
        _ => slug,
    };
    words.replace('-', " ")
}

impl Host {
    fn documents(&self, key: &str) -> Vec<Value> {
        self.kept.get(key).cloned().unwrap_or_default()
    }

    fn listing(&self, request: &Value) -> anyhow::Result<Value> {
        let key = key_of(request)?;
        let scope = key.split('#').next().unwrap_or_default();
        let inherited = if scope.starts_with(LINK_PREFIX) && scope != key { self.documents(scope) } else { Vec::new() };
        Ok(json!({
            "chatId": request.get("chatId"),
            "linkId": request.get("linkId"),
            "documents": self.documents(&key),
            "inherited": inherited,
            "connectors": [{ "id": "notion", "name": "Notion", "state": "connected" }],
            "limit": MAX_DOCUMENTS,
        }))
    }

    fn attach(&mut self, request: &Value) -> anyhow::Result<Value> {
        let key = key_of(request)?;
        let url = notion_document_url(request["url"].as_str().unwrap_or_default())
            .ok_or_else(|| anyhow!("Only Notion pages and databases can be attached for now. Use a notion.so or notion.site URL."))?;
        let note = request.get("note").and_then(Value::as_str).map(|note| note.trim().chars().take(MAX_NOTE).collect::<String>());
        let documents = self.kept.entry(key).or_default();
        match documents.iter_mut().find(|document| document["url"] == url) {
            Some(existing) => {
                if let Some(note) = note {
                    if note.is_empty() {
                        existing.as_object_mut().map(|map| map.remove("note"));
                    } else {
                        existing["note"] = json!(note);
                    }
                }
            }
            None => {
                if documents.len() >= MAX_DOCUMENTS {
                    let own = if request.get("linkId").is_some() { "Named Link" } else { "Chat" };
                    return Err(anyhow!("A {own} holds at most {MAX_DOCUMENTS} Documents. Detach one first."));
                }
                let mut document = json!({ "connectorId": "notion", "url": url, "title": title_of(&url), "access": true });
                if let Some(note) = note.filter(|note| !note.is_empty()) {
                    document["note"] = json!(note);
                }
                documents.push(document);
            }
        }
        self.listing(request)
    }

    fn detach(&mut self, request: &Value) -> anyhow::Result<Value> {
        let key = key_of(request)?;
        let raw = request["url"].as_str().unwrap_or_default();
        let url = notion_document_url(raw).unwrap_or_else(|| raw.to_owned());
        let documents = self.kept.entry(key).or_default();
        let Some(at) = documents.iter().position(|document| document["url"] == url) else {
            return Err(anyhow!("That Document isn't attached."));
        };
        documents.remove(at);
        self.listing(request)
    }
}

impl Handler for Host {
    fn call(&mut self, _computer: &str, method: &str, args: &Value) -> Option<anyhow::Result<Value>> {
        let request = args.get(0).cloned().unwrap_or(Value::Null);
        Some(match method {
            "chat-documents:list" => self.listing(&request),
            "chat-documents:attach" => self.attach(&request),
            "chat-documents:detach" => self.detach(&request),
            "chat-documents:set-note" => {
                let mut request = request;
                if request.get("note").and_then(Value::as_str).is_none() {
                    request["note"] = json!("");
                }
                self.attach(&request)
            }
            _ => return None,
        })
    }
}
