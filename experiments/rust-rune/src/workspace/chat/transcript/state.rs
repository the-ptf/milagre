//! What the Chat column remembers between frames: folds and tool rows opened, answers sent, the image shown large,
//! the page loaded before the first, and the pills' and find bar's own state. It belongs to one Chat and starts
//! over when another opens.

use std::cell::Cell;
use std::collections::{BTreeMap, BTreeSet};

use rune::{TextEdit, Tx};
use rune_kit::image_zoom::ImageZoom;

use crate::app::State;
use crate::data::{
    ActionReply, ChatAction, ChatContext, ChatMessage, DataFuture, Millis, PageRequest, Polled, Role, SentAnswer, poll_once,
};

/// What to do with an action's reply once it comes.
#[derive(Clone, Debug, PartialEq)]
pub enum Then {
    Nothing,
    /// A subagent that can only stop with its parent's turn asks first.
    ConfirmSessionStop(String),
    /// Open the new Subchat.
    OpenChat,
}

pub struct Pending {
    pub future: DataFuture<ActionReply>,
    pub then: Then,
}

/// The Chat column's state.
#[derive(Default)]
pub struct ColumnState {
    /// The Chat this belongs to.
    pub chat: String,
    pub open_folds: BTreeSet<String>,
    pub open_steps: BTreeSet<String>,
    /// The loader's running calls, opened by the reader.
    pub live_calls_open: bool,
    /// Steps that waited for an approval this turn: their group stays in the transcript beside its card.
    pub waited: BTreeSet<String>,
    /// Approvals and questions answered here, by request id, until the run drops them.
    pub sent: BTreeMap<String, SentAnswer>,
    /// The options picked on each question, by `request id/question id`.
    pub picks: BTreeMap<String, BTreeSet<String>>,
    /// The answer typed for each question, by `request id/question id`.
    pub typed: BTreeMap<String, TextEdit>,
    /// The question shown when several are asked together.
    pub question_tab: usize,
    /// Settings › Chat's Always expand reasoning, as the column last saw it: the live thought line shows with it.
    pub expand_reasoning: bool,
    /// Choices on pending questions, kept across Chats.
    pub remembered: super::question_memory::Remembered,
    /// The message whose Copy and Fork show, picked by a click, and the transcript state it was picked in.
    pub selected: Option<(String, String)>,
    /// The image shown large, by name.
    pub preview: Option<String>,
    pub zoom: ImageZoom,
    /// Stands far enough above the bottom to offer Go to bottom.
    pub far: bool,
    /// The clock when this Chat opened, and the last clock seen (seconds), for the running timer. Cells, so the frame
    /// clock moves without counting as a change to the column: the view shows it only through [`Ticks`].
    ///
    /// [`Ticks`]: super::tick::Ticks
    pub opened: Cell<Option<f64>>,
    pub clock: Cell<f64>,
    /// The messages have been on their way long enough to say so.
    pub load_shown: bool,
    /// The last action that failed, shown under the transcript.
    pub error: Option<String>,
    pub pending: Vec<Pending>,
    /// Actions sent, oldest first, for a source that answers later and for tests.
    pub sent_actions: Vec<ChatAction>,
    /// The running turn's clocks the view drew.
    pub ticks: super::tick::Ticks,
    pub pills: crate::workspace::chat::pills::PillsState,
    pub find: crate::workspace::chat::find::FindState,
}

impl ColumnState {
    /// Milliseconds since the Chat opened, on the frame clock.
    pub fn elapsed_ms(&self) -> Millis {
        self.opened.get().map_or(0, |opened| ((self.clock.get() - opened).max(0.0) * 1000.0) as Millis)
    }
}

/// Sends `action` through the source; a reply ready at once is handled here, a later one in [`poll`].
impl State {
    /// What was sent for one of the open Chat's requests: this column's answer, else the one its run keeps until the
    /// agent takes it.
    pub fn sent_answer(&self, request_id: &str) -> Option<SentAnswer> {
        self.chat_column.sent.get(request_id).copied().or_else(|| self.model.chat.thread.run.as_ref()?.answered.get(request_id).copied())
    }

    /// Records an answer to one of the open Chat's requests in its run and the sidebar's copy of it, so its row stops
    /// asking and the Chat opened again does not ask twice.
    pub fn record_answer(&mut self, request_id: &std::sync::Arc<str>, answer: SentAnswer) {
        self.chat_column.sent.insert(request_id.to_string(), answer);
        let key = self.model.chat.key.clone();
        self.model.edit_chat(|chat| {
            if let Some(run) = chat.thread.run.as_mut() {
                run.answered.insert(request_id.clone(), answer);
            }
        });
        self.sidebar.data.runs.answer(&key, request_id, answer);
        self.sidebar.refresh();
    }
}

pub fn act(s: &mut State, action: ChatAction, then: Then) {
    s.chat_column.sent_actions.push(action.clone());
    match poll_once(s.source.write(action.into())) {
        Polled::Ready(result) => settle(s, result, then),
        Polled::Pending(future) => s.chat_column.pending.push(Pending { future, then }),
    }
}

fn settle(s: &mut State, result: anyhow::Result<ActionReply>, then: Then) {
    match result {
        Err(error) => s.chat_column.error = Some(error.to_string()),
        Ok(reply) => match then {
            Then::ConfirmSessionStop(title) if reply.requires_session_stop => s.chat_column.pills.confirm_stop = Some(title),
            Then::OpenChat => {
                if let Some(key) = reply.chat_key.filter(|key| s.model.rows.iter().any(|row| row.key == *key)) {
                    s.open_chat(&key);
                }
            }
            _ => {}
        },
    }
}

/// Loads the page before the first message held and puts its rows on top; the rows under the reader keep their
/// keys, so they stay where they were.
pub fn load_earlier(s: &mut State) {
    let thread = &s.model.chat.thread;
    let (Some(scope), Some(first)) = (thread.scope.clone(), thread.messages.first().map(|m| m.id)) else { return };
    let future = s.source.chat_messages(scope, thread.chat_id, PageRequest::before(first));
    let page = match poll_once(future) {
        Polled::Ready(Ok(page)) => page,
        Polled::Ready(Err(error)) => {
            s.chat_column.error = Some(error.to_string());
            return;
        }
        Polled::Pending(_) => return,
    };
    s.model.edit_chat(|chat| {
        let thread = &mut chat.thread;
        let mut messages = page.messages;
        messages.append(&mut thread.messages);
        thread.messages = messages;
        thread.has_more = page.has_more;
        let (items, keys) = super::build::rows(&thread.messages);
        thread.keys = keys;
        chat.items = items;
    });
}

/// Notes the host saved in the open Chat (`context: { kind: "git-action" }`), at the end of the transcript as the
/// assistant's messages.
pub fn append_notes(s: &mut State, notes: Vec<String>) {
    s.model.edit_chat(|chat| {
        let thread = &mut chat.thread;
        for body in notes {
            let id = thread.messages.iter().map(|message| message.id).max().unwrap_or(0) + 1;
            let mut note = ChatMessage::text(id, thread.chat_id, Role::Assistant, body);
            note.context = Some(ChatContext::GitAction);
            thread.messages.push(note);
        }
        let (items, keys) = super::build::rows(&thread.messages);
        thread.keys = keys;
        chat.items = items;
    });
}

/// Starts over for a newly opened Chat, settles replies that came, and keeps the running timer ticking. It borrows the
/// column to change it only when something did, so a frame that changes nothing leaves the transcript's region as it
/// was.
pub fn poll(s: &mut State, clock: f64, tx: &mut Tx) -> bool {
    let mut changed = false;
    if s.chat_column.chat != s.model.chat.key {
        let remembered = std::mem::take(&mut s.chat_column.remembered);
        *s.chat_column = ColumnState { chat: s.model.chat.key.clone(), remembered, ..ColumnState::default() };
        super::question_memory::restore(s);
        changed = true;
        if tx.focused().is_some_and(|key| key.starts_with("composer/") && key != crate::workspace::chat::composer::INPUT) {
            tx.blur();
        }
    }
    super::question_memory::sweep(s);
    if s.chat_column.expand_reasoning != s.settings.store.expand_reasoning {
        s.chat_column.expand_reasoning = s.settings.store.expand_reasoning;
        changed = true;
    }
    if s.chat_column.pills.documents.refocus {
        s.chat_column.pills.documents.refocus = false;
        if tx.focused().is_none_or(|key| key.starts_with("pills/documents")) {
            tx.focus(crate::workspace::chat::composer::prompt_key(s), false);
        }
    }
    if s.chat_column.opened.get().is_none() {
        s.chat_column.opened.set(Some(clock));
    }
    if !s.chat_column.pending.is_empty() {
        let column = &mut s.chat_column;
        let mut done = Vec::new();
        for pending in std::mem::take(&mut column.pending) {
            match poll_once(pending.future) {
                Polled::Ready(result) => done.push((result, pending.then)),
                Polled::Pending(future) => column.pending.push(Pending { future, then: pending.then }),
            }
        }
        for (result, then) in done {
            settle(s, result, then);
            changed = true;
        }
    }
    let visible = shown(s);
    if s.chat_column.zoom.gliding() && s.chat_column.zoom.poll(clock, tx) {
        changed = true;
    }
    let column = &s.chat_column;
    let second = column.clock.get().floor();
    column.clock.set(clock);
    if let Some(run) = s.model.chat.thread.run.as_ref() {
        let waited: Vec<String> = run
            .approvals
            .iter()
            .filter_map(|request| request.step_id.as_ref().map(|id| id.to_string()))
            .filter(|id| !column.waited.contains(id))
            .collect();
        if visible && !column.ticks.is_empty() {
            if clock.floor() > second && column.ticks.advance(s.model.chat.thread.at + column.elapsed_ms()) {
                changed = true;
            }
            tx.wake_at(clock.floor() + 1.0);
        }
        if !waited.is_empty() {
            s.chat_column.waited.extend(waited);
        }
    } else {
        column.ticks.clear();
    }
    super::load::poll(s, clock, tx) | changed
}

/// Whether the open Chat's transcript is on screen: no Settings, page, canvas or new-Chat tray in its place.
pub fn shown(s: &State) -> bool {
    !s.settings.open
        && !crate::workspace::page_shown(s)
        && !s.canvas.open
        && !s.designs_page_open()
        && s.composer.new_chat.is_none()
        && s.gallery.is_none()
        && !s.onboarding.active
}
