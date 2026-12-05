//! Settings › Church (`ExperimentalSettings.tsx`): the beta switches, and the row that opens Angelo's page.

use rune::{El, col, row, text};

use super::rows::{Flag, flag, flags, group, page_title, setting, store_flag};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::settings::styles::Styled;
use crate::theme::Look;

pub const INTRO: &str = "Features still taking shape. They may change or go away.";

pub const ANGELO_HINT: &str = "One box pinned atop the sidebar. It sends any prompt to the right Project, model and account, runs it as a Chat and tracks it on a board.";
pub const FLOATING_INBOX_HINT: &str = "A thin bar attached to the screen edge. Drag its grip to show docking targets over a dimmed desktop. Drop left, right, or bottom; release elsewhere to return. The bottom bar is horizontal. Hover a dot to preview its Chat.";
pub const INBOX_ACTIVITY_HINT: &str =
    "Include working chats with a progress summary and finished updates. Off: only questions and permission requests.";
pub const WORKSPACE_TABS_HINT: &str = "Open a Worktree's or a Link's Chats and Subchats as tabs: in the top bar on a computer and an iPad, in the right panel on a phone. The sidebar keeps one row per Worktree or Link.";
pub const CANVAS_CHATS_HINT: &str = "A click on a Chat on the canvas opens it in a window beside its card, joined by a line, with its transcript, Stop and a reply field. Open as many as you like; each stays until you close it. A closed card shows the step it is on and answers its approval or question in place. Off: a click opens the full Chat.";
pub const REVIEW_AGENT_HINT: &str =
    "Review for me saves findings on this computer. High-severity findings go to an active Babysit Heartbeat for the PR.";

const FLOATING_INBOX: Flag = store_flag!("Floating inbox", FLOATING_INBOX_HINT, floating_inbox);
const INBOX_ACTIVITY: Flag = store_flag!("Show Chat activity", INBOX_ACTIVITY_HINT, inbox_activity);
const BETAS: [Flag; 3] = [
    store_flag!("Workspace tabs", WORKSPACE_TABS_HINT, workspace_tabs),
    store_flag!("Chats on the canvas", CANVAS_CHATS_HINT, canvas_chats),
    store_flag!("Review agent", REVIEW_AGENT_HINT, review_agent),
];

pub fn page(s: &State, look: Look) -> El {
    let t = look.t;
    let store = &s.settings.store;
    let angelo = &s.settings.pages.angelo;
    let state = angelo.loaded.then(|| text(if angelo.enabled() { "On" } else { "Off" }).quiet13(look));
    let open = row().gap(4.0).center_y().children(state).child(icons::glyph(&icons::ARROW_RIGHT_01, IconSize::S16, t.ink3));
    let mut rows = vec![
        setting(look, s, "Angelo", Some(ANGELO_HINT), open)
            .role("button")
            .focusable(true)
            .hover(t.hover)
            .no_window_drag()
            .on_press(|s: &mut State| s.settings_open_angelo()),
        flag(look, s, &FLOATING_INBOX),
    ];
    if store.floating_inbox {
        rows.push(row().w_full().ml(16.0).pl(16.0).border_sides([0.0, 0.0, 0.0, 1.0], t.line).child(flag(look, s, &INBOX_ACTIVITY)));
    }
    rows.extend(flags(look, s, &BETAS));
    col().w_full().child(page_title(look, "Church")).child(text(INTRO).body13(look).mt(4.0).w_full().wrap()).child(group(
        look,
        s,
        Some("Beta"),
        None,
        rows,
    ))
}
