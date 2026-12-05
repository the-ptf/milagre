//! The page's saved sort, filters and computer (`parsePullRequestPrefs`), under main's `localStorage` key
//! `milagre.pullRequests`, in `pull-requests.json` in this app's own state folder. A test window keeps them in
//! memory only; anything unknown or missing falls back to its default.

use std::path::{Path, PathBuf};

use serde_json::{Map, Value, json};

use crate::logic::prs::list::{CHAT, CHECKS, DRAFT, Filters, INVOLVEMENT, ListState, REVIEW, Sort, one_of};

pub const KEY: &str = "milagre.pullRequests";
pub const FILE_NAME: &str = "pull-requests.json";

/// The sort, the filters and the computer picked (`"all"` or a computer's id).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Prefs {
    pub sort: Sort,
    pub filters: Filters,
    pub computer: String,
}

impl Default for Prefs {
    fn default() -> Prefs {
        Prefs { sort: Sort::Updated, filters: Filters::default(), computer: "all".into() }
    }
}

pub fn file() -> Option<PathBuf> {
    if cfg!(test) {
        return None;
    }
    crate::platform::state_dir().map(|dir| dir.join(FILE_NAME))
}

fn text_or_none(value: &Value) -> Option<String> {
    value.as_str().filter(|text| !text.is_empty()).map(str::to_string)
}

/// Reads main's shape.
pub fn parse(saved: &Value) -> Prefs {
    let filters = &saved["filters"];
    Prefs {
        sort: saved["sort"].as_str().and_then(Sort::from_id).unwrap_or_default(),
        computer: text_or_none(&saved["computer"]).unwrap_or_else(|| "all".into()),
        filters: Filters {
            state: filters["state"].as_str().and_then(ListState::from_id).unwrap_or_default(),
            involvement: one_of(INVOLVEMENT, filters["involvement"].as_str()),
            author: text_or_none(&filters["author"]),
            label: text_or_none(&filters["label"]),
            draft: one_of(DRAFT, filters["draft"].as_str()),
            review: one_of(REVIEW, filters["review"].as_str()),
            checks: one_of(CHECKS, filters["checks"].as_str()),
            chat: one_of(CHAT, filters["chat"].as_str()),
            project: text_or_none(&filters["project"]),
        },
    }
}

/// Main's shape of `prefs`.
pub fn to_json(prefs: &Prefs) -> Value {
    let f = &prefs.filters;
    json!({
        "sort": prefs.sort.id(),
        "computer": prefs.computer,
        "filters": {
            "state": f.state.id(),
            "involvement": f.involvement,
            "author": f.author,
            "label": f.label,
            "draft": f.draft,
            "review": f.review,
            "checks": f.checks,
            "chat": f.chat,
            "project": f.project,
        },
    })
}

pub fn read(path: Option<&Path>) -> Prefs {
    let saved = path
        .and_then(|path| std::fs::read(path).ok())
        .and_then(|bytes| serde_json::from_slice::<Map<String, Value>>(&bytes).ok())
        .and_then(|mut map| map.remove(KEY))
        .unwrap_or_default();
    parse(&saved)
}

pub fn write(path: Option<&Path>, prefs: &Prefs) {
    let Some(path) = path else { return };
    if let Err(error) = crate::platform::write_json(path, &json!({ KEY: to_json(prefs) })) {
        eprintln!("pull request prefs: {error}");
    }
}
