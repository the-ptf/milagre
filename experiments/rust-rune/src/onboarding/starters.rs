//! `FirstChatStarters`: above the first Chat's composer after onboarding opened a Project, three things to start
//! with; picking one sends its prompt.

use rune::{Beat, Easing, El, Icon, Sequence, TextEdit, Tx, col, row, text};

use super::first_chat_starters;
use crate::app::State;
use crate::icons::{self, IconSize};
use crate::theme::Look;
use crate::theme::metrics::RADIUS_CARD;
use crate::theme::typography::{REGULAR, TEXT_13, TEXT_17, weight};

const FADE_UP: &[Beat] = &[Beat::new(0.0).opacity(0.0).translate(0.0, 8.0), Beat::new(0.3).easing(Easing::ENTER)];

fn glyph(id: &str) -> &'static Icon {
    match id {
        "bug" => &icons::BUG_01,
        "tests" => &icons::TEST_TUBE_01,
        _ => &icons::MAPS,
    }
}

impl State {
    /// Picks a starter: its prompt goes as the first message and the starters leave.
    pub fn onboarding_start(&mut self, prompt: &str, tx: &mut Tx) {
        self.onboarding.first_chat = None;
        let (edit, _) = self.composer.edit_known();
        *edit = TextEdit::new(prompt);
        self.composer_changed();
        self.composer_submit(tx);
    }
}

fn starter(look: Look, id: &'static str, label: String, prompt: String) -> El {
    let t = look.t;
    row()
        .key(format!("first-chat/{id}"))
        .role("button")
        .label(label.clone())
        .focusable(true)
        .w_full()
        .h(48.0)
        .px(12.0)
        .gap(12.0)
        .center_y()
        .radius(RADIUS_CARD)
        .border(1.0, t.line)
        .fill(t.surface)
        .hover(t.hover)
        .on_press_tx(move |s: &mut State, tx: &mut Tx| s.onboarding_start(&prompt, tx))
        .child(icons::glyph(glyph(id), IconSize::S16, t.ink2))
        .child(text(label).font(look.ui(weight(TEXT_13, REGULAR))).color(t.ink).grow(1.0).min_w(0.0).nowrap().truncate())
}

/// The starters, while the new Chat is the first one in the Project onboarding opened.
pub fn view(s: &State, look: Look) -> Option<El> {
    let name = s.onboarding.first_chat.as_deref()?;
    if s.composer.new_chat.is_none() || !s.composer.edit.text.is_empty() {
        return None;
    }
    let t = look.t;
    let list = col()
        .key("first-chat/starters")
        .w_full()
        .gap(8.0)
        .children(first_chat_starters(name).into_iter().map(|(id, label, prompt)| starter(look, id, label, prompt)));
    let starters = col()
        .key("first-chat")
        .role("region")
        .label("What should we make first?")
        .w_full()
        .gap(12.0)
        .px(4.0)
        .child(text("What should we make first?").role("heading").font(look.ui(TEXT_17)).color(t.ink))
        .child(list);
    Some(if s.onboarding.still { starters } else { starters.sequence(Sequence::new(FADE_UP)) })
}
