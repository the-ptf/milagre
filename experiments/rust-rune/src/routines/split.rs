//! A Run Chat beside its Routine (V-04, `useChatPaneFrame` and `RunChatHeader.tsx`): the page narrows to a 420 wide
//! column and the Chat sits in a card next to it, under a header naming the Run.

use rune::{El, col, el, row, text};

use crate::app::State;
use crate::icons;
use crate::logic::routines::words::run_chat_meta;
use crate::theme::Look;
use crate::theme::metrics::RADIUS_WINDOW;
use crate::theme::typography::{REGULAR, SEMIBOLD, TEXT_12, TEXT_15, weight};
use crate::ui::button::IconButton;
use crate::ui::overlay::Layer;

/// The page's column beside the Chat.
pub const PAGE_WIDTH: f32 = 420.0;

/// `RunChatHeader`: the Chat's title, when the Run ran and how it went, and Close.
pub fn header(s: &State, look: Look, key: &str) -> El {
    let t = look.t;
    let title = super::chat_title(s, key).unwrap_or_else(|| s.model.chat.title.to_string());
    let run = s.routines.all().into_iter().flat_map(|routine| routine.runs.iter()).find(|run| run.chat_id.as_deref() == Some(key));
    let meta = run.map(|run| run_chat_meta(run, None, s.routines.zone())).unwrap_or_default();
    row()
        .key("routines/run-chat-header")
        .w_full()
        .gap(12.0)
        .center_y()
        .py(8.0)
        .pr(8.0)
        .pl(16.0)
        .child(
            col()
                .gap(2.0)
                .grow(1.0)
                .min_w(0.0)
                .child(text(title).font(look.ui(weight(TEXT_15, SEMIBOLD))).color(t.ink).truncate().role("heading").level(2))
                .child(text(meta).key("routines/run-chat-meta").font(look.ui(weight(TEXT_12, REGULAR))).color(t.ink3).truncate()),
        )
        .child(
            IconButton::new("routines/run-chat-close", &icons::CANCEL_01, "Close")
                .tooltip("Close")
                .on_press(|s: &mut State, _| s.close_run_chat())
                .build(look),
        )
}

pub fn view(s: &State, look: Look, layer: &mut Layer) -> El {
    let t = look.t;
    let key = s.routines.run_chat.clone().unwrap_or_default();
    let page = col().key("routines/split-page").w(PAGE_WIDTH).h_full().min_h(0.0).child(super::content(s, look, layer, true));
    let pane = col()
        .key("routines/run-chat")
        .grow(1.0)
        .min_w(0.0)
        .h_full()
        .radius(RADIUS_WINDOW)
        .border(1.0, t.line)
        .fill(t.surface)
        .clip_rounded(RADIUS_WINDOW)
        .child(header(s, look, &key))
        .child(el().h(1.0).w_full().fill(t.line))
        .child(crate::workspace::chat::card(s, look, layer));
    row().key("routines/split").w_full().h_full().gap(12.0).pb(12.0).child(page).child(pane)
}
