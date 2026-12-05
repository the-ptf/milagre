//! Angelo's page (`OrchestratorPage`): "Angelo is off." while it is off, else the header ([`super::header`]) over the
//! view its tabs pick: the thread with the box under it (or the mascot, "What should we work on?", the box and the
//! suggestions while the thread is empty) with the task side panel ([`super::side`]) beside it, the board
//! ([`super::board`]), or the Routines whose Runs become Angelo tasks.

use rune::{El, Tx, col, el, row, text};

use super::{INPUT, Message, SUGGESTIONS, View};
use crate::app::State;
use crate::routines::list::{empty_state, inline_error, page_scroll};
use crate::settings::angelo::look::mascot;
use crate::theme::Look;
use crate::theme::elevation::{shadow_card, with_shadows};
use crate::theme::metrics::{RADIUS_CARD, RADIUS_WINDOW};
use crate::theme::typography::{CHAT_TEXT, REGULAR, TEXT_13, TEXT_22, weight};
use crate::ui::chip::{Chip, ChipKind};
use crate::ui::field::entry;
use crate::ui::overlay::Layer;

const COLUMN: f32 = 680.0;

fn composer(s: &State, look: Look, large: bool) -> El {
    let t = look.t;
    let name = &s.angelo.snapshot.name;
    let input = entry(look, &s.angelo.draft, look.ui(weight(TEXT_13, REGULAR)), s.angelo_placeholder())
        .key(INPUT)
        .label(format!("Message {name}"))
        .w_full()
        .on_edit(|s: &mut State| &mut s.angelo.draft)
        .on_key_preview(|s: &mut State, ev, _: &mut Tx| {
            let plain = !(ev.mods.shift || ev.mods.alt || ev.mods.cmd || ev.mods.ctrl);
            if ev.key == rune::Key::Escape && s.angelo.pane.is_some() && !s.surfaces.any_open() {
                s.angelo_close_pane();
                return true;
            }
            if ev.key == rune::Key::Enter && plain {
                s.angelo_submit();
                return true;
            }
            false
        });
    let box_ = col()
        .key("angelo/box")
        .w_full()
        .min_h(if large { 96.0 } else { 52.0 })
        .px(14.0)
        .py(12.0)
        .radius(RADIUS_WINDOW)
        .fill(t.surface)
        .children(super::queue::view(s, look))
        .child(input);
    with_shadows(box_, shadow_card(t))
}

fn bubble(look: Look, message: &Message) -> El {
    let t = look.t;
    let words = text(message.text.clone()).font(look.ui(CHAT_TEXT)).color(if message.role == "event" { t.ink3 } else { t.ink }).wrap();
    let key = format!("angelo/message/{}", message.id);
    if message.role == "user" {
        return row().key(key).w_full().justify_end().child(
            el().max_w(COLUMN * 0.8)
                .px(14.0)
                .py(8.0)
                .radius(RADIUS_CARD + 8.0)
                .fill(t.hover2)
                .opacity(if message.pending { 0.7 } else { 1.0 })
                .child(words),
        );
    }
    row().key(key).w_full().child(words.w_full())
}

fn thread(s: &State, look: Look) -> El {
    let mut column = col().key("angelo/thread").w_full().max_w(COLUMN).px(24.0).pt(24.0).pb(24.0).gap(16.0);
    for message in &s.angelo.snapshot.messages {
        column = column.child(bubble(look, message));
    }
    page_scroll(look, "angelo/scroll", column)
}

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
            .child(page.grow(1.0).w(0.0).min_w(0.0))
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
    let conversation = col().key("angelo/conversation").grow(1.0).min_w(0.0).h_full().children(
        s.angelo
            .error
            .as_deref()
            .map(|error| row().w_full().justify_center().child(inline_error(look, "angelo/error", error).max_w(COLUMN).px(24.0))),
    );
    let conversation = if snapshot.messages.is_empty() {
        conversation.child(empty(s, look))
    } else {
        conversation.child(thread(s, look)).child(
            row()
                .key("angelo/dock")
                .w_full()
                .px(32.0)
                .pb(16.0)
                .justify_center()
                .child(el().w_full().max_w(COLUMN).child(composer(s, look, false))),
        )
    };
    let page = page.child(super::header::view(s, look));
    match s.angelo.shown_view() {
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
