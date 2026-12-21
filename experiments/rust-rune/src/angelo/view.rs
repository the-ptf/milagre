//! Angelo's page (`OrchestratorPage`): "Angelo is off." while it is off, else the header ([`super::header`]) over the
//! view its tabs pick: the thread with the box under it (or the mascot, "What should we work on?", the box and the
//! suggestions while the thread is empty) with the task side panel ([`super::side`]) beside it, the board
//! ([`super::board`]), or the Routines whose Runs become Angelo tasks.

use rune::{El, Tx, col, el, row, text};

use super::{SUGGESTIONS, View, composer::composer, thread::thread};
use crate::app::State;
use crate::routines::list::{empty_state, inline_error};
use crate::settings::angelo::look::mascot;
use crate::theme::Look;
use crate::theme::typography::TEXT_22;
use crate::ui::chip::{Chip, ChipKind};
use crate::ui::overlay::Layer;

pub(super) const COLUMN: f32 = 680.0;

fn empty(s: &State, look: Look) -> El {
    let t = look.t;
    let snapshot = &s.angelo.snapshot;
    let mut suggestions = row().key("angelo/suggestions").gap(6.0).justify_center();
    for (i, suggestion) in SUGGESTIONS.iter().enumerate() {
        suggestions = suggestions.child(
            Chip::new(format!("angelo/suggestion/{i}"), *suggestion)
                .kind(ChipKind::Filter)
                .on_press(move |s: &mut State, _: &mut Tx| s.angelo_send(suggestion))
                .build(look),
        );
    }
    col()
        .key("angelo/empty")
        .grow(1.0)
        .w_full()
        .px(32.0)
        .pb(96.0)
        .gap(16.0)
        .center()
        .child(mascot(look, 72.0, &snapshot.color))
        .child(text("What should we work on?").font(look.ui(TEXT_22)).color(t.ink).role("heading").level(2))
        .child(el().w_full().max_w(COLUMN).child(composer(s, look, true)))
        .child(suggestions)
}

/// The page, in place of the Chat, with a task's Chat beside it while one is open.
pub fn view(s: &State, look: Look, layer: &mut Layer) -> El {
    let page = page(s, look, layer);
    match s.angelo.pane.clone().filter(|_| s.angelo.snapshot.enabled) {
        Some(key) => row()
            .key("angelo/split")
            .w_full()
            .h_full()
            .children((!super::pane::alone(s)).then(|| page.grow(1.0).w(0.0).min_w(0.0)))
            .child(super::pane::view(s, look, layer, &key)),
        None => page,
    }
}

fn page(s: &State, look: Look, layer: &mut Layer) -> El {
    let snapshot = &s.angelo.snapshot;
    let page = col().key("angelo").role("region").label(snapshot.name.clone()).w_full().h_full();
    if !snapshot.enabled {
        return page.center().child(empty_state(
            look,
            "angelo/off",
            None,
            "Angelo is off.",
            Some("Turn it on in Settings › Church › Angelo. Your tasks stay where they were."),
        ));
    }
    if !snapshot.tour_done {
        return page.child(super::tour::view(s, look));
    }
    let conversation = col()
        .key("angelo/conversation")
        .grow(1.0)
        .min_w(0.0)
        .h_full()
        .on_drop_files(|s: &mut State, paths, _| {
            s.angelo.drop_over = false;
            s.angelo_attach(paths)
        })
        .on_drop_hover_within(|s: &mut State, over, _| s.angelo.drop_over = over)
        .children(crate::ui::drop_zone::overlay(look, "angelo/drop", s.angelo.drop_over && !s.angelo.sending))
        .children(
            s.angelo
                .error
                .as_deref()
                .map(|error| row().w_full().justify_center().child(inline_error(look, "angelo/error", error).max_w(COLUMN).px(24.0))),
        );
    let conversation = if snapshot.messages.is_empty() {
        conversation.child(empty(s, look))
    } else {
        conversation.child(thread(s, look, layer)).child(
            row()
                .key("angelo/dock")
                .w_full()
                .px(32.0)
                .pb(16.0)
                .justify_center()
                .child(el().w_full().max_w(COLUMN).child(composer(s, look, false))),
        )
    };
    let page = page.child(super::header::view(s, look, layer));
    match s.angelo.shown_view() {
        View::Today => return page.child(super::today::view(s, look, layer)),
        View::Board => return page.child(super::board::view(s, look, layer)),
        View::Routines => {
            return page.child(col().key("angelo/routines").w_full().grow(1.0).min_h(0.0).child(crate::routines::view(s, look, layer)));
        }
        View::Chat => {}
    }
    let body = row().key("angelo/body").w_full().grow(1.0).min_h(0.0).child(conversation);
    let body = if s.angelo.side.shown && s.angelo.pane.is_none() { body.child(super::side::panel(s, look)) } else { body };
    page.child(body)
}
