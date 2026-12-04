//! Settings › Church (`ExperimentalSettings.tsx`): the beta switches, and the row that opens Angelo's page.

use rune::{El, col, row, text};

use super::rows::{check, group, page_title, setting};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::typography::{REGULAR, TEXT_13, weight};

pub const INTRO: &str = "Features still taking shape. They may change or go away.";

pub const ANGELO_HINT: &str = "One box pinned atop the sidebar. It sends any prompt to the right Project, model and account, runs it as a Chat and tracks it on a board.";
pub const FLOATING_INBOX_HINT: &str = "A thin bar attached to the screen edge. Drag its grip to show docking targets over a dimmed desktop. Drop left, right, or bottom; release elsewhere to return. The bottom bar is horizontal. Hover a dot to preview its Chat.";
pub const INBOX_ACTIVITY_HINT: &str =
    "Include working chats with a progress summary and finished updates. Off: only questions and permission requests.";
pub const WORKSPACE_TABS_HINT: &str = "Open a Worktree's or a Link's Chats and Subchats as tabs: in the top bar on a computer and an iPad, in the right panel on a phone. The sidebar keeps one row per Worktree or Link.";
pub const CANVAS_CHATS_HINT: &str = "A click on a Chat on the canvas opens it in a window beside its card, joined by a line, with its transcript, Stop and a reply field. Open as many as you like; each stays until you close it. A closed card shows the step it is on and answers its approval or question in place. Off: a click opens the full Chat.";
pub const REVIEW_AGENT_HINT: &str =
    "Review for me saves findings on this computer. High-severity findings go to an active Babysit Heartbeat for the PR.";

fn angelo_page(look: Look) -> El {
    let t = look.t;
    col()
        .w_full()
        .child(
            row()
                .key("settings/church-back")
                .role("button")
                .label("Church")
                .focusable(true)
                .gap(4.0)
                .center_y()
                .mb(8.0)
                .child(icons::glyph(&icons::ARROW_LEFT_01, IconSize::S16, t.ink3))
                .child(text("Church").font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2))
                .on_press(|s: &mut State| s.settings.angelo = false),
        )
        .child(page_title(look, "Angelo"))
        .child(super::rows::note(look, "Angelo's settings are not in this window yet.").mt(8.0))
}

pub fn page(s: &State, look: Look) -> El {
    if s.settings.angelo {
        return angelo_page(look);
    }
    let t = look.t;
    let store = &s.settings.store;
    let open = row().gap(4.0).center_y().child(icons::glyph(&icons::ARROW_RIGHT_01, IconSize::S16, t.ink3));
    let mut rows = vec![
        setting(look, s, "Angelo", Some(ANGELO_HINT), open)
            .role("button")
            .focusable(true)
            .hover(t.hover)
            .no_window_drag()
            .on_press(|s: &mut State| s.settings.angelo = true),
        check(look, s, "Floating inbox", Some(FLOATING_INBOX_HINT), store.floating_inbox, |s, on| {
            s.settings_change(|store| store.floating_inbox = on)
        }),
    ];
    if store.floating_inbox {
        rows.push(row().w_full().ml(16.0).pl(16.0).border_sides([0.0, 0.0, 0.0, 1.0], t.line).child(check(
            look,
            s,
            "Show Chat activity",
            Some(INBOX_ACTIVITY_HINT),
            store.inbox_activity,
            |s, on| s.settings_change(|store| store.inbox_activity = on),
        )));
    }
    rows.push(check(look, s, "Workspace tabs", Some(WORKSPACE_TABS_HINT), store.workspace_tabs, |s, on| {
        s.settings_change(|store| store.workspace_tabs = on)
    }));
    rows.push(check(look, s, "Chats on the canvas", Some(CANVAS_CHATS_HINT), store.canvas_chats, |s, on| {
        s.settings_change(|store| store.canvas_chats = on)
    }));
    rows.push(check(look, s, "Review agent", Some(REVIEW_AGENT_HINT), store.review_agent, |s, on| {
        s.settings_change(|store| store.review_agent = on)
    }));
    col()
        .w_full()
        .child(page_title(look, "Church"))
        .child(text(INTRO).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink2).mt(4.0).w_full().wrap())
        .child(group(look, s, Some("Beta"), None, rows))
}
