//! Notion Documents on a Chat or a Named Link, after `packages/shared/src/chat-documents.mjs` and
//! `apps/desktop/app/src/lib/documents.ts`: the URL rules, the counts, the warnings and what blocks an attach.

use serde_json::Value;

pub const MAX_DOCUMENTS: usize = 20;
pub const MAX_NOTE: usize = 500;

/// One attached page or database.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Document {
    pub connector_id: String,
    pub url: String,
    pub title: String,
    pub note: Option<String>,
    /// `false` when the connector can't open it.
    pub access: Option<bool>,
}

/// A connector that can read Notion pages.
#[derive(Clone, Debug, PartialEq)]
pub struct Connector {
    pub id: String,
    pub name: String,
}

/// `ChatDocumentsListing`: the Chat's own Documents, the Named Link's, and the connectors.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Listing {
    pub documents: Vec<Document>,
    pub inherited: Vec<Document>,
    pub connectors: Vec<Connector>,
}

/// Why a Document shows a warning.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Warning {
    NoConnector,
    NoAccess,
}

impl Warning {
    pub fn text(self) -> &'static str {
        match self {
            Warning::NoConnector => "No Notion connector is connected, so the agent can't open it.",
            Warning::NoAccess => "Notion didn't give access to this page. Share it with the connector.",
        }
    }
}

impl Document {
    fn decode(raw: &Value) -> Option<Document> {
        let text = |name: &str| raw.get(name).and_then(Value::as_str).map(str::to_owned);
        Some(Document {
            connector_id: text("connectorId").unwrap_or_default(),
            url: text("url")?,
            title: text("title").unwrap_or_default(),
            note: text("note").filter(|note| !note.is_empty()),
            access: raw.get("access").and_then(Value::as_bool),
        })
    }

    /// `documentLabel`.
    pub fn label(&self) -> &str {
        if self.title.is_empty() { &self.url } else { &self.title }
    }
}

impl Listing {
    pub fn decode(raw: &Value) -> Listing {
        let list = |name: &str| -> Vec<Document> {
            raw.get(name).and_then(Value::as_array).map(|all| all.iter().filter_map(Document::decode).collect()).unwrap_or_default()
        };
        Listing {
            documents: list("documents"),
            inherited: list("inherited"),
            connectors: raw
                .get("connectors")
                .and_then(Value::as_array)
                .map(|all| {
                    all.iter()
                        .filter_map(|connector| {
                            let id = connector.get("id")?.as_str()?.to_owned();
                            let name = connector.get("name").and_then(Value::as_str).unwrap_or(&id).to_owned();
                            Some(Connector { id, name })
                        })
                        .collect()
                })
                .unwrap_or_default(),
        }
    }

    /// `documentsCount`: the Chat's and the Named Link's Documents once per URL.
    pub fn count(&self) -> usize {
        let mut urls: Vec<&str> = self.documents.iter().chain(&self.inherited).map(|document| document.url.as_str()).collect();
        urls.sort_unstable();
        urls.dedup();
        urls.len()
    }

    /// `documentWarning`: a missing connector outranks a page the connector can't open.
    pub fn warning(&self, document: &Document) -> Option<Warning> {
        if self.connectors.is_empty() {
            return Some(Warning::NoConnector);
        }
        (document.access == Some(false)).then_some(Warning::NoAccess)
    }

    /// `attachBlocker`: why `url` can't be attached, `None` for an update of a Document already attached.
    pub fn attach_blocker(&self, url: &str) -> Option<String> {
        let Some(canonical) = notion_document_url(url) else {
            return Some("Paste a notion.so or notion.site page or database URL.".into());
        };
        if self.documents.iter().any(|document| document.url == canonical) {
            return None;
        }
        if self.documents.len() >= MAX_DOCUMENTS {
            return Some(format!("A {MAX_DOCUMENTS}-Document limit applies. Remove one first."));
        }
        if self.connectors.is_empty() {
            return Some("Connect Notion first in Settings › Connectors.".into());
        }
        None
    }
}

fn notion_host(host: &str) -> bool {
    let host = host.to_ascii_lowercase();
    if host == "notion.so" || host == "www.notion.so" {
        return true;
    }
    host.strip_suffix(".notion.site").is_some_and(|name| !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
}

/// `notionDocumentUrl`: the canonical Notion URL (https, no query or fragment) of a pasted link, `None` when it isn't a
/// Notion page or database.
pub fn notion_document_url(value: &str) -> Option<String> {
    let value = value.trim();
    let rest = value.get(..8).filter(|scheme| scheme.eq_ignore_ascii_case("https://")).map(|_| &value[8..])?;
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let (authority, tail) = rest.split_at(end);
    let host = authority.rsplit('@').next().unwrap_or(authority);
    let host = host.split(':').next().unwrap_or(host);
    if !notion_host(host) {
        return None;
    }
    let path = tail.split(['?', '#']).next().unwrap_or_default();
    if path.len() < 2 {
        return None;
    }
    let host = host.to_ascii_lowercase();
    let host = host.strip_prefix("www.").unwrap_or(&host);
    Some(format!("https://{host}{}", path.trim_end_matches('/')))
}

/// `notionUrlIn`: the first Notion page or database URL inside a text.
pub fn notion_url_in(text: &str) -> Option<String> {
    text.split_whitespace().find_map(notion_document_url)
}

/// `DocumentsDivider`'s line.
pub fn divider_text(change: &str, title: &str, url: &str) -> String {
    let verb = match change {
        "updated" => "updated",
        "detached" => "detached",
        _ => "attached",
    };
    format!("Document {verb}: {}", if title.is_empty() { url } else { title })
}

#[cfg(test)]
mod tests;
