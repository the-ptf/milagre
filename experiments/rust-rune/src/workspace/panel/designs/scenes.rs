//! Paradise's snapshot scenes on the fixture: the fixture host answers at once, so each scene reads the Chat's
//! designs, comments and library before the first frame.

use super::board::View;
use super::{Page, Tool};
use crate::app::State;
use crate::workspace::dock::PanelKind;

pub const INTRO: &str = "onboarding-intro";
pub const SIGN_IN: &str = "onboarding-sign-in";
pub const OPEN_COMMENT: &str = "b2d4f6a8";

/// The panel open on the fixture's Chat, everything read.
pub fn open(s: &mut State) {
    s.designs.chat = (*s.open).clone();
    s.designs_load();
    s.designs_fetch();
    if !s.dock.is_open(PanelKind::Artifacts) {
        s.toggle_dock(PanelKind::Artifacts);
    }
}

pub fn canvas(s: &mut State) {
    open(s);
}

/// The pointer on the first design: its controls over its top edge.
pub fn hover(s: &mut State) {
    open(s);
    s.designs.hover = Some(INTRO.into());
}

/// Comment mode with a sent comment's card open.
pub fn comment(s: &mut State) {
    open(s);
    s.designs_tool(Tool::Comment);
    s.designs_open_pin(OPEN_COMMENT);
}

/// A new pin with its comment half written.
pub fn draft(s: &mut State) {
    open(s);
    s.designs_tool(Tool::Comment);
    let design = s.designs.designs().into_iter().find(|d| d.id == SIGN_IN);
    if let Some(design) = design {
        s.designs_pin(&design, 0.5, 0.42, None);
        s.designs.draft_text = rune::TextEdit::new("Make the password rule visible before typing");
    }
}

/// Delete asking to confirm.
pub fn delete(s: &mut State) {
    hover(s);
    s.designs.deleting = Some((INTRO.into(), false));
}

/// One option chosen: the other in its row steps back.
pub fn chosen(s: &mut State) {
    open(s);
    s.designs.chosen = Some((SIGN_IN.into(), 1));
}

/// Version 3 replaying in from version 2 under the agent's cursor, halfway.
pub fn replay(s: &mut State) {
    open(s);
    s.designs_version(INTRO, Some(2));
    s.designs_fetch();
    let before = s.designs.docs.get(&(INTRO.to_owned(), 2)).and_then(|d| d.as_ref().ok()).map(|d| d.json.clone());
    s.designs_version(INTRO, None);
    if let Some(before) = before {
        s.designs_replay(INTRO.into(), 3, before);
    }
    if let Some(replay) = &mut s.designs.replay {
        replay.start = -0.6;
    }
    s.designs.view = Some(View { x: 40.0, y: 60.0, scale: 0.6 });
}

/// No design yet: the agent is designing.
pub fn empty(s: &mut State) {
    open(s);
    s.designs.list = Some(Ok(Vec::new()));
}

/// Zoomed to 100% on the first design.
pub fn zoomed(s: &mut State) {
    open(s);
    s.designs.view = Some(View { x: 24.0, y: 48.0, scale: 1.0 });
    s.designs.active = Some(INTRO.into());
}

/// Over the Chat, every design fitted.
pub fn expanded(s: &mut State) {
    open(s);
    s.designs.expanded = true;
}

/// A page of the Project library.
pub fn library(s: &mut State) {
    open(s);
    let page = s.designs.library.first().map(|p| p.id.clone());
    if let Some(page) = page {
        s.designs_page(Page::Library(page));
        s.designs_fetch();
    }
    s.designs.hover = Some(format!("library:{INTRO}"));
}

/// The page menu open.
pub fn page_menu(s: &mut State) {
    open(s);
    s.surfaces.open("designs/page-menu");
}

/// The Designs page at its Design system: none yet.
pub fn page_system(s: &mut State) {
    s.designs.chat = (*s.open).clone();
    s.designs_load();
    s.designs_fetch();
    super::page::open(s);
}

/// The Designs page at a design system with its decisions.
pub fn page_decisions(s: &mut State) {
    page_system(s);
    let at = crate::data::fixture::NOW;
    let history = serde_json::json!([
        { "version": 3, "savedAt": at - 2 * 3_600_000, "decision": { "summary": "Primary buttons use a 12 px radius", "reason": "Matches the cards" } },
        { "version": 2, "savedAt": at - 26 * 3_600_000, "decision": { "summary": "Leaf green is the accent" } },
        { "version": 1, "savedAt": at - 3 * 86_400_000, "decision": null }
    ]);
    let kit = serde_json::json!({ "title": "Juniper", "version": 3 });
    s.designs.home.system = Some(Ok(serde_json::json!({ "state": "ready", "kit": kit, "history": history, "boards": [1, 2, 3] })));
}

/// The Designs page at All designs: every library page on one board.
pub fn page_library(s: &mut State) {
    page_system(s);
    s.designs_home_show(super::page::Section::Library, Some(Page::LibraryAll), None);
}

/// The Designs page at Chats: each Chat's designs, those already in the library marked.
pub fn page_chats(s: &mut State) {
    page_system(s);
    s.designs_home_show(super::page::Section::Chats, None, None);
}
