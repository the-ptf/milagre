//! The editors "Open files in" lists (`useEditors` in `lib/editors.ts`), found by
//! [`crate::platform::openers::detect_editors`].

use crate::platform::openers::{SearchPaths, detect_editors};

/// An installed editor: the id `editorId` saves and the name the select shows.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Editor {
    pub id: String,
    pub name: String,
}

/// This computer's editors.
pub fn installed() -> Vec<Editor> {
    detect_editors(&SearchPaths::system()).into_iter().map(|e| Editor { id: e.id.into(), name: e.name.into() }).collect()
}

/// The editor `editor_id` names, else the first (`pickEditor`).
pub fn pick<'a>(editors: &'a [Editor], editor_id: &str) -> Option<&'a Editor> {
    editors.iter().find(|e| e.id == editor_id).or_else(|| editors.first())
}
