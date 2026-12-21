//! Settings › Church (`ExperimentalSettings.tsx`): the beta switches, and the row that opens Angelo's page.

use rune::{El, col, row, text};

use super::rows::{Flag, flag, group, page_title, setting, store_flag};
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::settings::styles::Styled;
use crate::theme::Look;

pub const INTRO: &str = "Features still taking shape. They may change or go away.";

pub const ANGELO_HINT: &str = "One box pinned atop the sidebar. It sends any prompt to the right Project, model and account, runs it as a Chat and tracks it on a board.";
pub const REVIEW_AGENT_HINT: &str =
    "Review for me saves findings on this computer. High-severity findings go to an active Babysit Heartbeat for the PR.";

const REVIEW_AGENT: Flag = store_flag!("Review agent", REVIEW_AGENT_HINT, review_agent);

pub fn page(s: &State, look: Look) -> El {
    let t = look.t;
    let angelo = &s.settings.pages.angelo;
    let state = angelo.loaded.then(|| text(if angelo.enabled() { "On" } else { "Off" }).quiet13(look));
    let open = row().gap(4.0).center_y().children(state).child(icons::glyph(&icons::ARROW_RIGHT_01, IconSize::S16, t.ink3));
    let rows = vec![
        setting(look, s, "Angelo", Some(ANGELO_HINT), open)
            .role("button")
            .focusable(true)
            .hover(t.hover)
            .no_window_drag()
            .on_press(|s: &mut State| s.settings_open_angelo()),
        flag(look, s, &REVIEW_AGENT),
        super::fleet::switch(look, s),
    ];
    col().w_full().child(page_title(look, "Church")).child(text(INTRO).body13(look).mt(4.0).w_full().wrap()).child(group(
        look,
        s,
        Some("Beta"),
        None,
        rows,
    ))
}
