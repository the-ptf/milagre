//! The open Chat before its messages are here: `LoadingMark` while they are read, then why they couldn't be, with
//! Try again (`ChatComposer.tsx`).

use rune::{El, Tx, col, row, text};

use super::build::Load;
use crate::app::State;
use crate::theme::metrics::RADIUS_CARD;
use crate::theme::typography::{REGULAR, TEXT_13, weight};
use crate::theme::{Look, MotionSpeed};
use crate::ui::button::{Button, Size, Variant};

/// `LoadingMark size={48}`.
const MARK: f32 = 48.0;
/// How long a read may take before the mark shows (`.chat-loading`'s delay).
const MARK_AFTER: f64 = 0.3;

/// What fills the Chat area instead of the transcript, over `foot` points kept for the composer.
pub fn view(s: &State, look: Look, foot: f32) -> Option<El> {
    let chat = &s.model.chat;
    if !chat.items.is_empty() {
        return None;
    }
    let area = col().key("chat/load").grow(1.0).min_h(0.0).w_full().pb(foot).center();
    match &chat.thread.load {
        Load::Ready => None,
        Load::Loading => Some(
            area.role("status")
                .label("Loading Chat")
                .children(s.chat_column.load_shown.then(|| crate::ui::splash::mark(look, MARK, look.ap.motion == MotionSpeed::Off))),
        ),
        Load::Failed(why) => Some(area.px(24.0).child(failed(look, why))),
    }
}

fn failed(look: Look, why: &str) -> El {
    let t = look.t;
    row()
        .key("chat/load/failed")
        .role("alert")
        .w_full()
        .max_w(448.0)
        .gap(12.0)
        .center_y()
        .px(12.0)
        .py(12.0)
        .radius(RADIUS_CARD)
        .fill(t.red_tint)
        .child(
            text(format!("Could not load this Chat: {why}"))
                .font(look.ui(weight(TEXT_13, REGULAR)))
                .color(t.red_ink)
                .wrap()
                .grow(1.0)
                .min_w(0.0),
        )
        .child(
            Button::new("chat/load/retry", "Try again")
                .variant(Variant::Secondary)
                .size(Size::Sm)
                .on_press(|s: &mut State, _| retry(s))
                .build(look),
        )
}

pub fn retry(s: &mut State) {
    let thread = &s.model.chat.thread;
    let Some(scope) = thread.scope.clone() else { return };
    s.source.read_messages_again(scope, thread.chat_id);
    s.model.edit_chat(|chat| chat.thread.load = Load::Loading);
}

/// Shows the mark once the read has taken [`MARK_AFTER`], and reads the rest of the history while ⌘F is open on it.
pub fn poll(s: &mut State, clock: f64, tx: &mut Tx) -> bool {
    let column = &s.chat_column;
    if s.model.chat.thread.load == Load::Loading && !column.load_shown {
        let due = column.opened.get().unwrap_or(clock) + MARK_AFTER;
        if clock < due {
            tx.wake_at(due);
        } else {
            s.chat_column.load_shown = true;
            return true;
        }
    }
    let first = s.model.chat.thread.messages.first().map(|message| message.id);
    if s.chat_column.find.open && s.model.chat.thread.has_more && s.chat_column.find.read_before != first {
        s.chat_column.find.read_before = first;
        super::state::load_earlier(s);
        return true;
    }
    false
}
