//! The Chat column's snapshot scenes: an open activity fold, each pill panel and the find bar.

use rune::TextEdit;

use crate::app::State;
use crate::workspace::chat::pills::Panel;

fn own(s: &mut State) {
    s.chat_column.chat = s.model.chat.key.clone();
}

/// The pinned release Chat: an approval card at the foot, under the Merge pill and the composer.
pub fn approval_foot(s: &mut State) {
    let key = crate::workspace::tabs::scenes::key_of(s, "Release train v0.233");
    s.open_chat(&key);
    crate::workspace::tabs::sync::update(s, 0.0);
    own(s);
}

/// A Chat whose last turn failed: the provider's error as the reply.
pub fn failed(s: &mut State) {
    let key = crate::workspace::tabs::scenes::key_of(s, "Rust terminal owner migration");
    s.open_chat(&key);
    crate::workspace::tabs::sync::update(s, 0.0);
    own(s);
}

/// A Chat opened a moment ago, its messages still on their way.
pub fn loading(s: &mut State) {
    unread(s, super::Load::Loading);
    s.chat_column.load_shown = true;
}

/// A Chat whose messages couldn't be read.
pub fn load_failed(s: &mut State) {
    unread(s, super::Load::Failed("The read took too long. Try again.".into()));
}

fn unread(s: &mut State, load: super::Load) {
    own(s);
    s.model.edit_chat(|chat| {
        chat.items.clear();
        chat.running = false;
        chat.thread = super::Thread { load, scope: chat.thread.scope.clone(), chat_id: chat.thread.chat_id, ..Default::default() };
    });
}

/// The open Chat's live turn past its approval: the onboarding check runs, so the loader names it.
pub fn running(s: &mut State) {
    own(s);
    s.model.edit_chat(|chat| {
        if let Some(run) = chat.thread.run.as_mut() {
            run.approvals.clear();
            if let Some(test) = run.steps.iter_mut().find(|step| step.id.as_ref() == "live-3") {
                test.title = format!("Ran `{}`", crate::data::transcript_fixture::LIVE_COMMAND).into();
            }
        }
    });
}

pub fn edge_fade(s: &mut State) {
    approval_foot(s);
    s.layout.details_open = false;
    *s.terminal_open = false;
    for panel in s.dock.open_panels() {
        s.dock.close(panel);
    }
    s.model.edit_chat(|chat| {
        chat.items = (1..=45)
            .map(|page| crate::workspace::model::TranscriptItem::Assistant(format!("Mira reviewed page {page} of the field guide.")))
            .collect();
        chat.thread.keys.clear();
    });
}

pub fn fold_open(s: &mut State) {
    own(s);
    s.chat_column.open_folds.insert("chat/fold/live.f".into());
}

fn panel(s: &mut State, panel: Panel) {
    own(s);
    s.chat_column.pills.open = Some(panel);
}

pub fn tasks(s: &mut State) {
    panel(s, Panel::Tasks);
}

pub fn agents(s: &mut State) {
    panel(s, Panel::Agents);
}

pub fn undo(s: &mut State) {
    panel(s, Panel::Undo);
}

pub fn find(s: &mut State) {
    own(s);
    let find = &mut s.chat_column.find;
    find.open = true;
    find.query = TextEdit::new("the");
}
