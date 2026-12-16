//! The toolbar's comment controls (`CommentControls`): Send with the drafts' count, and the Comment toggle with its
//! menu of options.

use rune::{El, row, text};
use rune_kit::MenuItem;

use super::{send_label, toggle_label};
use crate::app::State;
use crate::icons;
use crate::platform::webview;
use crate::theme::Look;
use crate::theme::metrics::{CONTROL_XS, RADIUS_CONTROL};
use crate::theme::typography::{MEDIUM, TEXT_11, TEXT_12, weight};
use crate::ui::button::{IconButton, Toggle};
use crate::ui::overlay::menu::context_menu;
use crate::ui::overlay::{Access, Layer, Spot};
use crate::workspace::panel::browser::model::BrowserTab;

const OPTIONS: &str = "browser/comment-options";

/// What the toolbar shows for comments: Send while there are drafts, then the Comment toggle.
pub fn controls(s: &State, look: Look, tab: &BrowserTab, layer: &mut Layer) -> Vec<El> {
    let chat = (*s.open).clone().map(|key| s.browser.comments.store.chat(&key)).unwrap_or_default();
    let live = webview::live() && tab.live();
    let written = chat.pending.iter().filter(|pin| !pin.text.trim().is_empty()).count();
    let mut out = Vec::new();
    if written > 0 {
        out.push(send(s, look, written));
    }
    let label = toggle_label(chat.commenting);
    let toggle = IconButton::new("browser/comment", &icons::COMMENT_ADD_01, label)
        .tooltip(format!("{label}. Right-click or hold for comment options"))
        .toggle(if chat.commenting { Toggle::Armed } else { Toggle::Off })
        .disabled(!live)
        .on_press(|s: &mut State, _| s.comments_toggle())
        .build(look);
    let access: Access<State> = |s: &mut State| &mut s.surfaces;
    let shown = chat.show_resolved;
    let rows = move |menu: rune_kit::Menu| {
        menu.item(MenuItem::new("Show resolved comments").checked(shown).on_select_tx(move |s: &mut State, _: &mut rune::Tx| {
            access(s).close();
            s.comments_show_resolved(!shown);
        }))
    };
    let spot = Spot { key: OPTIONS, label: "Comment options", open: s.surfaces.is_open(OPTIONS) };
    out.push(context_menu(look, spot, s.surfaces.point(OPTIONS), toggle, rows, access, layer));
    out
}

fn send(s: &State, look: Look, total: usize) -> El {
    let comments = &s.browser.comments;
    send_button(look, "browser/send-comments", total, comments.failed, comments.sending).on_press(|s: &mut State| s.comments_send())
}

/// `SendCommentsButton`: Send with the drafts' count, red and Retry send after a failure.
pub fn send_button(look: Look, key: &str, total: usize, failed: bool, busy: bool) -> El {
    let t = look.t;
    let (fill, ink) = if failed { (t.red_ink, t.on_red) } else { (t.ink, t.on_ink) };
    let count = total.min(crate::logic::page_comments::SEND_AT_ONCE);
    let pill = if total > count { format!("{count} of {total}") } else { count.to_string() };
    let label = if failed { "Retry send" } else { "Send" };
    row()
        .key(key.to_owned())
        .role("button")
        .label(label)
        .help(send_label(failed, total))
        .h(CONTROL_XS)
        .pl(8.0)
        .pr(6.0)
        .gap(6.0)
        .center()
        .radius(RADIUS_CONTROL)
        .fill(fill)
        .hover_fill(fill.alpha(fill.a * 0.9))
        .no_window_drag()
        .child(text(label).font(look.ui(weight(TEXT_12, MEDIUM))).color(ink).nowrap())
        .child(row().px(6.0).radius(10.0).fill(ink.alpha(0.2)).child(text(pill).font(look.ui(weight(TEXT_11, MEDIUM))).color(ink).nowrap()))
        .disabled(busy)
}
